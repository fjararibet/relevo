// Each submission carries the input and the complete agent definition for Pi Durable.
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export interface Submission {
  input: Json
  agent: { [key: string]: Json }
  /** 0 is most urgent, 100 is least urgent. Defaults to 50. */
  priority?: number
  deadlineAt?: string
}

export interface RunRecord {
  id: string
  status: 'queued' | 'running' | 'waiting' | 'cancelling' | 'finished' | 'failed' | 'cancelled'
  priority: number
  output?: Json
  error?: string
}

export interface Grant extends Submission {
  id: string
  step: number
  priority: number
  signal: AbortSignal
}

export type Outcome =
  | { state: 'ready' | 'waiting', cacheExpiresAt?: number }
  | { state: 'completed', output: Json }
  | { state: 'failed', error: string }

export class InvalidSubmission extends Error {}
export class SubmissionConflict extends Error {}

export function piAgent({ agent, input }: Submission) {
  const { model, instructions, tools, skills } = agent
  if (!model || typeof model !== 'object' || Array.isArray(model) ||
      typeof model.provider !== 'string' || !model.provider || typeof model.modelId !== 'string' || !model.modelId) {
    throw new InvalidSubmission('Expected agent.model with provider and modelId')
  }
  if (typeof instructions !== 'string' || !Array.isArray(tools) || !Array.isArray(skills)) {
    throw new InvalidSubmission('Expected instructions, tools and skills in agent')
  }
  if (tools.some(tool => tool !== 'anotar')) throw new InvalidSubmission('Available tool: anotar')
  const sections = skills.map(skill => {
    if (!skill || typeof skill !== 'object' || Array.isArray(skill) || typeof skill.instructions !== 'string') {
      throw new InvalidSubmission('Each inline skill requires instructions')
    }
    return skill.instructions
  })
  const prompt = typeof input === 'string' ? input : JSON.stringify(input)
  if (!prompt.trim()) throw new InvalidSubmission('Input must contain text')
  return { provider: model.provider, modelId: model.modelId, prompt,
    instructions: [instructions, ...sections].join('\n\n'), tools: tools as string[] }
}

export function parseSubmission(value: unknown): Submission & { priority: number } {
  if (!value || typeof value !== 'object') throw new InvalidSubmission('Expected a run object')
  const body = value as Submission
  if (!Object.hasOwn(body, 'input') || body.input === undefined) throw new InvalidSubmission('Missing input')
  if (!body.agent || typeof body.agent !== 'object' || Array.isArray(body.agent)) throw new InvalidSubmission('Expected an agent definition')
  if (Object.keys(body).some(key => !['input', 'agent', 'priority', 'deadlineAt'].includes(key))) {
    throw new InvalidSubmission('Unknown submission field')
  }
  piAgent(body)
  const priority = body.priority === undefined ? 50 : body.priority
  if (!Number.isInteger(priority) || priority < 0 || priority > 100) throw new InvalidSubmission('Priority must be an integer from 0 to 100')
  const { deadlineAt } = body
  if (deadlineAt !== undefined && (typeof deadlineAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(deadlineAt) ||
    !Number.isFinite(Date.parse(deadlineAt)))) throw new InvalidSubmission('Expected a timestamp with time zone')
  return { input: body.input, agent: body.agent, priority, ...(deadlineAt === undefined ? {} : { deadlineAt }) }
}
