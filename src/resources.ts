import { execFileSync } from 'node:child_process'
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
    this.availableMemoryMiB = memorySample().availableMemoryMiB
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
