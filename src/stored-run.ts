import type { SQLOutputValue } from 'node:sqlite'
import type { TurnRequest } from './durable.ts'
import { InvalidSubmission, parseSubmission, type RunStatus } from './runs.ts'

type Row = Record<string, SQLOutputValue>

function number(value: SQLOutputValue): number {
  if (typeof value !== 'number') throw new Error('Expected a number in queue.sqlite')
  return value
}

function text(value: SQLOutputValue): string {
  if (typeof value !== 'string') throw new Error('Expected text in queue.sqlite')
  return value
}

export function runStatus(value: SQLOutputValue): RunStatus {
  switch (value) {
    case 'queued': case 'running': case 'waiting': case 'cancelling':
    case 'finished': case 'failed': case 'cancelled': return value
    default: throw new Error('Invalid run status in queue.sqlite')
  }
}

function storedWork(row: Row) {
  switch (row.kind) {
    case 'batch':
      return { kind: 'batch' as const, steps: number(row.steps), stepMs: number(row.stepMs),
        agent: row.agent === null ? null : text(row.agent),
        waitAfterStep: row.waitAfterStep === null ? null : number(row.waitAfterStep),
        waitMs: row.waitMs === null ? null : number(row.waitMs) }
    case 'application':
      return { kind: 'application' as const, submission: text(row.submission) }
    case 'external':
      return { kind: 'external' as const }
    default: throw new Error('Invalid run kind in queue.sqlite')
  }
}

export function storedRun(row: Row) {
  return {
    id: text(row.id), status: runStatus(row.status), priority: number(row.priority),
    checkpoint: number(row.checkpoint), preemptions: number(row.preemptions),
    deadline: row.deadline === null ? null : number(row.deadline),
    cacheExpiresAt: row.cacheExpiresAt === null ? null : number(row.cacheExpiresAt),
    work: storedWork(row),
  }
}

export type StoredRun = ReturnType<typeof storedRun>
export type ActiveTurn = StoredRun & { turnSteps: number }

/** Decode the persisted work only when its run receives a turn. */
export function turnRequest(run: ActiveTurn, signal: AbortSignal): TurnRequest | { kind: 'invalid', error: string } {
  const common = { id: run.id, step: run.checkpoint + 1, priority: run.priority, signal }
  const work = run.work
  if (work.kind === 'external') throw new Error('External sessions execute in the client')
  if (work.kind === 'batch') {
    return { ...work, ...common, deadline: run.deadline, agent: work.agent === null ? null : JSON.parse(work.agent) }
  }
  try {
    return { ...parseSubmission(JSON.parse(work.submission)), ...common, kind: 'application' }
  } catch (error) {
    if (error instanceof InvalidSubmission) return { kind: 'invalid', error: error.message }
    throw error
  }
}
