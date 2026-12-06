// Cálculos para la página de estadísticas del scheduler.
// Las constantes vienen de validacion/: la simulación (sim.py) y el benchmark de Pi Durable (pi-durable/).
import type { Snapshot } from './scheduler.ts'

/** Las dos clases que compara el informe: los lotes de prioridad 0 («urgente») y 100 («de fondo»). */
type Priority = 'urgent' | 'background'

// ─── Precios de tokens ───────────────────────────────────────────────────────

export interface Pricing {
  inputPerMTok: number
  outputPerMTok: number
  /** Lectura de caché como fracción del precio de entrada. */
  cacheRead: number
  /** Escritura de caché con el TTL del modelo, como fracción del precio de entrada. */
  cacheWrite: number
  cacheTtlMs: number
}

/** USD por millón de tokens. Astra usa Standard, contexto corto y escritura de 30 min. */
export const PRICING: Record<'opus-5.5' | 'sonnet-5.5' | 'gpt-6.2-astra', Pricing> = {
  'gpt-6.2-astra': { inputPerMTok: 8, outputPerMTok: 40, cacheRead: 0.05, cacheWrite: 1.25, cacheTtlMs: 1_800_000 },
  'opus-5.5': { inputPerMTok: 4, outputPerMTok: 20, cacheRead: 0.05, cacheWrite: 1.25, cacheTtlMs: 300_000 },
  'sonnet-5.5': { inputPerMTok: 2, outputPerMTok: 10, cacheRead: 0.05, cacheWrite: 1.25, cacheTtlMs: 300_000 },
}

/** Intervalo histórico de Opus, también usado como referencia para otros TTL. */
const KEEPALIVE_TTL_FRACTION = 0.9
export const KEEPALIVE_EVERY_MS = KEEPALIVE_TTL_FRACTION * PRICING['opus-5.5'].cacheTtlMs

/** Costo en USD de una llamada al modelo: tokens leídos del caché, tokens nuevos (se escriben en caché) y salida. */
export function llmCallCost(p: Pricing, cachedTokens: number, newTokens: number, outputTokens: number) {
  const input = cachedTokens * p.cacheRead + newTokens * p.cacheWrite
  return (input * p.inputPerMTok + outputTokens * p.outputPerMTok) / 1e6
}

/** Sobrecosto en USD cuando una pausa supera el TTL: el contexto se vuelve a escribir en vez de leerse del caché. */
export function cacheLossCost(p: Pricing, contextTokens: number) {
  return (contextTokens * (p.cacheWrite - p.cacheRead) * p.inputPerMTok) / 1e6
}

/** Costo en USD de mantener vivo el caché de un agente pausado durante `pauseMs`. */
export function keepAliveCost(p: Pricing, contextTokens: number, pauseMs: number) {
  const pings = Math.floor(pauseMs / (KEEPALIVE_TTL_FRACTION * p.cacheTtlMs))
  return (pings * contextTokens * p.cacheRead * p.inputPerMTok) / 1e6
}

/** Duración de pausa desde la que el keep-alive cuesta más que dejar vencer el caché. */
export function keepAliveBreakEvenMs(p: Pricing) {
  return ((p.cacheWrite - p.cacheRead) / p.cacheRead) * (KEEPALIVE_TTL_FRACTION * p.cacheTtlMs)
}

/** Conviene mantener el caché solo si la pausa esperada supera el TTL y es menor que el punto de equilibrio. */
export function shouldKeepAlive(p: Pricing, expectedPauseMs: number) {
  return expectedPauseMs > p.cacheTtlMs && expectedPauseMs < keepAliveBreakEvenMs(p)
}

// ─── Dimensionamiento ────────────────────────────────────────────────────────

/** Ajustado con la simulación: espera p95 de una urgente ≈ 4 × duración del paso ÷ cupos. */
export const URGENT_WAIT_FACTOR = 4
/** Más allá de esta fracción de cupos ocupada por urgentes, las urgentes hacen cola entre ellas y la regla deja de valer. */
export const MAX_URGENT_SHARE = 0.5

/** Fracción de los cupos que ocupan las urgentes en promedio. */
export function urgentShare(urgentPerHour: number, urgentDurationMs: number, slots: number) {
  return (urgentPerHour * urgentDurationMs) / (3_600_000 * slots)
}

