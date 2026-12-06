/**
 * Quién puede hablar con el servidor. Se configura con tres variables de entorno:
 *
 * - `HOST`: interfaz en la que escucha. Por defecto `127.0.0.1`, solo esta máquina.
 * - `PUBLIC_ORIGIN`: orígenes desde los que se abre el panel cuando hay un proxy o un dominio delante, separados por
 *   comas. Por ejemplo, `https://agentes.ejemplo.cl`.
 * - `ACCESS_TOKEN`: clave compartida. Si está definida, toda solicitud debe traerla.
 */
import {createHash, timingSafeEqual} from 'node:crypto';
import type {IncomingMessage} from 'node:http';

export interface Access {
  host: string;
  origins: ReadonlySet<string>;
  token?: string;
}

const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
const cookieName = 'acceso';
const digest = (value: string) => createHash('sha256').update(value).digest();

export const isLoopback = (host: string) => loopback.has(host) || host === '::1';

export function loadAccess(env: NodeJS.ProcessEnv = process.env): Access {
  const origins = new Set<string>();
  for (const value of (env.PUBLIC_ORIGIN ?? '').split(',').map(item => item.trim()).filter(Boolean)) {
    const url = URL.parse(value);
    if (!url || !/^https?:$/.test(url.protocol)) throw new Error('PUBLIC_ORIGIN inválido: ' + value);
    origins.add(url.origin);
  }
  const token = env.ACCESS_TOKEN?.trim() || undefined;
  if (token && token.length < 16) throw new Error('ACCESS_TOKEN debe tener al menos 16 caracteres.');
  return {host: env.HOST?.trim() || '127.0.0.1', origins, token};
}

/**
 * Rechaza un `Host` ajeno. Sin esto, una página externa cuyo dominio resuelva a 127.0.0.1 podría hablar con un
 * servidor local (DNS rebinding). Al escuchar en la red, las direcciones válidas no se conocen de antemano.
 */
export function knownHost(access: Access, req: IncomingMessage): boolean {
  const host = req.headers.host;
  if (!host) return false;
  if ([...access.origins].some(origin => new URL(origin).host === host)) return true;
  if (!isLoopback(access.host)) return true;
  const url = URL.parse('http://' + host);
  return !!url && loopback.has(url.hostname);
}

/** Una solicitud de navegador que cambia estado debe venir del propio panel, por http o https. */
export function knownOrigin(access: Access, req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (access.origins.has(origin)) return true;
  const url = URL.parse(origin);
  return !!url && /^https?:$/.test(url.protocol) && url.host === req.headers.host;
}

/** Sin clave configurada, todo pasa. Con clave, vale `Authorization: Bearer` o la cookie que deja `/api/login`. */
export function authorized(access: Access, req: IncomingMessage): boolean {
  if (!access.token) return true;
  const expected = digest(access.token);
  const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
  if (bearer && timingSafeEqual(digest(bearer), expected)) return true;
  const cookie = new RegExp('(?:^|;\\s*)' + cookieName + '=([0-9a-f]{64})(?:;|$)').exec(req.headers.cookie ?? '')?.[1];
  return !!cookie && timingSafeEqual(Buffer.from(cookie, 'hex'), expected);
}

/** Cookie de sesión para quien presentó la clave correcta, o `null` si no coincide. Guarda el hash, no la clave. */
export function sessionCookie(access: Access, req: IncomingMessage, token: unknown): string | null {
  if (!access.token || typeof token !== 'string' || !timingSafeEqual(digest(token), digest(access.token))) return null;
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return cookieName + '=' + digest(access.token).toString('hex') + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000' + secure;
}

/** Página que pide la clave. Es autónoma: sin clave no se sirve ningún otro archivo. */
export const loginPage = `<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Acceso al scheduler</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #1a1b1e; color: #f2f0ed; font: 16px system-ui, sans-serif; }
  form { display: grid; gap: 12px; width: min(360px, 90vw); background: #242529; padding: 24px; border-radius: 10px; }
  h1 { font-size: 20px; margin: 0; }
  label { display: grid; gap: 6px; color: #c6c5cb; }
  input, button { font: inherit; color: inherit; background: #303136; border: 1px solid #47484e; border-radius: 6px; padding: 9px 11px; }
  button { cursor: pointer; background: #e9e4f0; color: #28232d; font-weight: 600; }
  input:focus-visible, button:focus-visible { outline: 2px solid #cdb8fc; outline-offset: 2px; }
  p { margin: 0; min-height: 1.3em; color: #f0bcaa; }
</style>
<form><h1>Acceso al scheduler</h1>
<label>Clave de acceso<input type="password" autocomplete="current-password" required autofocus></label>
<button>Entrar</button><p role="status"></p></form>
<script>
document.querySelector('form').onsubmit = async event => {
  event.preventDefault();
  const status = document.querySelector('p');
  try {
    const response = await fetch('/api/login', {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({token: document.querySelector('input').value})});
    if (response.ok) return location.reload();
    status.textContent = (await response.json()).error;
  } catch { status.textContent = 'No se pudo conectar con el servidor.'; }
};
</script></html>`;
