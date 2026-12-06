import { readFileSync } from 'node:fs'
import { cpus, freemem, totalmem } from 'node:os'

export interface ResourceTargets {
  targetCpuPercent?: number
  minAvailableMemoryMiB?: number
}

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

export class HostCapacity {
  readonly targets: Readonly<ResourceTargets>
  cpuPercent: number | null = null
  availableMemoryMiB: number | null = null
  memoryPaused = false
  private previous: ReturnType<typeof cpuTimes> | undefined
  private cpuSlots: number

  constructor(targets: ResourceTargets, occupied: number) {
    this.targets = Object.freeze({ ...targets })
    this.cpuSlots = Math.max(1, occupied)
    if (targets.targetCpuPercent !== undefined) this.previous = cpuTimes()
    this.sampleMemory()
  }

  get enabled() {
    return this.targets.targetCpuPercent !== undefined || this.targets.minAvailableMemoryMiB !== undefined
  }

  effectiveLimit(maxSlots: number) {
    if (this.memoryPaused) return 0
    return this.previous ? Math.min(maxSlots, this.cpuSlots) : maxSlots
  }

  private sampleMemory() {
    const floor = this.targets.minAvailableMemoryMiB
    if (floor === undefined) return
    this.availableMemoryMiB = Math.floor(availableMiB())
    const resumeAt = Math.min(totalmem() / 2 ** 20, floor + Math.ceil(floor * 0.1))
    this.memoryPaused = this.availableMemoryMiB < floor ||
      (this.memoryPaused && this.availableMemoryMiB < resumeAt)
  }

  sample(maxSlots: number, queued: boolean) {
    this.sampleMemory()
    const target = this.targets.targetCpuPercent
    if (target === undefined || !this.previous) return
    const current = cpuTimes()
    const elapsed = current.total - this.previous.total
    const busy = elapsed - (current.idle - this.previous.idle)
    this.previous = current
    this.cpuSlots = Math.min(maxSlots, this.cpuSlots)
    if (elapsed <= 0 || busy < 0 || busy > elapsed) return
    const usage = busy * 100 / elapsed
    this.cpuPercent = this.cpuPercent === null ? usage : (this.cpuPercent + usage) / 2
    if (this.cpuPercent > target) this.cpuSlots = Math.max(0, this.cpuSlots - 1)
    else if (queued && !this.memoryPaused && (this.cpuSlots === 0 || this.cpuPercent <= target * 0.95)) {
      this.cpuSlots = Math.min(maxSlots, this.cpuSlots + 1)
    }
  }
}
