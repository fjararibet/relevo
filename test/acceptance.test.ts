import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

async function boot(directory: string, runnerModule?: string) {
  const child = spawn(process.execPath, ['src/server.ts'], {
    env: {...process.env, PORT:'0', DATA_DIR:directory, ...(runnerModule ? {RUNNER_MODULE:runnerModule} : {})}, stdio:['ignore','pipe','pipe']
  });
  let log = '';
  child.stdout.on('data', chunk => { log += chunk; });
  child.stderr.on('data', chunk => { log += chunk; });
  const exited = once(child, 'exit');
  async function stop() {
    child.kill('SIGKILL');
    await exited;
  }
  try {
    const url = await until(async () => {
      if (child.exitCode !== null) throw Error(log);
      return /http:\/\/127\.0\.0\.1:\d+/.exec(log)?.[0];
    }, 60000);
    return {
      url, stop,
      async post(path: string, data: unknown) {
        const res = await fetch(url + '/api/' + path, {
          method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(data)
        });
        const body = await res.json();
        assert.ok(res.ok, JSON.stringify(body));
        return body;
      },
      async state() {
        const state: State = await (await fetch(url + '/api/state')).json();
        const failure = state.events.find(e => ['runtime_error', 'recovery_error', 'failed'].includes(e.type));
        if (failure) throw Error(JSON.stringify(failure) + '\n' + log.slice(-4000));
        return state;
      }
    };
  } catch (error) {
    await stop();
    throw Error('Arranque fallido: ' + log, {cause:error});
  }
}

interface State {
  occupied: number;
  available: number;
  queue: {urgent:string[], background:string[]};
  events: {id:string,type:string,step:number,seq:number}[];
  runs: {id:string,status:string,step:number}[];
}

async function until<T>(read: () => Promise<T | undefined | false>, timeout = 120000): Promise<T> {
  const end = Date.now() + timeout;
  do {
    const result = await read();
    if (result) return result;
    await delay(60);
  } while (Date.now() < end);
  throw Error('Tiempo agotado esperando la condición.');
}

test('Mil esperas liberan los cupos y una sola señal sobrevive al reinicio', {timeout:300000}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'waffle-'));
  let app = await boot(directory);
  try {
    await app.post('limit', {limit:8});
    const {ids} = await app.post('batches', {priority:'background', quantity:1000, steps:2, waitAfterStep:1, stepMs:1});
    assert.equal(ids.length, 1000);
    function allWaiting(s: State) {
      return s.runs.length === 1000 && s.runs.every(r => r.status === 'waiting') && s.available === 8 && s.occupied === 0;
    }
    const parked = await until(async () => {
      const s = await app.state();
      return allWaiting(s) && s;
    }, 240000);
    const beforeRestart = Math.max(...parked.events.map(e => e.seq));
    await app.stop();
    app = await boot(directory);
    assert.ok(allWaiting(await app.state()));
    await app.post('wake', {id:ids[376]});
    const state = await until(async () => {
      const s = await app.state();
      return s.runs.find(r => r.id === ids[376])?.status === 'finished' && s;
    });
    assert.equal(state.runs.filter(r => r.status === 'waiting').length, 999);
    assert.deepEqual(state.queue, {urgent:[], background:[]});
    assert.equal(state.available, 8);
    assert.deepEqual(state.events.filter(e => e.seq > beforeRestart && e.type === 'step_start')
      .map(e => [e.id, e.step]), [[ids[376], 2]]);
  } finally {
    await app.stop();
    await rm(directory, {recursive:true, force:true});
  }
});

test('Un plazo cancela el paso activo y libera su cupo para el siguiente agente', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'waffle-deadline-'));
  const app = await boot(directory);
  try {
    await app.post('limit', {limit:1});
    const {ids:[first]} = await app.post('batches', {
      quantity:1, steps:3, stepMs:15000, deadlineMs:1500, priority:'background'
    });
    await until(async () => (await app.state()).occupied === 1);
    const {ids:[next]} = await app.post('batches', {quantity:1, steps:1, stepMs:1, priority:'urgent'});
    const state = await until(async () => {
      const s = await app.state();
      return s.runs.find(r => r.id === next)?.status === 'finished' && s;
    }, 8000);
    assert.equal(state.available, 1);
    assert.ok(state.events.some(e => e.id === first && e.step === 1));
    assert.ok(!state.events.some(e => e.id === first && e.step > 1));
  } finally {
    await app.stop();
    await rm(directory, {recursive:true, force:true});
  }
});

test('El panel muestra al urgente entre los dos pasos de fondo', {timeout:60000}, async () => {
  const {chromium} = await import('playwright');
  const directory = await mkdtemp(join(tmpdir(), 'waffle-browser-'));
  const app = await boot(directory);
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(app.url);
    await page.locator('#limit').fill('1');
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/limit') && r.ok()),
      page.locator('#limit-form button').click()
    ]);
    await page.locator('#batch-form summary').click();
    async function launch(priority: string, steps: number, ms: number) {
      await page.locator('[name=priority]').selectOption(priority);
      await page.locator('[name=steps]').fill(String(steps));
      await page.locator('[name=stepMs]').fill(String(ms));
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/batches') && r.ok()),
        page.locator('#batch-form button').click()
      ]);
      const latest = (await app.state()).runs.at(-1);
      assert.ok(latest);
      return latest.id;
    }
    const background = await launch('background', 2, 2500);
    await until(async () => (await app.state()).events.some(e => e.id === background && e.type === 'step_start'));
    const urgent = await launch('urgent', 1, 20);
    await until(async () => (await app.state()).runs.every(r => r.status === 'finished'));
    const rows = await until(async () => {
      const entries = await page.locator('#events-body tr').evaluateAll(nodes =>
        nodes.map(n => Array.from(n.querySelectorAll('td'), c => c.textContent)));
      return entries.filter(r => r[3] === 'Finalizada').length === 2 && entries.reverse();
    }, 10000);
    const starts = rows.filter(r => r[3] === 'Inicio de paso').map(r => [r[2], r[4]]);
    assert.deepEqual(starts, [[background,'1'],[urgent,'1'],[background,'2']]);
    assert.ok(rows.some(r => r[2] === background && r[3] === 'Cedió el cupo'));
    assert.ok(rows.some(r => r[2] === background && r[3] === 'Reanudada'));
  } finally {
    await browser?.close();
    await app.stop();
    await rm(directory, {recursive:true, force:true});
  }
});

