import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Scheduler, type Snapshot } from '../src/scheduler.ts'
import {
  PRICING, cacheLossCost, computeStats, expectedUrgentWaitP95Ms, keepAliveBreakEvenMs, keepAliveCost,
  llmCallCost, percentile, reservedCapacityLoss, shouldKeepAlive,
} from '../src/stats.ts'

const opus = PRICING['opus-5.5']
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`)

test('costo de una llamada con caché', () => {
  // 100k leídos del caché, 2.5k nuevos y 600 de salida en Opus 5.5.
  close(llmCallCost(opus, 100_000, 2_500, 600), (100_000 * 0.05 * 4 + 2_500 * 1.25 * 4 + 600 * 20) / 1e6)
})

test('Astra usa la tarifa Standard y refresca el prefijo a los 27 minutos', () => {
  const astra = PRICING['gpt-6.2-astra']
  close(llmCallCost(astra, 100_000, 2_500, 600), 0.089)
  close(cacheLossCost(astra, 100_000), 0.96)
  close(keepAliveCost(astra, 100_000, 30 * 60_000), 0.04)
  assert.equal(astra.cacheTtlMs, 30 * 60_000)
})

test('perder el caché de 100k tokens cuesta ~$0,48 en Opus 5.5', () => {
  close(cacheLossCost(opus, 100_000), 0.48)
})

test('el keep-alive conviene solo entre el TTL y su punto de equilibrio', () => {
  close(Math.round(keepAliveBreakEvenMs(opus)), 24 * 270_000)
  assert.equal(shouldKeepAlive(opus, 60_000), false)
  assert.equal(shouldKeepAlive(opus, 30 * 60_000), true)
  assert.equal(shouldKeepAlive(opus, 3 * 3_600_000), false)
  close(keepAliveCost(opus, 100_000, 10 * 60_000), 2 * 100_000 * 0.05 * 4 / 1e6)
})

test('la regla de espera vale solo si las urgentes ocupan menos de la mitad de los cupos', () => {
  assert.equal(expectedUrgentWaitP95Ms(10_000, 8), 5_000)
  // 60 urgentes por hora de 2,5 minutos con 4 cupos: ocupan el 62%.
  assert.equal(expectedUrgentWaitP95Ms(10_000, 4, 60, 150_000), null)
  assert.equal(reservedCapacityLoss(8, 1), 0.125)
})

test('percentil con interpolación', () => {
  assert.equal(percentile([], 0.5), null)
  assert.equal(percentile([1, 2, 3, 4], 0.5), 2.5)
  assert.equal(percentile([5], 0.95), 5)
})

test('estadísticas a partir de un historial', () => {
  const ev = (seq: number, id: string, type: string, step: number, time: number) => ({ seq, id, type, step, time })
  const snapshot: Snapshot = {
    limit: 1, occupied: 0, available: 1, queue: { urgent: [], background: [] },
    runs: [
      { id: 'b', status: 'finished', priority: 'background', step: 2 },
      { id: 'u', status: 'finished', priority: 'urgent', step: 1 },
    ],
    events: [
      ev(1, 'b', 'queued', 0, 0),
      ev(2, 'b', 'step_start', 1, 0),
      ev(3, 'u', 'queued', 0, 400),
      ev(4, 'b', 'yield', 1, 1_000),
      ev(5, 'u', 'step_start', 1, 1_000),
      ev(6, 'u', 'finished', 1, 2_000),
      ev(7, 'b', 'resume', 2, 2_000),
      ev(8, 'b', 'step_start', 2, 2_000),
      ev(9, 'b', 'finished', 2, 3_000),
    ],
  }
  const s = computeStats(snapshot, { now: 3_000 })
  assert.equal(s.urgent.waitP50Ms, 600)
  assert.equal(s.urgent.responseP95Ms, 1_600)
  assert.equal(s.background.finished, 1)
  assert.equal(s.preemptions, 1)
  assert.equal(s.pauseP50Ms, 1_000)
  assert.equal(s.pausesOverCacheTtl, 0)
  assert.equal(s.stranded, 0)
  close(s.utilization, 1)
  assert.equal(s.stepP50Ms, 1_000)
})

test('una ejecución que cedió y no vuelve cuenta como varada', () => {
  const snapshot: Snapshot = {
    limit: 1, occupied: 1, available: 0, queue: { urgent: [], background: ['b'] },
    runs: [{ id: 'b', status: 'queued', priority: 'background', step: 1 }],
    events: [
      { seq: 1, id: 'b', type: 'queued', step: 0, time: 0 },
      { seq: 2, id: 'b', type: 'step_start', step: 1, time: 0 },
      { seq: 3, id: 'b', type: 'yield', step: 1, time: 1_000 },
    ],
  }
  const s = computeStats(snapshot, { now: 1_000 + 6 * 60_000 })
  assert.equal(s.stranded, 1)
})

test('funciona con el historial real del scheduler simulado', async t => {
  const s = new Scheduler(':memory:', 1)
  t.after(() => s.close())
  s.batch({ quantity: 1, priority: 'background', steps: 2, stepMs: 20 })
  await delay(5)
  s.batch({ quantity: 1, priority: 'urgent', steps: 1, stepMs: 20 })
  while (s.snapshot().runs.some(r => r.status !== 'finished')) await delay(5)
  const stats = computeStats(s.snapshot())
  assert.equal(stats.preemptions, 1)
  assert.equal(stats.urgent.finished, 1)
  assert.equal(stats.background.finished, 1)
  assert.ok(stats.urgent.waitP50Ms! < 40)
})
