import type {Scheduler} from './scheduler.ts';
import type {ResourceConfig} from './resources.ts';
import {InvalidSubmission, SubmissionConflict, parseSubmission, parseSessionRequest, parseSessionCommand, type Submission} from './runs.ts';
import type {Recipe, SchedulingPolicy} from './policy.ts';
import {createServer} from 'node:http';
import type {IncomingMessage} from 'node:http';
import {readFile} from 'node:fs/promises';
import type {Credenciales} from './modelos.ts';
import {authorized, knownHost, knownOrigin, loginPage, sessionCookie, type Access} from './access.ts';

export interface Batch {
  quantity: number;
  /** 0 es la más urgente y 100 la menos. */
  priority: number;
  steps: number;
  stepMs: number;
  deadlineMs?: number;
  waitAfterStep?: number;
  waitMs?: number;
  /** `proveedor/modelo`; sin él, el agente simulado. */
  model?: string;
  prompt?: string;
  /** Identificador de un caso de ejemplo local, que corre con el modelo simulado. Excluye a `model`. */
  sample?: string;
}

export interface Controls {
  sessions: Pick<Scheduler, 'openSession' | 'sessionCommand' | 'pollSession'>;
  chat(id:string): Promise<unknown>;
  steer(id:string,text:string,key:string): Promise<unknown>;
  submit(input: Submission, key?: string): string;
  getRun(id: string): unknown;
  state(): unknown;
  policy(): {policy: SchedulingPolicy; recipes: readonly Recipe[]};
  /** Valida la política completa; lanza `RangeError` si no es válida. */
  setPolicy(policy: unknown): void;
  setResourceTargets(config: ResourceConfig): void;
  setLimit(limit: number): void;
  batch(input: Batch): string[] | Promise<string[]>;
  hold(id:string,pause:boolean):boolean;
  wake(id: string): Promise<boolean>;
  credentials?: Pick<Credenciales, 'estado' | 'estadoLogin' | 'guardarClave' | 'cerrarSesion' | 'iniciarLogin' | 'responderLogin' | 'cancelarLogin'>;
}

class RequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function jsonObject(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new RequestError(415, 'Se requiere application/json.');
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > maxBytes) throw new RequestError(413, 'Solicitud demasiado grande.');
    chunks.push(chunk);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString());
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch { /* invalid body */ }
  throw new RequestError(400, 'Se esperaba un objeto JSON.');
}

/** Etiquetas para las personas. El scheduler solo conoce el número. */
const priorityLabels: Record<string, number> = {urgent: 0, background: 100};

function integer(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new RequestError(400, name + ' debe ser un entero entre ' + min + ' y ' + max + '.');
  }
  return value;
}

