import type { PiDurableRuntime } from './durable.ts'
import { HostCapacity, type Resource, type ResourceTargets } from './resources.ts'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { parseSubmission, SubmissionConflict, type RunRecord, type Submission, type Outcome } from './runs.ts'
import { bandRanges, defaultPolicy, parsePolicy, upgradePolicy, type SchedulingPolicy } from './policy.ts'
import { DatabaseSync, type StatementSync } from 'node:sqlite'

/** Agente real (requisito 8): modelo de pi-ai e instrucción inicial. Sin él, corre el simulado. */
export type Agent = {
  provider: string
  modelId: string
  instructions?: string
  tools?: string[]
  prompt: string
}

export interface BatchOptions {
  quantity: number
  /** 0 es la más urgente y 100 la menos. */
  priority: number
  steps: number
  deadlineMs?: number
  waitAfterStep?: number
  waitMs?: number
  stepMs?: number
  agent?: Agent
}

export interface StepContext {
  id: string
  priority: number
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
  events: { seq: number, id: string, type: string, step: number, time: number }[]
  runs: { id: string, status: string, priority: number, step: number, kind: 'batch' | 'application',
    model: string | null, title: string | null, manualHold: number }[]
}

interface Run {
  id: string
  priority: number
  status: string
  checkpoint: number
  steps: number
  /** Lugar en la cola. Se conserva mientras la ejecución corre, para devolverla a su lugar original. */
  queueSeq: number | null
  queuedAt: number | null
  preemptions: number
  deadline: number | null
  waitAfterStep: number | null
  stepMs: number
  waitMs: number | null
  agent: string | null
  /** Solicitud de una ejecución de aplicación; `null` en los lotes de prueba. */
  submission: string | null
  cacheExpiresAt: number | null
  /** Pausa manual: 1 mientras la ejecución no debe recibir cupos. */
  manualHold: number
  /** Pasos seguidos desde la última admisión. Solo en memoria. */
  turnSteps: number
}

/** Por qué la ejecución con cupo lo pierde ante otra: la desplazan o le toca rotar. */
type Displaced = 'preempt' | 'rotate'
interface Choice {
  run: Run
  displaced?: Displaced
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
  private closed = false

