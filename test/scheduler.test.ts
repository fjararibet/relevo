import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import test, { type TestContext } from 'node:test'
import { Scheduler, type SchedulerRuntime, type StepContext, type StepResult } from '../src/scheduler.ts'

const batch = { quantity: 1, priority: 'background', steps: 2 } as const

function database(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'scheduler-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'queue.db')
}

function controlled() {
  const calls: { context: StepContext, finish: (result: StepResult) => void }[] = []
  const runtime: SchedulerRuntime = {
    runStep: context => new Promise(resolve => calls.push({ context, finish: resolve })),
    recoverStep: async () => { throw Error('Unexpected recovery') },
  }
  return { calls, runtime }
}

test('la primera ejecución de fondo en llegar al punto seguro cede y vuelve al final de su cola', async t => {
  const { runtime, calls } = controlled()
  const s = new Scheduler(':memory:', 2, runtime)
  t.after(() => s.close())
  const [first, second, third] = s.batch({ ...batch, quantity: 3 })
  const [urgent] = s.batch({ ...batch, priority: 'urgent', steps: 1 })
  await delay(0)
  assert.deepEqual(calls.map(c => c.context.id), [first, second])
  calls[1].finish('completed')
  await delay(0)
  assert.deepEqual(s.snapshot().queue.background, [third, second])
  assert.equal(calls[2].context.id, urgent)
  calls[2].finish('completed')
  await delay(0)
  assert.equal(calls[3].context.id, third)
  calls[0].finish('completed')
  await delay(0)
  calls[4].finish('completed')
  await delay(0)
  assert.equal(calls[5].context.id, second)
  assert.equal(calls[5].context.step, 2)
  assert.deepEqual(s.snapshot().events.filter(e => e.id === second).map(e => e.type),
    ['queued', 'step_start', 'yield', 'resume', 'step_start'])
})

test('reducir el límite espera al punto seguro, cero pausa y aumentar despacha por prioridad FIFO', async t => {
  const { runtime, calls } = controlled()
  const s = new Scheduler(':memory:', 1, runtime)
  t.after(() => s.close())
  const [background] = s.batch(batch)
  s.setLimit(0)
  const urgent = s.batch({ ...batch, priority: 'urgent', quantity: 2 })
  assert.equal(s.snapshot().occupied, 1)
  assert.equal(s.snapshot().available, 0)
  await delay(0)
  calls[0].finish('completed')
  await delay(0)
  assert.equal(s.snapshot().occupied, 0)
  assert.deepEqual(s.snapshot().queue, { urgent, background: [background] })
  s.setLimit(2)
  await delay(0)
  assert.deepEqual(calls.slice(1).map(c => c.context.id), urgent)
})

test('el plazo pide abortar y retiene el cupo hasta el acuse del runtime', async t => {
  const { runtime, calls } = controlled()
  const s = new Scheduler(':memory:', 1, runtime)
  t.after(() => s.close())
  const [id] = s.batch({ ...batch, deadlineMs: 50 })
  const [next] = s.batch(batch)
  const [expired] = s.batch({ ...batch, deadlineMs: 0, priority: 'urgent' })
  await t.waitFor(() => assert.ok(calls[0]?.context.signal.aborted), { timeout: 2000 })
  assert.equal(s.snapshot().occupied, 1)
  assert.equal(s.snapshot().runs.find(r => r.id === id)?.status, 'cancelling')
  assert.equal(s.snapshot().runs.find(r => r.id === expired)?.status, 'cancelled')
  assert.equal(calls.length, 1)
  calls[0].finish('failed')
  await delay(0)
  assert.equal(calls[1].context.id, next)
  assert.equal(s.snapshot().runs[0].status, 'cancelled')
})

test('mil esperas liberan todos los cupos y solo la señalada se reanuda tras reiniciar', async t => {
  const path = database(t)
  let s = new Scheduler(path, 32)
  t.after(() => s.close())
  const ids = s.batch({ ...batch, quantity: 1000, waitAfterStep: 1, stepMs: 0 })
  await t.waitFor(() => assert.ok(s.snapshot().runs.every(r => r.status === 'waiting')), { timeout: 15000, interval: 50 })
  assert.equal(s.snapshot().available, 32)
  const before = s.snapshot().events.at(-1)!.seq
  s.close()
  s = new Scheduler(path, 1)
  assert.equal(s.snapshot().available, 32)
  assert.equal(s.wake(ids[999], 2), false)
  assert.equal(s.wake(ids[999], 1), true)
  assert.equal(s.wake(ids[999], 1), false)
  await t.waitFor(() => assert.equal(s.snapshot().runs.at(-1)?.status, 'finished'))
  assert.equal(s.snapshot().runs.filter(r => r.status === 'waiting').length, 999)
  assert.deepEqual(s.snapshot().events.filter(e => e.seq > before).map(e => [e.id, e.type, e.step]), [
    [ids[999], 'wake', 1], [ids[999], 'resume', 2], [ids[999], 'step_start', 2], [ids[999], 'finished', 2],
  ])
})

