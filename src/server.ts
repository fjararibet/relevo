#!/usr/bin/env node
import {isLoopback, loadAccess} from './access.ts';
import {launcherName} from './launcher-names.ts';
import {scenarios, demoStepMs} from './escenarios.ts';
import {Avisos} from './avisos.ts';
import {createHostMonitor} from './resources.ts';
import {exampleTitle, samples, sdkPackages, sdkScopes} from './sample-work.ts';
import {randomUUID} from 'node:crypto';
import {mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {createHttp} from './http.ts';
import {loadToolsConfig, opensTools, openToolbox} from './herramientas.ts';
import {PiDurableAdapter, PiDurableRuntime} from './durable.ts';
import {ArchivoCatalogos, ArchivoCredenciales, Credenciales, ModelosRechazados, crearModelos} from './modelos.ts';
import {recipes} from './policy.ts';
import {Scheduler} from './scheduler.ts';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Puerto inválido');
// Días que se conservan las ejecuciones terminadas y sus eventos. Admite decimales; con 0 no se borra nada.
const retentionDays = Number(process.env.RETENTION_DAYS || 30);
if (!Number.isFinite(retentionDays) || retentionDays < 0) throw Error('RETENTION_DAYS inválido');
const access = loadAccess();
// Desde el repositorio (`npm start`) los datos quedan en ./data. Instalado (`npx relevo-ai`) van a ~/.relevo,
// para no crear bases en la carpeta donde se lance el comando.
const fromSource = import.meta.filename.endsWith('.ts');
const directory = resolve(process.env.DATA_DIR || (fromSource ? 'data' : join(homedir(), '.relevo')));
await mkdir(directory, {recursive:true});
// Credenciales en DATA_DIR (fuera del repositorio), nunca en las bases durables.
const store = new ArchivoCredenciales(join(directory, 'credenciales.json'));
const observeHost = createHostMonitor();
let demo:ReturnType<typeof scenarios>|undefined;
const state = () => ({...scheduler.snapshot(), host: observeHost(), ...(demo?{demoScene:demo.state(),canResetDemo:true,demoStepMs}:{}), sdkDemo:{packages:sdkPackages,scopes:sdkScopes}});
// Quien mira el estado se entera de cada cambio sin preguntar. El scheduler y las credenciales se crean después.
const avisos: Avisos = new Avisos({state, host: () => ({host: observeHost(), resources: scheduler.resources()})});
const ended = new Set(['finished', 'failed', 'cancelled']);
// Lo aprendido de cada cuenta vive junto a su credencial: el catálogo que informa el proveedor y los modelos que rechazó.
const catalogos = new ArchivoCatalogos(join(directory, 'catalogos.json'));
const rechazos = await ModelosRechazados.abrir(join(directory, 'modelos-rechazados.json'));
const models = crearModelos({credentials: store, catalogos, rechazos});
// Identificador estable de esta instalación, que algunos OAuth piden (por ejemplo, Sign in with ChatGPT).
const devicePath = join(directory, 'dispositivo');
let device = (await readFile(devicePath, 'utf8').catch(() => '')).trim();
if (!device) {
  device = randomUUID();
  await writeFile(devicePath, device, {mode: 0o600});
}
const credentials: Credenciales = new Credenciales(models, store, () => device,
  {catalogos, rechazos, alAvanzarLogin: () => avisos.changed(false)});
// Primero el catálogo guardado de cada cuenta, sin red; la consulta al proveedor sigue en segundo plano.
await models.refresh({allowNetwork: false});
void credentials.refrescarCatalogos();
// Herramientas que habilitó quien instala. Con ellas un agente puede actuar sobre esta máquina.
const toolsPath = process.env.TOOLS_CONFIG ? resolve(process.env.TOOLS_CONFIG) : join(directory, 'herramientas.json');
const toolsConfig = await loadToolsConfig(toolsPath);
if (opensTools(toolsConfig) && !isLoopback(access.host) && !access.token) {
  throw new Error('Hay herramientas habilitadas en ' + toolsPath + ' y el servidor escucha en ' + access.host +
    ' sin ACCESS_TOKEN: cualquiera en la red podría ejecutar comandos aquí. Define ACCESS_TOKEN o escucha en 127.0.0.1.');
}
const toolbox = await openToolbox(toolsConfig);
const workspaces = join(directory, 'workspaces');
const adapter = await PiDurableAdapter.open({path:join(directory, 'pi.sqlite'), models, tools: toolbox.registrations, workspaceRoot: workspaces});
const ownTools = [{name: 'anotar', description: 'Registra un avance intermedio del trabajo.', source: 'scheduler'}];
const runtime = new PiDurableRuntime(adapter);
const scheduler: Scheduler = new Scheduler(join(directory, 'queue.sqlite'), 2, runtime,
  {resourceSampleMs: process.env.SAMPLE_FLEET === '1' ? 500 : undefined, retentionMs: retentionDays * 86_400_000, onChange: () => {avisos.changed();demo?.schedule()}, onPurge: ids => {
    // La carpeta de trabajo se va con la ejecución. Su conversación queda en pi.sqlite: Pi Durable no ofrece cómo borrarla.
    for (const id of ids) void rm(join(workspaces, id), {recursive: true, force: true}).catch(error => console.error('Carpeta de trabajo', id, error));
  }});
for (const {execId} of adapter.recovered) {
  if (scheduler.status(execId) === 'cancelled') await runtime.cancelParked(execId);
}
await runtime.connect((id, step) => {
  if (scheduler.wake(id, step)) return true;
  const status = scheduler.status(id);
  return status === 'finished' || status === 'cancelled' || status === 'failed';
});
// La flota inicial solo carga ejemplos autónomos. Los casos con señal se lanzan a pedido.
if (process.env.SAMPLE_FLEET === '1') {
  for (const item of samples) {
    if (item.waiting || scheduler.hasBatch(item.title)) continue;
    scheduler.batch({quantity: 1, priority: item.urgent ? 0 : 100, steps: 5,
      agent: {provider: 'sim', modelId: 'sim-1', demoPauseMs: demoStepMs, prompt: item.title}});
  }
}
const demoInbox=join(directory,'demo-pendiente.json');
if(process.env.SAMPLE_FLEET==='1'){
  demo=scenarios(scheduler,()=>avisos.changed());
  const inbox=await readFile(demoInbox,'utf8').catch((err:NodeJS.ErrnoException)=>{if(err.code!=='ENOENT')throw err;return null});
  if(inbox){demo.recoverInbox(JSON.parse(inbox));await rm(demoInbox)}
}
const server = createHttp({
  scenario:demo?.start,
  sessions: scheduler,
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
  // Una ejecución que la retención borró ya no se muestra, aunque Pi Durable conserve su conversación.
  chat: async id => scheduler.status(id) ? adapter.chat(id) : undefined,
  steer: async (id, text, key) => scheduler.status(id) ? adapter.steer(id, text, key) : undefined,
  state,
  watch: res => avisos.watch(res),
  follow: (id, res) => avisos.follow(res, {event: 'run', read: () => scheduler.getRun(id), ended: run => ended.has(run.status)}),
  // Sin conexión iniciada el registro es `null`: se envía y se cierra.
  followLogin: res => void avisos.follow(res, {event: 'login', read: () => credentials.estadoLogin(), ended: login => login?.estado !== 'en_curso'}),
  policy: () => ({policy: scheduler.getPolicy(), recipes}),
  setPolicy: policy => scheduler.setPolicy(policy),
  setResourceTargets: config => scheduler.setResourceTargets(config),
  setLimit: n => scheduler.setLimit(n),
  tools: () => ({tools: [...ownTools, ...toolbox.catalog], servers: toolbox.servers(), workspaces, config: toolsPath}),
  batch: async ({model, prompt, sample, tools, ...input}) => {
    if (sample !== undefined) {
      const title = exampleTitle(sample);
      if (!title) throw new RangeError('Caso de ejemplo desconocido.');
      return scheduler.batch({...input, agent: {provider: 'sim', modelId: 'sim-1', prompt: title}});
    }
    const nameForRun = (serial: number) => launcherName(input.priority, serial, prompt);
    if (model === undefined) return scheduler.batch({...input, nameForRun});
    const ref = await credentials.validarModelo(model);
    const missing = tools?.find(name => !adapter.toolNames.includes(name));
    if (missing !== undefined) throw new RangeError('Herramienta no disponible: ' + missing + '.');
    return scheduler.batch({...input, nameForRun, agent: {...ref, prompt: prompt ?? '', ...(tools ? {tools} : {})}});
  },
  credentials,
  wake: async id => (await runtime.signal(id)) === 'delivered'
}, access);
server.listen(port, access.host, () => {
  const address = server.address();
  if (address && typeof address === 'object') console.log('http://127.0.0.1:' + address.port);
  console.log('Datos en ' + directory);
  if (!isLoopback(access.host) && !access.token) {
    console.warn('Aviso: el servidor escucha en ' + access.host + ' sin ACCESS_TOKEN. Cualquiera en la red puede usarlo.');
  }
});
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  const closed = new Promise<void>(resolve => server.close(() => resolve()));
  // Disconnect clients before disposing of the scheduler they read.
  const pendingDemo=demo?.state();
  if(pendingDemo?.pendingIncident)await writeFile(demoInbox,JSON.stringify(pendingDemo),{mode:0o600});
  demo?.close();
  avisos.close();
  scheduler.closeWaits();
  server.closeAllConnections();
  await closed;
  scheduler.close({abortActive:false});
  await adapter.close();
  await toolbox.close();
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
