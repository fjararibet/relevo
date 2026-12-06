import {createHostMonitor} from './resources.ts';
import {pathToFileURL} from 'node:url';
import type {RunRunner} from './runs.ts';
import {randomUUID} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {createHttp} from './http.ts';
import {PiDurableAdapter, PiDurableRuntime} from './durable.ts';
import {ArchivoCredenciales, Credenciales, crearModelos} from './modelos.ts';
import {Scheduler} from './scheduler.ts';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Puerto inválido');
const directory = resolve(process.env.DATA_DIR || 'data');
await mkdir(directory, {recursive:true});
const runner: RunRunner | undefined = process.env.RUNNER_MODULE
  ? (await import(pathToFileURL(resolve(process.env.RUNNER_MODULE)).href)).default
  : undefined;
if (process.env.RUNNER_MODULE && (typeof runner?.run !== 'function' || typeof runner?.recover !== 'function')) {
  throw new Error('RUNNER_MODULE must export a default runner with run and recover methods');
}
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
const cancelParked = async (id: string) => { await adapter.abort(id, 'deadline'); };
const scheduler = new Scheduler(join(directory, 'queue.sqlite'), 2, {
  runStep: step => runtime.runStep(step),
  recoverStep: step => runtime.recoverStep(step),
  cancelParked
}, runner);
for (const {execId} of adapter.recovered) {
  if (scheduler.status(execId) === 'cancelled') await cancelParked(execId);
}
await runtime.connect((id, step) => {
  if (scheduler.wake(id, step)) return true;
  const status = scheduler.status(id);
  return status === 'finished' || status === 'cancelled' || status === 'failed';
});
if(process.env.SAMPLE_FLEET==="1"){
  const {samples}=await import('./sample-work.ts');
  const known=new Set(scheduler.snapshot().runs.map(r=>r.title));
  for(const item of samples)if(!known.has(item.title))scheduler.batch({quantity:1,priority:item.urgent?"urgent":"background",steps:5,
    ...(item.waiting?{waitAfterStep:2}:{}),agent:{provider:"sim",modelId:"sim-1",prompt:item.title}});
}
const observeHost = createHostMonitor();
const server = createHttp({
  submit: (input, key) => scheduler.submit(input, key),
  getRun: id => scheduler.getRun(id),
  hold:(id,pause)=>scheduler.hold(id,pause),
  chat: id=>adapter.chat(id),
  steer: (id,text,key)=>adapter.steer(id,text,key),
  state: () => ({...scheduler.snapshot(), host: observeHost()}),
  setPolicy: policy => scheduler.setPolicy(policy),
  setResourceTargets: config => scheduler.setResourceTargets(config),
  setLimit: n => scheduler.setLimit(n),
  batch: async ({model, prompt, ...input}) => {
    if (model === undefined) return scheduler.batch(input);
    const ref = await credentials.validarModelo(model);
    return scheduler.batch({...input, agent: {...ref, prompt: prompt ?? ''}});
  },
  credentials,
  wake: async id => scheduler.getRun(id) ? scheduler.wake(id) : (await runtime.signal(id)) === 'delivered'
});
server.listen(port, process.env.HOST || '0.0.0.0', () => {
  const address = server.address();
  if (address && typeof address === 'object') console.log('http://127.0.0.1:' + address.port);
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
