import { readFileSync } from 'node:fs'
import { cpus, freemem, totalmem } from 'node:os'

export interface ResourceTargets {
  targetCpuPercent?: number
  minAvailableMemoryMiB?: number
  /** Cupos que nunca se recortan, aunque la máquina esté bajo presión. Por defecto, 0. */
  minSlots?: number
}

export type Resource = 'cpu' | 'memory'

function cpuTimes() {
  let idle = 0
  let total = 0
  for (const { times } of cpus()) {
    idle += times.idle
    total += times.user + times.nice + times.sys + times.irq + times.idle
  }
  return { idle, total }
}

function availableMiB() {
  if (process.platform === 'linux') {
    try {
      const match = /^MemAvailable:\s+(\d+) kB$/m.exec(readFileSync('/proc/meminfo', 'utf8'))
      if (match) return Number(match[1]) / 1024
    } catch { /* Hosts without procfs use the OS estimate below. */ }
  }
  return freemem() / 2 ** 20
}

/**
 * Cupos que la máquina admite según sus objetivos de CPU y memoria. Son objetivos de admisión: un recorte nunca
 * detiene un paso en curso, solo impide conceder permisos nuevos.
 *
 * - Baja rápido: al pasarse de un objetivo, recorta en proporción al exceso (al menos un cupo).
 * - Espera el efecto: no vuelve a recortar hasta que las ejecuciones activas bajan al límite ya fijado.
 * - Sube lento: devuelve un cupo por muestra, solo con trabajo en cola y con holgura en ambos recursos.
 */
export class HostCapacity {
  readonly targets: Readonly<ResourceTargets>
  cpuPercent: number | null = null
  availableMemoryMiB: number | null = null
  /** Recurso que provocó el recorte vigente, o `null` si los cupos no están recortados. */
  limitedBy: Resource | null = null
  private previous: ReturnType<typeof cpuTimes> | undefined
  private slots: number

  constructor(targets: ResourceTargets, occupied: number) {
    this.targets = Object.freeze({ ...targets })
    this.slots = Math.max(1, occupied, targets.minSlots ?? 0)
    // La memoria se conoce al instante: si ya falta, el recorte no espera a la primera muestra. La CPU necesita dos
    // lecturas separadas, así que su referencia se toma después y la primera medición llega con la primera muestra.
    const pressure = this.measure()
    if (pressure) this.cut(pressure, occupied)
    if (targets.targetCpuPercent !== undefined) this.previous = cpuTimes()
  }

  get enabled() {
    return this.targets.targetCpuPercent !== undefined || this.targets.minAvailableMemoryMiB !== undefined
  }

  effectiveLimit(maxSlots: number) {
    if (!this.enabled) return maxSlots
    return Math.min(maxSlots, Math.max(this.targets.minSlots ?? 0, this.slots))
  }

  sample(maxSlots: number, occupied: number, queued: boolean) {
    const pressure = this.measure()
    this.slots = Math.min(this.slots, maxSlots)
    if (pressure) {
      // Un recorte no detiene los pasos en curso: su efecto llega cuando terminan.
      if (occupied <= this.slots) this.cut(pressure, occupied)
      else this.limitedBy = pressure.resource
    } else if (queued && this.slots < maxSlots && this.hasHeadroom()) {
      this.slots++
    }
    if (this.slots >= maxSlots) this.limitedBy = null
  }

  private cut(pressure: { resource: Resource, ratio: number }, occupied: number) {
    // El mínimo garantizado también acota el contador interno, para que la recuperación no parta desde más abajo.
    const floor = this.targets.minSlots ?? 0
    this.slots = Math.max(floor, Math.min(this.slots - 1, Math.floor(occupied * pressure.ratio)))
    this.limitedBy = pressure.resource
  }

  /** Lee ambos recursos y devuelve el más excedido, con la fracción de carga que cabe en su objetivo. */
  private measure(): { resource: Resource, ratio: number } | null {
    let pressure: { resource: Resource, ratio: number } | null = null
    const floor = this.targets.minAvailableMemoryMiB
    if (floor !== undefined) {
      this.availableMemoryMiB = Math.floor(availableMiB())
      if (this.availableMemoryMiB < floor) pressure = { resource: 'memory', ratio: this.availableMemoryMiB / floor }
    }
    const target = this.targets.targetCpuPercent
    if (target !== undefined && this.previous) {
      const current = cpuTimes()
      const elapsed = current.total - this.previous.total
      const busy = elapsed - (current.idle - this.previous.idle)
      this.previous = current
      if (elapsed > 0 && busy >= 0 && busy <= elapsed) {
        const usage = busy * 100 / elapsed
        this.cpuPercent = this.cpuPercent === null ? usage : (this.cpuPercent + usage) / 2
      }
      if (this.cpuPercent !== null && this.cpuPercent > target) {
        const ratio = target / this.cpuPercent
        if (!pressure || ratio < pressure.ratio) pressure = { resource: 'cpu', ratio }
      }
    }
    return pressure
  }

  /** Holgura para devolver un cupo. Desde cero basta con volver al objetivo de CPU; la memoria exige un 10 % extra. */
  private hasHeadroom() {
    const target = this.targets.targetCpuPercent
    if (target !== undefined) {
      if (this.cpuPercent === null) return false
      if (this.cpuPercent > (this.slots === 0 ? target : target * 0.95)) return false
    }
    const floor = this.targets.minAvailableMemoryMiB
    if (floor !== undefined) {
      const resumeAt = Math.min(totalmem() / 2 ** 20, floor + Math.ceil(floor * 0.1))
      if (this.availableMemoryMiB === null || this.availableMemoryMiB < resumeAt) return false
    }
    return true
  }
}