/**
 * Espera p95 estimada de una urgente con preempción cooperativa, en milisegundos.
 * Devuelve `null` si las urgentes ocupan más de MAX_URGENT_SHARE de los cupos: ahí la espera crece sin límite claro.
 */
export function expectedUrgentWaitP95Ms(stepMs: number, slots: number, urgentPerHour = 0, urgentDurationMs = 0) {
  if (slots < 1) return null
  if (urgentShare(urgentPerHour, urgentDurationMs, slots) > MAX_URGENT_SHARE) return null
  return (URGENT_WAIT_FACTOR * stepMs) / slots
}

/** Con la carga simulada, pasado ~2 cupos por núcleo el fondo deja de crecer y las urgentes esperan tras builds ajenos. */
export function recommendedSlots(cpuCores: number) {
  return Math.max(1, 2 * cpuCores)
}

/** Capacidad de fondo que se pierde, en el peor caso, al reservar cupos solo para urgentes. */
export function reservedCapacityLoss(slots: number, reserved: number) {
  return slots > 0 ? Math.min(reserved, slots) / slots : 0
}

// ─── Pi Durable (benchmark de validacion/pi-durable, versión 1.8.0) ──────────

export const PI_DURABLE = {
  pauseMsP50: 1.0,
  pauseMsP95: 2.1,
  resumeMsP50: 2.2,
  resumeMsP95: 4.1,
  diskKbBase: 4.5,
  diskKbPerRound: 1.8,
  /** Rango medido: ~32 KB en loica y ~120–190 KB aquí. Se usa el peor caso. */
  ramKbPerPausedAgent: 190,
}

/** Milisegundos que suman todas las pausas y retomas (p50). */
export function pauseOverheadMs(preemptions: number) {
  return preemptions * (PI_DURABLE.pauseMsP50 + PI_DURABLE.resumeMsP50)
}

/** KB en disco de un agente pausado según las rondas de historial. */
export function diskPerAgentKb(rounds: number) {
  return PI_DURABLE.diskKbBase + PI_DURABLE.diskKbPerRound * rounds
}

/** Agentes pausados que caben en `ramMb` de memoria. */
export function pausedAgentsPerRam(ramMb: number) {
  return Math.floor((ramMb * 1024) / PI_DURABLE.ramKbPerPausedAgent)
}

// ─── Estadísticas sobre el historial del scheduler ───────────────────────────

/** Percentil con interpolación lineal; `null` si no hay valores. */
export function percentile(values: number[], p: number) {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  const k = (s.length - 1) * p
  const lo = Math.floor(k)
  const hi = Math.ceil(k)
  return s[lo] + (s[hi] - s[lo]) * (k - lo)
}

export interface StatsOptions {
  /** Instante de corte, en milisegundos Unix. Por defecto, Date.now(). */
  now?: number
  /** Inicio de la ventana. Por defecto, el primer evento. */
  since?: number
  pricing?: Pricing
  /** Contexto promedio de un agente, para estimar el sobrecosto por caché vencido. */
  contextTokens?: number
  /** Una ejecución que cedió su cupo y lleva más que esto sin retomar cuenta como varada. */
  strandedAfterMs?: number
}

export interface PriorityStats {
  admitted: number
  finished: number
  finishedPerHour: number
  /** Desde que entra a la cola hasta su primer paso. */
  waitP50Ms: number | null
  waitP95Ms: number | null
  /** Desde que entra a la cola hasta que termina. */
  responseP95Ms: number | null
}

export interface Stats {
  windowMs: number
  limit: number
  occupied: number
  /** Tiempo de pasos ejecutados ÷ (cupos × ventana). Usa el límite actual. */
  utilization: number
  stepP50Ms: number | null
  urgent: PriorityStats
  background: PriorityStats
  preemptions: number
  pauseP50Ms: number | null
  pauseP95Ms: number | null
  /** Pausas de fondo que superaron el TTL del caché. */
  pausesOverCacheTtl: number
  stranded: number
  /** Sobrecosto estimado en USD por caché vencido tras pausas. */
  cacheLossUsd: number
  /** Overhead de Pi Durable estimado para las pausas del periodo. */
  pauseOverheadMs: number
  /** Espera p95 que predice la regla con el paso mediano observado. */
  predictedUrgentWaitP95Ms: number | null
}

const TERMINAL = new Set(['finished', 'failed', 'cancelled'])

