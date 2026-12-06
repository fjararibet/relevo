import { storedRun, runStatus, turnRequest, type StoredRun, type ActiveTurn } from './stored-run.ts'
import { SLOT_PHASES, type PiDurableRuntime, type AgentSpec } from './durable.ts'
import { HostCapacity, type Resource, type ResourceConfig, type ResourceTargets } from './resources.ts'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { type SessionRequest, type SessionCommand, parseSubmission, SubmissionConflict, type RunRecord, type RunStatus, type RunUsage, type Submission, type Outcome } from './runs.ts'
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
  nameForRun?: (serial: number) => string
}

type QueueEvent = 'wake' | 'yield' | 'retry' | 'paused_at_checkpoint'
type EventType = QueueEvent | 'queued' | 'resume' | 'step_start' | 'limit' | 'wait'
  | 'finished' | 'failed' | 'cancelled' | 'cancel_requested' | 'pause_requested'
  | 'manual_resume' | 'priority_changed' | 'runtime_error' | 'recovery_error'
  | 'lease_expired' | 'request_expired' | 'withdrawn'

/** Quién canceló: una persona (`manual`), el vencimiento del plazo (`deadline`) o una sesión externa que dejó de dar señales (`lease`). */
export type CancelReason = 'manual' | 'deadline' | 'lease'

/** Dato propio de algunos eventos: el motivo, el cambio de prioridad o el intento fallido. */
type EventDetail =
  | { reason: CancelReason | 'drain' }
  | { from: number, to: number }
  | { attempt: number, retryInMs: number, error: string }

export interface EventRecord {
  seq: number
  id: string
  type: EventType
  step: number
  time: number
  detail: EventDetail | null
}

export interface RunSummary {
  /** Número de creación: crece con cada ejecución y no se reutiliza. */
  seq: number
  id: string
  status: RunStatus
  priority: number
  step: number
  kind: 'batch' | 'application' | 'external'
  model: string | null
  title: string | null
  manualHold: number
  cancelReason: CancelReason | null
  /** Milisegundos Unix en que terminó, o `null` si sigue viva. */
  endedAt: number | null
  /** Consumo acumulado del modelo, o `null` si no lo hay: un agente simulado o una ejecución que aún no da un paso. */
  usage: RunUsage | null
}

/** Ejecuciones terminadas y eventos que `snapshot()` incluye como máximo. El resto se pagina. */
export const stateRunLimit = 200
export const stateEventLimit = 500

export interface Snapshot {
  policy: SchedulingPolicy
  limit: number
  occupied: number
  available: number
  /** `true` mientras el drenado impide entregar pasos nuevos. */
  draining: boolean
  /** `true` si drena y ningún cupo está ocupado: reiniciar no corta ningún paso. */
  safeToRestart: boolean
  /** Ejecuciones que conservan su cupo porque Pi aún no confirma su paso. Cada una se reintenta sola en `retryAt`. */
  unconfirmed: { id: string, attempts: number, retryAt: number }[]
  /** Ejecuciones listas, en el orden en que la política las elegiría. */
  queue: { id: string, priority: number }[]
  resources: Resources
  /** Costo en dólares de todas las ejecuciones que el historial conserva, también las que `runs` no trae. */
  cost: number
  /** Los eventos más recientes, hasta `stateEventLimit`, por `seq` ascendente. */
  events: EventRecord[]
  /** Todas las ejecuciones no terminadas y las terminadas más recientes, hasta `stateRunLimit`, por `seq`. */
  runs: RunSummary[]
  /** Lo que quedó fuera de `runs` y `events`, con el cursor `before` para pedirlo (`finishedRuns`, `eventsBefore`). */
  history: {
    runs: { omitted: number, before: number | null }
    events: { omitted: number, before: number | null }
  }
}

/** Límites de cupos y lecturas de la máquina con que el scheduler decide las admisiones. */
export type Resources = ResourceTargets & {
  maxSlots: number
  effectiveLimit: number
  cpuPercent: number | null
  availableMemoryMiB: number | null
  limitedBy: Resource | null
}

