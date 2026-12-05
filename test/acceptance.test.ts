import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

async function boot(directory: string) {
  const child = spawn(process.execPath, ['src/server.ts'], {
    env: {...process.env, PORT:'0', DATA_DIR:directory}, stdio:['ignore','pipe','pipe']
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
      async state() { return (await fetch(url + '/api/state')).json() as Promise<State>; }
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
    await until(async () => allWaiting(await app.state()), 240000);
    await app.stop();
    app = await boot(directory);
    assert.ok(allWaiting(await app.state()));
    await app.post('wake', {id:ids[376]});
    const state = await until(async () => {
      const s = await app.state();
      return s.runs.find(r => r.id === ids[376])?.status === 'completed' && s;
    });
    assert.equal(state.runs.filter(r => r.status === 'waiting').length, 999);
    assert.deepEqual(state.queue, {urgent:[], background:[]});
    assert.equal(state.available, 8);
  } finally {
    await app.stop();
    await rm(directory, {recursive:true, force:true});
  }
});
