/**
 * Política de scheduling: cómo se reparten los cupos entre las ejecuciones listas.
 *
 * El scheduler solo conoce la prioridad numérica de cada ejecución (0 es la más urgente y 100 la menos). Una política
 * combina cinco decisiones independientes:
 *
 * 1. Entre prioridades (`priority`, `bands`, `agingSeconds`): quién gana el cupo.
 * 2. Dentro de la misma prioridad (`order`): lista de criterios de desempate, en orden.
 * 3. Preempción (`preempt`, `quantum`, `maxPreemptions`): cuándo cede la ejecución que ya tiene un cupo.
 * 4. Al ceder (`resume`): dónde vuelve a la cola.
 * 5. Reservas (`reservations`): cupos que solo pueden usar las prioridades más urgentes.
 *
 * Las recetas (`recipes`) son combinaciones con nombre. La política rige por igual a los lotes de prueba y a las
 * ejecuciones de aplicación.
 */

/** Criterio de desempate entre ejecuciones de igual prioridad. El orden de llegada siempre es el último. */
export type Criterion = 'arrival' | 'deadline' | 'cache' | 'leastSteps'

/** Tramo de prioridades para el reparto ponderado: llega hasta `upTo` y recibe `turns` pasos por ciclo. */
export interface Band {
  upTo: number
  turns: number
}

/** `slots` cupos que solo pueden ocupar las ejecuciones de prioridad `maxPriority` o menor. */
export interface Reservation {
  slots: number
  maxPriority: number
}

export interface SchedulingPolicy {
  /** `strict`: el menor número pasa primero. `ignore`: la prioridad no cuenta. `weighted`: turnos por tramo. */
  priority: 'strict' | 'ignore' | 'weighted'
  /** Tramos contiguos desde 0; el último llega a 100. Solo rigen con `priority: 'weighted'`. */
  bands: Band[]
  /** Envejecimiento: cada tantos segundos en cola, la prioridad mejora un punto. 0 lo desactiva. */
  agingSeconds: number
  order: Criterion[]
  /** Si es `false`, una ejecución conserva su cupo hasta terminar o entrar en espera. */
  preempt: boolean
  /** Pasos seguidos antes de rotar con otra ejecución igual de elegible. 0 desactiva la rotación. */
  quantum: number
  /** Veces que una ejecución puede ser desplazada por otra; después conserva su cupo. 0 = sin tope. */
  maxPreemptions: number
  /** Dónde vuelve la ejecución desplazada: a su lugar original o al final de la cola. */
  resume: 'original' | 'tail'
  reservations: Reservation[]
}

export interface Recipe {
  id: string
  name: string
  description: string
  policy: SchedulingPolicy
}

export const criteria: readonly Criterion[] = ['arrival', 'deadline', 'cache', 'leastSteps']

const base: SchedulingPolicy = {
  priority: 'strict', bands: [], agingSeconds: 0, order: ['arrival'],
  preempt: true, quantum: 0, maxPreemptions: 0, resume: 'original', reservations: [],
}

const recipe = (id: string, name: string, description: string, changes: Partial<SchedulingPolicy>): Recipe =>
  ({ id, name, description, policy: { ...base, ...changes } })

/** Combinaciones con nombre. Las cuatro primeras equivalen a políticas comparadas en `validacion/sim.py`. */
export const recipes: readonly Recipe[] = [
  recipe('resume-first', 'Preempción, retoma primero',
    'Lo más urgente desplaza en el siguiente punto seguro. La ejecución desplazada vuelve a su lugar original.', {}),
  recipe('resume-last', 'Preempción, cola al final',
    'Lo más urgente desplaza en el siguiente punto seguro. La ejecución desplazada vuelve al final de la cola.',
    { resume: 'tail' }),
  recipe('no-preemption', 'Prioridad sin preempción',
    'Lo más urgente pasa primero en la cola, pero nadie cede un cupo que ya tiene.', { preempt: false }),
  recipe('fifo', 'FIFO puro',
    'Orden de llegada. La prioridad no cuenta y nadie cede su cupo.', { priority: 'ignore', preempt: false }),
  recipe('weighted', 'Reparto ponderado',
    'Cuatro pasos para las prioridades de 0 a 49 por cada paso de las de 50 a 100.',
    { priority: 'weighted', bands: [{ upTo: 49, turns: 4 }, { upTo: 100, turns: 1 }] }),
  recipe('round-robin', 'Round-robin',
    'Todas las ejecuciones rotan tras cada paso, sin mirar la prioridad.', { priority: 'ignore', quantum: 1 }),
  recipe('deadline', 'Por vencimiento',
    'Entre ejecuciones de igual prioridad pasa primero la de plazo más próximo.', { order: ['deadline', 'arrival'] }),
  recipe('cache', 'Por caché',
    'Entre ejecuciones de igual prioridad pasa primero la que pierde antes su caché de prompts.',
    { order: ['cache', 'arrival'] }),
  recipe('short-first', 'Tareas cortas primero',
    'Entre ejecuciones de igual prioridad pasa primero la que lleva menos pasos hechos (least attained service).',
    { order: ['leastSteps', 'arrival'] }),
]

