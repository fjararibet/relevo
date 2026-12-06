export interface SessionOptions {
  client: string;
  label?: string;
  priority?: number;
  deadlineAt?: string | null;
}

export interface SessionView {
  id: string;
  client: string;
  label: string | null;
  priority: number;
  status: 'waiting' | 'queued' | 'running' | 'cancelling' | 'cancelled' | 'finished' | 'failed';
  turn: number;
  manualHold: boolean;
  position: number | null;
  heartbeatMs: number;
  leaseExpiresAt: number | null;
}

export interface Session {
  readonly options: SessionOptions;
  view: SessionView;
}

class HttpError extends Error {
  constructor(readonly status: number, readonly view: Partial<SessionView>, detail?: string) {
    super('Relevo HTTP ' + status + (detail ? ': ' + detail : ''));
  }
}

async function request(path: string, body?: object, signal?: AbortSignal): Promise<SessionView> {
  const base = (process.env.RELEVO_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
  const headers: Record<string, string> = {};
  if (body) headers['content-type'] = 'application/json';
  if (process.env.RELEVO_TOKEN) headers.authorization = 'Bearer ' + process.env.RELEVO_TOKEN;
  const stop = new AbortController();
  const abort = () => stop.abort(signal?.reason);
  const timer = setTimeout(() => stop.abort(), body ? 5000 : 15000);
  signal?.addEventListener('abort', abort, {once: true});
  try {
    signal?.throwIfAborted();
    const res = await fetch(base + '/api/sessions' + path, {
      method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body), signal: stop.signal,
    });
    const data = await res.json();
    if (!res.ok) throw new HttpError(res.status, data, data?.error);
    return data;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof HttpError) throw error;
    throw new Error('Relevo no responde con una respuesta válida en ' + base, {cause: error});
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function openSession(options: SessionOptions): Promise<Session> {
  return {options: {...options}, view: await request('', options)};
}

function command(session: Session, action: string, body: object) {
  return request('/' + session.view.id + '/' + action, body);
}

export async function waitTurn(session: Session, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const ask = () => command(session, 'turn', {turn: session.view.turn});
  let view: SessionView;
  try {
    view = await ask();
  } catch (error) {
    if (!(error instanceof HttpError) || !(error.status === 404 ||
      (error.status === 409 && error.view.status === 'cancelled'))) throw error;
    session.view = (await openSession(session.options)).view;
    signal?.throwIfAborted();
    view = await ask();
  }
  const turn = session.view.turn;
  while (view.status === 'queued' && view.turn === turn) {
    view = await request('/' + view.id + '?wait=10000', undefined, signal);
  }
  signal?.throwIfAborted();
  if (view.status !== 'running' || view.turn !== turn || (view.leaseExpiresAt ?? 0) <= Date.now()) {
    throw new Error('El turno no tiene un cupo vigente.');
  }
  return session.view = view;
}

export async function release(session: Session, next: 'continue' | 'idle' | 'done' | 'failed' = 'idle', error?: string) {
  return session.view = await command(session, 'release', {turn: session.view.turn, next, error});
}

export function heartbeat(session: Session) {
  return command(session, 'heartbeat', {turn: session.view.turn});
}

export async function cancel(session: Session) {
  try {
    return session.view = await command(session, 'cancel', {});
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 409 || error.view.turn !== session.view.turn ||
      !['running', 'cancelling'].includes(error.view.status ?? '')) throw error;
    return release(session, 'done');
  }
}

export async function withTurn<T>(session: Session, fn: (signal: AbortSignal) => T | Promise<T>, signal?: AbortSignal): Promise<T> {
  let view: SessionView;
  try {
    view = await waitTurn(session, signal);
  } catch (error) {
    await cancel(session);
    throw error;
  }
  const stop = new AbortController();
  const abort = () => stop.abort(signal?.reason);
  signal?.addEventListener('abort', abort, {once: true});
  let timer: ReturnType<typeof setTimeout>;
  let finished = false;
  async function pulse() {
    try {
      const next = await heartbeat(session);
      if (next.turn !== view.turn || next.status !== 'running' || (next.leaseExpiresAt ?? 0) <= Date.now()) {
        throw new Error('Relevo retiró el permiso del turno.');
      }
      if (!finished) timer = setTimeout(pulse, next.heartbeatMs);
    } catch (error) {
      stop.abort(error);
    }
  }
  timer = setTimeout(pulse, view.heartbeatMs);
  try {
    signal?.throwIfAborted();
    const result = await fn(stop.signal);
    stop.signal.throwIfAborted();
    return result;
  } finally {
    finished = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    await release(session);
  }
}
