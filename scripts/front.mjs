import {createServer, request as httpRequest} from 'node:http';
import {request as httpsRequest} from 'node:https';
import {readFile} from 'node:fs/promises';
import {knownHost, knownOrigin, loginPage} from '../src/access.ts';

const backend = new URL(process.env.RELEVO_URL || 'http://127.0.0.1:3000');
if (!['http:', 'https:'].includes(backend.protocol)) throw Error('RELEVO_URL requiere HTTP o HTTPS.');
const request = backend.protocol === 'https:' ? httpsRequest : httpRequest;
const local = {host: '127.0.0.1', origins: new Set()};
const mime = {html: 'text/html', css: 'text/css', js: 'text/javascript'};

function proxy(req, res) {
  const headers = {host: backend.host};
  for (const key of ['accept', 'content-type', 'cookie', 'authorization', 'idempotency-key', 'last-event-id']) {
    if (req.headers[key]) headers[key] = req.headers[key];
  }
  const upstream = request(backend, {method: req.method, path: req.url, headers}, reply => {
    res.writeHead(reply.statusCode, reply.headers);
    reply.on('error', () => res.destroy());
    reply.pipe(res);
  });
  upstream.on('error', () => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: 'No se pudo conectar al scheduler.'}));
  });
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

const server = createServer(async (req, res) => {
  if (!knownHost(local, req) || !knownOrigin(local, req)) {
    res.writeHead(403).end();
    return;
  }
  if (req.url.startsWith('/api/')) return proxy(req, res);
  const path = req.url.split('?')[0];
  const name = path === '/' ? 'index.html' : path.slice(1);
  const match = /^[\w-]+\.(html|css|js)$/.exec(name);
  if (req.method !== 'GET' || !match) return res.writeHead(404).end();
  try {
    const file = await readFile(new URL('../public/' + name, import.meta.url));
    if (match[1] === 'html') {
      const auth = await fetch(new URL('/api/policy', backend), {
        headers: {cookie: req.headers.cookie || '', authorization: req.headers.authorization || ''},
        signal: AbortSignal.timeout(3000), redirect: 'error',
      }).catch(() => null);
      await auth?.body?.cancel();
      if (auth?.status === 401) {
        return res.writeHead(401, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}).end(loginPage);
      }
    }
    res.writeHead(200, {'Content-Type': mime[match[1]] + '; charset=utf-8', 'Cache-Control': 'no-store'}).end(file);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(Number(process.env.FRONT_PORT || 5173), local.host, () => {
  console.log('Panel http://127.0.0.1:' + server.address().port + '/ciruela.html · Scheduler ' + backend.origin);
});