export interface SchedulerOptions {
  /** Intervalo entre mediciones para ajustar los cupos por presión de CPU o RAM. */
  resourceSampleMs?: number
  /** Plazo tras el que se borran las ejecuciones terminadas y sus eventos. Sin él, o con 0, no se borra nada. */
  retentionMs?: number
  /**
   * Avisa que cambió algo de lo que entrega `snapshot()`. Puede llamarse varias veces por un mismo cambio y dentro de
   * una transacción abierta: quien escucha debe leer el estado después, no durante la llamada.
   */
  onChange?: () => void
  /** Recibe los identificadores de las ejecuciones que la retención acaba de borrar, para limpiar lo que tengan fuera. */
  onPurge?: (ids: string[]) => void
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
const alive = "status IN ('queued', 'running', 'waiting', 'cancelling')"
const expirable = "status IN ('queued', 'running', 'waiting') AND deadline IS NOT NULL"
/** Espera antes de volver a preguntarle a Pi por un paso sin confirmar: se duplica en cada fallo seguido. */
const retryBaseMs = 1000
const retryMaxMs = 60_000
/** Ejecuciones terminadas que la retención borra por transacción, para no retener el proceso. */
const purgeBatch = 500
const runColumns = `seq, id, status, priority, manualHold, cancelReason, endedAt, usage, checkpoint + (${active}) AS step,
  kind,
  substr(coalesce(label, submission ->> '$.input.title', submission ->> '$.input.name',
    CASE WHEN json_type(submission, '$.input') = 'text' THEN submission ->> '$.input' END, agent ->> '$.prompt'), 1, 120) AS title,
  coalesce(client, agent ->> '$.provider' || '/' || (agent ->> '$.modelId'),
    submission ->> '$.agent.model.provider' || '/' || (submission ->> '$.agent.model.modelId')) AS model`

/** Filas leídas con `runColumns`: decodifica el consumo y descarta el cursor interno. */
function summaries(rows: Record<string, unknown>[]): RunSummary[] {
  return rows.map(({ endSeq, usage, ...run }) => ({ ...run, usage: usage === null ? null : JSON.parse(String(usage)) })) as RunSummary[]
}

export class Scheduler {
  private policy: SchedulingPolicy = { ...defaultPolicy }
  private db: DatabaseSync
  private statements = new Map<string, StatementSync>()
  private readonly runtime: PiDurableRuntime
  private controllers = new Map<string, AbortController>()
  /**
   * Ejecuciones con cupo al abrir la base cuyo estado en Pi aún se desconoce. Mientras quede alguna no se entrega
   * ningún paso: la primera decisión tras un reinicio se toma con cada cupo ya reconciliado. Una ejecución sale del
   * conjunto cuando Pi resuelve su paso, cuando confirma que sigue en curso o cuando falla la consulta. En los dos
   * últimos casos conserva su estado activo, así que su cupo sigue contado.
   */
  private recovering = new Set<string>()
  /** Fallos seguidos de Pi por ejecución, para la espera creciente. Se borra al confirmarse un paso. */
  private failures = new Map<string, number>()
  /** Reintentos programados de los pasos que Pi no confirmó. */
  private retries = new Map<string, { retryAt: number, timer: ReturnType<typeof setTimeout>, run: () => void }>()
  private draining = false
  private readonly retentionMs: number
  private readonly changed: () => void
  private readonly purged: (ids: string[]) => void
  private purgeTimer?: ReturnType<typeof setTimeout>
  private timer?: ReturnType<typeof setTimeout>
  private host = new HostCapacity({}, 0)
  private readonly resourceSampleMs: number
  private resourceTimer?: ReturnType<typeof setInterval>
  private waiters = new Map<string, Set<() => void>>()
  private closed = false

