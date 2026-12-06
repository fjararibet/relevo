// Each submission carries the input and the complete agent definition for Pi Durable.
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export interface AgentDefinition {
  [key: string]: Json
  model: { provider: string, modelId: string, [key: string]: Json }
  instructions: string
  /** Nombres de herramientas. Las disponibles dependen de la instalación: ver `GET /api/tools`. */
  tools: string[]
  skills: { instructions: string, [key: string]: Json }[]
}

export interface Submission {
  input: Json
  agent: AgentDefinition
  /** 0 is most urgent, 100 is least urgent. Defaults to 50. */
  priority?: number
  deadlineAt?: string
}

export type RunStatus = 'queued' | 'running' | 'waiting' | 'cancelling' | 'finished' | 'failed' | 'cancelled'
export type RunRecord = { id: string, priority: number, usage?: RunUsage } & (
  | { status: 'finished', output: Json }
  | { status: 'failed', error: string }
  | { status: Exclude<RunStatus, 'finished' | 'failed'> }
)

export interface Grant extends Submission {
  id: string
  step: number
  priority: number
  signal: AbortSignal
}

/**
 * Consumo acumulado de una ejecución. `cost` es en dólares: lo que informa el proveedor si lo cobra, o el precio de
 * catálogo del modelo usado. Con una suscripción es una equivalencia, no un cobro.
 */
export interface RunUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cost: number
}

export type Outcome = (
  | { state: 'retry' }
  | { state: 'limited' }
  | { state: 'ready' | 'waiting', cacheExpiresAt?: number }
  | { state: 'completed', output: Json }
  | { state: 'failed', error: string }
) & { usage?: RunUsage }

export class InvalidSubmission extends Error {}
export class SubmissionConflict extends Error {}

function validateAgent(agent: Record<string, Json>): asserts agent is AgentDefinition {
  const { model, instructions, tools, skills } = agent
  if (!model || typeof model !== 'object' || Array.isArray(model) ||
      typeof model.provider !== 'string' || !model.provider || typeof model.modelId !== 'string' || !model.modelId) {
    throw new InvalidSubmission('Expected agent.model with provider and modelId')
  }
  if (typeof instructions !== 'string' || !Array.isArray(tools) || !Array.isArray(skills)) {
    throw new InvalidSubmission('Expected instructions, tools and skills in agent')
  }
  if (tools.some(tool => typeof tool !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(tool))) {
    throw new InvalidSubmission('Each tool must be a name of up to 64 letters, digits, hyphens or underscores')
  }
  if (new Set(tools).size !== tools.length) throw new InvalidSubmission('Repeated tool')
  for (const skill of skills) {
    if (!skill || typeof skill !== 'object' || Array.isArray(skill) || typeof skill.instructions !== 'string') {
      throw new InvalidSubmission('Each inline skill requires instructions')
    }
  }
}

export function piAgent({ agent, input }: Submission) {
  const { model, instructions, skills, tools } = agent
  const prompt = typeof input === 'string' ? input : JSON.stringify(input)
  return { provider: model.provider, modelId: model.modelId, prompt,
    instructions: [instructions, ...skills.map(skill => skill.instructions)].join('\n\n'), tools }
}

export function parseSubmission(value: unknown): Submission & { priority: number } {
  if (!value || typeof value !== 'object') throw new InvalidSubmission('Expected a run object')
  const body = value as Record<string, Json>
  if (!Object.hasOwn(body, 'input') || body.input === undefined) throw new InvalidSubmission('Missing input')
  if (!body.agent || typeof body.agent !== 'object' || Array.isArray(body.agent)) throw new InvalidSubmission('Expected an agent definition')
  if (Object.keys(body).some(key => !['input', 'agent', 'priority', 'deadlineAt'].includes(key))) {
    throw new InvalidSubmission('Unknown submission field')
  }
  validateAgent(body.agent)
  if (typeof body.input === 'string' && !body.input.trim()) throw new InvalidSubmission('Input must contain text')
  const priority = body.priority === undefined ? 50 : body.priority
  if (typeof priority !== 'number' || !Number.isInteger(priority) || priority < 0 || priority > 100) throw new InvalidSubmission('Priority must be an integer from 0 to 100')
  const { deadlineAt } = body
  if (deadlineAt !== undefined && (typeof deadlineAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(deadlineAt) ||
    !Number.isFinite(Date.parse(deadlineAt)))) throw new InvalidSubmission('Expected a timestamp with time zone')
  return { input: body.input, agent: body.agent, priority, ...(deadlineAt === undefined ? {} : { deadlineAt }) }
}