/** Calcula las estadísticas de la página a partir de `scheduler.snapshot()`. */
export function computeStats(snapshot: Snapshot, options: StatsOptions = {}): Stats {
  const events = [...snapshot.events].sort((a, b) => a.seq - b.seq)
  const now = options.now ?? Date.now()
  const since = options.since ?? events[0]?.time ?? now
  const windowMs = Math.max(1, now - since)
  const pricing = options.pricing ?? PRICING['opus-5.5']
  const contextTokens = options.contextTokens ?? 50_000
  const strandedAfterMs = options.strandedAfterMs ?? pricing.cacheTtlMs
  const runs = new Map(snapshot.runs.map((r) => [r.id, r]))

  const byRun = new Map<string, typeof events>()
  for (const e of events) {
    if (e.time > now) continue
    if (!byRun.has(e.id)) byRun.set(e.id, [])
    byRun.get(e.id)!.push(e)
  }

  const waits: Record<Priority, number[]> = { urgent: [], background: [] }
  const responses: Record<Priority, number[]> = { urgent: [], background: [] }
  const admitted = { urgent: 0, background: 0 }
  const finished = { urgent: 0, background: 0 }
  const steps: number[] = []
  const pauses: number[] = []
  let busyMs = 0
  let preemptions = 0
  let stranded = 0

  for (const [id, list] of byRun) {
    const run = runs.get(id)
    const priority: Priority | undefined = !run || (run.kind === 'batch' && run.priority === 100) ? 'background'
      : run.kind === 'batch' && run.priority === 0 ? 'urgent' : undefined
    if (!priority) continue // This report compares the two simulator classes.
    const queued = list.find((e) => e.type === 'queued')
    if (queued && queued.time >= since) admitted[priority]++
    const first = list.find((e) => e.type === 'step_start')
    if (queued && first && queued.time >= since) waits[priority].push(first.time - queued.time)
    const end = list.find((e) => e.type === 'finished')
    if (end && end.time >= since) {
      finished[priority]++
      if (queued) responses[priority].push(end.time - queued.time)
    }

    let pausedAt: number | null = null
    for (let i = 0; i < list.length; i++) {
      const e = list[i]
      if (e.type === 'step_start') {
        // El paso dura hasta el siguiente evento de la misma ejecución, o hasta ahora si sigue activo.
        const stop = list[i + 1]?.time ?? now
        const from = Math.max(e.time, since)
        if (stop > from) busyMs += stop - from
        if (list[i + 1] && stop >= since) steps.push(stop - e.time)
      }
      if (e.type === 'yield') {
        if (e.time >= since) preemptions++
        pausedAt = e.time
      } else if (e.type === 'resume' && pausedAt !== null) {
        if (e.time >= since) pauses.push(e.time - pausedAt)
        pausedAt = null
      } else if (TERMINAL.has(e.type)) {
        pausedAt = null
      }
    }
    if (pausedAt !== null && now - pausedAt > strandedAfterMs) stranded++
  }

  const pausesOverCacheTtl = pauses.filter((p) => p > pricing.cacheTtlMs).length
  const stepP50Ms = percentile(steps, 0.5)
  const stat = (p: Priority): PriorityStats => ({
    admitted: admitted[p],
    finished: finished[p],
    finishedPerHour: (finished[p] * 3_600_000) / windowMs,
    waitP50Ms: percentile(waits[p], 0.5),
    waitP95Ms: percentile(waits[p], 0.95),
    responseP95Ms: percentile(responses[p], 0.95),
  })
  const urgentPerHour = (admitted.urgent * 3_600_000) / windowMs

  return {
    windowMs,
    limit: snapshot.limit,
    occupied: snapshot.occupied,
    utilization: snapshot.limit > 0 ? busyMs / (snapshot.limit * windowMs) : 0,
    stepP50Ms,
    urgent: stat('urgent'),
    background: stat('background'),
    preemptions,
    pauseP50Ms: percentile(pauses, 0.5),
    pauseP95Ms: percentile(pauses, 0.95),
    pausesOverCacheTtl,
    stranded,
    cacheLossUsd: pausesOverCacheTtl * cacheLossCost(pricing, contextTokens),
    pauseOverheadMs: pauseOverheadMs(preemptions),
    predictedUrgentWaitP95Ms: stepP50Ms === null ? null
      : expectedUrgentWaitP95Ms(stepP50Ms, snapshot.limit, urgentPerHour, percentile(responses.urgent, 0.5) ?? 0),
  }
}