test('un SIGKILL conserva el orden y exige reconciliación antes de autorizar otro paso', { timeout: 5000 }, async t => {
  const path = database(t)
  const script = `
    import { Scheduler } from ${JSON.stringify(new URL('../src/scheduler.ts', import.meta.url).href)}
    const s = new Scheduler(process.argv[1], 1, {
      runStep: () => { process.send(s.snapshot()); return new Promise(() => {}) },
    })
    s.batch({ quantity: 3, priority: 'background', steps: 2 })
    setInterval(() => {}, 10000)
  `
  const child = fork(path, [], { execArgv: ['--input-type=module', '-e', script], silent: true })
  t.after(() => child.kill('SIGKILL'))
  const [old] = await once(child, 'message')
  const exited = once(child, 'exit')
  child.kill('SIGKILL')
  await exited

  const { runtime, calls } = controlled()
  const recovery = Promise.withResolvers<StepResult>()
  const recovered: StepContext[] = []
  const s = new Scheduler(path, 9, { ...runtime, recoverStep: context => {
    recovered.push(context)
    return recovery.promise
  } })
  t.after(() => s.close())
  s.setLimit(2)
  await delay(0)
  assert.equal(recovered[0].id, old.runs[0].id)
  assert.equal(recovered[0].step, 1)
  assert.deepEqual(s.snapshot().queue, old.queue)
  assert.equal(calls.length, 0)
  recovery.resolve('completed')
  await delay(0)
  assert.deepEqual(calls.map(c => c.context.id), old.queue.background)
  assert.equal(s.snapshot().runs[0].step, 1)
})

test('un fallo al consultar el runtime conserva el cupo y solo un retry confirmado repite el paso', async t => {
  const path = database(t)
  const { runtime, calls } = controlled()
  let s = new Scheduler(path, 1, runtime)
  t.after(() => s.close())
  const [id] = s.batch(batch)
  await delay(0)
  s.close()
  s = new Scheduler(path, 1, runtime)
  await delay(0)
  assert.equal(s.snapshot().events.at(-1)?.type, 'recovery_error')
  assert.equal(s.snapshot().occupied, 1)
  assert.equal(calls.length, 1)
  s.close()
  assert.throws(() => new Scheduler(path, 1), /runtime mode/)
  s = new Scheduler(path, 1, { ...runtime, recoverStep: async () => 'retry' })
  await delay(0)
  assert.deepEqual(calls.map(c => [c.context.id, c.context.step]), [[id, 1], [id, 1]])
})

test('un plazo vencido durante el cierre cancela la espera y reconcilia el paso activo con señal abortada', async t => {
  const path = database(t)
  const { runtime, calls } = controlled()
  let s = new Scheduler(path, 2, runtime)
  t.after(() => s.close())
  const [waiting, interrupted] = s.batch({ ...batch, quantity: 2, deadlineMs: 100 })
  const [next] = s.batch(batch)
  s.setLimit(0)
  const [queued] = s.batch({ ...batch, deadlineMs: 100 })
  await delay(0)
  calls[0].finish('waiting')
  await delay(0)
  assert.equal(s.snapshot().runs.find(r => r.id === queued)?.status, 'queued')
  assert.equal(s.snapshot().runs.find(r => r.id === waiting)?.status, 'waiting')
  s.close()
  await delay(110)
  const contexts: StepContext[] = []
  s = new Scheduler(path, 1, { ...runtime, recoverStep: async context => {
    contexts.push(context)
    return 'retry'
  } })
  await delay(0)
  assert.equal(contexts.find(c => c.id === interrupted)?.signal.aborted, true)
  assert.equal(s.wake(waiting), false)
  assert.equal(s.snapshot().runs.find(r => r.id === queued)?.status, 'cancelled')
  assert.deepEqual(s.snapshot().runs.filter(r => [waiting, interrupted].includes(r.id)).map(r => r.status),
    ['cancelled', 'cancelled'])
  assert.deepEqual(s.snapshot().queue.background, [next])
  assert.equal(s.snapshot().occupied, 0)
})