  constructor(dbPath: string, initialLimit: number, runtime: PiDurableRuntime, options: SchedulerOptions = {}) {
    integer('initialLimit', initialLimit, 0)
    const { retentionMs = 0, onChange = () => {}, onPurge = () => {} } = options
    if (!Number.isFinite(retentionMs) || retentionMs < 0) throw new RangeError('retentionMs must not be negative')
    this.resourceSampleMs = options.resourceSampleMs ?? 2000
    integer('resourceSampleMs', this.resourceSampleMs, 1, maxTimer)
    this.retentionMs = retentionMs
    this.changed = onChange
    this.purged = onPurge
    this.runtime = runtime
    this.db = new DatabaseSync(dbPath)
    try {
      this.db.exec(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS settings (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1), capacity INTEGER NOT NULL,
          draining INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS scheduling_policy (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1), config TEXT NOT NULL, cursor INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS resource_targets (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1), config TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS runs (
          seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, priority INTEGER NOT NULL, status TEXT NOT NULL,
          checkpoint INTEGER NOT NULL DEFAULT 0, steps INTEGER NOT NULL, queueSeq INTEGER, queuedAt INTEGER,
          preemptions INTEGER NOT NULL DEFAULT 0, deadline INTEGER, waitAfterStep INTEGER, stepMs INTEGER NOT NULL,
          waitMs INTEGER, wakeAt INTEGER, agent TEXT, submission TEXT, requestKey TEXT, result TEXT,
          kind TEXT NOT NULL, client TEXT, label TEXT, lastSeen INTEGER, turnSteps INTEGER DEFAULT 0,
          lastRelease INTEGER, lastWithdraw INTEGER, registration TEXT,
          cacheExpiresAt INTEGER, manualHold INTEGER NOT NULL DEFAULT 0,
          cancelReason TEXT, endedAt INTEGER, endSeq INTEGER, usage TEXT, cost REAL
        );
        CREATE TABLE IF NOT EXISTS events (
          seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, type TEXT NOT NULL, step INTEGER NOT NULL,
          time INTEGER NOT NULL, detail TEXT
        );
      `)
      try {
        this.db.exec('SELECT draining FROM settings LIMIT 0; SELECT kind, lastSeen, endSeq, usage, cost FROM runs LIMIT 0; SELECT detail FROM events LIMIT 0')
      } catch {
        throw new Error('queue.sqlite tiene un esquema anterior y no hay migraciones. Conserva el directorio e inicia el servicio con un DATA_DIR nuevo.')
      }
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS eventsByRun ON events(id, seq);
        CREATE INDEX IF NOT EXISTS ended ON runs(endSeq) WHERE endSeq IS NOT NULL;
        CREATE INDEX IF NOT EXISTS endedAt ON runs(endedAt) WHERE endedAt IS NOT NULL;
        CREATE INDEX IF NOT EXISTS spent ON runs(cost) WHERE cost IS NOT NULL;
        CREATE INDEX IF NOT EXISTS queued ON runs(priority, queueSeq) WHERE status = 'queued';
        CREATE INDEX IF NOT EXISTS byStatus ON runs(status);
        CREATE INDEX IF NOT EXISTS byDeadline ON runs(deadline) WHERE ${expirable};
        CREATE INDEX IF NOT EXISTS timedWait ON runs(wakeAt) WHERE status = 'waiting' AND wakeAt IS NOT NULL;
        CREATE INDEX IF NOT EXISTS leases ON runs(lastSeen) WHERE kind = 'external';
        CREATE UNIQUE INDEX IF NOT EXISTS runKey ON runs(kind, requestKey) WHERE requestKey IS NOT NULL;
      `)
      this.sql('INSERT OR IGNORE INTO settings (singleton, capacity) VALUES (1, ?)').run(initialLimit)
      this.draining = !!this.sql('SELECT draining FROM settings').get()!.draining
      const stored = this.sql('SELECT config FROM scheduling_policy WHERE singleton = 1').get()
      if (stored) this.policy = parsePolicy(JSON.parse(String(stored.config)))
      else this.sql('INSERT INTO scheduling_policy (singleton, config, cursor) VALUES (1, ?, 0)').run(JSON.stringify(this.policy))
      const targets = this.sql('SELECT config FROM resource_targets WHERE singleton = 1').get()
      if (targets) this.monitorResources(JSON.parse(String(targets.config)))
      this.sql(`UPDATE runs SET lastSeen = ? WHERE kind = 'external' AND ${active}`).run(Date.now())
      const interrupted = this.sql(`SELECT * FROM runs WHERE kind != 'external' AND ${active} ORDER BY rowid`).all().map(storedRun)
      for (const run of interrupted) this.recovering.add(run.id)
      for (const run of interrupted) {
        const turn = { ...run, turnSteps: 1 }
        this.launch(turn, true)
        void this.confirmInProgress(turn)
      }
      this.dispatch()
      if (this.retentionMs) this.purgeTimer = setTimeout(() => this.purge(), 1000)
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
        this.sql(`INSERT INTO runs(kind, id, priority, status, queueSeq, queuedAt, steps, deadline, waitAfterStep, stepMs, waitMs, agent, label)
          VALUES ('batch', ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, priority, seq, now, steps, deadline, waitAfterStep ?? null, stepMs, waitMs ?? null, agent ? JSON.stringify(agent) : null, options.nameForRun?.(Number(seq)) ?? null)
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
        if (cmd.turn === undefined) this.end(run, 'cancelled', 'manual')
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
          this.end(run, 'cancelled', 'lease')
          continue
        }
        const turn = run.checkpoint + 1
        this.event(run.id, run.status === 'queued' ? 'request_expired' : 'lease_expired', turn)
        if (run.status === 'cancelling') this.end(run, 'cancelled', 'lease')
        else this.sql("UPDATE runs SET status='waiting', checkpoint=?, lastSeen=? WHERE id=?").run(turn, now, run.id)
      }
    })
  }

  getRun(id: string): RunRecord | undefined {
    const row = this.sql('SELECT status, priority, result, usage FROM runs WHERE id = ? AND submission IS NOT NULL').get(id)
    if (!row) return undefined
    const status = runStatus(row.status)
    const common = { id, priority: Number(row.priority), ...(row.usage === null ? {} : { usage: JSON.parse(String(row.usage)) as RunUsage }) }
    if (status === 'finished') return { ...common, status, output: JSON.parse(String(row.result)).output }
    if (status === 'failed') return { ...common, status, error: JSON.parse(String(row.result)).error }
    return { ...common, status }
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
      const cause = this.host.limitedBy
      const queued = !!this.sql("SELECT 1 FROM runs WHERE status = 'queued' AND manualHold = 0 LIMIT 1").get()
      this.host.sample(limit, occupied, queued)
      const after = this.host.effectiveLimit(limit)
      if (after > before) this.dispatch()
      else if (after !== before || this.host.limitedBy !== cause) this.changed()
    }, this.resourceSampleMs)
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
        this.end(run, 'cancelled', 'deadline')
        return false
      }
      this.markAwake(run)
      return true
    })
    this.dispatch()
    return woke
  }

  /**
   * Cancela una ejecución a pedido de una persona. En cola, en espera o pausada termina de inmediato. En curso, se
   * pide cortar el paso activo y el cupo se libera cuando cesa la actividad, igual que al vencer un plazo. Devuelve el
   * estado en que queda (`cancelling` o `cancelled`), el estado final si ya había terminado, o `undefined` si no existe.
   */
  cancel(id: string): RunStatus | undefined {
    const result = this.transaction(() => {
      const row = this.sql('SELECT * FROM runs WHERE id = ?').get(id)
      if (!row) return undefined
      const run = storedRun(row)
      if (!['queued', 'running', 'waiting'].includes(run.status)) return { status: run.status, changed: false }
      return { status: this.stop(run, 'manual') ? 'cancelling' as const : 'cancelled' as const, changed: true }
    })
    // Repetir la cancelación de un paso que Pi aún no confirma adelanta su reintento.
    if (result?.status === 'cancelling') this.abortStep(id)
    if (result?.changed) this.dispatch()
    return result?.status
  }

  /**
   * Cambia la prioridad de una ejecución no terminada y deja el evento `priority_changed`. En cola compite desde ya
   * con la prioridad nueva. En curso termina su paso, y en su siguiente punto seguro la preempción se evalúa con ella.
   * Devuelve `'ended'` si ya terminó y `undefined` si no existe.
   */
  setPriority(id: string, priority: number): { previous: number, priority: number } | 'ended' | undefined {
    integer('priority', priority, 0, 100)
    const result = this.transaction(() => {
      const row = this.sql(`SELECT priority, checkpoint, (${alive}) AS alive FROM runs WHERE id = ?`).get(id)
      if (!row) return undefined
      if (!row.alive) return 'ended' as const
      const previous = Number(row.priority)
      if (previous !== priority) {
        this.sql('UPDATE runs SET priority = ? WHERE id = ?').run(priority, id)
        this.event(id, 'priority_changed', Number(row.checkpoint), { from: previous, to: priority })
      }
      return { previous, priority }
    })
    if (typeof result === 'object' && result.previous !== priority) this.dispatch()
    return result
  }

  /**
   * Activa o quita el drenado. Mientras drena no se entrega ningún paso: las ejecuciones en curso terminan el suyo y
   * quedan en cola, en su punto seguro. El límite de cupos no cambia. Persiste tras un reinicio.
   */
  setDrain(on: boolean): void {
    this.sql('UPDATE settings SET draining = ?').run(Number(on))
    this.draining = on
    this.dispatch()
  }

  /** `true` si ya hay un lote con esa instrucción, terminado o no. */
  hasBatch(prompt: string): boolean {
    return !!this.sql("SELECT 1 FROM runs WHERE agent ->> '$.prompt' = ? LIMIT 1").get(prompt)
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

  /** Límites y lecturas de la máquina. No recorre ejecuciones ni eventos: sirve para refrescarlos seguido. */
  resources(): Resources {
    const { limit } = this.capacity()
    const effectiveLimit = this.host.effectiveLimit(limit)
    return { ...this.host.targets, maxSlots: limit, effectiveLimit, cpuPercent: this.host.cpuPercent,
      availableMemoryMiB: this.host.availableMemoryMiB, limitedBy: effectiveLimit < limit ? this.host.limitedBy : null }
  }

  snapshot(): Snapshot {
    const { limit, occupied } = this.capacity()
    const resources = this.resources()
    const order = this.queueOrder(Date.now())
    const finished = this.sql(`SELECT ${runColumns}, endSeq FROM runs WHERE endSeq IS NOT NULL ORDER BY endSeq DESC LIMIT ?`)
      .all(stateRunLimit)
    const runs = summaries([...this.sql(`SELECT ${runColumns} FROM runs WHERE ${alive}`).all(), ...finished])
      .sort((a, b) => a.seq - b.seq)
    const events = this.eventRows(this.sql('SELECT seq, id, type, step, time, detail FROM events ORDER BY seq DESC LIMIT ?')
      .all(stateEventLimit))
    const omittedRuns = Number(this.sql('SELECT count(*) AS n FROM runs WHERE endSeq IS NOT NULL').get()!.n) - finished.length
    const omittedEvents = Number(this.sql('SELECT count(*) AS n FROM events').get()!.n) - events.length
    return {
      policy: this.getPolicy(), limit, occupied, available: Math.max(0, resources.effectiveLimit - occupied),
      draining: this.draining, safeToRestart: this.draining && occupied === 0,
      unconfirmed: [...this.retries].map(([id, { retryAt }]) => ({ id, attempts: this.failures.get(id) ?? 1, retryAt })),
      queue: this.sql(`SELECT id, priority FROM runs WHERE status = 'queued' AND manualHold = 0 ORDER BY ${order.sql}`)
        .all(...order.params) as unknown as Snapshot['queue'],
      resources,
      // `cost` repite el de `usage` en una columna propia: el índice `spent` suma sin recorrer la tabla.
      cost: Number(this.sql('SELECT coalesce(sum(cost), 0) AS cost FROM runs WHERE cost IS NOT NULL').get()!.cost),
      events, runs,
      history: {
        runs: { omitted: omittedRuns, before: omittedRuns ? Number(finished.at(-1)!.endSeq) : null },
        events: { omitted: omittedEvents, before: omittedEvents ? events[0].seq : null },
      },
    }
  }

  /**
   * Página de ejecuciones terminadas, de la más reciente a la más antigua. `before` es el cursor de una página
   * anterior o de `snapshot().history.runs`. `next` continúa hacia las más antiguas; `null` si no quedan.
   */
  finishedRuns(page: { before?: number, limit: number }): { runs: RunSummary[], next: number | null } {
    integer('limit', page.limit, 1)
    const rows = this.sql(`SELECT ${runColumns}, endSeq FROM runs WHERE endSeq < ? ORDER BY endSeq DESC LIMIT ?`)
      .all(page.before ?? Number.MAX_SAFE_INTEGER, page.limit + 1)
    const shown = rows.slice(0, page.limit)
    return {
      runs: summaries(shown),
      next: rows.length > page.limit ? Number(shown.at(-1)!.endSeq) : null,
    }
  }

  /**
   * Página con los `limit` eventos inmediatamente anteriores a `before`, por `seq` ascendente. Con `run`, solo los de
   * esa ejecución. `next` continúa hacia los más antiguos; `null` si no quedan.
   */
  eventsBefore(page: { before?: number, limit: number, run?: string }): { events: EventRecord[], next: number | null } {
    integer('limit', page.limit, 1)
    const before = page.before ?? Number.MAX_SAFE_INTEGER
    const columns = 'SELECT seq, id, type, step, time, detail FROM events'
    const rows = page.run === undefined
      ? this.sql(`${columns} WHERE seq < ? ORDER BY seq DESC LIMIT ?`).all(before, page.limit + 1)
      : this.sql(`${columns} WHERE id = ? AND seq < ? ORDER BY seq DESC LIMIT ?`).all(page.run, before, page.limit + 1)
    const events = this.eventRows(rows.slice(0, page.limit))
    return { events, next: rows.length > page.limit ? events[0].seq : null }
  }

  /** Filas de eventos leídas de la más reciente a la más antigua: las devuelve por `seq` ascendente. */
  private eventRows(rows: Record<string, unknown>[]): EventRecord[] {
    return rows.reverse().map(row => ({ ...row, detail: row.detail === null ? null : JSON.parse(String(row.detail)) })) as EventRecord[]
  }

  close(options: {abortActive?: boolean} = {}): void {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.timer)
    clearTimeout(this.purgeTimer)
    clearInterval(this.resourceTimer)
    for (const { timer } of this.retries.values()) clearTimeout(timer)
    this.retries.clear()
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

  private event(id: string, type: EventType, step: number, detail?: EventDetail) {
    this.changed()
    const waiting = this.waiters.get(id)
    if (waiting) queueMicrotask(() => { for (const finish of waiting) finish() })
    return this.sql('INSERT INTO events(id, type, step, time, detail) VALUES (?, ?, ?, ?, ?)')
      .run(id, type, step, Date.now(), detail ? JSON.stringify(detail) : null).lastInsertRowid
  }

  private capacity() {
    return this.sql(`SELECT capacity AS "limit", (SELECT count(*) FROM runs WHERE ${active}) AS occupied FROM settings`)
      .get() as { limit: number, occupied: number }
  }

  private expired(run: StoredRun) {
    return run.deadline !== null && run.deadline <= Date.now()
  }

  /** Devuelve la ejecución a la cola: al final, o a su lugar anterior si `keepPlace`. */
  private enqueue(run: StoredRun, type: QueueEvent, keepPlace = false, detail?: EventDetail) {
    const seq = this.event(run.id, type, run.checkpoint, detail)
    this.sql(`UPDATE runs SET status = 'queued', queuedAt = ?,
      queueSeq = CASE WHEN ? THEN coalesce(queueSeq, ?) ELSE ? END WHERE id = ?`)
      .run(Date.now(), Number(keepPlace), seq, seq, run.id)
  }

  private markAwake(run: StoredRun) {
    this.enqueue(run, 'wake')
    if (run.work.kind === 'batch' && run.checkpoint === run.work.steps) this.end(run, 'finished')
  }

  /**
   * Cede el cupo en un punto seguro. Una rotación siempre va al final; el resto sigue `policy.resume`. Al drenar nadie
   * la desplazó, así que conserva su lugar para retomar primero.
   */
  private release(run: StoredRun, displaced?: Displaced) {
    if (displaced === 'preempt') this.sql('UPDATE runs SET preemptions = preemptions + 1 WHERE id = ?').run(run.id)
    if (this.draining) this.enqueue(run, 'yield', true, { reason: 'drain' })
    else this.enqueue(run, 'yield', displaced !== 'rotate' && this.policy.resume === 'original')
  }

  /** Termina la ejecución. `reason` acompaña a `cancelled`; si ya se había pedido cancelar, rige el primer motivo. */
  private end(run: StoredRun, status: 'cancelled' | 'finished' | 'failed', reason?: CancelReason) {
    const cause = status === 'cancelled'
      ? (this.sql('SELECT cancelReason FROM runs WHERE id = ?').get(run.id)!.cancelReason ?? reason ?? 'deadline') as CancelReason
      : undefined
    const seq = this.event(run.id, status, run.checkpoint, cause && { reason: cause })
    this.sql('UPDATE runs SET status = ?, manualHold = 0, queueSeq = NULL, endedAt = ?, endSeq = ?, cancelReason = ? WHERE id = ?')
      .run(status, Date.now(), seq, cause ?? null, run.id)
    this.failures.delete(run.id)
    // Una sesión externa no tiene conversación en Pi Durable que cancelar.
    if (status === 'cancelled' && run.work.kind !== 'external') queueMicrotask(() => {
      if (!this.closed) void this.runtime.cancelParked(run.id).catch(error => console.error('Cancelación durable', run.id, error))
    })
  }

  /**
   * Cancela `run` por un plazo vencido o a pedido de una persona, dentro de una transacción. Sin paso activo termina
   * ya. Con un paso activo queda en `cancelling` y conserva el cupo hasta que cese la actividad: devuelve `true` y
   * quien llama debe cortar el paso con `abortStep` al confirmar la transacción.
   */
  private stop(run: StoredRun, reason: CancelReason): boolean {
    if (run.status !== 'running') {
      this.end(run, 'cancelled', reason)
      return false
    }
    this.sql("UPDATE runs SET status = 'cancelling', cancelReason = ? WHERE id = ?").run(reason, run.id)
    this.event(run.id, 'cancel_requested', run.checkpoint + 1, { reason })
    return true
  }

  /** Corta el paso activo. Si Pi no lo había confirmado, adelanta el reintento pendiente. */
  private abortStep(id: string) {
    this.controllers.get(id)?.abort()
    const retry = this.retries.get(id)
    if (!retry) return
    clearTimeout(retry.timer)
    retry.run()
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
    if (this.draining) return undefined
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
    // Toda modificación termina aquí o deja un evento: son los dos puntos desde los que se avisa el cambio.
    this.changed()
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
    const activeSteps = this.transaction(() => due.filter(run => this.stop(run, 'deadline')))
    for (const run of activeSteps) this.abortStep(run.id)
  }

  /** Borra las ejecuciones terminadas hace más de `retentionMs`, con sus eventos, y programa la siguiente pasada. */
  private purge() {
    if (this.closed) return
    const cutoff = Date.now() - this.retentionMs
    const ids = this.transaction(() => {
      const old = this.sql('SELECT id FROM runs WHERE endedAt IS NOT NULL AND endedAt <= ? ORDER BY endedAt LIMIT ?').all(cutoff, purgeBatch)
        .map(row => String(row.id))
      for (const id of old) {
        this.sql('DELETE FROM events WHERE id = ?').run(id)
        this.sql('DELETE FROM runs WHERE id = ?').run(id)
      }
      return old
    })
    const purged = ids.length
    if (purged) {
      this.changed()
      this.purged(ids)
    }
    // Con un lote completo quedan más por borrar: sigue enseguida, cediendo el proceso entre lotes.
    const wait = purged === purgeBatch ? 20 : Math.min(3_600_000, Math.max(1000, this.retentionMs / 10))
    this.purgeTimer = setTimeout(() => this.purge(), wait)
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

  /**
   * Lanza el paso de `run`. Con `recovery` no autoriza nada: le pregunta a Pi qué pasó con un paso ya autorizado. Si
   * Pi falla, la ejecución conserva su estado activo, y con él su cupo, hasta que Pi confirme el desenlace.
   */
  private launch(run: ActiveTurn, recovery: boolean, controller = new AbortController()) {
    // El turno de una sesión externa corre en su cliente: aquí no hay nada que lanzar.
    if (run.work.kind === 'external') return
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
        this.retryLater(run, recovery, controller, error)
        return
      }
      if (this.closed) return
      this.controllers.delete(run.id)
      // `retry` solo prueba que el paso no empezó: la espera creciente sigue hasta que un paso se confirme.
      if (outcome.state !== 'retry') this.failures.delete(run.id)
      this.recovering.delete(run.id)
      this.settle(run, outcome, recovery, controller.signal.aborted)
    })
  }

  /**
   * Pi no confirmó el paso: lo reconcilia más tarde, con una espera que se duplica en cada fallo seguido. El reintento
   * es siempre una recuperación, porque el permiso pudo haberse entregado antes del error. La ejecución deja de retener
   * las admisiones de las demás, pero sigue contando como ocupada.
   */
  private retryLater(run: ActiveTurn, recovery: boolean, controller: AbortController, error: unknown) {
    const attempt = (this.failures.get(run.id) ?? 0) + 1
    const retryInMs = Math.min(retryMaxMs, retryBaseMs * 2 ** (attempt - 1))
    this.failures.set(run.id, attempt)
    this.event(run.id, recovery ? 'recovery_error' : 'runtime_error', run.checkpoint + 1,
      { attempt, retryInMs, error: String(error instanceof Error ? error.message : error).slice(0, 300) })
    const retry = () => {
      this.retries.delete(run.id)
      // `unconfirmed` cambió, aunque Pi responda que el paso sigue en curso y no deje ningún evento.
      this.changed()
      this.launch(run, true, controller)
    }
    this.retries.set(run.id, { retryAt: Date.now() + retryInMs, timer: setTimeout(retry, retryInMs), run: retry })
    if (this.recovering.delete(run.id)) this.dispatch()
  }

  /**
   * Tras un reinicio, un paso que Pi confirma en curso ya está reconciliado: su cupo es real y está contado. Esperar a
   * que termine, que puede tardar minutos, retendría sin motivo las admisiones de las demás.
   */
  private async confirmInProgress(run: ActiveTurn) {
    const state = await this.runtime.adapter.state(run.id).catch(() => undefined)
    if (this.closed || !state || state.step <= run.checkpoint || !SLOT_PHASES.has(state.phase)) return
    if (this.recovering.delete(run.id)) this.dispatch()
  }

  private settle(run: ActiveTurn, outcome: Outcome, recovery: boolean, cancelled: boolean) {
    const again = this.transaction(() => {
      // La prioridad y la pausa pudieron cambiar durante el paso.
      const current = this.sql('SELECT priority, manualHold FROM runs WHERE id = ?').get(run.id)!
      run.priority = Number(current.priority)
      if (outcome.usage) {
        this.sql('UPDATE runs SET usage = ?, cost = ? WHERE id = ?').run(JSON.stringify(outcome.usage), outcome.usage.cost, run.id)
      }
      const checkpointReached = outcome.state !== 'retry' && outcome.state !== 'limited' && (outcome.state !== 'failed' || run.work.kind === 'external')
      if (checkpointReached) {
        run.checkpoint++
        if (run.work.kind === 'external') this.sql('UPDATE runs SET lastRelease=? WHERE id=?').run(run.checkpoint, run.id)
        const expiry = outcome.state === 'ready' || outcome.state === 'waiting' ? outcome.cacheExpiresAt : undefined
        run.cacheExpiresAt = typeof expiry === 'number' && Number.isSafeInteger(expiry) ? expiry : null
        this.sql('UPDATE runs SET checkpoint = ?, cacheExpiresAt = ? WHERE id = ?').run(run.checkpoint, run.cacheExpiresAt, run.id)
      }
      if (this.expired(run) || cancelled) {
        this.end(run, 'cancelled', 'deadline')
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
          // Tras reconciliar un paso tampoco se autoriza el siguiente: la ejecución vuelve a la cola y decide la política.
          const held = !!current.manualHold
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
