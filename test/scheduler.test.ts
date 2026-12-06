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

test('rotación con quantum 1 y 2, con prioridad urgente en el punto seguro', async t => {
  for (const quantum of [1, 2]) {
    const { runtime, calls } = controlled()
    const s = new Scheduler(':memory:', 0, runtime)
    t.after(() => s.close())
    s.setPolicy({ ...s.snapshot().policy, quantum })
    const [a, b, c] = s.batch({ ...batch, quantity: 3, steps: 3 })
    s.setLimit(1)
    await delay(0)
    const [u] = s.batch({ ...batch, priority: 'urgent', steps: 1 })
    const expected = quantum === 1 ? [a, u, b, c, a, b, c, a, b, c] : [a, u, b, b, c, c, a, a, b, c]
    for (const [i, id] of expected.entries()) {
      assert.equal(calls[i].context.id, id)
      calls[i].finish('completed')
      await delay(0)
    }
    assert.equal(s.snapshot().occupied, 0)
  }
})

test('el reparto cuenta cada paso, incluso si lo conserva la misma ejecución', async t => {
  const { runtime, calls } = controlled()
  const s = new Scheduler(':memory:', 0, runtime)
  t.after(() => s.close())
  s.setPolicy({ ...s.snapshot().policy, mode: 'weighted' })
  const [b] = s.batch({ ...batch, steps: 3 })
  const [u] = s.batch({ ...batch, priority: 'urgent', steps: 9 })
  s.setLimit(1)
  await delay(0)
  for (const [i, id] of [u,u,u,u,b,u,u,u,u,b,u,b].entries()) {
    assert.equal(calls[i].context.id, id)
    calls[i].finish('completed')
    await delay(0)
  }
  assert.equal(s.snapshot().occupied, 0)
})

test('persisten el reparto y su posición entre admisiones concurrentes y reaperturas', async t => {
  const path = database(t)
  const { runtime, calls } = controlled()
  let s = new Scheduler(path, 0, runtime)
  t.after(() => s.close())
  const policy = { ...s.snapshot().policy, mode: 'weighted' as const, urgentWeight: 2 }
  s.setPolicy(policy)
  const bg = s.batch({ ...batch, steps: 1, quantity: 2 })
  const urgent = s.batch({ ...batch, priority: 'urgent', steps: 1, quantity: 3 })
  s.setLimit(2)
  await delay(0)
  assert.deepEqual(calls.map(c => c.context.id), urgent.slice(0, 2))
  s.setLimit(0)
  for (const c of calls) c.finish('completed')
  await delay(0)
  s.close()
  s = new Scheduler(path, 0, runtime)
  assert.deepEqual(s.snapshot().policy, policy)
  s.setLimit(1)
  await delay(0)
  assert.equal(calls[2].context.id, bg[0])
})

test('reserva dinámica protege el cupo urgente y respeta pasos activos', async t => {
  const { runtime, calls } = controlled()
  const s = new Scheduler(':memory:', 2, runtime)
  t.after(() => s.close())
  const ids = s.batch({ ...batch, quantity: 3 })
  s.setPolicy({ ...s.snapshot().policy, reserved: 1 })
  await delay(0)
  assert.equal(calls.length, 2)
  calls[0].finish('completed')
  await delay(0)
  assert.equal(s.snapshot().occupied, 1)
  assert.equal(calls.length, 2)
  const [urgent] = s.batch({ ...batch, priority: 'urgent', steps: 1 })
  await delay(0)
  assert.deepEqual(calls.map(c => c.context.id), [ids[0], ids[1], urgent])
  s.setLimit(1)
  calls[1].finish('completed')
  calls[2].finish('completed')
  await delay(0)
  assert.equal(s.snapshot().occupied, 0)
  s.setPolicy({ ...s.snapshot().policy, reserved: 0 })
  await delay(0)
  assert.equal(s.snapshot().occupied, 1)
})

test('vencimiento precede a quantum dentro de una clase y mantiene los trabajos sin plazo al final', async t => {
  const { runtime, calls } = controlled()
  const s = new Scheduler(':memory:', 1, runtime)
  t.after(() => s.close())
  s.setPolicy({ ...s.snapshot().policy, order: 'deadline', quantum: 1 })
  const [a] = s.batch({ ...batch, deadlineMs: 60000 })
  const [b] = s.batch({ ...batch, steps: 1 })
  const [c] = s.batch({ ...batch, deadlineMs: 30000 })
  await delay(0)
  assert.deepEqual(s.snapshot().queue.background, [c, b])
  for (const [i, id] of [a,c,c,a,b].entries()) {
    assert.equal(calls[i].context.id, id)
    calls[i].finish('completed')
    await delay(0)
  }
})

test('submitted runs preempt at safe points, preserve FIFO ties and finish on runner output', async t => {
  const calls: { grant: import('../src/runs.ts').Grant, finish: (outcome: import('../src/runs.ts').Outcome) => void }[] = []
  const s = new Scheduler(':memory:', 1, undefined, {
    run: grant => new Promise(finish => calls.push({ grant, finish })),
    recover: async () => { throw Error('unexpected recovery') }
  })
  t.after(() => s.close())
  const spec = { input: 'hello', agent: { model: { provider: 'test', modelId: 'demo' }, instructions: '', tools: [], skills: [] } }
  const first = s.submit(spec)
  const high = s.submit({ ...spec, priority: 99 })
  const tie = s.submit({ ...spec, priority: 99 })
  await delay(0)
  assert.deepEqual(calls.map(c => c.grant.id), [first])
  assert.deepEqual(calls[0].grant.agent, spec.agent)
  assert.equal(calls[0].grant.priority, 50)
  calls[0].finish({ state: 'ready' })
  await delay(0)
  assert.equal(calls[1].grant.id, high)
  calls[1].finish({ state: 'waiting' })
  await delay(0)
  assert.equal(calls[2].grant.id, tie)
  calls[2].finish({ state: 'failed', error: 'tool unavailable' })
  await delay(0)
  assert.equal(calls[3].grant.id, first)
  assert.equal(calls[3].grant.step, 2)
  calls[3].finish({ state: 'completed', output: { text: 'done' } })
  await delay(0)
  assert.deepEqual(s.getRun(first), { id: first, status: 'finished', priority: 50, output: { text: 'done' } })
  assert.equal(s.getRun(tie)?.error, 'tool unavailable')
  assert.equal(s.snapshot().occupied, 0)
  assert.ok(s.wake(high, 1))
  await delay(0)
  assert.equal(calls[4].grant.id, high)
})

test('application grant recovery uses the original definition, grant number and submission key', async t => {
  const path = database(t)
  const spec = { input: { task: 'read' }, agent: { tools: ['read'], skills: [] } }
  const before = new Scheduler(path, 1, undefined, {
    run: () => new Promise(() => {}), recover: async () => 'retry',
  })
  const id = before.submit(spec, 'unique')
  await delay(0)
  before.close({ abortActive: false })
  const after = new Scheduler(path, 1, undefined, {
    run: async () => { throw Error('must reconcile') },
    recover: async grant => {
      assert.deepEqual(grant.input, spec.input)
      assert.deepEqual(grant.agent, spec.agent)
      assert.equal(grant.step, 1)
      return { state: 'completed', output: 'recovered' }
    }
  })
  t.after(() => after.close())
  await delay(0)
  assert.equal(after.getRun(id)?.output, 'recovered')
  assert.equal(after.submit(spec, 'unique'), id)
  assert.equal(after.snapshot().events.filter(e => e.type === 'step_start').length, 1)
})
