import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { cpus, freemem, totalmem } from 'node:os'

export interface ResourceTargets {
  targetCpuPercent?: number
  minAvailableMemoryMiB?: number
  /** Cupos que nunca se recortan, aunque la máquina esté bajo presión. Por defecto, 0. */
  minSlots?: number
}

export interface ResourceConfig extends ResourceTargets { maxSlots?: number }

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

let measuredAt = -Infinity
let memory = { availableMemoryMiB: 0, memorySource: 'free' }
function memorySample() {
  if (performance.now() - measuredAt < 1000) return memory
  let bytes = freemem(), source = 'free'
  try {
    if (process.platform === 'darwin') {
      const stats = execFileSync('/usr/bin/vm_stat', [], {encoding:'utf8',timeout:300,env:{LC_ALL:'C'}})
      const page = /page size of (\d+) bytes/.exec(stats)
      const free = /^Pages free:\s+(\d+)/m.exec(stats)
      const file = /^File-backed pages:\s+(\d+)/m.exec(stats)
      if(page && free && file) {
        // File-backed includes speculative pages; do not add speculative or inactive again.
        bytes = Number(page[1]) * (Number(free[1]) + Number(file[1]))
        source = 'macos-free-and-file-backed'
      }
    } else if (process.platform === 'linux') {
      const match = /^MemAvailable:\s+(\d+) kB$/m.exec(readFileSync('/proc/meminfo','utf8'))
      if(match){bytes=Number(match[1])*1024;source='linux-available'}
    }
  } catch { /* Fall back to OS free memory, explicitly identified in the UI. */ }
  measuredAt=performance.now()
  memory={availableMemoryMiB:Math.floor(Math.min(totalmem(),bytes)/2**20),memorySource:source}
  return memory
}

// Observe the host independently of the admission controller's optional targets.
export function createHostMonitor() {
  let previous = cpuTimes(), sampled = performance.now(), percent: number | null = null
  let processPrevious = process.cpuUsage(), processPercent: number | null = null
  return () => {
    if (performance.now() - sampled >= 1000) {
      const now = cpuTimes(), delta = now.total - previous.total
      const proc = process.cpuUsage()
      if (delta > 0) {
        percent = Math.max(0, Math.min(100, 100 * (1 - (now.idle - previous.idle) / delta)))
        // OS counters sum all cores in milliseconds; process CPU time is in microseconds.
        processPercent = Math.min(percent, Math.max(0, (proc.user-processPrevious.user + proc.system-processPrevious.system)/(10*delta)))
      }
      processPrevious = proc
      previous = now
      sampled = performance.now()
    }
    const memory=memorySample(), totalMemoryMiB=Math.floor(totalmem()/2**20), processRssMiB=process.memoryUsage.rss()/2**20
    return { cpuPercent: percent, ...memory, totalMemoryMiB, processCpuPercent:processPercent, processRssMiB,
      otherCpuPercent:percent===null||processPercent===null?null:percent-processPercent,
      otherMemoryMiB:Math.max(0,totalMemoryMiB-memory.availableMemoryMiB-processRssMiB) }
  }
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
      this.availableMemoryMiB = memorySample().availableMemoryMiB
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
