import { storedRun, runStatus, turnRequest, type StoredRun, type ActiveTurn } from './stored-run.ts'
import type { PiDurableRuntime, AgentSpec } from './durable.ts'
import { HostCapacity, type Resource, type ResourceConfig, type ResourceTargets } from './resources.ts'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { type SessionRequest, type SessionCommand, parseSubmission, SubmissionConflict, type RunRecord, type RunStatus, type Submission, type Outcome } from './runs.ts'
import { bandRanges, defaultPolicy, parsePolicy, type SchedulingPolicy } from './policy.ts'
import { DatabaseSync, type StatementSync } from 'node:sqlite'

export type { AgentSpec as Agent, StepContext, StepResult } from './durable.ts'

export interface BatchOptions {
  quantity: number
  /** 0 es la más urgente y 100 la menos. */
  priority: number
  steps: number
  deadlineMs?: number
  waitAfterStep?: number
  waitMs?: number
  stepMs?: number
  agent?: AgentSpec
}

type QueueEvent = 'wake' | 'yield' | 'retry' | 'paused_at_checkpoint'
type EventType = QueueEvent | 'queued' | 'resume' | 'step_start' | 'limit' | 'wait'
  | 'finished' | 'failed' | 'cancelled' | 'cancel_requested' | 'pause_requested'
  | 'manual_resume' | 'runtime_error' | 'recovery_error' | 'lease_expired' | 'request_expired' | 'withdrawn'

export interface Snapshot {
  policy: SchedulingPolicy
  limit: number
  occupied: number
  available: number
  /** Ejecuciones listas, en el orden en que la política las elegiría. */
  queue: { id: string, priority: number }[]
  resources: ResourceTargets & {
    maxSlots: number
    effectiveLimit: number
    cpuPercent: number | null
    availableMemoryMiB: number | null
    limitedBy: Resource | null
  }
  events: { seq: number, id: string, type: EventType, step: number, time: number }[]
  runs: { id: string, status: RunStatus, priority: number, step: number, kind: 'batch' | 'application' | 'external',
    model: string | null, title: string | null, manualHold: number }[]
}

/** Por qué la ejecución con cupo lo pierde ante otra: la desplazan o le toca rotar. */
type Displaced = 'preempt' | 'rotate'
type Choice = (
  | { kind: 'continue', run: ActiveTurn }
  | { kind: 'admit', run: StoredRun, displaced?: Displaced }
) & {
  /** Nueva posición del ciclo ponderado, si esta concesión consume un turno. */
  cursor?: number
}

type SqlValue = number | string | null

