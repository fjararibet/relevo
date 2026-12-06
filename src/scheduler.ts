import { HostCapacity, type ResourceTargets } from './resources.ts'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { parseSubmission, SubmissionConflict, type RunRecord, type RunRunner, type Submission, type Outcome } from './runs.ts'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'

export type Priority = 'urgent' | 'background'

export interface SchedulingPolicy {
  mode: 'strict' | 'weighted'
  quantum: number
  urgentWeight: number
  backgroundWeight: number
  reserved: number
  order: 'fifo' | 'deadline' | 'cache'
}

export const defaultPolicy: Readonly<SchedulingPolicy> = Object.freeze({
  mode: 'strict', quantum: 0, urgentWeight: 4, backgroundWeight: 1, reserved: 0, order: 'fifo',
})
/** Agente real (requisito 8): modelo de pi-ai e instrucción inicial. Sin él, corre el simulado. */
export interface Agent {
  provider: string
  modelId: string
  prompt: string
}

export interface BatchOptions {
  quantity: number
  priority: Priority
  steps: number
  deadlineMs?: number
  waitAfterStep?: number
  waitMs?: number
  stepMs?: number
  agent?: Agent
}

export interface StepContext {
  id: string
  priority: Priority
  step: number
  steps: number
  deadline: number | null
  stepMs: number
  waitAfterStep: number | null
  waitMs: number | null
  agent: Agent | null
  signal: AbortSignal
}

/**
 * `finished`: el agente respondió antes de agotar sus pasos. `limited`: límite de uso del proveedor; el paso no cuenta,
 * el cupo se libera y la ejecución espera un despertar con su punto seguro actual para repetirlo.
 */
export type StepResult = 'completed' | 'waiting' | 'failed' | 'finished' | 'limited'
export interface SchedulerRuntime {
  cancelParked?(id: string): Promise<void>
  runStep(context: StepContext): Promise<StepResult>
  recoverStep(context: StepContext): Promise<StepResult | 'retry'>
}

export interface Snapshot {
  limit: number
  occupied: number
  available: number
  queue: { urgent: string[], background: string[], application?: string[] }
  events: { seq: number, id: string, type: string, step: number, time: number }[]
  runs: { id: string, status: string, priority: Priority | number, step: number, model?: string | null, title?: string | null }[]
}

interface Run {
  submission: string | null
  cacheExpiresAt: number | null
  rank: number | null
  turnSteps: number
  id: string
  priority: Priority | 'application'
  status: string
  checkpoint: number
  steps: number
  deadline: number | null
  waitAfterStep: number | null
  stepMs: number
  waitMs: number | null
  agent: string | null
}

