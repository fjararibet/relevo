# Despliegue, contenedores y operación de Agentes Preemptivos (estado a 5 dic 2026)

Convenciones: "(propio)" = conocimiento general mío que NO pude confirmar en una fuente primaria durante esta sesión; tratar como "sin verificar" hasta mirarlo. Precios de Hetzner sin IVA. Varias páginas (Vultr, npm docs, Railway multi-servicio, sslip.io) no se pudieron leer: el verificador de dominios estuvo limitado por tasa o devolvió 403.

Resumen de decisiones (una recomendada + un respaldo por tema):

| Tema | Recomendado | Respaldo |
|---|---|---|
| Hosting | Una VM en DigitalOcean (o en el proveedor donde alguien YA tenga cuenta con tarjeta), plan 8 GiB, US$48/mes | Hetzner CPX22 NBG1 (€19,99/mes) solo si la cuenta ya está verificada |
| Disco compartido | Volumen con nombre de Docker en una sola VM, un bind mount si hace falta inspeccionarlo | Subir archivo a R2 al pausar |
| Memoria / slots | `mem_limit` + `memswap_limit` iguales, slots = floor((límite − base − margen) / RSS p95 por agente) | `--max-old-space-size` ~75 % del límite |
| HTTPS | Caddy + `<IP>.sslip.io` (o dominio propio si ya existe) | Cloudflare Tunnel con dominio propio (nombrado); NO quick tunnel (sin SSE) |
| Local | Mismo compose en laptop + `faux` de pi-ai; hotspot del celular como red | Video grabado |
| Sandbox | Contenedor no root, `cap_drop: ALL`, `read_only`, límites; decir la verdad al jurado | gVisor `runsc` o bubblewrap por agente (post-MVP) |
| Publicación | Repo público MIT + tag/release en GitHub + npm con nombre con scope, publicado a mano con 2FA | Solo GitHub release + `npx github:...` / instalación desde el repo |

---

## 1. Hosting: ¿qué proveedor, y cuál es el de menor riesgo un sábado 8 PM?

### Takeaway
Para compartir un disco de lectura/escritura entre tres contenedores hay que usar UNA sola VM: Fly, Render y Railway no permiten montar un volumen en varias máquinas o servicios. Entre las VMs, el riesgo de fricción de alta lo dicta Hetzner (puede exigir ID o prepago con tarjeta, con demoras de horas a días); lo más seguro es usar la cuenta de un proveedor que alguien del equipo ya tenga, y si no hay ninguna, DigitalOcean 8 GiB.