export const defaultPolicy: Readonly<SchedulingPolicy> = Object.freeze(recipes[0].policy)

const fields = Object.keys(base)
const maxEntries = 10

function integer(name: string, value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} debe ser un entero entre ${min} y ${max}.`)
  }
  return value
}

function oneOf<T extends string>(name: string, value: unknown, options: readonly T[]): T {
  if (!options.includes(value as T)) throw new RangeError(`${name} debe ser uno de: ${options.join(', ')}.`)
  return value as T
}

function list(name: string, value: unknown, keys: readonly string[]): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > maxEntries ||
      value.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
    throw new RangeError(`${name} debe ser una lista de hasta ${maxEntries} objetos.`)
  }
  const unknown = value.flatMap(item => Object.keys(item)).find(key => !keys.includes(key))
  if (unknown) throw new RangeError(`Campo desconocido en ${name}: ${unknown}.`)
  return value
}

/**
 * Valida una política recibida de fuera. Los campos omitidos toman el valor de la política por defecto, así que `{}`
 * la restablece. Lanza `RangeError` con un mensaje para el usuario.
 */
export function parsePolicy(value: unknown): SchedulingPolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError('La política debe ser un objeto.')
  const input = { ...base, ...value as Record<string, unknown> }
  const unknown = Object.keys(input).find(key => !fields.includes(key))
  if (unknown) throw new RangeError(`Campo de política desconocido: ${unknown}.`)

  const priority = oneOf('priority', input.priority, ['strict', 'ignore', 'weighted'] as const)
  const bands = list('bands', input.bands, ['upTo', 'turns']).map(band => ({
    upTo: integer('bands.upTo', band.upTo, 0, 100), turns: integer('bands.turns', band.turns, 1, 1000),
  }))
  if (bands.some((band, i) => i > 0 && band.upTo <= bands[i - 1].upTo)) {
    throw new RangeError('Los tramos deben ir en orden creciente de prioridad.')
  }
  if (bands.length && bands[bands.length - 1].upTo !== 100) throw new RangeError('El último tramo debe llegar a 100.')
  if (priority === 'weighted' && bands.length < 2) throw new RangeError('El reparto ponderado necesita al menos dos tramos.')

  if (!Array.isArray(input.order) || new Set(input.order).size !== input.order.length) {
    throw new RangeError('order debe ser una lista de criterios sin repetir.')
  }
  const order = input.order.map(criterion => oneOf('order', criterion, criteria))

  if (typeof input.preempt !== 'boolean') throw new RangeError('preempt debe ser true o false.')
  const reservations = list('reservations', input.reservations, ['slots', 'maxPriority']).map(reservation => ({
    slots: integer('reservations.slots', reservation.slots, 1, 64),
    maxPriority: integer('reservations.maxPriority', reservation.maxPriority, 0, 99),
  }))
  if (new Set(reservations.map(r => r.maxPriority)).size !== reservations.length) {
    throw new RangeError('Cada reserva debe usar un corte de prioridad distinto.')
  }

  return {
    priority, bands, order, reservations,
    agingSeconds: integer('agingSeconds', input.agingSeconds, 0, 86400),
    preempt: input.preempt,
    quantum: integer('quantum', input.quantum, 0, 100),
    maxPreemptions: integer('maxPreemptions', input.maxPreemptions, 0, 1000),
    resume: oneOf('resume', input.resume, ['original', 'tail'] as const),
  }
}

/**
 * Lee la política guardada en SQLite. Convierte el formato anterior, que distinguía las clases «urgente» (hoy 0) y
 * «de fondo» (hoy 100): el corte entre ambas queda en 49. Una configuración ilegible vuelve a la política por defecto.
 */
export function upgradePolicy(stored: unknown): SchedulingPolicy {
  try {
    if (!stored || typeof stored !== 'object' || !('mode' in stored)) return parsePolicy(stored)
    const old = stored as Record<string, unknown>
    const reserved = Number(old.reserved) || 0
    return parsePolicy({
      priority: old.mode === 'weighted' ? 'weighted' : 'strict',
      bands: [{ upTo: 49, turns: old.urgentWeight }, { upTo: 100, turns: old.backgroundWeight }],
      order: old.order === 'deadline' || old.order === 'cache' ? [old.order, 'arrival'] : ['arrival'],
      quantum: Math.min(100, Number(old.quantum) || 0),
      reservations: reserved > 0 ? [{ slots: Math.min(64, reserved), maxPriority: 49 }] : [],
    })
  } catch {
    return { ...defaultPolicy }
  }
}

/** Tramos con sus límites inclusivos, para recorrerlos al repartir turnos. */
export function bandRanges(bands: readonly Band[]): { lo: number, hi: number, turns: number }[] {
  return bands.map((band, i) => ({ lo: i ? bands[i - 1].upTo + 1 : 0, hi: band.upTo, turns: band.turns }))
}
