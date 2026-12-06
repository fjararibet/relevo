// The host defines the contents of input and agent. The scheduler stores JSON.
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

export interface RunRunner {
  run(grant: Grant): Promise<Outcome>
  recover(grant: Grant): Promise<Outcome | 'retry'>
  cancelParked?(id: string): Promise<void>
}

export class InvalidSubmission extends Error {}
export class SubmissionConflict extends Error {}

export function parseSubmission(value: unknown): Submission & { priority: number } {
  if (!value || typeof value !== 'object') throw new InvalidSubmission('Expected a run object')
  const body = value as Submission
  if (!Object.hasOwn(body, 'input') || body.input === undefined) throw new InvalidSubmission('Missing input')
  if (!body.agent || typeof body.agent !== 'object' || Array.isArray(body.agent)) throw new InvalidSubmission('Expected an agent definition')
  if (Object.keys(body).some(key => !['input', 'agent', 'priority', 'deadlineAt'].includes(key))) {
    throw new InvalidSubmission('Unknown submission field')
  }
  const priority = body.priority === undefined ? 50 : body.priority
  if (!Number.isInteger(priority) || priority < 0 || priority > 100) throw new InvalidSubmission('Priority must be an integer from 0 to 100')
  const { deadlineAt } = body
  if (deadlineAt !== undefined && (typeof deadlineAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(deadlineAt) ||
    !Number.isFinite(Date.parse(deadlineAt)))) throw new InvalidSubmission('Expected a timestamp with time zone')
  return { input: body.input, agent: body.agent, priority, ...(deadlineAt === undefined ? {} : { deadlineAt }) }
}