test('Un temporizador persistido despierta solo su espera después de reiniciar', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'waffle-timer-'));
  let app = await boot(directory);
  try {
    const {ids:[id]} = await app.post('batches', {
      quantity:1, priority:'urgent', steps:2, stepMs:10, waitAfterStep:1, waitMs:1000
    });
    await until(async () => (await app.state()).runs[0]?.status === 'waiting');
    await app.stop();
    await delay(1100);
    app = await boot(directory);
    const state = await until(async () => {
      const s = await app.state();
      return s.runs[0]?.status === 'finished' && s;
    }, 10000);
    assert.deepEqual(state.events.filter(e => e.type === 'step_start').map(e => [e.id,e.step]), [[id,1],[id,2]]);
    assert.equal(state.events.filter(e => e.type === 'wake').length, 1);
  } finally {
    await app.stop();
    await rm(directory, {recursive:true, force:true});
  }
});

test('Un paso interrumpido se reconcilia antes de completar el lote', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'waffle-interrumpido-'));
  let app = await boot(directory);
  try {
    await app.post('limit', {limit:1});
    const {ids} = await app.post('batches', {quantity:2, priority:'background', steps:2, stepMs:450});
    await until(async () => (await app.state()).occupied === 1);
    await delay(100);
    await app.stop();
    app = await boot(directory);
    const state = await until(async () => {
      const s = await app.state();
      assert.ok(s.occupied <= 1);
      return s.runs.every(r => r.status === 'finished') && s;
    }, 15000);
    assert.deepEqual(state.runs.map(r => [r.id,r.step]), ids.map((id: string) => [id,2]));
    assert.equal(state.available, 1);
  } finally {
    await app.stop();
    await rm(directory, {recursive:true, force:true});
  }
});

test('el panel aplica la política y mide un escenario completo', {timeout:60000}, async () => {
  const {chromium} = await import('playwright');
  const directory = await mkdtemp(join(tmpdir(), 'waffle-policy-'));
  const app = await boot(directory);
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(app.url);
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[name=quantum]')?.value === '0');
    await page.locator('[name=mode]').selectOption('weighted');
    await page.locator('[name=order]').selectOption('deadline');
    await page.locator('[name=quantum]').fill('1');
    await page.locator('[name=reserved]').fill('1');
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/policy') && r.ok()),
      page.locator('#policy-form button').click(),
    ]);
    await page.getByText('Comparar políticas con la misma carga').click();
    await page.locator('#scenario').click();
    await page.locator('#scenario-results li').waitFor({timeout:45000});
    const line = await page.locator('#scenario-results li').textContent();
    assert.match(line!, /Pesos 4:1.*vencimiento.*P95 de espera urgente \d+ ms.*Pasos de fondo en 3 s \d+/);
    assert.equal((await app.state()).runs.filter(r => r.status === 'finished').length, 10);
  } finally {
    await browser?.close();
    await app.stop();
    await rm(directory, {recursive:true, force:true});
  }
});

test('submit API deduplicates, validates and dispatches through the application runner', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'run-api-'));
  const runnerModule = join(directory, 'runner.mjs');
  await writeFile(runnerModule, `export default {
    async run({input, agent}) { return {state:'completed', output:{input, agent}}; },
    async recover() { return 'retry'; }
  }`);
  const app = await boot(directory, runnerModule);
  try {
    const submit = (data: unknown, key?: string) => fetch(app.url + '/api/runs', {
      method:'POST', body:JSON.stringify(data),
      headers:{'content-type':'application/json', ...(key ? {'idempotency-key':key} : {})}
    });
    const body = { input: 'hello', agent: { model: 'test', instructions: '', tools: [], skills: [] } };
    const [first, retry] = await Promise.all([submit(body, 'same'), submit(body, 'same')]);
    assert.equal(first.status, 201);
    assert.equal(retry.status, 201);
    const { id } = await first.json();
    assert.deepEqual(await retry.json(), { id });
    assert.equal(first.headers.get('location'), '/api/runs/' + id);
    const url = app.url + first.headers.get('location');
    await until(async () => {
      const run = await (await fetch(url)).json();
      if (run.status !== 'finished') return false;
      assert.deepEqual(run.output, body);
      return true;
    }, 2000);
    assert.equal((await submit({...body, priority:51}, 'same')).status, 409);
    for (const invalid of [{priority:101}, {priority:1.5}, {steps:3}, {agent:'preset'}, {deadlineAt:'yesterday'}]) {
      assert.equal((await submit({...body, ...invalid})).status, 400);
    }
    const expired = await submit({...body, deadlineAt:'2020-01-01T00:00:00Z'});
    assert.equal((await (await fetch(app.url + expired.headers.get('location'))).json()).status, 'cancelled');
    assert.equal((await fetch(app.url + '/api/runs/missing')).status, 404);
  } finally {
    await app.stop();
    await rm(directory, {recursive:true, force:true});
  }
});
