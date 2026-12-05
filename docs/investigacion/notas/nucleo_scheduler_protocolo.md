# Núcleo del scheduler y protocolo scheduler-worker (Agentes Preemptivos)

Fecha de las notas: 5 dic 2026. Método: lectura de fuentes primarias con WebFetch/WebSearch (límite de comprobaciones de dominio alcanzado a mitad; algunas páginas no se pudieron leer y quedan marcadas "sin verificar"). Los números de versión salen del registro de npm (dist-tags `latest`) consultado hoy. Todo lo marcado "[inferencia]" es razonamiento propio, no un hecho de una fuente.

Contexto local leído: DECISIONES.md (secciones 1, 4, 5) e IDEA.md (sección 4). Datos tomados de ahí (no verificados por mí en la fuente original): pi-durable 1.8.0 sin bloqueo entre procesos, Temporal/Hatchet/Inngest/DBOS solo ordenan cola ([DECISIONES.md §2](../DECISIONES.md)).

## Resumen de decisiones (una recomendada + un respaldo)

| Decisión | Recomendada | Respaldo |
|---|---|---|
| Store del scheduler | `node:sqlite` (`DatabaseSync`), SQL crudo, WAL | `better-sqlite3` 13.2.0 |
| ORM / query builder | Ninguno, SQL crudo + un archivo `schema.sql` | Kysely 0.29.9 |
| Cola de prioridad | Escribirla (una tabla + una consulta ORDER BY) | pg-boss 12.41.0, solo si ya se usara Postgres (no es el caso) |
| Framework HTTP+WS+SSE | Hono 4.13.23 + `@hono/node-server` 2.1.11 (WS integrado con `ws` 8.23.1) | Fastify 5.12.8 + `@fastify/websocket` (versión sin verificar) |
| Transporte worker | WebSocket (`ws`) con protocolo propio de mensajes JSON, reconexión y reconciliación | SSE (scheduler→worker) + POST (worker→scheduler) |
| RPC tipado | No. Unión discriminada de tipos TS + validación en runtime | Hono RPC solo para el REST del CLI/panel |
| Lease/heartbeat | Lease con época en la tabla del scheduler + auto-fencing del worker | — |
| Segundo guardia de archivo | Archivo `.lock` por agente que es una base SQLite con `BEGIN EXCLUSIVE` retenido (el kernel lo suelta al morir el proceso) [inferencia, hay que probarlo] | `proper-lockfile` 4.1.2 (`stale` mínimo 5 s) |
| Prioridad | Prioridad base + envejecimiento solo para ordenar la cola; la preempción usa la prioridad base | — |

---

## 1. Store del estado del scheduler

### Takeaway
Para un solo proceso scheduler, `node:sqlite` es suficiente y sin dependencias nativas, con la salvedad de que en Node 22 está marcado "Active development" (1.1) y en la documentación actual (v25.7+) pasó a "Release candidate" (1.2). Es sincrónico, lo cual es una ventaja aquí (transacciones cortas, sin condiciones de carrera entre `await`). Postgres y Redis añaden un servicio sin aportar nada a un solo proceso.