function integer(name: string, value: number, min: number, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer between ${min} and ${max}`)
  }
}

function compare(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  return 0
}

const heartbeatMs = 10_000
const leaseTtlMs = 30_000
const idleTtlMs = 600_000
const maxTimer = 2 ** 31 - 1
const active = "status IN ('running', 'cancelling')"
const expirable = "status IN ('queued', 'running', 'waiting') AND deadline IS NOT NULL"

export class Scheduler {
  private policy: SchedulingPolicy = { ...defaultPolicy }
  private db: DatabaseSync
  private statements = new Map<string, StatementSync>()
  private readonly runtime: PiDurableRuntime
  private controllers = new Map<string, AbortController>()
  private recovering = new Set<string>()
  private timer?: ReturnType<typeof setTimeout>
  private host = new HostCapacity({}, 0)
  private resourceTimer?: ReturnType<typeof setInterval>
  private waiters = new Map<string, Set<() => void>>()
  private closed = false

  constructor(dbPath: string, initialLimit: number, runtime: PiDurableRuntime) {
    integer('initialLimit', initialLimit, 0)
    this.runtime = runtime
    this.db = new DatabaseSync(dbPath)
    try {
      const columns = this.db.prepare('PRAGMA table_info(runs)').all()
      if (columns.length && !columns.some(column => column.name === 'kind')) {
        throw new Error('Esquema de cola anterior. Conserva el directorio y arranca con un DATA_DIR nuevo.')
      }
      this.db.exec(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS settings (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1), capacity INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS scheduling_policy (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1), config TEXT NOT NULL, cursor INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS resource_targets (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1), config TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS runs (
          id TEXT PRIMARY KEY, priority INTEGER NOT NULL, status TEXT NOT NULL,
          checkpoint INTEGER NOT NULL DEFAULT 0, steps INTEGER NOT NULL, queueSeq INTEGER, queuedAt INTEGER,
          preemptions INTEGER NOT NULL DEFAULT 0, deadline INTEGER, waitAfterStep INTEGER, stepMs INTEGER NOT NULL,
          waitMs INTEGER, wakeAt INTEGER, agent TEXT, submission TEXT, requestKey TEXT, result TEXT,
          kind TEXT NOT NULL, client TEXT, label TEXT, lastSeen INTEGER, turnSteps INTEGER DEFAULT 0,
          lastRelease INTEGER, lastWithdraw INTEGER, registration TEXT,
          cacheExpiresAt INTEGER, manualHold INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS events (
          seq INTEGER PRIMARY KEY, id TEXT NOT NULL, type TEXT NOT NULL, step INTEGER NOT NULL, time INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS queued ON runs(priority, queueSeq) WHERE status = 'queued';
        CREATE INDEX IF NOT EXISTS byStatus ON runs(status);
        CREATE INDEX IF NOT EXISTS byDeadline ON runs(deadline) WHERE ${expirable};
        CREATE INDEX IF NOT EXISTS timedWait ON runs(wakeAt) WHERE status = 'waiting' AND wakeAt IS NOT NULL;
        CREATE INDEX IF NOT EXISTS leases ON runs(lastSeen) WHERE kind = 'external';
        CREATE UNIQUE INDEX IF NOT EXISTS runKey ON runs(kind, requestKey) WHERE requestKey IS NOT NULL;
      `)
      this.sql('INSERT OR IGNORE INTO settings (singleton, capacity) VALUES (1, ?)').run(initialLimit)
      const stored = this.sql('SELECT config FROM scheduling_policy WHERE singleton = 1').get()
      if (stored) this.policy = parsePolicy(JSON.parse(String(stored.config)))
      else this.sql('INSERT INTO scheduling_policy (singleton, config, cursor) VALUES (1, ?, 0)').run(JSON.stringify(this.policy))
      const targets = this.sql('SELECT config FROM resource_targets WHERE singleton = 1').get()
      if (targets) this.monitorResources(JSON.parse(String(targets.config)))
      this.sql(`UPDATE runs SET lastSeen = ? WHERE kind = 'external' AND ${active}`).run(Date.now())
      const interrupted = this.sql(`SELECT * FROM runs WHERE kind != 'external' AND ${active} ORDER BY rowid`).all().map(storedRun)
      for (const run of interrupted) this.recovering.add(run.id)
      for (const run of interrupted) this.launch({ ...run, turnSteps: 1 }, true)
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
    integer('priority', priority, 0, 100)
    if (waitAfterStep !== undefined) integer('waitAfterStep', waitAfterStep, 1, steps)
    if (waitMs !== undefined) {
      integer('waitMs', waitMs, 1, maxTimer)
      if (waitAfterStep === undefined) throw new RangeError('waitMs requires waitAfterStep')
    }
    const now = Date.now()
    if (deadlineMs !== undefined) integer('deadlineMs', deadlineMs, 0, Number.MAX_SAFE_INTEGER - now)
    const deadline = deadlineMs === undefined ? null : now + deadlineMs
    const ids: string[] = []
    this.transaction(() => {
      for (let i = 0; i < quantity; i++) {
        const id = randomUUID()
        const seq = this.event(id, 'queued', 0)
        this.sql(`INSERT INTO runs(kind, id, priority, status, queueSeq, queuedAt, steps, deadline, waitAfterStep, stepMs, waitMs, agent)
          VALUES ('batch', ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, priority, seq, now, steps, deadline, waitAfterStep ?? null, stepMs, waitMs ?? null, agent ? JSON.stringify(agent) : null)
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
        const existing = this.sql("SELECT id, submission FROM runs WHERE kind = 'application' AND requestKey = ?").get(key)
        if (existing) {
          if (!isDeepStrictEqual(JSON.parse(String(existing.submission)), body)) throw new SubmissionConflict('Key already used for a different run')
          return String(existing.id)
        }
      }
      const id = randomUUID()
      this.runtime.validateAgent(body)
      const seq = this.event(id, 'queued', 0)
      this.sql(`INSERT INTO runs(kind, id, status, priority, submission, queueSeq, queuedAt, steps, stepMs, deadline, requestKey)
        VALUES ('application', ?, 'queued', ?, ?, ?, ?, 0, 0, ?, ?)`).run(id, body.priority, JSON.stringify(body),
          seq, Date.now(), body.deadlineAt ? Date.parse(body.deadlineAt) : null, key ?? null)
      return id
    })
    this.dispatch()
    return id
  }

  openSession(body: SessionRequest, key?: string) {
    const registration = JSON.stringify(body)
    const id = this.transaction(() => {
      const prior = key && this.sql("SELECT id, registration FROM runs WHERE kind='external' AND requestKey=?").get(key)
      if (prior) {
        if (prior.registration !== registration) throw new SubmissionConflict('Key already used for a different session')
        return String(prior.id)
      }
      const id = randomUUID()
      const now = Date.now()
      const seq = this.event(id, body.turn ? 'queued' : 'wait', 0)
      this.sql(`INSERT INTO runs(kind,id,status,priority,client,label,lastSeen,deadline,requestKey,registration,
        queueSeq,queuedAt,steps,stepMs) VALUES ('external',?,?,?,?,?,?,?,?,?,?,?,0,0)`)
        .run(id, body.turn ? 'queued' : 'waiting', body.priority, body.client, body.label, now,
          body.deadlineAt ? Date.parse(body.deadlineAt) : null, key ?? null, registration, seq, now)
      return id
    })
    this.dispatch()
    this.renew(id)
    return this.sessionView(id)!
  }

  private externalRow(id: string) {
    return this.sql("SELECT * FROM runs WHERE kind='external' AND id=?").get(id)
  }

  private sessionView(id: string) {
    const row = this.externalRow(id)
    if (!row) return undefined
    const status = runStatus(row.status)
    let position: number | null = null
    if (status === 'queued' && !row.manualHold) {
      const order = this.queueOrder(Date.now())
      const rank = this.sql(`SELECT position FROM (
        SELECT id, row_number() OVER (ORDER BY ${order.sql}) - 1 AS position
        FROM runs WHERE status='queued' AND manualHold=0) WHERE id=?`).get(...order.params, id)
      position = rank ? Number(rank.position) : null
    }
    const ttl = status === 'waiting' ? idleTtlMs : leaseTtlMs
    return {id, client: row.client, label: row.label, priority: row.priority, status,
      turn: Number(row.checkpoint) + 1, manualHold: Boolean(row.manualHold), position, heartbeatMs,
      leaseExpiresAt: ['finished','failed','cancelled'].includes(status) ? null : Number(row.lastSeen) + ttl,
      ...(status === 'failed' && row.result ? JSON.parse(String(row.result)) as {error: string} : {})}
  }

  private renew(id: string) {
    this.sql(`UPDATE runs SET lastSeen=? WHERE id=? AND kind='external'
      AND status IN ('queued','waiting','running','cancelling')`).run(Date.now(), id)
  }

  async pollSession(id: string, wait: number, signal: AbortSignal) {
    this.dispatch()
    this.renew(id)
    const view = this.sessionView(id)
    if (!wait || view?.status !== 'queued' || signal.aborted) return view
    await new Promise<void>(resolve => {
      const listeners = this.waiters.get(id) ?? new Set()
      const finish = () => {
        clearTimeout(timer)
        clearInterval(pulse)
        signal.removeEventListener('abort', finish)
        listeners.delete(finish)
        if (!listeners.size) this.waiters.delete(id)
        resolve()
      }
      const timer = setTimeout(finish, wait)
      const pulse = setInterval(() => this.renew(id), heartbeatMs)
      signal.addEventListener('abort', finish, {once: true})
      listeners.add(finish)
      this.waiters.set(id, listeners)
    })
    if (signal.aborted || this.closed) return undefined
    this.dispatch()
    return this.sessionView(id)
  }

  closeWaits() {
    for (const listeners of this.waiters.values()) for (const finish of listeners) finish()
  }

  sessionCommand(id: string, cmd: SessionCommand) {
    this.dispatch()
    const row = this.externalRow(id)
    if (!row) return {status: 404, body: {error: 'Unknown external session'}}
    const run = storedRun(row)
    const activeTurn = run.status === 'running' || run.status === 'cancelling'
    const terminal = !activeTurn && run.status !== 'waiting' && run.status !== 'queued'
    const current = run.checkpoint + 1
    const reply = (status: number) => ({status, body: this.sessionView(id)!})
    if (cmd.action === 'release' && cmd.turn === row.lastRelease && cmd.turn === run.checkpoint) return reply(200)
    if (cmd.action === 'cancel' && cmd.turn === undefined && terminal) return reply(200)
    if (cmd.action === 'cancel' && cmd.turn === run.checkpoint && row.lastWithdraw === cmd.turn) return reply(200)
    if (terminal || (cmd.turn !== undefined && cmd.turn !== current)) return reply(409)
    if (cmd.action === 'release') {
      if (!activeTurn) return reply(409)
      this.renew(id)
      const outcome: Outcome = cmd.next === 'failed' ? {state: 'failed', error: cmd.error ?? 'External turn failed'}
        : cmd.next === 'done' ? {state: 'completed', output: null}
        : {state: cmd.next === 'idle' ? 'waiting' : 'ready'}
      this.settle({...run, turnSteps: Number(row.turnSteps)}, outcome, false, run.status === 'cancelling')
    } else if (cmd.action === 'cancel') {
      if (activeTurn || (cmd.turn !== undefined && run.status !== 'queued')) return reply(409)
      this.transaction(() => {
        if (cmd.turn === undefined) this.end(run, 'cancelled')
        else {
          this.sql("UPDATE runs SET status='waiting', checkpoint=?, lastWithdraw=?, lastSeen=? WHERE id=?")
            .run(current, current, Date.now(), id)
          this.event(id, 'withdrawn', current)
        }
      })
      this.dispatch()
    } else {
      this.renew(id)
      if (cmd.action === 'turn' && run.status === 'waiting') {
        this.transaction(() => this.enqueue(run, 'wake'))
        this.dispatch()
      }
    }
    return reply(200)
  }

  private expireSessions() {
    const now = Date.now()
    const stale = this.sql(`SELECT * FROM runs WHERE kind='external' AND
      ((status IN ('running','cancelling','queued') AND lastSeen <= ?)
      OR (status='waiting' AND lastSeen <= ?))`).all(now - leaseTtlMs, now - idleTtlMs)
    if (!stale.length) return
    this.transaction(() => {
      for (const row of stale) {
        const run = storedRun(row)
        if (run.status === 'waiting') {
          this.end(run, 'cancelled')
          continue
        }
        const turn = run.checkpoint + 1
        this.event(run.id, run.status === 'queued' ? 'request_expired' : 'lease_expired', turn)
        if (run.status === 'cancelling') this.end(run, 'cancelled')
        else this.sql("UPDATE runs SET status='waiting', checkpoint=?, lastSeen=? WHERE id=?").run(turn, now, run.id)
      }
    })
  }

  getRun(id: string): RunRecord | undefined {
    const row = this.sql('SELECT status, priority, result FROM runs WHERE id = ? AND submission IS NOT NULL').get(id)
    if (!row) return undefined
    const status = runStatus(row.status)
    const priority = Number(row.priority)
    if (status === 'finished') return { id, status, priority, output: JSON.parse(String(row.result)).output }
    if (status === 'failed') return { id, status, priority, error: JSON.parse(String(row.result)).error }
    return { id, status, priority }
  }

  setLimit(n: number): void {
    integer('limit', n, 0)
    this.sql('UPDATE settings SET capacity = ?').run(n)
    this.dispatch()
  }

  setResourceTargets(config: ResourceConfig): void {
    const { maxSlots, targetCpuPercent, minAvailableMemoryMiB, minSlots } = config
    if (Object.keys(config).some(k => !['maxSlots', 'targetCpuPercent', 'minAvailableMemoryMiB', 'minSlots'].includes(k))) {
      throw new RangeError('Unknown resource target')
    }
    if (maxSlots !== undefined) integer('maxSlots', maxSlots, 0)
    if (targetCpuPercent !== undefined) integer('targetCpuPercent', targetCpuPercent, 1, 100)
    if (minAvailableMemoryMiB !== undefined) integer('minAvailableMemoryMiB', minAvailableMemoryMiB, 1)
    if (minSlots !== undefined) integer('minSlots', minSlots, 0)
    const targets = { targetCpuPercent, minAvailableMemoryMiB, minSlots }
    this.transaction(() => {
      this.sql('INSERT OR REPLACE INTO resource_targets VALUES (1, ?)').run(JSON.stringify(targets))
      if (maxSlots !== undefined) this.sql('UPDATE settings SET capacity = ?').run(maxSlots)
    })
    const current = this.host.targets
    if (targetCpuPercent !== current.targetCpuPercent || minAvailableMemoryMiB !== current.minAvailableMemoryMiB ||
        minSlots !== current.minSlots) this.monitorResources(targets)
    this.dispatch()
  }

  private monitorResources(targets: ResourceTargets) {
    clearInterval(this.resourceTimer)
    this.host = new HostCapacity(targets, this.capacity().occupied)
    if (!this.host.enabled) return
    this.resourceTimer = setInterval(() => {
      const { limit, occupied } = this.capacity()
      const before = this.host.effectiveLimit(limit)
      const queued = !!this.sql("SELECT 1 FROM runs WHERE status = 'queued' AND manualHold = 0 LIMIT 1").get()
      this.host.sample(limit, occupied, queued)
      if (this.host.effectiveLimit(limit) > before) this.dispatch()
    }, 2000)
  }

  /** Reemplaza la política. Rige desde la siguiente concesión; los pasos en curso conservan su cupo. */
  setPolicy(policy: unknown): void {
    const next = parsePolicy(policy)
    const restart = next.priority !== this.policy.priority || !isDeepStrictEqual(next.bands, this.policy.bands)
    this.sql('UPDATE scheduling_policy SET config = ?, cursor = CASE WHEN ? THEN 0 ELSE cursor END')
      .run(JSON.stringify(next), Number(restart))
    this.policy = next
    this.dispatch()
  }

  getPolicy(): SchedulingPolicy {
    return structuredClone(this.policy)
  }

  wake(id: string, expectedStep?: number): boolean {
    const woke = this.transaction(() => {
      const row = this.sql("SELECT * FROM runs WHERE id = ? AND kind != 'external' AND status = 'waiting'").get(id)
      const run = row && storedRun(row)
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

  /**
   * Pausa o reanuda una ejecución a mano. Una ejecución pausada termina su paso en curso, cede el cupo en el punto
   * seguro y no vuelve a competir hasta que se reanude. Al reanudarse entra al final de la cola, como al despertar.
   */
  hold(id: string, pause: boolean): boolean {
    const changed = this.transaction(() => {
      const run = this.sql('SELECT status, checkpoint, manualHold FROM runs WHERE id = ?').get(id)
      if (!run || !['running', 'queued', 'waiting'].includes(String(run.status))) return false
      if (Boolean(run.manualHold) === pause) return true
      const seq = this.event(id, pause ? 'pause_requested' : 'manual_resume', Number(run.checkpoint))
      this.sql('UPDATE runs SET manualHold = ? WHERE id = ?').run(Number(pause), id)
      if (!pause && run.status === 'queued') {
        this.sql('UPDATE runs SET queueSeq = ?, queuedAt = ? WHERE id = ?').run(seq, Date.now(), id)
      }
      return true
    })
    if (changed) this.dispatch()
    return changed
  }

  status(id: string) {
    const row = this.sql("SELECT status FROM runs WHERE id = ?").get(id)
    return row && runStatus(row.status)
  }

  snapshot(): Snapshot {
    const { limit, occupied } = this.capacity()
    const effectiveLimit = this.host.effectiveLimit(limit)
    const order = this.queueOrder(Date.now())
    return {
      policy: this.getPolicy(), limit, occupied, available: Math.max(0, effectiveLimit - occupied),
      queue: this.sql(`SELECT id, priority FROM runs WHERE status = 'queued' AND manualHold = 0 ORDER BY ${order.sql}`)
        .all(...order.params) as unknown as Snapshot['queue'],
      resources: { ...this.host.targets, maxSlots: limit, effectiveLimit, cpuPercent: this.host.cpuPercent,
        availableMemoryMiB: this.host.availableMemoryMiB,
        limitedBy: effectiveLimit < limit ? this.host.limitedBy : null },
      events: this.sql('SELECT seq, id, type, step, time FROM events ORDER BY seq').all() as unknown as Snapshot['events'],
      runs: this.sql(`SELECT id, status, priority, manualHold, checkpoint + (${active}) AS step,
        kind,
        substr(coalesce(label, submission ->> '$.input.title', submission ->> '$.input.name',
          CASE WHEN json_type(submission, '$.input') = 'text' THEN submission ->> '$.input' END, agent ->> '$.prompt'), 1, 120) AS title,
        coalesce(client, agent ->> '$.provider' || '/' || (agent ->> '$.modelId'),
          submission ->> '$.agent.model.provider' || '/' || (submission ->> '$.agent.model.modelId')) AS model FROM runs ORDER BY rowid`).all() as unknown as Snapshot['runs'],
    }
  }

  close(options: {abortActive?: boolean} = {}): void {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    clearInterval(this.resourceTimer)
    this.closeWaits()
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

  private event(id: string, type: EventType, step: number) {
    const waiting = this.waiters.get(id)
    if (waiting) queueMicrotask(() => { for (const finish of waiting) finish() })
    return this.sql('INSERT INTO events(id, type, step, time) VALUES (?, ?, ?, ?)').run(id, type, step, Date.now()).lastInsertRowid
  }

  private capacity() {
    return this.sql(`SELECT capacity AS "limit", (SELECT count(*) FROM runs WHERE ${active}) AS occupied FROM settings`)
      .get() as { limit: number, occupied: number }
  }

  private expired(run: StoredRun) {
    return run.deadline !== null && run.deadline <= Date.now()
  }

  /** Devuelve la ejecución a la cola: al final, o a su lugar anterior si `keepPlace`. */
  private enqueue(run: StoredRun, type: QueueEvent, keepPlace = false) {
    const seq = this.event(run.id, type, run.checkpoint)
    this.sql(`UPDATE runs SET status = 'queued', queuedAt = ?,
      queueSeq = CASE WHEN ? THEN coalesce(queueSeq, ?) ELSE ? END WHERE id = ?`)
      .run(Date.now(), Number(keepPlace), seq, seq, run.id)
  }

  private markAwake(run: StoredRun) {
    this.enqueue(run, 'wake')
    if (run.work.kind === 'batch' && run.checkpoint === run.work.steps) this.end(run, 'finished')
  }

  /** Cede el cupo en un punto seguro. Una rotación siempre va al final; el resto sigue `policy.resume`. */
  private release(run: StoredRun, displaced?: Displaced) {
    if (displaced === 'preempt') this.sql('UPDATE runs SET preemptions = preemptions + 1 WHERE id = ?').run(run.id)
    this.enqueue(run, 'yield', displaced !== 'rotate' && this.policy.resume === 'original')
  }

  private end(run: StoredRun, status: 'cancelled' | 'finished' | 'failed') {
    this.sql('UPDATE runs SET status = ?, manualHold = 0, queueSeq = NULL WHERE id = ?').run(status, run.id)
    this.event(run.id, status, run.checkpoint)
    if (status === 'cancelled' && run.work.kind !== 'external') queueMicrotask(() => {
      if (!this.closed) void this.runtime.cancelParked(run.id).catch(error => console.error('Cancelación durable', run.id, error))
    })
  }

  // ─── Política ──────────────────────────────────────────────────────────────

  /**
   * Clave con la que una ejecución en cola puede desplazar a la que tiene el cupo, de mayor a menor peso: prioridad y
   * criterios de `policy.order`. Quedan fuera el orden de llegada y el envejecimiento, que ordenan la cola pero nunca
   * desplazan a nadie.
   */
  private rankKey(run: StoredRun, now: number): number[] {
    const key = this.policy.priority === 'ignore' ? [] : [run.priority]
    for (const criterion of this.policy.order) {
      if (criterion === 'arrival') break
      if (criterion === 'deadline') key.push(run.deadline ?? Infinity)
      else if (criterion === 'cache') key.push(run.cacheExpiresAt !== null && run.cacheExpiresAt > now ? run.cacheExpiresAt : Infinity)
      else key.push(run.checkpoint)
    }
    return key
  }

  /**
   * `ORDER BY` de la cola: el mismo orden que `rankKey`, con la llegada como último desempate. Con `aged`, cada
   * ejecución compite con su prioridad mejorada en un punto entero por cada `policy.agingSeconds` de espera. Los
   * puntos son enteros para que dos ejecuciones igual de envejecidas sigan desempatando por `order` y por llegada.
   */
  private queueOrder(now: number, aged = true): { sql: string, params: SqlValue[] } {
    const terms: string[] = []
    const params: SqlValue[] = []
    if (this.policy.priority !== 'ignore') {
      if (aged && this.policy.agingSeconds) {
        terms.push('max(0, priority - max(0, CAST((? - coalesce(queuedAt, ?)) / ? AS INTEGER)))')
        params.push(now, now, this.policy.agingSeconds * 1000)
      } else terms.push('priority')
    }
    for (const criterion of this.policy.order) {
      if (criterion === 'arrival') break
      if (criterion === 'deadline') terms.push('deadline IS NULL, deadline')
      else if (criterion === 'cache') {
        terms.push('CASE WHEN cacheExpiresAt > ? THEN cacheExpiresAt END ASC NULLS LAST')
        params.push(now)
      } else terms.push('checkpoint')
    }
    terms.push('queueSeq')
    return { sql: terms.join(', '), params }
  }

  /** Primera ejecución en cola dentro de un rango de prioridades, según la política. */
  private head(lo: number, hi: number, now: number, aged = true): StoredRun | undefined {
    if (lo > hi) return undefined
    const order = this.queueOrder(now, aged)
    const row = this.sql(`SELECT * FROM runs WHERE status = 'queued' AND manualHold = 0 AND priority BETWEEN ? AND ?
      AND (deadline IS NULL OR deadline > ?) AND (kind != 'external' OR lastSeen > ?)
      ORDER BY ${order.sql} LIMIT 1`).get(lo, hi, now, now - leaseTtlMs, ...order.params)
    return row && storedRun(row)
  }

  /**
   * Prioridad máxima que puede recibir un cupo ahora. Cada reserva deja `slots` cupos a las prioridades de
   * `maxPriority` o menores: el resto de las ejecuciones activas no puede ocupar más que los cupos restantes.
   */
  private reservedCeiling(effectiveLimit: number, current?: StoredRun) {
    let ceiling = 100
    for (const { slots, maxPriority } of this.policy.reservations) {
      if (maxPriority >= ceiling) continue
      const busy = Number(this.sql(`SELECT count(*) AS n FROM runs WHERE ${active} AND priority > ? AND id != ?`)
        .get(maxPriority, current?.id ?? '')!.n)
      if (busy >= effectiveLimit - slots) ceiling = maxPriority
    }
    return ceiling
  }

  /** Ejecuciones activas que conservan su cupo antes que `run` cuando hay que recortar cupos. */
  private moreUrgentActive(run: StoredRun) {
    // Con la prioridad ignorada, o ante un empate, decide el identificador para que el resultado sea estable.
    const priority = this.policy.priority === 'ignore' ? 0 : run.priority
    const column = this.policy.priority === 'ignore' ? '0' : 'priority'
    return Number(this.sql(`SELECT count(*) AS n FROM runs WHERE ${active} AND id != ?
      AND (${column} < ? OR (${column} = ? AND id < ?))`).get(run.id, priority, priority, run.id)!.n)
  }

  /** `true` si otra ejecución ya no puede desplazar a `run`: no hay preempción o agotó su tope. */
  private holds(run: StoredRun) {
    return !this.policy.preempt || (this.policy.maxPreemptions > 0 && run.preemptions >= this.policy.maxPreemptions)
  }

  /** Decide entre la ejecución que llega a un punto seguro y su rival más fuerte en la cola del mismo tramo. */
  private contest(self: ActiveTurn, rival: StoredRun | undefined, now: number): Choice {
    if (!rival || !this.policy.preempt) return { kind: 'continue', run: self }
    const order = compare(this.rankKey(rival, now), this.rankKey(self, now))
    if (order < 0 && !this.holds(self)) return { kind: 'admit', run: rival, displaced: 'preempt' }
    if (order === 0 && this.policy.quantum && self.turnSteps >= this.policy.quantum) return { kind: 'admit', run: rival, displaced: 'rotate' }
    return { kind: 'continue', run: self }
  }

  /**
   * Elige quién recibe el siguiente cupo. Con `current`, evalúa el punto seguro de esa ejecución como si su cupo
   * estuviera libre: el resultado es ella misma si continúa, u otra (o nada) si debe ceder.
   */
  private choose(current?: ActiveTurn): Choice | undefined {
    const { limit, occupied } = this.capacity()
    const effectiveLimit = this.host.effectiveLimit(limit)
    const ceiling = this.reservedCeiling(effectiveLimit, current)
    const self = current && current.priority <= ceiling ? current : undefined
    if (occupied - Number(!!current) >= effectiveLimit) {
      // Sobran ejecuciones activas: no entra nadie de la cola y conservan su cupo las más urgentes.
      return self && this.moreUrgentActive(self) < effectiveLimit ? { kind: 'continue', run: self } : undefined
    }
    const now = Date.now()
    const bands = this.policy.priority === 'weighted' ? bandRanges(this.policy.bands) : [{ lo: 0, hi: 100, turns: 1 }]
    const own = self ? bands.findIndex(band => self.priority <= band.hi) : -1
    const picks = bands.map((band, i): Choice | undefined => {
      const hi = Math.min(band.hi, ceiling)
      // Quien ya corre solo cede ante su rival por prioridad real: el envejecimiento no desplaza a nadie.
      if (self && i === own) return this.contest(self, this.head(band.lo, hi, now, false), now)
      const head = this.head(band.lo, hi, now)
      return head && { kind: 'admit', run: head }
    })
    const live = picks.flatMap((pick, i) => pick ? [i] : [])
    if (!live.length) return undefined
    // Con un solo tramo elegible, recibe el cupo y el ciclo conserva su posición.
    if (live.length === 1) return picks[live[0]]
    if (self && this.holds(self)) return picks[own]

    // Reparto ponderado: el cursor recorre los turnos de cada tramo y salta los tramos sin candidatas.
    const total = bands.reduce((sum, band) => sum + band.turns, 0)
    let position = Number(this.sql('SELECT cursor FROM scheduling_policy').get()!.cursor) % total
    let index = 0
    let start = 0
    while (position >= start + bands[index].turns) start += bands[index++].turns
    while (!picks[index]) {
      start += bands[index].turns
      index++
      if (index === bands.length) index = start = 0
      position = start
    }
    const pick = picks[index]!
    const cursor = (position + 1) % total
    return self && index !== own ? { kind: 'admit', run: pick.run, displaced: 'preempt', cursor } : { ...pick, cursor }
  }

  private start(choice: Choice): ActiveTurn {
    const { run, cursor } = choice
    if (cursor !== undefined) this.sql('UPDATE scheduling_policy SET cursor = ?').run(cursor)
    const turnSteps = choice.kind === 'continue' ? choice.run.turnSteps + 1 : 1
    this.sql("UPDATE runs SET status = 'running', turnSteps = ? WHERE id = ?").run(turnSteps, run.id)
    if (run.work.kind === 'external') this.renew(run.id)
    if (choice.kind === 'admit' && run.checkpoint > 0) this.event(run.id, 'resume', run.checkpoint + 1)
    this.event(run.id, 'step_start', run.checkpoint + 1)
    return { ...run, turnSteps }
  }

  // ─── Ciclo de vida ─────────────────────────────────────────────────────────

  private dispatch() {
    if (this.closed) return
    this.expireDue()
    this.expireSessions()
    const wakes = this.sql("SELECT * FROM runs WHERE status = 'waiting' AND wakeAt <= ?").all(Date.now()).map(storedRun)
    if (wakes.length) this.transaction(() => {
      for (const run of wakes) this.markAwake(run)
    })
    if (this.closed) return
    if (!this.recovering.size) {
      const admitted = this.transaction(() => {
        const started: ActiveTurn[] = []
        for (;;) {
          const next = this.choose()
          if (!next) break
          started.push(this.start(next))
        }
        return started
      })
      for (const run of admitted) this.launch(run, false)
    }
    this.armDeadline()
  }

  private expireDue() {
    const due = this.sql(`SELECT * FROM runs WHERE ${expirable} AND deadline <= ?`).all(Date.now()).map(storedRun)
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
      UNION ALL SELECT min(lastSeen) + ${leaseTtlMs} FROM runs WHERE kind='external' AND status IN ('queued','running','cancelling')
      UNION ALL SELECT min(lastSeen) + ${idleTtlMs} FROM runs WHERE kind='external' AND status='waiting'
      UNION ALL SELECT min(wakeAt) FROM runs WHERE status = 'waiting' AND wakeAt IS NOT NULL
    )`).get()!.at as number | null
    if (at !== null) {
      this.timer = setTimeout(() => this.dispatch(), Math.min(maxTimer, Math.max(0, at - Date.now())))
    }
  }

  private launch(run: ActiveTurn, recovery: boolean) {
    if (run.work.kind === 'external') return
    const controller = new AbortController()
    this.controllers.set(run.id, controller)
    if (run.status === 'cancelling' || this.expired(run)) controller.abort()
    queueMicrotask(async () => {
      if (this.closed) return
      const step = run.checkpoint + 1
      let outcome: Outcome
      try {
        if (!recovery && (this.expired(run) || controller.signal.aborted)) {
          outcome = { state: 'failed', error: 'Cancelled before execution' }
        } else {
          const grant = turnRequest(run, controller.signal)
          outcome = grant.kind === 'invalid'
            ? { state: 'failed', error: grant.error }
            : await this.runtime.advance(grant, recovery)
        }
      } catch (error) {
        if (this.closed) return
        console.error('Error de Pi Durable', run.id, step, error)
        // Keep the slot until Pi confirms the outcome.
        this.event(run.id, recovery ? 'recovery_error' : 'runtime_error', step)
        return
      }
      if (this.closed) return
      this.controllers.delete(run.id)
      this.recovering.delete(run.id)
      this.settle(run, outcome, recovery, controller.signal.aborted)
    })
  }

  private settle(run: ActiveTurn, outcome: Outcome, recovery: boolean, cancelled: boolean) {
    const again = this.transaction(() => {
      const checkpointReached = outcome.state !== 'retry' && outcome.state !== 'limited' && (outcome.state !== 'failed' || run.work.kind === 'external')
      if (checkpointReached) {
        run.checkpoint++
        if (run.work.kind === 'external') this.sql('UPDATE runs SET lastRelease=? WHERE id=?').run(run.checkpoint, run.id)
        const expiry = outcome.state === 'ready' || outcome.state === 'waiting' ? outcome.cacheExpiresAt : undefined
        run.cacheExpiresAt = typeof expiry === 'number' && Number.isSafeInteger(expiry) ? expiry : null
        this.sql('UPDATE runs SET checkpoint = ?, cacheExpiresAt = ? WHERE id = ?').run(run.checkpoint, run.cacheExpiresAt, run.id)
      }
      if (this.expired(run) || cancelled) {
        this.end(run, 'cancelled')
        return false
      }
      switch (outcome.state) {
        case 'retry':
          this.enqueue(run, 'retry', true)
          return false
        case 'limited':
          // The provider asked to wait: release the slot without counting the step; the runtime wakes the run later.
          this.sql("UPDATE runs SET status = 'waiting', wakeAt = NULL WHERE id = ?").run(run.id)
          this.event(run.id, 'limit', run.checkpoint + 1)
          return false
        case 'completed':
        case 'failed':
          if (run.work.kind !== 'batch') {
            const data = outcome.state === 'completed' ? { output: outcome.output } : { error: outcome.error }
            this.sql('UPDATE runs SET result = ? WHERE id = ?').run(JSON.stringify(data), run.id)
          }
          this.end(run, outcome.state === 'completed' ? 'finished' : 'failed')
          return false
        case 'waiting':
          this.sql("UPDATE runs SET status = 'waiting', wakeAt = NULL WHERE id = ?").run(run.id)
          this.event(run.id, 'wait', run.checkpoint)
          return false
        case 'ready': {
          // Una pausa manual cede el cupo en el punto seguro sin consultar la política ni contar como desplazamiento.
          const held = !!this.sql('SELECT manualHold FROM runs WHERE id = ?').get(run.id)?.manualHold
          const next = recovery || held ? undefined : this.choose(run)
          if (next?.kind === 'continue') return this.start(next)
          if (held) this.enqueue(run, 'paused_at_checkpoint')
          else this.release(run, next?.displaced)
          return false
        }
        default: return outcome satisfies never
      }
    })
    if (again) this.launch(again, false)
    this.dispatch()
  }
}
