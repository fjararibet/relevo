import {isLoopback, loadAccess} from './access.ts';
import {createHostMonitor} from './resources.ts';
import {exampleTitle, samples} from './sample-work.ts';
import {randomUUID} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {createHttp} from './http.ts';
import {PiDurableAdapter, PiDurableRuntime} from './durable.ts';
import {ArchivoCredenciales, Credenciales, crearModelos} from './modelos.ts';
import {recipes} from './policy.ts';
import {Scheduler} from './scheduler.ts';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Puerto inválido');
// Días que se conservan las ejecuciones terminadas y sus eventos. Admite decimales; con 0 no se borra nada.
const retentionDays = Number(process.env.RETENTION_DAYS || 30);
if (!Number.isFinite(retentionDays) || retentionDays < 0) throw Error('RETENTION_DAYS inválido');
const access = loadAccess();
const directory = resolve(process.env.DATA_DIR || 'data');
await mkdir(directory, {recursive:true});
// Credenciales en DATA_DIR (fuera del repositorio), nunca en las bases durables.
const store = new ArchivoCredenciales(join(directory, 'credenciales.json'));
const models = crearModelos({credentials: store});
// Identificador estable de esta instalación, que algunos OAuth piden (por ejemplo, Sign in with ChatGPT).
const devicePath = join(directory, 'dispositivo');
let device = (await readFile(devicePath, 'utf8').catch(() => '')).trim();
if (!device) {
  device = randomUUID();
  await writeFile(devicePath, device, {mode: 0o600});
}
const credentials = new Credenciales(models, store, () => device);
const adapter = await PiDurableAdapter.open({path:join(directory, 'pi.sqlite'), models});
const runtime = new PiDurableRuntime(adapter);
const scheduler = new Scheduler(join(directory, 'queue.sqlite'), 2, runtime, {retentionMs: retentionDays * 86_400_000});
for (const {execId} of adapter.recovered) {
  if (scheduler.status(execId) === 'cancelled') await runtime.cancelParked(execId);
}
await runtime.connect((id, step) => {
  if (scheduler.wake(id, step)) return true;
  const status = scheduler.status(id);
  return status === 'finished' || status === 'cancelled' || status === 'failed';
});
// Flota de ejemplo para el monitor: ocho casos ficticios que corren con el modelo simulado, sin credenciales.
if (process.env.SAMPLE_FLEET === '1') {
  for (const item of samples) {
    if (scheduler.hasBatch(item.title)) continue;
    scheduler.batch({quantity: 1, priority: item.urgent ? 0 : 100, steps: 5, ...(item.waiting ? {waitAfterStep: 2} : {}),
      agent: {provider: 'sim', modelId: 'sim-1', prompt: item.title}});
  }
}
const observeHost = createHostMonitor();
const server = createHttp({
  submit: (input, key) => scheduler.submit(input, key),
  getRun: id => scheduler.getRun(id),
  hold: (id, pause) => scheduler.hold(id, pause),
  cancel: id => scheduler.cancel(id),
  setPriority: (id, priority) => scheduler.setPriority(id, priority),
  setDrain: on => {
    scheduler.setDrain(on);
    const {draining, occupied, safeToRestart} = scheduler.snapshot();
    return {draining, occupied, safeToRestart};
  },
  finishedRuns: page => scheduler.finishedRuns(page),
  eventsBefore: page => scheduler.eventsBefore(page),
  chat: id => adapter.chat(id),
  steer: (id, text, key) => adapter.steer(id, text, key),
  state: () => ({...scheduler.snapshot(), host: observeHost()}),
  policy: () => ({policy: scheduler.getPolicy(), recipes}),
  setPolicy: policy => scheduler.setPolicy(policy),
  setResourceTargets: config => scheduler.setResourceTargets(config),
  setLimit: n => scheduler.setLimit(n),
  batch: async ({model, prompt, sample, ...input}) => {
    if (sample !== undefined) {
      const title = exampleTitle(sample);
      if (!title) throw new RangeError('Caso de ejemplo desconocido.');
      return scheduler.batch({...input, agent: {provider: 'sim', modelId: 'sim-1', prompt: title}});
    }
    if (model === undefined) return scheduler.batch(input);
    const ref = await credentials.validarModelo(model);
    return scheduler.batch({...input, agent: {...ref, prompt: prompt ?? ''}});
  },
  credentials,
  wake: async id => (await runtime.signal(id)) === 'delivered'
}, access);
server.listen(port, access.host, () => {
  const address = server.address();
  if (address && typeof address === 'object') console.log('http://127.0.0.1:' + address.port);
  if (!isLoopback(access.host) && !access.token) {
    console.warn('Aviso: el servidor escucha en ' + access.host + ' sin ACCESS_TOKEN. Cualquiera en la red puede usarlo.');
  }
});
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  const closed = new Promise<void>(resolve => server.close(() => resolve()));
  // Disconnect polling clients before disposing of the scheduler they read.
  server.closeAllConnections();
  await closed;
  scheduler.close({abortActive:false});
  await adapter.close();
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