function integer(name: string, value: number, min: number, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer between ${min} and ${max}`)
  }
}

const maxTimer = 2 ** 31 - 1
const active = "status IN ('running', 'cancelling')"
const expirable = "status IN ('queued', 'running', 'waiting') AND deadline IS NOT NULL"

export class Scheduler {
  private policy: SchedulingPolicy = { ...defaultPolicy }
  private db: DatabaseSync
  private statements = new Map<string, StatementSync>()
  private runner?: RunRunner
  private runtime?: SchedulerRuntime
  private controllers = new Map<string, AbortController>()
  private recovering = new Set<string>()
  private timer?: ReturnType<typeof setTimeout>
  private host = new HostCapacity({}, 0)
  private resourceTimer?: ReturnType<typeof setInterval>
  private closed = false

  constructor(dbPath: string, initialLimit: number, runtime?: SchedulerRuntime, runner?: RunRunner) {
    integer('initialLimit', initialLimit, 0)
    this.runtime = runtime
    this.runner = runner
    this.db = new DatabaseSync(dbPath)
    try {
      this.db.exec(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS settings (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1), capacity INTEGER NOT NULL, adapter TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS scheduling_policy (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1), config TEXT NOT NULL, cursor INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS resource_targets (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1), config TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS runs (
          id TEXT PRIMARY KEY, priority TEXT NOT NULL, status TEXT NOT NULL,
          checkpoint INTEGER NOT NULL DEFAULT 0, steps INTEGER NOT NULL, queueSeq INTEGER,
          deadline INTEGER, waitAfterStep INTEGER, stepMs INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS ready ON runs(priority DESC, queueSeq) WHERE status = 'queued';
        CREATE INDEX IF NOT EXISTS byStatus ON runs(status);
        CREATE INDEX IF NOT EXISTS byDeadline ON runs(deadline) WHERE ${expirable};
        CREATE TABLE IF NOT EXISTS events (
          seq INTEGER PRIMARY KEY, id TEXT NOT NULL, type TEXT NOT NULL, step INTEGER NOT NULL, time INTEGER NOT NULL
        );
      `)
      this.sql('INSERT OR IGNORE INTO scheduling_policy VALUES (1, ?, 0)').run(JSON.stringify(defaultPolicy))
      this.policy = JSON.parse(String(this.sql('SELECT config FROM scheduling_policy').get()!.config))
      const columns = this.sql('PRAGMA table_info(runs)').all().map(row => row.name)
      if (!columns.includes('manualHold')) this.db.exec('ALTER TABLE runs ADD COLUMN manualHold INTEGER NOT NULL DEFAULT 0')
      if (!columns.includes('waitMs')) this.db.exec('ALTER TABLE runs ADD COLUMN waitMs INTEGER')
      if (!columns.includes('wakeAt')) this.db.exec('ALTER TABLE runs ADD COLUMN wakeAt INTEGER')
      if (!columns.includes('agent')) this.db.exec('ALTER TABLE runs ADD COLUMN agent TEXT')
      this.db.exec("CREATE INDEX IF NOT EXISTS timedWait ON runs(wakeAt) WHERE status = 'waiting' AND wakeAt IS NOT NULL")
      for (const [name, type] of [['submission', 'TEXT'], ['rank', 'INTEGER'], ['requestKey', 'TEXT'], ['result', 'TEXT'], ['cacheExpiresAt', 'INTEGER']]) {
        if (!columns.includes(name)) this.db.exec(`ALTER TABLE runs ADD COLUMN ${name} ${type}`)
      }
      this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS runKey ON runs(requestKey) WHERE requestKey IS NOT NULL")
      this.db.exec("DROP INDEX IF EXISTS byRank")
      this.db.exec("CREATE INDEX IF NOT EXISTS byAscendingRank ON runs(priority, rank ASC, queueSeq) WHERE status = 'queued'")
      const adapter = runtime ? 'external' : 'simulation'
      this.sql('INSERT OR IGNORE INTO settings VALUES (1, ?, ?)').run(initialLimit, adapter)
      if (this.sql('SELECT adapter FROM settings').get()!.adapter !== adapter) {
        throw new Error('Open this database with its original runtime mode')
      }
      const targets = this.sql('SELECT config FROM resource_targets WHERE singleton = 1').get()
      if (targets) this.monitorResources(JSON.parse(String(targets.config)))
      const interrupted = this.sql(`SELECT * FROM runs WHERE ${active} ORDER BY rowid`).all() as unknown as Run[]
      if (!runner && interrupted.some(run => run.submission !== null)) throw new Error('Reopen with the application runner to recover interrupted grants')
      for (const run of interrupted) this.recovering.add(run.id)
      for (const run of interrupted) this.launch(run, true)
      this.dispatch()
    } catch (error) {
      this.close()
      throw error
    }
  }

  batch(options: BatchOptions): string[] {
    const { quantity, priority, steps, deadlineMs, waitAfterStep, waitMs, stepMs = 1000, agent } = options
    integer('quantity', quantity, 1)
    integer('steps', steps, 1)
    integer('stepMs', stepMs, 0, maxTimer)
    if (priority !== 'urgent' && priority !== 'background') throw new RangeError('Invalid priority')
    if (waitAfterStep !== undefined) integer('waitAfterStep', waitAfterStep, 1, steps)
    if (waitMs !== undefined) {
      integer('waitMs', waitMs, 1, maxTimer)
      if (waitAfterStep === undefined) throw new RangeError('waitMs requires waitAfterStep')
    }
    const now = Date.now()
    if (deadlineMs !== undefined) integer('deadlineMs', deadlineMs, 0, Number.MAX_SAFE_INTEGER - now)
    const deadline = deadlineMs === undefined ? null : now + deadlineMs
    if (agent && !this.runtime) throw new RangeError('Real agents need a runtime')
    const ids: string[] = []
    this.transaction(() => {
      for (let i = 0; i < quantity; i++) {
        const id = randomUUID()
        const seq = this.event(id, 'queued', 0)
        this.sql(`INSERT INTO runs(id, priority, status, queueSeq, steps, deadline, waitAfterStep, stepMs, waitMs, agent)
          VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)`).run(id, priority, seq, steps, deadline, waitAfterStep ?? null, stepMs, waitMs ?? null, agent ? JSON.stringify(agent) : null)
        ids.push(id)
      }
    })
    this.dispatch()
    return ids
  }

  submit(request: Submission, key?: string): string {
    const body = parseSubmission(request)
    const id = this.transaction(() => {
      if (key !== undefined) {
        const existing = this.sql('SELECT id, submission FROM runs WHERE requestKey = ?').get(key)
        if (existing) {
          if (!isDeepStrictEqual(JSON.parse(String(existing.submission)), body)) throw new SubmissionConflict('Key already used for a different run')
          return String(existing.id)
        }
      }
      const id = randomUUID()
      const seq = this.event(id, 'queued', 0)
      this.sql(`INSERT INTO runs(id, status, priority, rank, submission, queueSeq, steps, stepMs, deadline, requestKey)
        VALUES (?, 'queued', 'application', ?, ?, ?, 0, 0, ?, ?)`).run(id, body.priority, JSON.stringify(body),
          seq, body.deadlineAt ? Date.parse(body.deadlineAt) : null, key ?? null)
      return id
    })
    this.dispatch()
    return id
  }

  getRun(id: string): RunRecord | undefined {
    const row = this.sql('SELECT status, rank AS priority, result FROM runs WHERE id = ? AND rank IS NOT NULL').get(id)
    if (!row) return undefined
    return { id, status: row.status, priority: row.priority, ...(row.result ? JSON.parse(String(row.result)) : {}) }
  }

  setLimit(n: number): void {
    integer('limit', n, 0)
    this.sql('UPDATE settings SET capacity = ?').run(n)
    this.dispatch()
  }

  setResourceTargets(config: ResourceTargets & { maxSlots?: number }): void {
    const { maxSlots, targetCpuPercent, minAvailableMemoryMiB } = config
    if (Object.keys(config).some(k => !['maxSlots', 'targetCpuPercent', 'minAvailableMemoryMiB'].includes(k))) {
      throw new RangeError('Unknown resource target')
    }
    if (maxSlots !== undefined) integer('maxSlots', maxSlots, 0)
    if (targetCpuPercent !== undefined) integer('targetCpuPercent', targetCpuPercent, 1, 100)
    if (minAvailableMemoryMiB !== undefined) integer('minAvailableMemoryMiB', minAvailableMemoryMiB, 1)
    const targets = { targetCpuPercent, minAvailableMemoryMiB }
    this.transaction(() => {
      this.sql('INSERT OR REPLACE INTO resource_targets VALUES (1, ?)').run(JSON.stringify(targets))
      if (maxSlots !== undefined) this.sql('UPDATE settings SET capacity = ?').run(maxSlots)
    })
    if (targetCpuPercent !== this.host.targets.targetCpuPercent ||
        minAvailableMemoryMiB !== this.host.targets.minAvailableMemoryMiB) this.monitorResources(targets)
    this.dispatch()
  }

  private monitorResources(targets: ResourceTargets) {
    clearInterval(this.resourceTimer)
    this.host = new HostCapacity(targets, this.capacity().occupied)
    if (!this.host.enabled) return
    this.resourceTimer = setInterval(() => {
      const { limit } = this.capacity()
      const before = this.host.effectiveLimit(limit)
      const queued = !!this.sql("SELECT 1 FROM runs WHERE status = 'queued' AND manualHold=0 LIMIT 1").get()
      this.host.sample(limit, queued)
      if (this.host.effectiveLimit(limit) > before) this.dispatch()
    }, 2000)
  }

  setPolicy(policy: SchedulingPolicy): void {
    if (policy.mode !== 'strict' && policy.mode !== 'weighted') throw new RangeError('Modo inválido')
    if (policy.order !== 'fifo' && policy.order !== 'deadline' && policy.order !== 'cache') throw new RangeError('Orden inválido')
    integer('quantum', policy.quantum, 0)
    integer('reserved', policy.reserved, 0)
    integer('urgentWeight', policy.urgentWeight, 1, 1000)
    integer('backgroundWeight', policy.backgroundWeight, 1, 1000)
    const reset = policy.mode !== this.policy.mode || policy.urgentWeight !== this.policy.urgentWeight ||
      policy.backgroundWeight !== this.policy.backgroundWeight
    this.sql('UPDATE scheduling_policy SET config = ?, cursor = CASE WHEN ? THEN 0 ELSE cursor END')
      .run(JSON.stringify(policy), Number(reset))
    this.policy = { ...policy }
    this.dispatch()
  }

  private queueOrder() {
    if (this.policy.order === 'cache') return 'CASE WHEN cacheExpiresAt > ? THEN cacheExpiresAt END ASC NULLS LAST, queueSeq'
    return this.policy.order === 'deadline' ? 'deadline IS NULL, deadline, queueSeq' : 'queueSeq'
  }

  wake(id: string, expectedStep?: number): boolean {
    const woke = this.transaction(() => {
      const run = this.sql("SELECT * FROM runs WHERE id = ? AND status = 'waiting'").get(id) as unknown as Run | undefined
      if (!run || (expectedStep !== undefined && run.checkpoint !== expectedStep)) return false
      if (this.expired(run)) {
        this.end(run, 'cancelled')
        return false
      }
      this.markAwake(run)
      return true
    })
    this.dispatch()
    return woke
  }

  hold(id:string, pause:boolean) {
    const ok=this.transaction(()=>{
      const run=this.sql('SELECT status, checkpoint, manualHold FROM runs WHERE id=?').get(id)
      if(!run || !['running','queued','waiting'].includes(String(run.status))) return false
      if(Boolean(run.manualHold)===pause)return true
      const seq=this.event(id,pause?'pause_requested':'manual_resume',Number(run.checkpoint))
      this.sql("UPDATE runs SET manualHold=?,queueSeq=CASE WHEN status='queued' AND ?=0 THEN ? ELSE queueSeq END WHERE id=?").run(+pause,+pause,seq,id)
      return true
    })
    if(ok)this.dispatch()
    return ok
  }

  status(id: string) {
    return this.sql("SELECT status FROM runs WHERE id = ?").get(id)?.status
  }

  snapshot() {
    const { limit, occupied } = this.capacity()
    const cacheClock = this.policy.order === 'cache' ? [Date.now()] : []
    const queue: Snapshot['queue'] = { urgent: [], background: [] }
    for (const row of this.sql(`SELECT id, priority FROM runs WHERE status = 'queued' AND manualHold=0 AND rank IS NULL ORDER BY priority DESC, ${this.queueOrder()}`).iterate(...cacheClock)) {
      queue[row.priority as Priority].push(row.id as string)
    }
    const application = this.sql(`SELECT id FROM runs WHERE status = 'queued' AND manualHold=0 AND priority = 'application'
      ORDER BY rank ASC, ${this.queueOrder()}`).all(...cacheClock)
    if (application.length) queue.application = application.map(row => String(row.id))
    return {
      policy: { ...this.policy }, limit, occupied, available: Math.max(0, this.host.effectiveLimit(limit) - occupied), queue,
      resources: { ...this.host.targets, maxSlots: limit, effectiveLimit: this.host.effectiveLimit(limit),
        cpuPercent: this.host.cpuPercent, availableMemoryMiB: this.host.availableMemoryMiB, memoryPaused: this.host.memoryPaused },
      events: this.sql('SELECT seq, id, type, step, time FROM events ORDER BY seq').all() as unknown as Snapshot['events'],
      runs: this.sql(`SELECT id, status, manualHold, coalesce(rank, priority) AS priority, checkpoint + (${active}) AS step,
        substr(coalesce(submission ->> '$.input.title', submission ->> '$.input.name', case when json_type(submission,'$.input')='text' then submission ->> '$.input' end, agent ->> '$.prompt'),1,120) AS title,
        agent ->> '$.provider' || '/' || (agent ->> '$.modelId') AS model FROM runs ORDER BY rowid`).all() as unknown as Snapshot['runs'],
    }
  }

  close(options: {abortActive?: boolean} = {}): void {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    clearInterval(this.resourceTimer)
    this.db.close()
    if (options.abortActive !== false) {
      for (const controller of this.controllers.values()) controller.abort()
    }
    this.controllers.clear()
  }

  private sql(query: string): StatementSync {
    let statement = this.statements.get(query)
    if (!statement) {
      statement = this.db.prepare(query)
      this.statements.set(query, statement)
    }
    return statement
  }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private event(id: string, type: string, step: number) {
    return this.sql('INSERT INTO events(id, type, step, time) VALUES (?, ?, ?, ?)').run(id, type, step, Date.now()).lastInsertRowid
  }

  private capacity() {
    return this.sql(`SELECT capacity AS "limit", (SELECT count(*) FROM runs WHERE ${active}) AS occupied FROM settings`)
      .get() as { limit: number, occupied: number }
  }

  private expired(run: Run) {
    return run.deadline !== null && run.deadline <= Date.now()
  }

  private enqueue(run: Run, type: string) {
    const seq = this.event(run.id, type, run.checkpoint)
    this.sql("UPDATE runs SET status = 'queued', queueSeq = ? WHERE id = ?").run(seq, run.id)
  }

  private markAwake(run: Run) {
    this.enqueue(run, 'wake')
    if (run.priority !== 'application' && run.checkpoint === run.steps) this.end(run, 'finished')
  }

  private end(run: Run, status: 'cancelled' | 'finished' | 'failed') {
    this.sql('UPDATE runs SET status = ?, manualHold=0, queueSeq = NULL WHERE id = ?').run(status, run.id)
    this.event(run.id, status, run.checkpoint)
    const owner = run.submission ? this.runner : this.runtime
    if (status === 'cancelled' && owner?.cancelParked) queueMicrotask(() => {
      if (!this.closed) void owner.cancelParked!(run.id).catch(error => console.error('Cancelación durable', run.id, error))
    })
  }

  // Evaluate the next grant with the current step's slot provisionally released.
  private choose(current?: Run): { run: Run, weighted: boolean } | undefined {
    const { limit, occupied } = this.capacity()
    const effectiveLimit = this.host.effectiveLimit(limit)
    if (occupied - Number(!!current) >= effectiveLimit) return
    const now = Date.now()
    const cacheClock = this.policy.order === 'cache' ? [now] : []
    const candidate = (priority: Priority | 'application'): Run | undefined => {
      const head = this.sql(`SELECT * FROM runs WHERE status = 'queued' AND manualHold=0 AND priority = ?
        AND (deadline IS NULL OR deadline > ?) ORDER BY rank ASC, ${this.queueOrder()} LIMIT 1`).get(priority, now, ...cacheClock) as unknown as Run | undefined
      if (!current || current.priority !== priority) return head
      if (!head) return current
      if (current.rank !== head.rank) return current.rank! < head.rank! ? current : head
      if (this.policy.order === 'cache') {
        const expiry = (r: Run) => r.cacheExpiresAt !== null && r.cacheExpiresAt > now ? r.cacheExpiresAt : Infinity
        if (expiry(current) !== expiry(head)) return expiry(current) < expiry(head) ? current : head
      }
      if (this.policy.order === 'deadline' && current.deadline !== head.deadline) {
        return (current.deadline ?? Infinity) < (head.deadline ?? Infinity) ? current : head
      }
      return this.policy.quantum && current.turnSteps >= this.policy.quantum ? head : current
    }
    const app = this.runner ? candidate('application') : undefined
    const urgent = candidate('urgent')
    const backgroundActive = Number(this.sql(`SELECT count(*) AS n FROM runs WHERE ${active} AND priority = 'background'`).get()!.n)
    const backgroundAllowed = backgroundActive - Number(current?.priority === 'background') < effectiveLimit - this.policy.reserved
    const background = backgroundAllowed ? candidate('background') : undefined
    let run = urgent ?? background
    let weighted = false
    if (urgent && background && this.policy.mode === 'weighted') {
      const cursor = Number(this.sql('SELECT cursor FROM scheduling_policy').get()!.cursor)
      run = cursor < this.policy.urgentWeight ? urgent : background
      weighted = true
    }
    if (app && (!run || app.rank! < (run.priority === 'urgent' ? 0 : 100))) return { run: app, weighted: false }
    return run && { run, weighted }
  }

  private start(run: Run, fromQueue: boolean, weighted: boolean) {
    if (weighted) this.sql('UPDATE scheduling_policy SET cursor = (cursor + 1) % ?')
      .run(this.policy.urgentWeight + this.policy.backgroundWeight)
    run.turnSteps = fromQueue ? 1 : run.turnSteps + 1
    this.sql("UPDATE runs SET status = 'running', queueSeq = NULL WHERE id = ?").run(run.id)
    if (fromQueue && run.checkpoint > 0) this.event(run.id, 'resume', run.checkpoint + 1)
    this.event(run.id, 'step_start', run.checkpoint + 1)
  }

  private dispatch() {
    if (this.closed) return
    this.expireDue()
    const wakes = this.sql("SELECT * FROM runs WHERE status = 'waiting' AND wakeAt <= ?").all(Date.now()) as unknown as Run[]
    if (wakes.length) this.transaction(() => {
      for (const run of wakes) this.markAwake(run)
    })
    if (this.closed) return
    if (!this.recovering.size) {
      const admitted = this.transaction(() => {
        const started: Run[] = []
        for (;;) {
          const next = this.choose()
          if (!next) break
          this.start(next.run, true, next.weighted)
          started.push(next.run)
        }
        return started
      })
      for (const run of admitted) this.launch(run, false)
    }
    this.armDeadline()
  }

  private expireDue() {
    const due = this.sql(`SELECT * FROM runs WHERE ${expirable} AND deadline <= ?`).all(Date.now()) as unknown as Run[]
    if (!due.length) return
    this.transaction(() => {
      for (const run of due) {
        if (run.status === 'running') {
          this.sql("UPDATE runs SET status = 'cancelling' WHERE id = ?").run(run.id)
          this.event(run.id, 'cancel_requested', run.checkpoint + 1)
        } else {
          this.end(run, 'cancelled')
        }
      }
    })
    for (const run of due) this.controllers.get(run.id)?.abort()
  }

  private armDeadline() {
    clearTimeout(this.timer)
    const at = this.sql(`SELECT min(at) AS at FROM (
      SELECT min(deadline) AS at FROM runs WHERE ${expirable}
      UNION ALL SELECT min(wakeAt) FROM runs WHERE status = 'waiting' AND wakeAt IS NOT NULL
    )`).get()!.at as number | null
    if (at !== null) {
      this.timer = setTimeout(() => this.dispatch(), Math.min(maxTimer, Math.max(0, at - Date.now())))
    }
  }

  private launch(run: Run, recovery: boolean) {
    const controller = new AbortController()
    this.controllers.set(run.id, controller)
    if (run.status === 'cancelling' || this.expired(run)) controller.abort()
    queueMicrotask(async () => {
      if (this.closed) return
      const step = run.checkpoint + 1
      let outcome: Outcome | 'retry' | 'limited'
      try {
        if (!recovery && (this.expired(run) || controller.signal.aborted)) {
          outcome = { state: 'failed', error: 'Cancelled before execution' }
        } else if (run.priority === 'application') {
          const grant = { ...JSON.parse(run.submission!), id: run.id, step, signal: controller.signal }
          outcome = await (recovery ? this.runner!.recover(grant) : this.runner!.run(grant))
        } else {
          const context = { id: run.id, priority: run.priority, step, steps: run.steps, stepMs: run.stepMs,
            waitAfterStep: run.waitAfterStep, waitMs: run.waitMs, deadline: run.deadline, agent: run.agent ? JSON.parse(run.agent) as Agent : null, signal: controller.signal }
          let result: StepResult | 'retry'
          if (this.runtime) result = await (recovery ? this.runtime.recoverStep(context) : this.runtime.runStep(context))
          else if (recovery) result = 'retry'
          else {
            await delay(run.stepMs, undefined, { signal: controller.signal })
            result = step === run.waitAfterStep ? 'waiting' : 'completed'
          }
          if (result === 'retry' || result === 'limited') outcome = result
          else if (result === 'failed') outcome = { state: 'failed', error: 'Simulator step failed' }
          else if (result === 'waiting') outcome = { state: 'waiting' }
          else outcome = result === 'finished' || step === run.steps ? { state: 'completed', output: null } : { state: 'ready' }
        }
      } catch (error) {
        if (this.closed) return
        if (run.submission || this.runtime) {
          console.error('Error del runtime', run.id, step, error)
          // A transport error is not confirmation that the external activity stopped.
          this.event(run.id, recovery ? 'recovery_error' : 'runtime_error', step)
          return
        }
        outcome = { state: 'failed', error: String(error) }
      }
      if (this.closed) return
      this.controllers.delete(run.id)
      this.recovering.delete(run.id)
      this.settle(run, outcome, recovery, controller.signal.aborted)
    })
  }

  private settle(run: Run, outcome: Outcome | 'retry' | 'limited', recovery: boolean, cancelled: boolean) {
    const again = this.transaction(() => {
      const checkpointReached = outcome !== 'retry' && outcome !== 'limited' && outcome.state !== 'failed'
      if (checkpointReached) {
        run.checkpoint++
        const expiry = outcome.state === 'ready' || outcome.state === 'waiting' ? outcome.cacheExpiresAt : undefined
        run.cacheExpiresAt = typeof expiry === 'number' && Number.isSafeInteger(expiry) ? expiry : null
        this.sql('UPDATE runs SET checkpoint = ?, cacheExpiresAt = ? WHERE id = ?').run(run.checkpoint, run.cacheExpiresAt, run.id)
      }
      if (this.expired(run) || cancelled) {
        this.end(run, 'cancelled')
        return false
      }
      if (outcome === 'retry') {
        this.enqueue(run, 'retry')
        return false
      }
      if (outcome === 'limited') {
        // The provider asked to wait: release the slot without counting the step; the runtime wakes the run later.
        this.sql("UPDATE runs SET status = 'waiting', wakeAt = NULL WHERE id = ?").run(run.id)
        this.event(run.id, 'limit', run.checkpoint + 1)
        return false
      }
      if (outcome.state === 'completed' || outcome.state === 'failed') {
        if (run.priority === 'application') {
          const data = outcome.state === 'completed' ? { output: outcome.output } : { error: outcome.error }
          this.sql('UPDATE runs SET result = ? WHERE id = ?').run(JSON.stringify(data), run.id)
        }
        this.end(run, outcome.state === 'completed' ? 'finished' : 'failed')
        return false
      }
      if (outcome.state === 'waiting') {
        this.sql("UPDATE runs SET status = 'waiting', wakeAt = ? WHERE id = ?").run(!this.runtime && run.waitMs ? Date.now() + run.waitMs : null, run.id)
        this.event(run.id, 'wait', run.checkpoint)
      } else {
        const held=this.sql('SELECT manualHold FROM runs WHERE id=?').get(run.id)?.manualHold
        const next = recovery || held ? undefined : this.choose(run)
        if (next?.run !== run) this.enqueue(run, held ? 'paused_at_checkpoint' : 'yield')
        else {
          this.start(run, false, next.weighted)
          return true
        }
      }
      return false
    })
    if (again) this.launch(run, false)
    this.dispatch()
  }
}