### Cited Findings
- Fly.io: un volumen solo se adjunta a una Machine y cada Machine monta un solo volumen; no replican entre sí. — [Fly volumes](https://docs.fly.io/volumes/overview/)
- Render: un disco persistente es accesible por una sola instancia de un solo servicio; no se puede escalar a varias instancias con disco; con disco no hay deploy sin caída. — [Render disks](https://render.com/docs/disks)
- Railway: "Each service can only have a single volume" y "Replicas cannot be used with volumes". La página no dice si un volumen se puede montar en varios servicios (sin verificar; DECISIONES.md ya lo marcó como no apto vía subagente). Plan Hobby 5 GB, 3.000 IOPS. — [Railway volumes](https://docs.railway.com/reference/volumes)
- Hetzner puede pedir antes de procesar un pedido: copia de ID oficial o prepago con tarjeta de crédito propia. La página no da plazos. — [Hetzner fraud FAQ](https://docs.hetzner.com/general/security-and-identify/fraud-prevention-faq/)
- Reportes sobre verificación de ID en Hetzner: de aprobación inmediata a varios días; el personal revisa en horario de oficina; los VPN dificultan. Fuentes secundarias (foro lowendtalk, varias de 2018-2020 y una nota de prensa sin fecha sobre iDenfy). — [resultados de búsqueda; ver idtechwire](https://idtechwire.com/hetzner-adds-idenfy-identity-checks-to-cloud-customer-onboarding/)
- Hetzner subió precios el 15 jun 2026 para pedidos nuevos y rescales. — [Hetzner price adjustment](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/) (la URL devolvió 404 al abrirla directamente; el dato viene del extracto del buscador)
- Hetzner, precios actuales (sin IVA), plan CPX (Regular Performance): CPX22 = 2 vCPU, 4 GB, 80 GB NVMe, €0,0272/h, €19,99/mes en NBG1 (€16,99 HEL1); CPX32 = 4 vCPU, 8 GB, 160 GB, €0,0489/h, €35,99/mes en NBG1. En EE. UU. (ASH, HIL) los planes son otros: CPX11 2 vCPU/2 GB €17,99/mes, CPX21 3 vCPU/4 GB €32,49/mes, CPX31 4 vCPU/8 GB €62,99/mes. Ubicaciones: Falkenstein, Núremberg, Helsinki, Hillsboro, Ashburn, Singapur. — [Hetzner Regular Performance](https://www.hetzner.com/cloud/regular-performance)
- Hetzner: la gama Cost-Optimized (CX/CAX) aparece como "Currently not available" y arranca en €5,99. Bitdoze reporta botón de crear deshabilitado hasta el 20 oct 2026 (fuente secundaria). — [Hetzner cloud](https://www.hetzner.com/cloud/); [Bitdoze](https://www.bitdoze.com/hetzner-cloud-cost-optimized-plans/)
- Hetzner facturación: se redondea la hora hacia arriba; tope mensual; se cobra aunque el servidor esté apagado hasta borrarlo; IPv4 primaria se factura aparte según la FAQ de facturación. — [Hetzner billing FAQ](https://docs.hetzner.com/cloud/billing/faq/)
- DigitalOcean Droplets básicos: 2 GiB/1 vCPU/50 GiB US$12 ($0,01786/h); 4 GiB/2 vCPU/80 GiB US$24 ($0,03571/h); 8 GiB/4 vCPU/160 GiB US$48 ($0,07143/h). Centros de datos: SFO, Richmond, NYC, Kansas City, Atlanta, Memphis, Toronto, Ámsterdam, Londres, Fráncfort, Bangalore, Singapur, Sídney (no Chile ni Brasil). — [DigitalOcean pricing](https://www.digitalocean.com/pricing/droplets)
- AWS Lightsail (Linux con IPv4): 2 GB/2 vCPU US$12, 4 GB/2 vCPU US$24, 8 GB/2 vCPU US$44, 16 GB/4 vCPU US$84; São Paulo está entre las regiones listadas; la página no da precio por hora ni plazos de alta; menciona Free Tier de AWS. — [Lightsail pricing](https://aws.amazon.com/lightsail/pricing/)
- Vultr: página no accesible (límite del verificador). Precios, regiones (¿São Paulo/Santiago?) y fricción de alta: sin verificar.
- Fly.io, Railway, Render como plataformas: precios no verificados en esta sesión.

### Inferences
- Con tres workers a ~1 GB de límite cada uno, más scheduler (~0,5 GB), Caddy (~0,05 GB) y el sistema, 4 GB es justo y 8 GB da margen real; por horas el costo de dos días es ~US$3,4 con DO 8 GiB (0,07143 × 48), irrelevante frente al riesgo.
- El cuello de botella el sábado 8 PM no es el precio sino el alta. Hetzner puede requerir revisión manual en horario de oficina alemán (sábado noche en Chile = madrugada del domingo allá): si cae en revisión, el equipo pierde horas que no tiene. Por eso no es la primera opción salvo cuenta ya verificada.
- Ninguna región cercana a Chile es relevante: el panel y los WebSockets toleran 100-200 ms; elegir lo más cercano que exista (Ashburn/NYC/Atlanta; São Paulo en Lightsail si hubiera cuenta AWS).
- Regla de decisión sin debate: (1) si alguien ya tiene cuenta con tarjeta activa en DO, AWS (Lightsail) o Hetzner, usar esa; (2) si nadie, crear DO con tarjeta del equipo; (3) no abrir Hetzner nuevo esta noche.

### Gaps
- Tiempo "desde registro hasta caja corriendo" por proveedor: no hay fuente primaria con cifras; sin verificar.
- Si DigitalOcean aplica verificación/revisión antifraude a cuentas nuevas: no verificado.
- Vultr, Fly, Railway, Render: precios y planes mínimos no verificados.

---

## 2. Docker Compose: volumen compartido, UID, SQLite WAL, límites, señales, healthchecks, escalado

### Takeaway
Volumen con nombre compartido por los tres workers en una VM Linux funciona con WAL porque todos los procesos son del mismo kernel (WAL exige misma máquina); `mem_limit` define un límite real con OOM kill en el límite; `docker stop` manda SIGTERM y 10 s después SIGKILL, y la escena de crash se hace con `docker compose kill -s SIGKILL`.

### Cited Findings
- WAL: "All processes using a database must be on the same host computer; WAL does not work over a network filesystem", porque el wal-index usa memoria compartida (archivo `-shm` mapeado). Contenedores en el mismo host comparten kernel y por tanto cumplen esto si el archivo está en un volumen local. — [SQLite WAL](https://www.sqlite.org/wal.html)
- WAL checkpoint: automático al llegar a 1000 páginas; checkpoints manuales con `PRAGMA wal_checkpoint`; los modos RESTART/TRUNCATE bloquean lectores mientras corren; el checkpoint normal no trunca el archivo WAL. — [SQLite WAL](https://www.sqlite.org/wal.html)
- pi-durable: modo WAL con `synchronous = NORMAL` ("commits survive process crashes; the newest may be lost on power or host failure"); "One process writes a storage at a time; there is no cross-process locking"; un lector puede abrir en `readOnly` junto al escritor. — [README pi-durable 1.8.0](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Límites de memoria de Docker: `-m/--memory` = máximo; mínimo 6m; `--memory-swap` igual a `--memory` = sin swap; sin definir y con swap en el host, el contenedor puede usar swap igual a la memoria; dentro del contenedor `free` muestra el swap del host. Cuando el kernel se queda sin memoria mata procesos del contenedor; los contenedores no reciben ajuste de prioridad OOM; no usar `--oom-kill-disable` sin `-m`. — [Docker resource constraints](https://docs.docker.com/engine/containers/resource_constraints/)
- Compose `deploy.resources.limits`: claves `memory`, `cpus`, `pids`; "The platform must prevent the container from allocating more resources"; `deploy.replicas` = número de contenedores. La página no aclara si `docker compose up` (sin swarm) respeta `deploy`. — [Compose deploy](https://docs.docker.com/reference/compose-file/deploy/)
- Señales: sin señal configurada se usa SIGTERM; el período de gracia por defecto es 10 s en Linux, tras el cual se manda SIGKILL; se cambia con `STOPSIGNAL`, `--stop-signal`, `--stop-timeout` (en Compose: `stop_signal`, `stop_grace_period`). — [docker container stop](https://docs.docker.com/reference/cli/docker/container/stop/)
- La página de referencia de servicios de Compose cargó solo parcialmente (14.696 caracteres) y no documentó `stop_grace_period`, `mem_limit`, `init`, `cap_drop`, `pids_limit`, `healthcheck` en detalle; por eso lo siguiente es (propio), a verificar al escribir el compose:
  - Claves por nombre: servicio → `volumes`, `user`, `mem_limit`, `memswap_limit`, `pids_limit`, `cpus`, `init: true`, `stop_signal`, `stop_grace_period`, `restart`, `healthcheck.test/interval/timeout/retries/start_period`, `read_only`, `cap_drop`, `security_opt: ["no-new-privileges:true"]`, `tmpfs`, `env_file`, `secrets`, `depends_on.condition: service_healthy`.
  - Nivel raíz: `volumes: { agents: {} }`.
  - Estado en Compose: `restart` por defecto es `no` — [Compose services](https://docs.docker.com/reference/compose-file/services/).
- Docker Desktop macOS/Windows: no verificado en esta sesión si WAL/locking es fiable sobre bind mounts virtualizados (virtiofs/gRPC FUSE/9p). (propio) los volúmenes con nombre viven dentro de la VM Linux de Docker Desktop (ext4), por lo que WAL funciona; los bind mounts desde el sistema de archivos del host son los problemáticos.

### Inferences
- Estructura sugerida: servicios `scheduler`, `worker` (una definición, tres instancias) y `caddy`. Para el demo conviene tres servicios con nombre fijo (`worker-1`, `worker-2`, `worker-3` con YAML ancla `x-worker: &worker` y variable `WORKER_ID`) en vez de `--scale`: con `--scale` los nombres son `proyecto-worker-1..3` y el nombre de host cambia con el hash del contenedor, y `docker compose kill -s SIGKILL worker-2` es más legible con servicios nombrados. Con servicios nombrados `ap drain worker-1` mapea 1:1 a `docker compose up -d --no-deps --build worker-1` (re-despliegue con versión nueva). (Ver Gaps: nombre estable de réplicas no verificado en doc.)
- Volumen: un solo volumen con nombre `agents` montado en `/data` de los tres workers y del scheduler (para lectura del panel con `readOnly: true`). Un bind mount a `./data` facilita inspeccionar con `sqlite3` desde el host pero impone el problema de UID.
- UID: crear el usuario `node` (UID 1000 en imágenes oficiales) y en el Dockerfile `RUN mkdir /data && chown node:node /data` ANTES de montar; un volumen con nombre vacío copia propietario y permisos del directorio de la imagen en el primer montaje (propio); en bind mounts, `chown 1000:1000 ./data` en el host o `user: "${UID}:${GID}"`. Los tres workers deben usar el mismo UID. Usar mismo UID evita que un worker no pueda abrir `-wal`/`-shm` creados por otro.
- Drain/deploy: node debe manejar `SIGTERM`: dejar de aceptar trabajo, pedir pausa a cada agente, cerrar harnesses, avisar al scheduler y salir 0. Con 10 s de gracia por defecto, poner `stop_grace_period: 60s` (el plazo de pausa forzada del scheduler debe ser menor). Usar `init: true` (tini) y arrancar con `CMD ["node", "dist/worker.js"]` (forma exec) para que Node sea PID 1 o hijo directo de tini y reciba la señal; `npm start` como CMD ocultaría la señal.
- Crash scene: `docker compose kill -s SIGKILL worker-2`, y con `restart: unless-stopped` Docker lo levanta de nuevo en segundos: conviene `restart: "no"` en worker-2 para que el scheduler demuestre la migración antes de que el worker vuelva, o reiniciarlo a mano después.
- `deploy.resources.limits.memory` vs `mem_limit`: ambos existen en la especificación; usar `mem_limit` + `memswap_limit` del mismo valor (sin swap) porque su efecto es inequívoco, y verificar con `docker inspect -f '{{.HostConfig.Memory}}'` tras `up`.
- Healthcheck: un HTTP `/healthz` en cada worker o un chequeo de socket; sirve para `depends_on: condition: service_healthy` de Caddy hacia el scheduler. No usar healthcheck para decidir la muerte de un worker (eso es el heartbeat por WebSocket).
- Lo seguro para desarrollo local en macOS/Windows: volumen con nombre, no bind mount.

### Gaps
- Fiabilidad de WAL/locking en bind mounts de Docker Desktop (macOS/Windows): no pude confirmar con fuente primaria; sin verificar. Recomendación operativa: usar volumen con nombre y la prueba "dos procesos abren el mismo archivo" del paso 4 de DECISIONES.md.
- Documento de referencia de servicios de Compose (stop_grace_period, mem_limit, init, healthcheck): carga truncada; claves a confirmar al escribir el YAML.
- Si `docker compose up` sin swarm aplica `deploy.resources.limits`: la página no lo aclara. (propio: Compose v2 sí lo aplica a `docker compose up`; sin verificar.)
- Cómo se nombran de forma estable las réplicas con `--scale`/`deploy.replicas`: no verificado.

---

## 3. Imagen base: `node`

### Takeaway
Usar `node:22-trixie-slim` (Debian) o `node:24-trixie-slim`; evitar Alpine por riesgo de musl en tools y dependencias nativas, sin ganancia que compense en un demo de 15 horas.

### Cited Findings
- Tags oficiales (Docker Hub): Node 22 "jod": `22-trixie`, `22-trixie-slim`, `22-bookworm`, `22-bookworm-slim` (= `22-slim`), `22-alpine`/`22-alpine3.25`; Node 24 "krypton": `24-trixie`, `24-trixie-slim`, `24-bookworm-slim` (= `24-slim`), `24-alpine`/`24-alpine3.25`; Node 26 es `latest`/`current` y `lts-*` aparece apuntando a 26 en la tabla. Alpine 3.24 también existe. — [Docker Hub node](https://hub.docker.com/_/node)
- `node:sqlite`: agregado en v22.5.0, el flag `--experimental-sqlite` desapareció en v22.13.0; estabilidad "1.2 Release candidate" desde v25.7.0. En 22.19 y 24 carga sin flag (para 24, inferido de la tabla de historial). — [Node.js sqlite](https://nodejs.org/api/sqlite.html)
- pi-durable 1.8.0: licencia MIT; `engines.node >=22.19.0`; dependencias `@earendil-works/chord`, `pi-ai`, `pi-codemode`, `pi-images`, `pi-schema`, `pi-telemetry`, `@silvia-odwyer/photon` 0.3.3, `diff`; no hay `better-sqlite3` ni dependencias opcionales. Exporta `./storage/sqlite/node`. El README no dice qué driver SQLite usa. — [package.json](https://unpkg.com/@earendil-works/pi-durable@1.8.0/package.json); [README](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)

### Inferences
- Como no hay `better-sqlite3`, el adaptador `storage/sqlite/node` casi seguramente usa `node:sqlite` (sin compilar nada), pero el README no lo confirma: se verifica en 30 s con `grep -r "node:sqlite" node_modules/@earendil-works/pi-durable/dist`. Si usa `node:sqlite` en Alpine/musl, el módulo viene dentro del binario de Node, así que funcionaría, pero no hay fuente que lo diga explícitamente.
- `@silvia-odwyer/photon` (WASM, según su naturaleza pública, propio) probablemente no necesita herramientas de compilación; sin verificar.
- `slim` no trae `git`, `curl`, `ripgrep`, `python`; los agentes con tool `bash` esperan utilidades básicas. Añadir en el Dockerfile `apt-get install -y --no-install-recommends git curl ca-certificates ripgrep tini` (propio) y `sqlite3` para inspección. Tamaño de imagen: sin cifras verificadas esta sesión.
- Fijar `node:22.xx-trixie-slim` con tag exacto y versiones npm exactas (`npm ci`, `package-lock.json`), porque pi-durable cambia sin aviso.

### Gaps
- Tamaño en MB de cada variante: no verificado.
- Qué driver SQLite usa pi-durable por dentro: no confirmado.
- Compatibilidad de `photon` en musl: sin verificar.

---

## 4. HTTPS y URL pública sin comprar dominio

### Takeaway
Caddy en la VM con un nombre `<IP-con-guiones>.sslip.io` obtiene certificado de Let's Encrypt automáticamente y soporta WebSocket y SSE sin ajustes; el quick tunnel de Cloudflare NO sirve porque no soporta SSE.

### Cited Findings
- Caddy reverse_proxy: respuestas `text/event-stream` se vacían al cliente de inmediato (`flush_interval` se ignora para ellas); WebSocket se proxea por túnel bidireccional; por defecto se cierran WebSockets al recargar la configuración (opciones `stream_close_delay`, `stream_timeout`; no hay timeout de stream por defecto); `read_timeout`/`write_timeout` por defecto sin límite. — [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
- Caddy obtiene y renueva certificados públicos automáticamente de Let's Encrypt (entre otras CAs); guardar `/data` de Caddy en un volumen persistente evita pedir certificados nuevos en cada arranque. — [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https); [resumen de comunidad](https://caddy.community/t/launching-site-with-many-domains-concerned-about-acme-api-limits/8302)
- Let's Encrypt: 50 certificados por dominio registrado (o por dirección IPv4) cada 7 días, global; 5 por mismo conjunto de nombres cada 7 días; usa la Public Suffix List para determinar el dominio registrado. — [Let's Encrypt rate limits](https://letsencrypt.org/docs/rate-limits/)
- Cloudflare Quick Tunnels: sin garantía de disponibilidad, tope de 200 solicitudes en vuelo (429 al pasar), "Quick Tunnels do not support Server-Sent Events (SSE)", el hostname cambia cada vez. — [Cloudflare trycloudflare](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)
- Tailscale Funnel: solo puertos 443, 8443, 10000; nombres solo `tailnet.ts.net`; requiere TLS; límites de ancho de banda no configurables; disponible en todos los planes y marcado beta. WebSocket y timeouts: la página no los trata. — [Tailscale Funnel](https://tailscale.com/kb/1223/funnel)
- ngrok plan gratis: 1 dominio de desarrollo, 1 GB de salida, 3 endpoints en línea, 20.000 solicitudes HTTP incluidas, límites 4.000 solicitudes HTTP/min; $5 de crédito único. Soporte de SSE/WebSocket e interstitial: no verificado. — [ngrok pricing](https://ngrok.com/pricing)
- sslip.io: la página no se pudo abrir (error de certificado en el fetch); si está en la Public Suffix List (lo que afecta el límite de 50 certificados por dominio): sin verificar. (propio) Se sabe que hay comentarios de comunidad sobre problemas de emisión para sslip.io por límites compartidos; sin fuente primaria.

### Inferences
- SSE y WebSocket son la parte crítica: el panel usa SSE y los workers WebSocket. Caddy los maneja sin configuración; solo agregar `stream_close_delay 5m` para que un reload no tumbe la conexión durante el demo, y `flush_interval -1` en el bloque del panel por seguridad. Caddyfile mínimo: `<host> { reverse_proxy scheduler:8080 { flush_interval -1 } }` (propio).
- Los workers hablan con el scheduler por la red interna de compose (`ws://scheduler:8080`), no por Caddy; Caddy solo expone panel y API pública. Así el WebSocket de workers no depende de Internet ni de Wi-Fi.
- Riesgo de sslip.io: si el dominio compartido ya agotó cuotas globales de Let's Encrypt, la emisión falla justo esta noche. Mitigación: Caddy reintenta solo; tener `tls internal` listo para el modo local, y tener como respaldo un dominio barato (precio no investigado) o un túnel Cloudflare con dominio propio. No lo veo como un riesgo alto, pero debe probarse a las 8 PM y no el domingo a las 12.
- Cloudflare Tunnel con dominio propio (túnel nombrado) sí es un respaldo viable, pero requiere dominio en Cloudflare; no se investigó el comportamiento de SSE en túneles nombrados (la limitación documentada es de quick tunnels).
- Para exponer la laptop en el modo local: `localhost` sin HTTPS basta si el jurado mira tu pantalla; para mostrarlo en otro dispositivo, la IP LAN del hotspot.

### Gaps
- Si sslip.io funciona con Let's Encrypt hoy y su estatus en la PSL: no verificado.
- Límites de conexión larga de Funnel y ngrok: no documentados en lo leído.
- SSE sobre túneles nombrados de Cloudflare: no verificado.

---

## 5. Respaldo local para el demo y fallas típicas en Wi-Fi de conferencia

### Takeaway
Mismo `docker compose up` en la laptop sirve el panel en `http://localhost`; la llamada a Mistral necesita Internet, por eso hay que tener el proveedor `faux` de pi-ai como modo sin conexión y un hotspot del celular.

### Cited Findings
- `pi-ai` incluye proveedor nativo de Mistral (`MISTRAL_API_KEY`), proveedor falso `faux` y soporte para API compatible con OpenAI con `createProvider` y `baseUrl`. — [DECISIONES.md §1 con README de pi-ai](https://unpkg.com/@earendil-works/pi-ai@1.8.0/README.md) (citado desde las notas del equipo; no reabierto aquí)
- `node:sqlite` y pi-durable corren en Node 22.19+ sin servicios externos; el estado es archivos SQLite locales. — [README pi-durable](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)

### Inferences
- Pasos: perfil de compose `--profile local` o variable `PROVIDER=faux|mistral`; `.env.local` con `PROVIDER=faux`. Con `faux`, los agentes necesitan guiones deterministas (pasos con duración) para que la preempción sea visible; esto debe construirse (no investigado).
- Cosas que suelen fallar en Wi-Fi de conferencia (todo propio, sin fuente primaria): portal cautivo que bloquea tráfico hasta aceptar en el navegador (los contenedores no pasan el portal); aislamiento de clientes (el teléfono del juez no ve tu laptop); puertos distintos de 80/443 bloqueados; DNS interceptado; WebSocket cortado por proxies. Mitigaciones: hotspot del celular propio; abrir la URL pública desde la laptop antes de la mesa; tener la URL pública y `localhost` en pestañas; video grabado (ya previsto en IDEA.md §7).
- Un demo con workers en la laptop no depende de Internet salvo la llamada a Mistral; con la URL pública en la VM, depende de que la laptop llegue a Internet. El plan local pasa a ser prioritario si la red del lugar falla.

### Gaps
- Estabilidad del uso de `faux` con tool calling y guiones: no leído en detalle.
- Evidencia primaria de fallas típicas de Wi-Fi de conferencias: no busqué fuentes; sin verificar.

---

## 6. Sandboxing mínimo de los comandos de shell

### Takeaway
Para un MVP de hackathon, un contenedor no root con `cap_drop: ALL`, `no-new-privileges`, sistema de archivos de solo lectura salvo `/data` y `/tmp`, y límites de memoria/PIDs es proporcional; NO es aislamiento entre agentes. Decirlo así.

### Cited Findings
- pi-durable: las tools `read`/`write`/`edit`/`bash` "touch files and processes only through the call's environment"; la opción `env` construye el entorno por llamada, y menciona "a directory per conversation or a container per conversation" como patrón; no la presenta como un sandbox de seguridad. El modo código usa un sandbox QuickJS aparte. — [README pi-durable](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Vercel Sandbox (Firecracker): Hobby gratis con 5 h de CPU activa/mes, 10 sandboxes concurrentes, sesión máxima de 45 minutos, 4 vCPU/8 GB máx.; Pro $0,128/h de CPU activa y $0,0212/GB-h de memoria; se pausa la creación al exceder la cuota en Hobby. — [Vercel Sandbox pricing](https://vercel.com/docs/vercel-sandbox/pricing) (redirigida a /docs/sandbox/pricing, actualizada 10 sep 2026)
- E2B: facturación por segundo; vCPU $0,000014/s (~$0,05/h); memoria $0,0000045/GiB-s; Hobby gratis con $100 de crédito único, sin tarjeta (según el buscador de su propia página); los pausados no se facturan; límites de concurrencia y duración de Hobby: sin verificar (fuentes de terceros se contradicen). — [E2B billing](https://docs.e2b.dev/billing) (extracto del buscador)
- Docker: los contenedores no reciben ajuste de prioridad OOM; dentro del contenedor el "kernel kills processes in a container if an out-of-memory (OOM) error occurs". — [Docker resource constraints](https://docs.docker.com/engine/containers/resource_constraints/)
- bubblewrap, nsjail, gVisor `runsc`, Docker socket / sibling containers, Daytona, Modal: no se investigaron con fuente primaria en esta sesión; todo lo que sigue es (propio) y debe tomarse como sin verificar.

### Inferences
- Config concreta por servicio worker (nombres de claves): `user: "1000:1000"`, `read_only: true`, `tmpfs: ["/tmp"]`, `cap_drop: ["ALL"]`, `security_opt: ["no-new-privileges:true"]`, `pids_limit: 256`, `mem_limit`, `cpus`, y `networks` con salida solo a Mistral si se quiere (restringir egreso requiere firewall en host; no esencial).
- Límite reconocido: los tres workers comparten el volumen `/data`, así que un `bash` de un agente puede leer y borrar los archivos SQLite de los otros agentes, y secretos en variables de entorno del worker (`MISTRAL_API_KEY`). El `env` por agente de pi-durable puede restringir cwd y variables heredadas, pero no impide el acceso al sistema de archivos del contenedor.
- Montar el socket de Docker (`/var/run/docker.sock`) en el worker = acceso root al host; no hacerlo ni siquiera para "contenedor por agente". (propio)
- Opciones post-MVP, de más liviana a más pesada (propio): `bwrap` (bubblewrap) por comando, con `--unshare-all --ro-bind / / --bind /data/agents/<id> /work`; nsjail; gVisor `runsc` como runtime de Docker (`runtime: runsc`, aísla syscalls); microVM gestionadas como E2B o Vercel Sandbox (precios arriba) llamadas desde la tool `bash` personalizada.
- Respuesta honesta al jurado: "Cada worker es un contenedor sin privilegios con límites de memoria y procesos. Un agente malicioso podría ver los archivos de otros agentes de su mismo worker. Aislamiento por agente (bubblewrap, gVisor o microVM) está identificado como siguiente paso y la tool `bash` de pi-durable permite enchufarlo por `env`". No afirmar que hay aislamiento fuerte.
- Mantener la clave de API fuera del entorno que ve `bash` es la protección más barata: que el proceso del worker hable con Mistral y que las tools lancen hijos con `env` limpio (`env -i PATH=...`).

### Gaps
- Precios y límites actuales de Daytona y Modal; detalles de gVisor, nsjail y bubblewrap con fuente primaria; costo de rendimiento: no investigados.
- Si el `env` de pi-durable permite pasar un entorno limpio a `bash`: hay que leer la sección de la API (el README tiene 100 k caracteres; solo lo cubierto por el extracto).

---

## 7. Memoria por agente y cálculo de slots

### Takeaway
Medir el RSS incremental por agente con la tool bash corriendo, y usar `slots = floor((mem_limit − base − margen) / RSS_p95_por_agente)` con un margen para los hijos `bash`, que cuentan contra el mismo cgroup.

### Cited Findings
- `docker stats` y el control de memoria de contenedor funcionan sobre el cgroup del contenedor; el límite es duro y el kernel mata procesos al excederlo. — [Docker resource constraints](https://docs.docker.com/engine/containers/resource_constraints/)
- Los procesos de las tools `bash` se lanzan "through the call's environment" del agente; por tanto, viven en el contenedor del worker salvo que `env` los envíe a otro lado. — [README pi-durable](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Archivos de cgroup v2 (`memory.current`, `memory.max`, `memory.events` con contador `oom_kill`) y `docker stats --no-stream --format`: (propio, sin fuente primaria leída; documentación del kernel y de Docker CLI).

### Inferences
- Procedimiento (todo propio): (1) arrancar un worker con 0 agentes: anotar `docker stats --no-stream` = `base`. (2) arrancar 1, 2, 4 agentes con una tarea típica (bash + lectura de archivos) y anotar el aumento; calcular `RSS_p95` por agente con la peor fase. (3) `slots = floor((limit − base) × 0,8 / RSS_p95)` (el 0,8 es margen para picos de `bash`; decisión de diseño, no una cifra publicada). (4) dentro del contenedor, `cat /sys/fs/cgroup/memory.current /sys/fs/cgroup/memory.max` y `grep oom_kill /sys/fs/cgroup/memory.events` para confirmar si hubo kill. (5) en Node, `process.memoryUsage().rss` desde el worker; mostrar en el panel `rss/limit` por worker.
- Para que "N slots" no sea arbitrario en el panel: declarar `mem_limit` en el compose, leer `memory.max` dentro del worker al arrancar y calcular slots en código; mostrar la fórmula. Así cambiar el límite cambia los slots.
- Escena opcional "OOM real": con un agente que consume memoria deliberadamente, mostrar que el contenedor muere por exceder el límite y que sus agentes reaparecen en otro worker (es otro tipo de crash, además del `kill -9`).
- Poner `--max-old-space-size` ≈ 70-75 % del límite para que V8 falle limpio antes que el OOM del kernel (propio).

### Gaps
- Consumo real de RSS por agente de pi-durable: no medible sin ejecutar (fuera de alcance).
- Fuentes primarias para cgroup v2 y `docker stats`: no abiertas.

---

## 8. Secretos

### Takeaway
`.env` fuera del repo (en `.gitignore`), `env_file` solo en el servicio worker y `secrets:` de Compose si se quiere archivo; la clave no debe pasar por el scheduler ni el panel.

### Cited Findings
- DECISIONES.md ya registra que sin activar el pago por uso, la API de Mistral responde 402; es una acción previa. — [DECISIONES.md §3](../DECISIONES.md)
- pi-ai lee `MISTRAL_API_KEY` del entorno. — [README pi-ai citado en DECISIONES.md](https://unpkg.com/@earendil-works/pi-ai@1.8.0/README.md)
- Mecanismo de `env_file` y `secrets` de Compose: no confirmado con la referencia oficial en esta sesión (página truncada); (propio).

### Inferences
- Con `env_file: .env` solo en workers (no en scheduler ni caddy), la clave existe solo ahí. Subir a la VM con `scp` o crear con `nano` en el servidor; nunca en el repo; agregar `.env` y `data/` al `.gitignore` y un `.env.example`. Docker secrets en Compose monta el valor como archivo en `/run/secrets/<nombre>` (propio) y evita aparecer en `docker inspect`, pero cualquier tool `bash` del mismo contenedor puede leerlo: la separación real no existe.
- Mitigación barata: el proceso worker lee la clave y limpia `process.env` antes de lanzar tools; el panel no recibe eventos con cabeceras. pi-telemetry afirma que sus atributos son "IDs and control metadata, never messages, arguments, or results", lo cual ayuda a no filtrar claves en trazas. — [README pi-durable](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Usar una clave de Mistral dedicada para el demo con límite de gasto, y rotarla tras el evento.

### Gaps
- Sintaxis exacta de `secrets` en Compose actual: a verificar al escribir.

---

## 9. Fase 2: mover agentes entre máquinas físicas

### Takeaway
La opción más simple y compatible con WAL es copiar el archivo a un object storage al pausar (con checkpoint TRUNCATE) y bajarlo al reanudar; R2 permite fencing con escritura condicional; WAL sobre un sistema de archivos de red no es seguro.

### Cited Findings
- SQLite: WAL no funciona sobre un sistema de archivos de red porque requiere memoria compartida entre procesos de la misma máquina. — [SQLite WAL](https://www.sqlite.org/wal.html)
- SQLite `PRAGMA wal_checkpoint`: los modos RESTART y TRUNCATE aseguran que el checkpoint se complete antes de volver, a costa de bloquear lectores; sin TRUNCATE el `-wal` no se encoge. — [SQLite WAL](https://www.sqlite.org/wal.html)
- Cloudflare R2: `PutObject` condicional (`If-Match`, `If-None-Match`) se evalúa de forma atómica; con `If-None-Match: *` concurrente, a lo sumo una escritura gana; `CopyObject` condicional también está soportado (no `UploadPartCopy`). — [R2 S3 API](https://developers.cloudflare.com/r2/api/s3/api/)
- Litestream: versión actual v0.5.x, "actively maintained"; replica cambios de SQLite a almacenamiento en la nube o archivos locales. Fly.io lanzó v0.5.0 y dice que incorporó ideas de LiteFS. — [litestream.io](https://litestream.io/); [Fly blog](https://fly.io/blog/litestream-v050-is-here/)
- LiteFS: las docs oficiales dicen "We are not able to provide support or guidance for this product" y que es estable y se ejecuta en producción; LiteFS Cloud se retiró (hilo de la comunidad abril 2025). Hay un reporte de usuario (Michael Lynch) con problemas con Backblaze en Litestream 0.5.0. — [Fly LiteFS docs](https://fly.io/docs/litefs/); [mtlynch](https://mtlynch.io/notes/hold-off-on-litestream-0.5.0/)
- Backblaze B2, S3: no verificé sus operaciones condicionales; (propio) S3 añadió escritura condicional `If-None-Match` en 2024 y `If-Match` después; sin verificar.

### Inferences
- Diseño: al pausar → `PRAGMA wal_checkpoint(TRUNCATE)`, cerrar el harness, subir `agent.db` (más el directorio de trabajo como tar) a `agents/<id>/<epoch>.db` en R2 con `If-None-Match: *`, y luego actualizar un puntero `agents/<id>/CURRENT` con `If-Match: <etag>`; quien reanuda baja el archivo desde la época vigente. La época del scheduler y la condición del puntero cierran la ventana del "doble dueño" que pi-durable no cierra.
- Litestream no es un camino directo de migración: replica un escritor hacia un bucket y restaura en otro lugar; sirve como recuperación de desastres, no para pasar el archivo entre workers vivos, y con 3 workers a 1 archivo por agente sumaría un proceso por archivo. LiteFS exige FUSE y primario único, y está sin soporte.
- NFS/EFS con WAL: no usar; SQLite lo desaconseja explícitamente.
- Ventaja de R2 para el demo-fase 2: no cobra egreso (propio, sin verificar con fuente aquí).

### Gaps
- Precios de R2, S3 y B2 a dic 2026: no verificados.
- Documento "How To Corrupt An SQLite Database File" y "Use Over a Network" no abiertos (la afirmación de WAL sobre red viene de la página de WAL).

---

## 10. Publicación: repo, npm, release y licencia

### Takeaway
Repo público con MIT, README con instalación en un comando, tag/release en GitHub como evidencia, y npm con nombre con scope publicado a mano con 2FA interactiva; no depender de publicación automatizada.

### Cited Findings
- pi-durable es MIT. — [package.json](https://unpkg.com/@earendil-works/pi-durable@1.8.0/package.json)
- npm: desde nov 2025 solo hay tokens granulares (los clásicos no se pueden crear); la publicación directa con tokens granulares con bypass de 2FA se retira en enero de 2027; desde julio de 2026 los tokens bypass-2FA no pueden crear tokens ni cambiar acceso/mantenedores/trusted publishing sin un desafío interactivo de 2FA; existen tokens "stage-only" (sep 2026). — [GitHub changelog 2025-11-05](https://github.blog/changelog/2025-11-05-npm-security-update-classic-token-creation-disabled-and-granular-token-changes/); [2026-07-07](https://github.blog/changelog/2026-07-07-npm-install-time-security-and-gat-bypass2fa-deprecation); [2026-07-31](https://github.blog/changelog/2026-07-31-restricting-npm-bypass-2fa-granular-access-tokens); [2026-09-18](https://github.blog/changelog/2026-09-18-stage-only-npm-tokens-for-safer-automation)
- Trusted publishing (OIDC): una configuración nueva debe completar su primera publicación en 2 días o caduca; según guías comunitarias el primer publish de un paquete nuevo no puede ser por OIDC, hay que publicar la primera versión a mano o con token. — [npm trusted publishers](https://docs.npmjs.com/trusted-publishers) (extracto del buscador; la página no se pudo abrir); [DEV Community](https://dev.to/zhangjintao/from-deprecated-npm-classic-tokens-to-oidc-trusted-publishing-a-cicd-troubleshooting-journey-4h8b)

### Inferences
- Nombre: el paquete se importa como `agentes-preemptivos` en IDEA.md §4.5. Verificar disponibilidad sin publicar: `npm view agentes-preemptivos name` (404 = libre) y `npm view @<usuario>/agentes-preemptivos` (propio, comandos estándar; no los ejecuté). Con scope (`@usuario/agentes-preemptivos`) evita choques de nombre y de typosquatting; requiere `npm publish --access public`.
- Primer publish: manual desde una laptop con `npm login` y 2FA interactiva (código OTP), con `npm publish --access public` (propio). `--provenance` solo funciona desde un CI compatible, así que se omite. No gastar horas en trusted publishing para una publicación única.
- "Instalación en un comando": `npx @usuario/agentes-preemptivos init` o `npm i -g`, y respaldo `git clone && docker compose up`. Si npm falla, `npx github:usuario/repo` funciona sin npm (propio, sin verificar).
- Evidencia para "publicado online": repo público + tag `v0.1.0` + GitHub Release con notas y enlace a la URL del demo, más el post en red social que exige el hackathon. DECISIONES.md §8 ya dice que la plataforma de entrega está tras Discord y no se verificó dónde entregar.
- Licencia: MIT (consistente con pi-durable); incluir `LICENSE` y campo `license`.
- Antes de hacer público: revisar historial por secretos (`.env`), quitar `data/` y bases de datos.

### Gaps
- Docs de npm sobre 2FA para publicar paquetes nuevos y el estado exacto en dic 2026: la página no abrió (límite del verificador); se apoya en changelogs de GitHub.
- Disponibilidad real del nombre: no se consultó el registro (requería ejecutar comandos; está fuera de lo permitido).

---

## 11. Observabilidad durante el demo

### Takeaway
Con pino a stdout y `docker compose logs -f` por servicio basta; no vale la pena conectar los spans de pi-durable a ningún backend en 15 horas.

### Cited Findings
- pi-durable acepta `HarnessOptions.telemetry` con un `TelemetryContext` de `@earendil-works/pi-telemetry`; define spans (`pi.durable.submit`, `pi.durable.phase`) y métricas (`pi.durable.phase.duration`); los atributos son IDs y metadatos, nunca mensajes, argumentos ni resultados. El README no menciona OpenTelemetry por nombre. — [README pi-durable](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- pi-durable ya ofrece `watch()`, `watchEvents()`, `taskGraph()` y `usage()` para el estado en vivo, y un lector puede abrir el archivo en `readOnly`. — [DECISIONES.md §1](../DECISIONES.md)
- pino y `docker compose logs`: (propio) sin fuente leída en esta sesión.

### Inferences
- Para el demo: pino con JSON a stdout, campos `worker`, `agentId`, `epoch`, `event`; `docker compose logs -f --tail=50 worker-1 worker-2 worker-3 scheduler` en una terminal visible, `pino-pretty` solo en local. El panel SSE ya es la observabilidad que importa al jurado.
- No cablear spans/metrics: exige un colector y un backend (Jaeger, Grafana, etc.), cuyos servicios añaden memoria y puntos de falla a una VM de 4-8 GB; los eventos ya llegan por `watchEvents()` al panel. Decisión: sin OTel en el MVP; si sobra tiempo, un exportador de consola.
- Alarma útil y barata: contador de `oom_kill` y de reinicios de contenedor en el panel.

### Gaps
- Qué hace exactamente `pi-telemetry` y si exporta a OTLP: no leído.

---

## Orden de ejecución sugerido esta noche (derivado de lo anterior)
1. Alta del proveedor (ver §1) y `docker compose` mínimo con Caddy + sslip.io: probar emisión del certificado hoy, no mañana.
2. Verificar con `grep` qué driver SQLite usa pi-durable y que corre en `node:22-trixie-slim`.
3. Medir `base` y RSS por agente con `docker stats`; fijar `mem_limit` y slots.
4. `stop_grace_period` y manejador de SIGTERM; probar `docker compose kill -s SIGKILL worker-2`.
5. Publicar repo MIT y tag antes de las 12:00 del domingo; npm a mano si da el tiempo.