### Cited Findings
- `node:sqlite` está en Stability 1.2 "Release candidate" desde v25.7.0 en la documentación actual; ya no requiere flag desde v22.13.0/v23.4.0; añadido en v22.5.0. — [Node docs (latest)](https://nodejs.org/api/sqlite.html)
- En la documentación de la línea v22.x sigue como Stability 1.1 "Active development"; la clase se llama `DatabaseSync`; la opción `timeout` (busy timeout, por defecto 0) existe desde v22.16.0; las opciones nuevas del constructor desde v22.18.0. — [Node docs v22.x](https://nodejs.org/docs/latest-v22.x/api/sqlite.html)
- En la documentación actual la clase es `Database` y `DatabaseSync` es un alias deprecado (DEP0210). Todas las APIs son sincrónicas. — [Node docs (latest)](https://nodejs.org/api/sqlite.html)
- Líneas LTS al 30 nov 2026: v22 (Jod), v24 (Krypton), v26 (Lithium, lanzada 5 may 2026). — [Node previous releases](https://nodejs.org/en/about/previous-releases)
- WAL: un solo escritor a la vez; lectores y escritores no se bloquean (casi siempre); SQLITE_BUSY aún posible si otra conexión tiene modo exclusivo, al cerrar la última conexión y durante la recuperación tras un crash; todos los procesos deben estar en el mismo host (el wal-index es un archivo mapeado en memoria); checkpoint automático a las 1000 páginas. — [SQLite WAL](https://www.sqlite.org/wal.html)
- Existe un bug de "WAL-reset" con dos o más conexiones escribiendo/checkpointeando en el mismo instante; corregido en SQLite 3.51.3 y con backports a 3.44.6 y 3.50.7. Conviene saber qué SQLite trae el Node elegido (sin verificar cuál trae Node 22.x). — [SQLite WAL](https://www.sqlite.org/wal.html)
- Versiones actuales: better-sqlite3 13.2.0; Kysely 0.29.9; drizzle-orm `latest` 0.45.4 (con 1.0.0-rc.6 aún en `rc`); pg-boss 12.41.0 (Node >= 22.12, PostgreSQL >= 13). — [npm better-sqlite3](https://registry.npmjs.org/-/package/better-sqlite3/dist-tags), [Kysely](https://registry.npmjs.org/-/package/kysely/dist-tags), [drizzle-orm](https://registry.npmjs.org/-/package/drizzle-orm/dist-tags), [pg-boss](https://registry.npmjs.org/-/package/pg-boss/dist-tags), [README pg-boss](https://raw.githubusercontent.com/timgit/pg-boss/master/README.md)

### Inferences
- [inferencia] Elegir `node:sqlite`: pi-durable exige Node >= 22.19 (DECISIONES.md), y las opciones del constructor `DatabaseSync` de 22.18 y `timeout` de 22.16 están cubiertas. Fijar la imagen Docker a una versión 22.x exacta o 24.x y usar `DatabaseSync` (existe en todas, como alias en las nuevas). Si pi-durable también usa `node:sqlite` (no verificado), se evita un segundo driver.
- [inferencia] Crash-safe sin esfuerzo: `PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL` (o FULL si se quiere durabilidad total ante corte de energía; el scheduler escribe poco). No se verificó el texto de las páginas de pragmas de SQLite en esta sesión: sin verificar.
- [inferencia] Sin ORM: son ~5 tablas y consultas de 3-4 líneas; un query builder añade tiempo de aprendizaje y Drizzle está entre 0.45 y 1.0 RC. Kysely solo si el equipo ya lo conoce; que tenga dialecto para `node:sqlite` está sin verificar.
- [inferencia] Postgres (`FOR UPDATE SKIP LOCKED`, LISTEN/NOTIFY) resuelve el problema de muchos consumidores compitiendo por la cola; aquí hay un único proceso que decide, así que no hay competencia que resolver. Redis tampoco: añade persistencia propia que configurar. No se leyó documentación de Postgres/Redis en esta sesión (sin verificar detalles).
- [inferencia] Implicación de la API sincrónica: cada transacción debe ser corta (el bucle de eventos se bloquea); no hacer I/O dentro. Una escritura de heartbeat por worker cada 2 s es trivial.

### Gaps
- Qué versión de SQLite embebe cada Node 22.x/24.x/26.x (importa por el bug WAL-reset): no se encontró.
- Si Kysely/Drizzle tienen dialecto para `node:sqlite`: sin verificar.
- Benchmarks comparativos `node:sqlite` vs `better-sqlite3`: no se buscaron; irrelevantes a esta escala.

---

## 2. ¿Una librería de colas puede dar la cola? ¿Alguna preempta?

### Takeaway
Ninguna de las fuentes leídas documenta preempción de un job activo con reanudación posterior; todas ordenan lo que espera. Escribir la cola propia es menos trabajo que adaptar una, pero hay ideas valiosas que copiar (valores por defecto de locks, heartbeats, stalled).

### Cited Findings
- BullMQ: prioridad 1 a 2.097.151 (menor número = más urgente), FIFO dentro de la misma prioridad, `changePriority`; la página solo describe el orden de recogida de jobs en espera y no menciona preempción; añadir un job priorizado cuesta O(log n). Los jobs sin prioridad (0) se procesan antes que los priorizados. — [BullMQ prioritized](https://docs.bullmq.io/guide/jobs/prioritized)
- BullMQ stalled: el worker pone un lock al job y debe renovarlo; si no, se marca stalled y vuelve a espera o falla al llegar al máximo. Valores por defecto en el código: `lockDuration` 30000 ms, `stalledInterval` 30000 ms, `maxStalledCount` 1, `lockRenewTime` = lockDuration/2 (15 s). — [BullMQ stalled jobs](https://docs.bullmq.io/guide/workers/stalled-jobs), [worker.ts](https://raw.githubusercontent.com/taskforcesh/bullmq/master/src/classes/worker.ts)
- pg-boss: listado de funciones incluye colas con prioridad, reintentos con backoff exponencial, dead letter; requiere Node >= 22.12 y PostgreSQL >= 13. — [README pg-boss](https://raw.githubusercontent.com/timgit/pg-boss/master/README.md)
- pg-boss: `expireInSeconds` por defecto 15 min (tiempo máximo en estado activo); `heartbeatSeconds` desactivado por defecto; la detección de un worker muerto tarda ~heartbeatSeconds + hasta `monitorIntervalSeconds` (60 s por defecto); el refresco del heartbeat por defecto es la mitad. (Resultado de búsqueda que cita la documentación oficial; las páginas no se abrieron directamente.) — [pg-boss API jobs](https://timgit.github.io/pg-boss/api/jobs), [workers](https://timgit.github.io/pg-boss/api/workers)
- Temporal: el Heartbeat Timeout es el máximo entre heartbeats; si se cumple, la Activity Task falla y se reintenta según la Retry Policy; el heartbeat puede llevar un payload de progreso que el siguiente intento lee para reanudar; el servicio no detiene el código del worker: la Activity se entera en su siguiente heartbeat; la cancelación solo llega por heartbeats ("Activities that don't Heartbeat can't receive a Cancellation"); limitación de frecuencia por defecto: `defaultHeartbeatThrottleInterval` 30 s y `maxHeartbeatThrottleInterval` 60 s (el menor entre 0.8×heartbeatTimeout y el máximo); el Heartbeat Timeout está desactivado (0s) si no se configura. — [Temporal: detecting activity failures](https://docs.temporal.io/encyclopedia/detecting-activity-failures)
- Temporal solo ordena el despacho por prioridad; Hatchet, Inngest y DBOS igual; Trigger.dev libera concurrencia solo cuando el run llega a un waitpoint. — [DECISIONES.md §2](../DECISIONES.md) (hallazgo citado de segunda mano; fuentes originales listadas allí)

### Inferences
- [inferencia] Ideas a copiar: (a) BullMQ: lock con renovación a la mitad del TTL y chequeo de stalled periódico con contador máximo de reintentos (`maxStalledCount`) para no reiniciar eternamente un agente que cuelga a su worker; (b) Temporal: el heartbeat como canal por el que llega la orden de cancelar/pausar, y el payload de progreso (aquí el "progreso" ya vive en el SQLite de pi-durable); (c) pg-boss: separar duración máxima (`expire`) de la liveness (`heartbeat`), y reintento tras detección con backoff; (d) todas: prioridad como entero y FIFO dentro del mismo nivel.
- [inferencia] Por qué ninguna sirve: el modelo "job activo = un handler corriendo en un proceso" no tiene el concepto de "pausar sin perder estado y reasignar el trabajo"; la pausa de este producto depende de pi-durable. Adaptar una librería obligaría a modelar el pausado como "completar y reencolar", perdiendo el lease con época.
- [inferencia] Hatchet y Graphile Worker no se pudieron leer directamente; no hay evidencia propia de que alguno preempte. Graphile Worker (0.18.1 en npm `latest`) quedó sin verificar en cuanto a prioridad y locking.

### Gaps
- Documentación de Graphile Worker (prioridad, lock de 4 h): la página no cargó (límite de dominio); sin verificar.
- Documentación de Hatchet y Temporal sobre preempción: solo disponible vía DECISIONES.md.
- No se buscó si existe algún proyecto de OSS de "preempción de agentes de IA" posterior a DECISIONES.md.

---

## 3. Framework de servidor (HTTP + WebSocket + SSE en un proceso)

### Takeaway
Hono con `@hono/node-server` 2.x: el WebSocket ahora va integrado en `@hono/node-server` (usando `ws`), y `@hono/node-ws` está declarado deprecado. SSE con `streamSSE` es una línea. Respaldo: Fastify 5.

### Cited Findings
- Hono 4.13.23 (npm `latest`); `@hono/node-server` 2.1.11 `latest` (1.19.19 en `latest-1`, 2.0.0-rc.2 en `next`); `@hono/node-ws` 1.3.2. — [hono](https://registry.npmjs.org/hono/latest), [node-server](https://registry.npmjs.org/-/package/@hono/node-server/dist-tags), [node-ws](https://registry.npmjs.org/-/package/@hono/node-ws/dist-tags)
- La documentación de Hono dice: "`@hono/node-ws` is deprecated"; en Node se instala `ws` (+ `@types/ws`), se importa `serve` y `upgradeWebSocket` de `@hono/node-server`, y se pasa un `new WebSocketServer({ noServer: true })` a `serve({ fetch: app.fetch, websocket: { server: wss } })`; las rutas usan `upgradeWebSocket(() => ({ onMessage(event, ws) {...} }))`. — [Hono WebSocket helper](https://hono.dev/helpers/websocket)
- SSE: `streamSSE(c, async (stream) => { while(!stream.aborted){ await stream.writeSSE({data,event,id}) ... } })` con `stream.sleep`; si el callback lanza, `onError` de Hono no se ejecuta porque la respuesta ya empezó. — [Hono streaming helper](https://hono.dev/docs/helpers/streaming)
- `ws` 8.23.1; ejemplo oficial de heartbeat: servidor cada 30 s con ping y `terminate()` si no hubo pong; cliente con timeout de 31 s; permessage-deflate desactivado por defecto en servidor y con sobrecosto de CPU/memoria; la librería no trae reconexión automática (el README no la menciona). — [ws README](https://raw.githubusercontent.com/websockets/ws/master/README.md), [npm ws](https://registry.npmjs.org/-/package/ws/dist-tags)
- Fastify 5.12.8 `latest` (6.0.0-alpha.6 en `next`). — [npm fastify](https://registry.npmjs.org/-/package/fastify/dist-tags)

### Inferences
- [inferencia] Hono: menos código para ~10 endpoints REST + 1 ruta WS + 1 SSE, y los tipos de TS fluyen a un cliente Hono RPC si se quiere. El soporte WS integrado en node-server 2.x es reciente; fijar versiones exactas y, si el upgrade falla, el plan B es usar `ws` directamente sobre el `http.Server` que devuelve `serve()` (patrón conocido; el README de node-ws lo documentaba, sin verificar en esta sesión).
- [inferencia] Elysia: no se investigó; orientado a Bun, sin verificar su soporte en Node. Plain `node:http` + `ws` es viable (la opción de menor magia) pero obliga a escribir el enrutador, JSON, CORS y servir estáticos para el panel.
- [inferencia] Fastify + `@fastify/websocket` también cumple; su versión y estado no se verificaron. Se elige Hono por menor ceremonia de plugins y SSE trivial.
- [inferencia] Un solo proceso para API+WS+SSE: sí cabe; el panel estático se sirve con `serveStatic` de `@hono/node-server` (sin verificar versión).

### Gaps
- Estado de mantenimiento (frecuencia de commits, issues abiertos) de Hono/Fastify: solo se vieron versiones; no se abrieron los repositorios (límite de dominio github.com).
- `@fastify/websocket` y Elysia: sin verificar.

---

## 4. Transporte scheduler-worker

### Takeaway
WebSocket es lo mínimo que da push bidireccional con una sola conexión; la robustez la da el protocolo (hello + reconciliación + ack + comandos idempotentes), no el transporte. gRPC/NATS/Redis pub-sub añaden infraestructura sin necesidad para 3 workers. Un RPC tipado no compensa para ~8 mensajes.

### Cited Findings
- `ws` no incluye reconexión; el ejemplo oficial solo detecta conexiones muertas con ping/pong y `terminate()`. — [ws README](https://raw.githubusercontent.com/websockets/ws/master/README.md)
- Temporal entrega la cancelación al worker solo dentro de la respuesta al heartbeat: el canal de liveness es también el canal de control. — [Temporal](https://docs.temporal.io/encyclopedia/detecting-activity-failures)
- SSE en Hono: `streamSSE` con `id` y `event`; el panel puede consumirlo con `EventSource`. — [Hono streaming](https://hono.dev/docs/helpers/streaming)

### Inferences
- [inferencia] Mensajes (unión discriminada por campo `t`): scheduler→worker: `assign{jobId,epoch,resume}`, `pause{jobId,epoch,deadlineMs}`, `release_ack`, `drain`, `kill{jobId,epoch}`; worker→scheduler: `hello{workerId,slots,held:[{jobId,epoch}]}`, `hb{running:[{jobId,epoch,state}]}`, `paused{jobId,epoch}`, `done|failed{jobId,epoch}`, `event{...}`. Cada mensaje de worker lleva `epoch`; el scheduler descarta los de épocas viejas.
- [inferencia] Reconexión: el worker reconecta con backoff exponencial con tope (p. ej. 0,5 → 5 s) y siempre envía `hello` con lo que sostiene; el scheduler responde con el conjunto autoritativo (qué leases son válidos). Los comandos deben ser idempotentes (reenviar `pause` es inocuo) y el scheduler reenvía los pendientes en cada reconexión.
- [inferencia] Heartbeat a nivel de aplicación (mensaje `hb` cada 2 s) además del ping/pong de `ws`, porque el TTL del lease debe ser menor que los 30 s del ejemplo de `ws`.
- [inferencia] Respaldo SSE+POST: SSE del scheduler al worker (comandos) y POST del worker (hb/eventos); funciona con proxies HTTP pero duplica rutas y pierde mensajes entre POSTs si se reordenan. HTTP long-poll: más latencia de pausa. gRPC: requiere protobuf y generación de código (sin verificar el coste en TS); NATS/Redis: un servicio más, y el scheduler seguiría necesitando saber quién tiene qué lease.
- [inferencia] RPC tipado (tRPC, oRPC, Hono RPC): útil para REST del CLI/panel, pero para un canal bidireccional de ~8 mensajes basta un `type Msg = ...` compartido en un paquete del monorepo más validación en runtime (p. ej. zod/valibot; versiones sin verificar).

### Gaps
- No se midieron límites de ws sobre muchos clientes ni backpressure; irrelevante con 3 workers.
- tRPC/oRPC: no se investigaron (descartados por razón de alcance).

---

## 5. Leases y fencing

### Takeaway
Patrón: lease con expiración + época monótona que viaja en cada mensaje. Como pi-durable no rechaza escrituras por época (DECISIONES.md), el fencing en el recurso no es posible; la seguridad debe venir de (1) el worker abandonando por sí mismo antes de que el scheduler reasigne y (2) el bloqueo de archivo.

### Cited Findings
- Kleppmann: un lease con timeout puede vencer mientras el cliente sigue vivo (pausa de GC, fallos de página, paquetes retrasados); "no se arregla" comprobando la expiración justo antes de escribir; la solución es un fencing token creciente en cada petición al almacenamiento, y el almacenamiento debe comprobarlo y rechazar tokens viejos; sin ese chequeo en el recurso, el lock solo no garantiza corrección. — [Kleppmann](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)
- Kubernetes: cada heartbeat del kubelet es una actualización de un objeto `Lease` (campo `spec.renewTime`), que el plano de control usa para decidir la disponibilidad del nodo; campos `holderIdentity`, `leaseDurationSeconds`, `renewTime`. — [K8s leases](https://kubernetes.io/docs/concepts/architecture/leases/)
- Valores por defecto de Kubernetes (lease de nodo 40 s, renovación ~10 s, grace period 50 s): la página fetch los atribuyó a conocimiento general, no a la documentación; sin verificar en fuente primaria.
- BullMQ: lock 30 s, renovación 15 s, chequeo stalled 30 s, 1 reintento por stalled. — [worker.ts](https://raw.githubusercontent.com/taskforcesh/bullmq/master/src/classes/worker.ts)
- pg-boss: expiración 15 min, heartbeat opcional, monitor 60 s. — [pg-boss API jobs](https://timgit.github.io/pg-boss/api/jobs)
- Temporal: throttle de heartbeat 30 s/60 s; timeout desactivado por defecto. — [Temporal](https://docs.temporal.io/encyclopedia/detecting-activity-failures)
- pi-durable: restartLimit 5, un cierre limpio no cuenta como caída, y no hay bloqueo entre procesos. — [DECISIONES.md §1](../DECISIONES.md)

### Inferences
- [inferencia] Parámetros propuestos para el MVP (más agresivos que los sistemas reales porque la demo lo exige, y a 3 workers locales): heartbeat 2 s; TTL del lease 10 s (5 heartbeats); el worker se auto-cierra (`harness.close()` y suelta el archivo) si no recibe `hb_ack` en 6 s (menos que el TTL del scheduler); el scheduler reasigna solo tras TTL + margen de 2 s. Plazo de pausa cooperativa antes del cierre forzado: 10-15 s. Regla: tiempo del worker para auto-fencing < TTL del scheduler - margen de reloj; usar relojes monotónicos locales (`performance.now()`/`process.hrtime`) para medir plazos, no relojes de pared.
- [inferencia] Casos que el protocolo debe cubrir: (1) worker muere (SIGKILL): se agota el TTL, época+1, reencolar; el archivo estará en estado de crash (pi-durable lo reintenta); (2) worker particionado pero vivo: no recibe ack → se auto-cierra antes del TTL; si el cierre falla (proceso colgado), el bloqueo de archivo y la época evitan el doble dueño solo si el worker viejo realmente no escribe: aquí está el riesgo residual que Kleppmann describe (sin chequeo en el recurso) y debe quedar documentado; (3) scheduler reinicia (ver sección 8); (4) mensajes duplicados/reordenados tras reconexión: descartar por época; (5) worker lento al pausar: cierre forzado tras plazo; (6) agente que cuelga repetidamente a su worker: contador máximo (como `maxStalledCount`) → `failed`.
- [inferencia] Persistir la nueva época en SQLite ANTES de enviar `assign`; nunca reutilizar épocas (contador por job, incrementado con `UPDATE ... RETURNING`).

### Gaps
- Valores por defecto de Kubernetes: sin verificar en fuente primaria.
- No se leyó la documentación de pi-durable directamente (solo DECISIONES.md) para confirmar el comportamiento de `close()` con varias reaperturas.

---

## 6. Bloqueo de archivo a nivel de SO (segunda guarda)

### Takeaway
El SQLite propio de pi-durable no impide el doble dueño lógico: en WAL dos procesos pueden abrir el mismo archivo y solo se serializan las transacciones, así que los dos pueden "avanzar" el agente alternando escrituras. Hace falta un lock de propiedad aparte. La opción de menor código y con liberación inmediata al morir es un archivo-lock SQLite; el respaldo es `proper-lockfile`.

### Cited Findings
- WAL permite abrir la misma base desde varios procesos; solo un escritor a la vez; los procesos deben estar en el mismo host (wal-index = archivo mmap); SQLITE_BUSY aparece con modo exclusivo, cierre de la última conexión y recuperación. — [SQLite WAL](https://www.sqlite.org/wal.html)
- SQLite usa bloqueos consultivos POSIX en Unix; son "conocidamente defectuosos o no implementados" en muchas implementaciones NFS; estados SHARED/RESERVED/PENDING/EXCLUSIVE; solo un EXCLUSIVE y ningún otro lock puede coexistir con él. — [SQLite file locking](https://www.sqlite.org/lockingv3.html)
- La página anterior NO documenta qué pasa con los locks al morir el proceso; la liberación por el kernel al terminar el proceso y la peculiaridad de que cerrar cualquier descriptor libera todos los `fcntl` del proceso son conocimiento general POSIX, no de esa fuente: sin verificar en fuente primaria.
- `proper-lockfile` 4.1.2: usa `mkdir` (atómico); actualiza el `mtime` del directorio de lock periódicamente; `stale` por defecto 10000 ms (mínimo 5000), `update` por defecto stale/2 (mínimo 1000); no libera el lock si el proceso muere con SIGKILL (solo en salida normal); usar valores distintos de `stale`/`update` en el mismo archivo puede permitir dos locks. — [proper-lockfile README](https://raw.githubusercontent.com/moxystudio/node-proper-lockfile/master/README.md), [npm](https://registry.npmjs.org/-/package/proper-lockfile/dist-tags)
- `node:sqlite` `DatabaseSync` acepta `timeout` (busy timeout, por defecto 0). — [Node docs v22.x](https://nodejs.org/docs/latest-v22.x/api/sqlite.html)

### Inferences
- [inferencia] Recomendado: por agente, un `<id>.lock` que es una base SQLite mínima; el worker lo abre con `timeout: 0`, ejecuta `BEGIN EXCLUSIVE` y mantiene la transacción abierta mientras sea dueño; otro proceso que intente lo mismo recibe `SQLITE_BUSY` al instante. Al morir el proceso (incluido SIGKILL) el kernel libera el lock `fcntl`, así que el agente puede reasignarse sin esperar un `stale`. Es el mismo mecanismo que SQLite ya usa, sin dependencias. Hay que comprobar con la prueba 4 de DECISIONES.md (dos procesos, kill -9) en el montaje real.
- [inferencia] Docker: contenedores del mismo host comparten kernel, y un bind mount o volumen local usa el mismo sistema de archivos, así que los locks consultivos POSIX deberían verse entre contenedores; no verificado con fuente. Evitar NFS/SMB/volúmenes de red (el aviso de SQLite). Evitar Docker Desktop con montajes virtualizados (macOS/Windows) para esta prueba [sin verificar].
- [inferencia] Respaldo `proper-lockfile`: funciona en cualquier filesystem (mkdir), pero tras SIGKILL el lock queda hasta vencer `stale` (mínimo 5 s con `update` 1-2,5 s), añadiendo 5-10 s a la recuperación visible en la escena `kill -9`; además no hay garantía de exclusión si el worker colgado sigue vivo tras el stale. `fs-ext` (flock nativo): no se investigó (requiere compilación nativa); sin verificar.
- [inferencia] Lock-dir manual y "lock = PID + comprobación de proceso vivo": inútil entre contenedores con espacios de PID distintos.
- [inferencia] Honestidad en el pitch: es un bloqueo consultivo; un proceso que no lo consulte puede saltarlo. Los workers del producto lo consultan siempre antes de abrir el harness.

### Gaps
- Comportamiento real de flock/fcntl en bind mounts de Docker sobre Linux: sin verificar con fuente; hay que probarlo.
- Qué hace pi-durable exactamente si se abre el archivo ya escrito por otro proceso: se confirma solo en la prueba 4.

---

## 7. Cola de prioridad con envejecimiento y reglas anti-thrashing

### Takeaway
Estándar: prioridad base + factor de edad acotado (Slurm) y preempción solo hacia arriba con ventanas de gracia y tiempo mínimo de ejecución (K8s, Slurm). Usar la prioridad base (no la envejecida) para decidir preempciones.

### Cited Findings
- Slurm: `Job_priority = site_factor + PriorityWeightAge*age_factor + PriorityWeightAssoc*assoc_factor + PriorityWeightFairshare*fair-share_factor + PriorityWeightJobSize*job_size_factor + PriorityWeightPartition*priority_job_factor + PriorityWeightQOS*QOS_factor + SUM(TRES...) - nice_factor`; cada factor entre 0.0 y 1.0, pesos por defecto 0; `PriorityMaxAge` por defecto 7 días (el factor de edad llega a 1.0); la edad solo crece mientras el job es elegible. — [Slurm multifactor](https://slurm.schedmd.com/priority_multifactor.html)
- Slurm preempción: `PreemptMode` CANCEL, REQUEUE, SUSPEND (con GANG), `PreemptExemptTime` ("minimum run time of jobs before they are considered for preemption", -1 la desactiva), `GraceTime` (tiempo para terminar tras ser elegido; por defecto 0; no aplica a SUSPEND); los jobs suspendidos siguen ocupando memoria. — [Slurm preemption](https://slurm.schedmd.com/preempt.html)
- Kubernetes: la preempción busca nodos donde eliminar pods de menor prioridad permite programar al pendiente; las víctimas siempre de menor prioridad; las víctimas reciben su período de gracia; el respeto a PodDisruptionBudget es de mejor esfuerzo; se fija `nominatedNodeName` mientras las víctimas terminan; no hay preempción entre nodos; `preemptionPolicy: Never` coloca al pod delante en la cola pero sin poder preemptar; los pods pendientes se ordenan por prioridad. — [K8s pod priority and preemption](https://kubernetes.io/docs/concepts/scheduling-eviction/pod-priority-preemption/)
- Linux nice/CFS: no se consultó fuente en esta sesión; sin verificar.

### Inferences
- [inferencia] Fórmula simple (menor = más urgente, P0..P5): `eff = P_base - floor(espera_s / AGING_STEP_S)` con piso en 0 (o `-1` si se quiere que un P5 viejo supere a un P1 nuevo). Equivalente a Slurm con `age_factor = min(espera/MAX_AGE, 1)` y `eff = W_prio * (5-P) + W_age * age_factor`. Orden de la cola: `ORDER BY eff ASC, enqueued_at ASC`. Con la edad topada, un P5 nunca supera a un P0.
- [inferencia] Preempción: se decide con `P_base` del entrante vs `P_base` de la víctima (estrictamente menor; no se usa `eff`, así el envejecimiento no provoca expulsiones cruzadas ni ping-pong). Víctima: la de peor `P_base`, con empate el que lleva menos tiempo corriendo (menos trabajo en vuelo) o el más reciente.
- [inferencia] Anti-thrashing: (a) `MIN_RUN_S` (análogo de `PreemptExemptTime`) desde la última reanudación, o una ronda completa de pi-durable (ya en IDEA.md §4.4); (b) un job `paused` retoma con crédito de edad conservado (no pierde su espera); (c) solo preemptar si el entrante realmente puede usar el slot (no si hay otro slot a punto de liberarse); (d) un job no preemptible nunca es víctima (`preemptible:false`); (e) plazo de pausa cooperativa = `GraceTime`, luego cierre forzado; (f) límite de preempciones por job (p. ej. 3) tras el cual se vuelve no preemptible o sube su prioridad, para evitar inanición.
- [inferencia] Preemption "suspender" de Slurm mantiene la memoria ocupada; el producto lo hace mejor (cierra y libera el slot), lo cual es equivalente a REQUEUE con checkpoint.

### Gaps
- Linux CFS/nice y comparación formal: no se leyó fuente.
- Valor adecuado de `AGING_STEP_S`, `MIN_RUN_S`: se define midiendo en el demo.

---

## 8. Reinicio del scheduler y recuperación

### Takeaway
La fuente de verdad es el SQLite del scheduler; al arrancar no se asume nada de los workers hasta que se reconectan y declaran lo que sostienen. Es un patrón de reconciliación (hello + conjunto autoritativo), no un hallazgo de una fuente única.

### Cited Findings
- En Kubernetes la disponibilidad del nodo se deduce de `renewTime` del Lease; los controladores reconcilian estado deseado y observado. Las leases vencidas se recogen por diferencia de tiempo. — [K8s leases](https://kubernetes.io/docs/concepts/architecture/leases/)
- BullMQ resuelve jobs "stalled" por un chequeo periódico de locks vencidos, no por mensajes. — [BullMQ stalled](https://docs.bullmq.io/guide/workers/stalled-jobs)
- Kleppmann: la corrección depende de comprobar tokens en el recurso, no de que el emisor del lock recuerde. — [Kleppmann](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)

### Inferences
- [inferencia] Tablas mínimas: `jobs(id, state, priority, preemptible, base_prio, enqueued_at, run_since, epoch, worker_id, lease_expires_at, agent_path)`, `workers(id, slots, state[active|draining|dead], last_hb)`, `events(seq, ts, job_id, kind, payload)` (alimenta SSE; `seq` permite `Last-Event-ID`).
- [inferencia] Arranque: (1) abrir SQLite; (2) todos los jobs `running|pausing` pasan a "incierto" conservando `epoch` y `worker_id`; no reasignar nada durante una ventana de gracia = TTL + margen; (3) cada worker reconecta y envía `hello{held:[{jobId,epoch}]}`; si `(jobId,epoch)` coincide con la tabla, se renueva el lease; si no coincide o el job ya no existe, se envía `release` (el worker cierra el harness); (4) los jobs inciertos no reclamados al terminar la gracia → `queued`, `epoch+1`; (5) los workers que reconectan tras ese punto se tratan con (3) y reciben `release` por época vieja.
- [inferencia] Garantía clave: el worker sigue ejecutando con su lease mientras el scheduler está caído solo hasta su auto-cierre (sección 5). Así que decidir la política: o los workers continúan sin scheduler durante X s (aceptable en el MVP: reinicio rápido) o se cierran. Con scheduler reiniciando en < 6 s, no se pierde nada visible.
- [inferencia] Escrituras de épocas y de transiciones en la misma transacción SQLite que el cambio de estado; enviar el comando por WS solo después del commit (patrón outbox simple); idempotencia por `(jobId,epoch)`.

### Gaps
- No hay fuente primaria específica de "recuperación de scheduler con workers vivos"; el diseño es propio.
- Qué hace pi-durable si un worker mantiene el harness abierto con el scheduler caído: sin verificar (depende de nuestro código).

---

## Notas de verificación pendientes (para el equipo)

- Sin leer directamente: documentación de Graphile Worker, páginas de pg-boss (solo resumen de búsqueda), Postgres/Redis, Elysia, `@fastify/websocket`, Linux CFS, fs-ext, flock en Docker, valores por defecto de Kubernetes (40/10/50 s), versión de SQLite en cada Node.
- Hecho confirmado hoy y de alto impacto: `@hono/node-ws` está deprecado; usar el soporte WS de `@hono/node-server` 2.x (hono.dev/helpers/websocket).
- Pruebas a ejecutar al construir (se suman a las 5 de DECISIONES.md): (a) `node:sqlite` con `PRAGMA journal_mode=WAL` desde el scheduler en Node 22.19; (b) el `.lock` SQLite entre dos contenedores con `kill -9`; (c) reconexión WS tras `docker restart scheduler`.