  constructor(dbPath: string, initialLimit: number, runtime: PiDurableRuntime) {
    integer('initialLimit', initialLimit, 0)
    this.runtime = runtime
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
          id TEXT PRIMARY KEY, priority INTEGER NOT NULL, status TEXT NOT NULL,
          checkpoint INTEGER NOT NULL DEFAULT 0, steps INTEGER NOT NULL, queueSeq INTEGER, queuedAt INTEGER,
          preemptions INTEGER NOT NULL DEFAULT 0, deadline INTEGER, waitAfterStep INTEGER, stepMs INTEGER NOT NULL,
          waitMs INTEGER, wakeAt INTEGER, agent TEXT, submission TEXT, requestKey TEXT, result TEXT,
          cacheExpiresAt INTEGER, manualHold INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS events (
          seq INTEGER PRIMARY KEY, id TEXT NOT NULL, type TEXT NOT NULL, step INTEGER NOT NULL, time INTEGER NOT NULL
        );
      `)
      this.migrateRuns()
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS queued ON runs(priority, queueSeq) WHERE status = 'queued';
        CREATE INDEX IF NOT EXISTS byStatus ON runs(status);
        CREATE INDEX IF NOT EXISTS byDeadline ON runs(deadline) WHERE ${expirable};
        CREATE INDEX IF NOT EXISTS timedWait ON runs(wakeAt) WHERE status = 'waiting' AND wakeAt IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS runKey ON runs(requestKey) WHERE requestKey IS NOT NULL;
      `)
      this.loadPolicy()
      this.sql("INSERT OR IGNORE INTO settings VALUES (1, ?, 'pi-durable')").run(initialLimit)
      const { adapter } = this.sql('SELECT adapter FROM settings').get()!
      if (adapter === 'external') {
        const unfinished = this.sql(`SELECT id FROM runs WHERE submission IS NOT NULL AND
          (status IN ('running','waiting','cancelling') OR (status = 'queued' AND checkpoint > 0)) LIMIT 1`).get()
        if (unfinished) throw new Error('Finish existing application runs with the previous version before upgrading')
        this.sql("UPDATE settings SET adapter = 'pi-durable'").run()
      } else if (adapter !== 'pi-durable') {
        throw new Error('This queue was created without Pi Durable')
      }
      const targets = this.sql('SELECT config FROM resource_targets WHERE singleton = 1').get()
      if (targets) this.monitorResources(JSON.parse(String(targets.config)))
      const interrupted = this.sql(`SELECT * FROM runs WHERE ${active} ORDER BY rowid`).all() as unknown as Run[]
      for (const run of interrupted) this.recovering.add(run.id)
      for (const run of interrupted) this.launch(run, true)
      this.dispatch()
    } catch (error) {
      this.close()
      throw error
    }
  }

  /**
   * Lleva las bases anteriores al esquema actual. Antes la prioridad era una clase de texto (`urgent`, `background` o
   * `application`) y el número de las ejecuciones de aplicación vivía en `rank`. Ahora toda ejecución tiene un número.
   */
  private migrateRuns() {
    const columns = () => this.db.prepare('PRAGMA table_info(runs)').all()
    if (columns().some(column => column.name === 'priority' && column.type === 'TEXT')) {
      this.transaction(() => {
        const names = columns().map(column => column.name)
        for (const [name, type] of [['waitMs', 'INTEGER'], ['wakeAt', 'INTEGER'], ['agent', 'TEXT'], ['submission', 'TEXT'],
          ['rank', 'INTEGER'], ['requestKey', 'TEXT'], ['result', 'TEXT'], ['cacheExpiresAt', 'INTEGER']]) {
          if (!names.includes(name)) this.db.exec(`ALTER TABLE runs ADD COLUMN ${name} ${type}`)
        }
        this.db.exec(`
          DROP INDEX IF EXISTS ready;
          DROP INDEX IF EXISTS byRank;
          DROP INDEX IF EXISTS byAscendingRank;
          UPDATE runs SET rank = CASE priority WHEN 'urgent' THEN 0 WHEN 'background' THEN 100 ELSE 50 END WHERE rank IS NULL;
          ALTER TABLE runs DROP COLUMN priority;
          ALTER TABLE runs RENAME COLUMN rank TO priority;
        `)
      })
    }
    const names = columns().map(column => column.name)
    if (!names.includes('queuedAt')) this.db.exec('ALTER TABLE runs ADD COLUMN queuedAt INTEGER')
    if (!names.includes('preemptions')) this.db.exec('ALTER TABLE runs ADD COLUMN preemptions INTEGER NOT NULL DEFAULT 0')
    if (!names.includes('manualHold')) this.db.exec('ALTER TABLE runs ADD COLUMN manualHold INTEGER NOT NULL DEFAULT 0')
  }

  private loadPolicy() {
    const stored = this.sql('SELECT config FROM scheduling_policy').get()
    if (!stored) {
      this.sql('INSERT INTO scheduling_policy VALUES (1, ?, 0)').run(JSON.stringify(this.policy))
      return
    }
    let saved: unknown
    try { saved = JSON.parse(String(stored.config)) } catch { /* `upgradePolicy` restablece la política por defecto. */ }
    this.policy = upgradePolicy(saved)
    if (!isDeepStrictEqual(saved, this.policy)) {
      this.sql('UPDATE scheduling_policy SET config = ?, cursor = 0').run(JSON.stringify(this.policy))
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
        this.sql(`INSERT INTO runs(id, priority, status, queueSeq, queuedAt, steps, deadline, waitAfterStep, stepMs, waitMs, agent)
          VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, priority, seq, now, steps, deadline, waitAfterStep ?? null, stepMs, waitMs ?? null, agent ? JSON.stringify(agent) : null)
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
      this.runtime.validateAgent(body)
      const seq = this.event(id, 'queued', 0)
      this.sql(`INSERT INTO runs(id, status, priority, submission, queueSeq, queuedAt, steps, stepMs, deadline, requestKey)
        VALUES (?, 'queued', ?, ?, ?, ?, 0, 0, ?, ?)`).run(id, body.priority, JSON.stringify(body),
          seq, Date.now(), body.deadlineAt ? Date.parse(body.deadlineAt) : null, key ?? null)
      return id
    })
    this.dispatch()
    return id
  }

  getRun(id: string): RunRecord | undefined {
    const row = this.sql('SELECT status, priority, result FROM runs WHERE id = ? AND submission IS NOT NULL').get(id)
    if (!row) return undefined
    return { id, status: row.status, priority: row.priority, ...(row.result ? JSON.parse(String(row.result)) : {}) } as RunRecord
  }

  setLimit(n: number): void {
    integer('limit', n, 0)
    this.sql('UPDATE settings SET capacity = ?').run(n)
    this.dispatch()
  }

  setResourceTargets(config: ResourceTargets & { maxSlots?: number }): void {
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
    return this.sql("SELECT status FROM runs WHERE id = ?").get(id)?.status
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
        CASE WHEN submission IS NULL THEN 'batch' ELSE 'application' END AS kind,
        substr(coalesce(submission ->> '$.input.title', submission ->> '$.input.name',
          CASE WHEN json_type(submission, '$.input') = 'text' THEN submission ->> '$.input' END, agent ->> '$.prompt'), 1, 120) AS title,
        coalesce(agent ->> '$.provider' || '/' || (agent ->> '$.modelId'),
          submission ->> '$.agent.model.provider' || '/' || (submission ->> '$.agent.model.modelId')) AS model FROM runs ORDER BY rowid`).all() as unknown as Snapshot['runs'],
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

  /** Devuelve la ejecución a la cola: al final, o a su lugar anterior si `keepPlace`. */
  private enqueue(run: Run, type: string, keepPlace = false) {
    const seq = this.event(run.id, type, run.checkpoint)
    this.sql(`UPDATE runs SET status = 'queued', queuedAt = ?,
      queueSeq = CASE WHEN ? THEN coalesce(queueSeq, ?) ELSE ? END WHERE id = ?`)
      .run(Date.now(), Number(keepPlace), seq, seq, run.id)
  }

  private markAwake(run: Run) {
    this.enqueue(run, 'wake')
    if (run.submission === null && run.checkpoint === run.steps) this.end(run, 'finished')
  }

  /** Cede el cupo en un punto seguro. Una rotación siempre va al final; el resto sigue `policy.resume`. */
  private release(run: Run, displaced?: Displaced) {
    if (displaced === 'preempt') this.sql('UPDATE runs SET preemptions = preemptions + 1 WHERE id = ?').run(run.id)
    this.enqueue(run, 'yield', displaced !== 'rotate' && this.policy.resume === 'original')
  }

  private end(run: Run, status: 'cancelled' | 'finished' | 'failed') {
    this.sql('UPDATE runs SET status = ?, manualHold = 0, queueSeq = NULL WHERE id = ?').run(status, run.id)
    this.event(run.id, status, run.checkpoint)
    if (status === 'cancelled') queueMicrotask(() => {
      if (!this.closed) void this.runtime.cancelParked(run.id).catch(error => console.error('Cancelación durable', run.id, error))
    })
  }

  // ─── Política ──────────────────────────────────────────────────────────────

  /**
   * Clave con la que una ejecución en cola puede desplazar a la que tiene el cupo, de mayor a menor peso: prioridad y
   * criterios de `policy.order`. Quedan fuera el orden de llegada y el envejecimiento, que ordenan la cola pero nunca
   * desplazan a nadie.
   */
  private rankKey(run: Run, now: number): number[] {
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
  private head(lo: number, hi: number, now: number, aged = true): Run | undefined {
    if (lo > hi) return undefined
    const order = this.queueOrder(now, aged)
    return this.sql(`SELECT * FROM runs WHERE status = 'queued' AND manualHold = 0 AND priority BETWEEN ? AND ?
      AND (deadline IS NULL OR deadline > ?)
      ORDER BY ${order.sql} LIMIT 1`).get(lo, hi, now, ...order.params) as unknown as Run | undefined
  }

  /**
   * Prioridad máxima que puede recibir un cupo ahora. Cada reserva deja `slots` cupos a las prioridades de
   * `maxPriority` o menores: el resto de las ejecuciones activas no puede ocupar más que los cupos restantes.
   */
  private reservedCeiling(effectiveLimit: number, current?: Run) {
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
  private moreUrgentActive(run: Run) {
    // Con la prioridad ignorada, o ante un empate, decide el identificador para que el resultado sea estable.
    const priority = this.policy.priority === 'ignore' ? 0 : run.priority
    const column = this.policy.priority === 'ignore' ? '0' : 'priority'
    return Number(this.sql(`SELECT count(*) AS n FROM runs WHERE ${active} AND id != ?
      AND (${column} < ? OR (${column} = ? AND id < ?))`).get(run.id, priority, priority, run.id)!.n)
  }

  /** `true` si otra ejecución ya no puede desplazar a `run`: no hay preempción o agotó su tope. */
  private holds(run: Run) {
    return !this.policy.preempt || (this.policy.maxPreemptions > 0 && run.preemptions >= this.policy.maxPreemptions)
  }

  /** Decide entre la ejecución que llega a un punto seguro y su rival más fuerte en la cola del mismo tramo. */
  private contest(self: Run, rival: Run | undefined, now: number): Choice {
    if (!rival || !this.policy.preempt) return { run: self }
    const order = compare(this.rankKey(rival, now), this.rankKey(self, now))
    if (order < 0 && !this.holds(self)) return { run: rival, displaced: 'preempt' }
    if (order === 0 && this.policy.quantum && self.turnSteps >= this.policy.quantum) return { run: rival, displaced: 'rotate' }
    return { run: self }
  }

  /**
   * Elige quién recibe el siguiente cupo. Con `current`, evalúa el punto seguro de esa ejecución como si su cupo
   * estuviera libre: el resultado es ella misma si continúa, u otra (o nada) si debe ceder.
   */
  private choose(current?: Run): Choice | undefined {
    const { limit, occupied } = this.capacity()
    const effectiveLimit = this.host.effectiveLimit(limit)
    const ceiling = this.reservedCeiling(effectiveLimit, current)
    const self = current && current.priority <= ceiling ? current : undefined
    if (occupied - Number(!!current) >= effectiveLimit) {
      // Sobran ejecuciones activas: no entra nadie de la cola y conservan su cupo las más urgentes.
      return self && this.moreUrgentActive(self) < effectiveLimit ? { run: self } : undefined
    }
    const now = Date.now()
    const bands = this.policy.priority === 'weighted' ? bandRanges(this.policy.bands) : [{ lo: 0, hi: 100, turns: 1 }]
    const own = self ? bands.findIndex(band => self.priority <= band.hi) : -1
    const picks = bands.map((band, i): Choice | undefined => {
      const hi = Math.min(band.hi, ceiling)
      // Quien ya corre solo cede ante su rival por prioridad real: el envejecimiento no desplaza a nadie.
      if (self && i === own) return this.contest(self, this.head(band.lo, hi, now, false), now)
      const head = this.head(band.lo, hi, now)
      return head && { run: head }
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
    return self && index !== own ? { run: pick.run, displaced: 'preempt', cursor } : { ...pick, cursor }
  }

  private start(run: Run, fromQueue: boolean, cursor?: number) {
    if (cursor !== undefined) this.sql('UPDATE scheduling_policy SET cursor = ?').run(cursor)
    run.turnSteps = fromQueue ? 1 : run.turnSteps + 1
    this.sql("UPDATE runs SET status = 'running' WHERE id = ?").run(run.id)
    if (fromQueue && run.checkpoint > 0) this.event(run.id, 'resume', run.checkpoint + 1)
    this.event(run.id, 'step_start', run.checkpoint + 1)
  }

  // ─── Ciclo de vida ─────────────────────────────────────────────────────────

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
          this.start(next.run, true, next.cursor)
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
        } else if (run.submission !== null) {
          const grant = { ...JSON.parse(run.submission), id: run.id, step, signal: controller.signal }
          outcome = await this.runtime.advance(grant, recovery)
        } else {
          const context = { id: run.id, priority: run.priority, step, steps: run.steps, stepMs: run.stepMs,
            waitAfterStep: run.waitAfterStep, waitMs: run.waitMs, deadline: run.deadline, agent: run.agent ? JSON.parse(run.agent) as Agent : null, signal: controller.signal }
          const result = await (recovery ? this.runtime.recoverStep(context) : this.runtime.runStep(context))
          if (result === 'retry' || result === 'limited') outcome = result
          else if (result === 'failed') outcome = { state: 'failed', error: 'Simulator step failed' }
          else if (result === 'waiting') outcome = { state: 'waiting' }
          else outcome = result === 'finished' || step === run.steps ? { state: 'completed', output: null } : { state: 'ready' }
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
        this.enqueue(run, 'retry', true)
        return false
      }
      if (outcome === 'limited') {
        // The provider asked to wait: release the slot without counting the step; the runtime wakes the run later.
        this.sql("UPDATE runs SET status = 'waiting', wakeAt = NULL WHERE id = ?").run(run.id)
        this.event(run.id, 'limit', run.checkpoint + 1)
        return false
      }
      if (outcome.state === 'completed' || outcome.state === 'failed') {
        if (run.submission !== null) {
          const data = outcome.state === 'completed' ? { output: outcome.output } : { error: outcome.error }
          this.sql('UPDATE runs SET result = ? WHERE id = ?').run(JSON.stringify(data), run.id)
        }
        this.end(run, outcome.state === 'completed' ? 'finished' : 'failed')
        return false
      }
      if (outcome.state === 'waiting') {
        this.sql("UPDATE runs SET status = 'waiting', wakeAt = NULL WHERE id = ?").run(run.id)
        this.event(run.id, 'wait', run.checkpoint)
      } else {
        // Una pausa manual cede el cupo en el punto seguro sin consultar la política ni contar como desplazamiento.
        const held = !!this.sql('SELECT manualHold FROM runs WHERE id = ?').get(run.id)?.manualHold
        const next = recovery || held ? undefined : this.choose(run)
        if (next?.run === run) {
          this.start(run, false, next.cursor)
          return true
        }
        if (held) this.enqueue(run, 'paused_at_checkpoint')
        else this.release(run, next?.displaced)
      }
      return false
    })
    if (again) this.launch(run, false)
    this.dispatch()
  }
}