/** Sin `access`, el servidor acepta solo solicitudes locales y no pide clave. */
export function createHttp(controls: Controls, access: Access = {host: '127.0.0.1', origins: new Set()}) {
  return createServer(async (req, res) => {
    function json(status: number, data: unknown) {
      res.writeHead(status, {'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
      res.end(JSON.stringify(data));
    }
    try {
      const route = req.url?.split('?')[0] ?? '';
      if (!knownHost(access, req)) throw new RequestError(403, 'Host desconocido.');
      if (req.method === 'POST' && !knownOrigin(access, req)) throw new RequestError(403, 'Origen desconocido.');
      if (access.token && req.method === 'POST' && route === '/api/login') {
        const cookie = sessionCookie(access, req, (await jsonObject(req, 4096)).token);
        if (!cookie) throw new RequestError(401, 'Clave incorrecta.');
        res.setHeader('Set-Cookie', cookie);
        return json(200, {ok:true});
      }
      if (!authorized(access, req)) {
        if (req.method !== 'GET' || route.startsWith('/api/')) throw new RequestError(401, 'Falta la clave de acceso.');
        res.writeHead(401, {'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
        return res.end(loginPage);
      }
      if (req.method === 'GET') {
        const session = /^\/api\/sessions\/([a-zA-Z0-9_-]+)$/.exec(route);
        if (session) {
          const query = new URLSearchParams(req.url?.split('?')[1]);
          const raw = query.get('wait') ?? '0';
          if (!/^\d+$/.test(raw)) throw new RequestError(400, 'Invalid wait');
          const wait = integer(Number(raw), 'wait', 0, 30000);
          const controller = new AbortController();
          const abort = () => controller.abort();
          res.once('close', abort);
          try {
            const view = await controls.sessions.pollSession(session[1], wait, controller.signal);
            if (!res.destroyed) return view ? json(200, view) : json(404, {error:'Unknown external session'});
            return;
          } finally {
            res.off('close', abort);
          }
        }
        const chat=/^\/api\/runs\/([a-zA-Z0-9_-]+)\/chat$/.exec(route);
        if (chat) {const data=await controls.chat(chat[1]);return data?json(200,data):json(404,{error:"Sin conversación Pi Durable para esta ejecución."})}
        if (route === '/api/state') return json(200, controls.state());
        if (route === '/api/policy') return json(200, controls.policy());
        const run = /^\/api\/runs\/([^/]+)$/.exec(route);
        if (run) {
          const record = controls.getRun(run[1]);
          return record ? json(200, record) : json(404, {error:'Unknown run'});
        }
        if (route === '/api/credentials/login' && controls.credentials) return json(200, controls.credentials.estadoLogin());
        if (route === '/api/credentials' && controls.credentials) return json(200, await controls.credentials.estado());
        const name = route === '/' ? 'index.html' : route.slice(1);
        if (/^[\w-]+\.(html|css|js)$/.test(name)) {
          const mime = name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript';
          const file = await readFile(new URL('../public/' + name, import.meta.url)).catch(() => null);
          if (file) {
            res.writeHead(200, {'content-type': mime + '; charset=utf-8'});
            return res.end(file);
          }
        }
      }
      if (req.method === 'POST') {
        const input = await jsonObject(req, route === '/api/runs' ? 1024 * 1024 : 65536);
        const chat=/^\/api\/runs\/([a-zA-Z0-9_-]+)\/chat$/.exec(route);
        if(chat){const {text,key}=input;if(typeof text!=="string"||!text.trim()||text.length>8000||typeof key!=="string"||!/^[-a-zA-Z0-9]{8,80}$/.test(key))throw new RequestError(400,"Indicación o clave inválida.");
          const id=await controls.steer(chat[1],text.trim(),key);return id==null?json(409,{error:"La ejecución no admite indicaciones en este momento."}):json(202,{id})}
        if (route === '/api/runs' || route === '/api/sessions') {
          const key = req.headers['idempotency-key'];
          if (key !== undefined && (typeof key !== 'string' || !key.trim())) throw new RequestError(400, 'Invalid Idempotency-Key');
          if (route === '/api/sessions') {
            const session = controls.sessions.openSession(parseSessionRequest(input), key);
            res.setHeader('Location', '/api/sessions/' + session.id);
            return json(201, session);
          }
          const id = controls.submit(parseSubmission(input), key);
          res.setHeader('Location', '/api/runs/' + id);
          return json(201, {id});
        }
        const session = /^\/api\/sessions\/([a-zA-Z0-9_-]+)\/(turn|heartbeat|release|cancel)$/.exec(route);
        if (session) {
          const result = controls.sessions.sessionCommand(session[1], parseSessionCommand(session[2], input));
          return json(result.status, result.body);
        }
        if (route === '/api/resources') {
          if (input.maxSlots !== undefined) integer(input.maxSlots, 'maxSlots', 0, 64);
          if (input.minSlots !== undefined) integer(input.minSlots, 'minSlots', 0, 64);
          controls.setResourceTargets(input);
          return json(200, {ok:true});
        }
        if (route === '/api/limit') {
          if (Object.keys(input).some(key => key !== 'limit')) throw new RequestError(400, 'Solo se admite el campo limit.');
          controls.setLimit(integer(input.limit, 'limit', 0, 64));
          return json(200, {ok:true});
        }
        if (route === '/api/policy') {
          controls.setPolicy(input);
          return json(200, {ok:true});
        }
        const action=/^\/api\/runs\/([a-zA-Z0-9_-]+)\/(pause|resume)$/.exec(route);
        if(action){return controls.hold(action[1],action[2]==="pause")?json(200,{ok:true}):json(409,{error:"La ejecución ya no se puede pausar o reanudar."})}
        if (route === '/api/wake') {
          if (typeof input.id !== 'string') throw new RequestError(400, 'Falta el identificador.');
          if (!await controls.wake(input.id)) throw new RequestError(409, 'La ejecución no está esperando.');
          return json(200, {ok:true});
        }
        const credentials = controls.credentials;
        if (credentials && route.startsWith('/api/credentials/')) {
          const action = route.slice('/api/credentials/'.length);
          if (action === 'key') await credentials.guardarClave(input.provider, input.key);
          else if (action === 'logout') await credentials.cerrarSesion(input.provider);
          else if (action === 'login') credentials.iniciarLogin(input.provider);
          else if (action === 'answer') credentials.responderLogin(input.value);
          else if (action === 'cancel') credentials.cancelarLogin();
          else throw new RequestError(404, 'Ruta desconocida.');
          return json(200, {ok:true});
        }
        if (route === '/api/batches') {
          const priority = typeof input.priority === 'string' && Object.hasOwn(priorityLabels, input.priority)
            ? priorityLabels[input.priority]
            : integer(input.priority, 'priority', 0, 100);
          const steps = integer(input.steps, 'steps', 1, 100);
          if (input.waitMs != null && input.waitAfterStep == null) throw new RequestError(400, 'Indica el paso de espera.');
          let agent: Pick<Batch, 'model' | 'prompt' | 'sample'> = {};
          if (input.sample != null) {
            if (typeof input.sample !== 'string' || input.model != null) throw new RequestError(400, 'Indica un caso de ejemplo o un modelo, no ambos.');
            agent = {sample: input.sample};
          } else if (input.model != null) {
            if (typeof input.model !== 'string') throw new RequestError(400, 'Modelo inválido.');
            if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 20000) {
              throw new RequestError(400, 'Escribe la instrucción del agente (hasta 20.000 caracteres).');
            }
            agent = {model: input.model, prompt: input.prompt};
          }
          const ids = await controls.batch({
            ...agent,
            priority, steps, quantity: integer(input.quantity, 'quantity', 1, 1000),
            stepMs: integer(input.stepMs ?? 1500, 'stepMs', 1, 60000),
            deadlineMs: input.deadlineMs == null ? undefined : integer(input.deadlineMs, 'deadlineMs', 1, 86400000),
            waitMs: input.waitMs == null ? undefined : integer(input.waitMs, 'waitMs', 1, 86400000),
            waitAfterStep: input.waitAfterStep == null ? undefined : integer(input.waitAfterStep, 'waitAfterStep', 1, steps)
          });
          return json(201, {ids});
        }
      }
      json(404, {error:'Ruta desconocida.'});
    } catch (error) {
      if (error instanceof InvalidSubmission) return json(400, {error:error.message});
      if (error instanceof SubmissionConflict) return json(409, {error:error.message});
      // Credenciales y modelos validan con RangeError: es un error de la solicitud, con un mensaje para la página.
      if (error instanceof RangeError) error = new RequestError(400, error.message);
      if (!(error instanceof RequestError)) console.error(error);
      json(error instanceof RequestError ? error.status : 500, {error:error instanceof RequestError ? error.message : 'Error interno.'});
    }
  });
}
