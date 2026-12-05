# Panel en vivo (frontend) de Agentes Preemptivos: stack recomendado a diciembre de 2026

Nota de método: se leyeron IDEA.md (§2, 4.1, 7) y DECISIONES.md (§5). Varias páginas se leyeron con WebFetch (resumen por modelo pequeño, no texto literal). Las últimas comprobaciones (shadcn, nginx, uPlot/GitHub) fallaron por límite de verificación de dominio; quedan como "sin verificar". Fecha de referencia: 5-dic-2026.

## 1. Framework y build tool

### Takeaway
Recomendado: **Vite 8 + React 19.3 + TypeScript**, sin Next.js. Fallback: **Vite + Svelte 5** (si nadie del equipo sabe React). La razón decisiva es que React 19.3 trae `<ViewTransition>` estable, que resuelve la animación de tarjetas entre contenedores con casi nada de código (ver sección 4).

### Cited Findings
- Vite: la versión mayor actual es Vite 8 (anuncio del 12-mar-2026); la navegación del sitio muestra v8.4.1. El requisito de Node no se pudo leer en esa página. — [vite.dev/blog](https://vite.dev/blog)
- React: última línea es 19.x; React 19.3 salió el 9-sep-2026 con View Transitions, Fragment Refs. El dist-tag `latest` de npm es 19.3.1. — [react.dev/blog](https://react.dev/blog), [react.dev/blog/2026/09/09/react-19-3](https://react.dev/blog/2026/09/09/react-19-3), [npm dist-tags react](https://registry.npmjs.org/-/package/react/dist-tags)
- Next.js: `latest` en npm es 16.5.0. Con `output: 'export'` genera HTML/CSS/JS estático para cualquier servidor, pero no soporta rewrites, redirects, headers, Server Actions, Proxy ni Route Handlers dependientes de Request; Cache Components no soportado en export. — [npm dist-tags next](https://registry.npmjs.org/-/package/next/dist-tags), [nextjs.org static exports](https://nextjs.org/docs/app/guides/static-exports)
- Svelte: `latest` 5.60.2 (Svelte 5, runes). Solid: `latest` 2.0.4 en npm (con `next` 2.0.0-rc.23 y `v1-latest` 1.9.20; la rama 2.x aparece como `latest`, lo que indica que el salto de mayor es reciente; no se verificó su estabilidad ni su ecosistema). — [npm svelte](https://registry.npmjs.org/-/package/svelte/dist-tags), [npm solid-js](https://registry.npmjs.org/-/package/solid-js/dist-tags)
- Vite + Tailwind: `npm create vite@latest`, luego `npm i tailwindcss @tailwindcss/vite`. — [tailwindcss.com](https://tailwindcss.com/docs/installation/using-vite)

### Inferences
- Una sola vista en vivo servida por otro proceso no necesita SSR, routing ni Server Components; Next (aun con export) añade configuración y restricciones sin beneficio. Descartado.
- `vite build` produce `dist/` con archivos estáticos: lo más trivial de servir desde Node (ver sección 7).
- Astro y vanilla+htmx/Alpine: no se investigaron en fuentes primarias (sin verificar). Inferencia: htmx/vanilla hacen peor las animaciones entre contenedores; Astro está pensado para sitios con poco JS, no para un panel con estado vivo.
- Preact y Solid 2.x: no se evaluaron a fondo; React es la opción con más material y librerías de animación, y el rendimiento de 50 tarjetas a 5–10 Hz no es un problema real.
- Svelte 5 como fallback: `flip` de `svelte/animate` anima reordenamientos dentro de una lista; la doc consultada no cubre `crossfade` (pertenece a `svelte/transition`, no leída).

### Gaps
- Requisito de versión de Node de Vite 8: no confirmado. Verificar al instalar (el scheduler ya exige Node ≥22.19, que casi seguro basta; sin verificar).
- Estado de mantenimiento de Preact, Astro y htmx: sin verificar.

## 2. Transporte en tiempo real y comandos

### Takeaway
Recomendado: **SSE para el flujo servidor→navegador + POST normales para comandos** (submit, drain, kill). Fallback: un WebSocket (ya se usa entre scheduler y workers, pero para el panel no aporta). Un panel que casi solo recibe encaja con SSE.

### Cited Findings
- `EventSource` reconecta solo; durante la reconexión `readyState` es CONNECTING y se dispara `error`; el servidor puede fijar la espera con `retry:`; solo termina en CLOSED si se llama `close()` o falla de forma fatal (respuesta no-200 o content-type erróneo). — [MDN EventSource](https://developer.mozilla.org/en-US/docs/Web/API/EventSource) (los detalles de reconexión vienen de la especificación HTML, vía MDN)
- `id:` en cada evento; al reconectar el navegador envía `Last-Event-ID` y el servidor debe leerlo para reanudar. — [MDN Using server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)
- Líneas que empiezan con `:` son comentarios ignorados y sirven de keep-alive (`: keep-alive\n\n`). — mismo enlace
- Límite de 6 conexiones por navegador y dominio en HTTP/1.x (compartido entre pestañas; Chrome y Firefox lo marcan "Won't fix"); con HTTP/2 el máximo de streams es negociado, por defecto 100. — [MDN EventSource](https://developer.mozilla.org/en-US/docs/Web/API/EventSource)
- Caddy `reverse_proxy` vacía (flush) de inmediato las respuestas `Content-Type: text/event-stream`, así que SSE normalmente no necesita `flush_interval -1`. — [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
- Hono ofrece `streamSSE` (`hono/streaming`) con `writeSSE({data, event, id})` y `stream.aborted`/`stream.sleep()`. — [hono.dev streaming](https://hono.dev/docs/helpers/streaming)

### Inferences
- Para el demo, una pestaña de panel usa 1 conexión; el límite de 6 solo molesta si los jueces abren muchas pestañas o se mezcla con HTTP/1.1 sin HTTP/2. Mitigación: compartir una única `EventSource` por pestaña y/o poner Caddy delante (HTTP/2 con TLS).
- Heartbeat: enviar `: ping` cada ~15 s y `retry: 1000` para reconectar rápido.
- Proxy nginx: es conocido que requiere `proxy_buffering off` (o cabecera `X-Accel-Buffering: no`), pero no se pudo confirmar en nginx.org (sin verificar). Con Caddy no hace falta nada especial.
- Con "snapshot completo en cada tick" `Last-Event-ID` casi no hace falta: tras reconectar llega el siguiente tick completo.

### Gaps
- Comparación primaria SSE vs WebSocket (MDN WebSocket): no leída. La recomendación se apoya en las propiedades de SSE citadas y en el razonamiento anterior.
- Comportamiento de nginx: sin verificar.

## 3. Modelo de estado en el cliente

### Takeaway
Recomendado: **enviar el estado completo (snapshot) en cada tick de 4–10 Hz**, más eventos discretos (preempción, drain, kill) para animar y para el log; en el cliente, un único `useState`/`useSyncExternalStore` (o Zustand como máximo). Fallback: snapshot al conectar + eventos incrementales.

### Cited Findings
- No se encontró fuente primaria sobre tamaños de payload para este caso; es un cálculo propio.

### Inferences
- Estimación propia (no medida): ~50 agentes × ~200 B de JSON (id, nombre, prioridad, estado, worker, slot, paso, época) ≈ 10 KB; más 3 workers y cola, ≈ 12–15 KB por tick. A 10 Hz son ~150 KB/s por cliente; trivial en LAN y aceptable en Wi-Fi de conferencia. Con gzip/brotli mucho menos. Si se quiere ahorrar: enviar el snapshot solo cuando cambie el hash del estado, y un tick de latido.
- El snapshot completo evita bugs de sincronización (eventos perdidos, orden) y hace trivial la reconexión y el replay (sección 6). Los eventos incrementales solo hacen falta para el log de "qué pasó".
- Librerías (TanStack Query/Store, signals): innecesarias; no se investigaron en fuentes primarias. Con React, un store de 20 líneas con `useSyncExternalStore` o un `useState` en la raíz basta; claves estables por `agent.id` para que las animaciones funcionen.

### Gaps
- Medir el tamaño real del JSON con los agentes de ejemplo.

## 4. Animación de una tarjeta entre contenedores (slot worker-1 → pausados → slot worker-3)

### Takeaway
Recomendado: **`<ViewTransition>` de React 19.3 (estable)** con `name` único por agente (`agent-${id}`) y el cambio de estado envuelto en `startTransition`. Fallback: **Motion (`layoutId`)**, probado y que no depende del navegador. AutoAnimate no sirve para mover entre padres distintos.

### Cited Findings
- React 19.3: "We shared it as an experimental API last year, and in 19.3 it's stable". Solo anima actualizaciones marcadas como Transition (`startTransition`, Suspense, `useDeferredValue`); personalizable con clases CSS y eventos `onEnter/onExit/onShare/onUpdate`; solo DOM. — [React 19.3](https://react.dev/blog/2026/09/09/react-19-3)
- Contradicción menor: la página de referencia de `<ViewTransition>` fijaba muestras en `19.3.0-canary-...` y no etiquetaba la estabilidad; el post de 19.3 sí la declara estable, y npm `latest` es 19.3.1. — [react.dev ViewTransition](https://react.dev/reference/react/ViewTransition), [npm react](https://registry.npmjs.org/-/package/react/dist-tags)
- Elemento compartido: `<ViewTransition name="...">` en ambos lados cuando uno se desmonta y otro se monta en la misma Transition. El nombre debe ser único en toda la app; si un lado queda fuera del viewport no se empareja (anima como enter/exit); no debe haber un Suspense fallback en medio. Para listas: `key` estable y un `<ViewTransition>` por ítem, sin envolver toda la lista. React no desactiva animaciones con `prefers-reduced-motion` por sí solo. — [react.dev ViewTransition](https://react.dev/reference/react/ViewTransition)
- API del navegador: `document.startViewTransition`; cada elemento con `view-transition-name` único anima su posición/tamaño; solo corre una transición a la vez (una nueva salta la anterior al final); el DOM se congela durante el callback; `view-transition-class` comparte estilos entre muchos elementos. — [developer.chrome.com same-document](https://developer.chrome.com/docs/web-platform/view-transitions/same-document)
- Soporte: Chrome/Edge 111+, Safari 18.0+, Firefox 144+, global 93,33 %. — [caniuse](https://caniuse.com/mdn-api_document_startviewtransition)
- Motion (antes Framer Motion), import `motion/react`: `layout` anima cambios de posición vía `transform`; `layoutId` anima entre elementos con el mismo id al montarse/desmontarse; `LayoutGroup` si un re-render cambia el layout de otro componente; ~12 kb para layout animations; no soporta SVG; `display:inline` no anima; la escala puede deformar `border-radius`/sombras si no se fijan por `style`. — [motion.dev layout animations](https://motion.dev/docs/react-layout-animations)
- AutoAnimate anima solo hijos directos de un padre (añadir/quitar/mover); no cubre movimientos entre padres distintos (inferencia de la propia doc). — [auto-animate.formkit.com](https://auto-animate.formkit.com/)
- Svelte `flip` calcula posición inicial/final y anima la traslación (dentro de la misma lista). — [svelte.dev svelte-animate](https://svelte.dev/docs/svelte/svelte-animate)

### Inferences
- Una tarjeta que cambia de padre (slot de worker-1 → zona de pausados → slot de worker-3) es el caso exacto de "elemento compartido" con nombre único; con View Transitions son ~3 líneas (`<ViewTransition name=...>` + `startTransition`). Con 50 agentes, solo darle nombre a los visibles (los ~12 slots + los de cola) evita que 50 pseudo-elementos pesen; no hay cifras de rendimiento en fuentes.
- Riesgo: los ticks a 5–10 Hz llegan más rápido que una transición (típ. 300–500 ms) y "solo corre una a la vez, la nueva salta la anterior". Mitigación: aplicar `startTransition` solo cuando cambia la ubicación (slot/worker/estado) y no por cada tick; el resto de campos (paso, tiempo) en actualizaciones normales; o acotar duración a ~400 ms.
- Si se ve entrecortado en el portátil de la mesa, el fallback Motion `layoutId` es independiente del navegador (usa transform) y maneja bien animaciones solapadas.
- Safari<18 y Firefox<144 no aplican: no importa si se demuestra en Chrome; degrada sin animación.

### Gaps
- Rendimiento real con muchos `view-transition-name` simultáneos: sin fuente; probar en la máquina del demo.
- Versión actual y estado de `motion` en npm: la consulta de dist-tags devolvió datos que no cuadran (sin verificar); fijar versión con `npm view motion version` al instalar.
- `crossfade` de Svelte: no leído.

## 5. Estilos y componentes

### Takeaway
Recomendado: **Tailwind CSS v4 con `@tailwindcss/vite` + CSS plano para las piezas propias (slots, etiquetas P0–P5)**, tema oscuro con variables CSS; sin librería de componentes. Fallback: añadir shadcn/ui solo si se necesitan diálogos/tabs (sin verificar).

### Cited Findings
- Tailwind es v4 (docs v4.3); setup con Vite: `npm i tailwindcss @tailwindcss/vite`, plugin en `vite.config.ts`, `@import "tailwindcss";` en el CSS; no hay `tailwind.config.js` obligatorio en el flujo documentado. — [tailwindcss.com](https://tailwindcss.com/docs/installation/using-vite)

### Inferences
- El panel es casi todo propio (cajas de slot, colas, etiquetas coloreadas); shadcn aporta poco (botones/diálogos) y su instalación añade pasos (no se pudo leer la guía de Vite: sin verificar).
- Legibilidad en proyector: fondo muy oscuro pero no negro puro, texto ≥ 18 px (idealmente 20–24 px para nombres de agentes), contraste ≥ 7:1 en texto principal, colores P0–P5 distinguibles también por forma o texto (no solo color; hay daltonismo), fuente monoespaciada para IDs/tiempos con `tabular-nums` para que los contadores no bailen. Son criterios de diseño generales, no sacados de una fuente concreta.
- Reutilizar el lenguaje visual del video (slots como cajas, etiquetas P0–P5 de color, tres máquinas lado a lado) con una rejilla CSS de 3 columnas.

### Gaps
- Guía de shadcn/ui para Vite y su estado a dic-2026: página no accesible (límite de verificación de dominio); sin verificar.

## 6. Visualizaciones pequeñas y robustez del demo

### Takeaway
Recomendado: **SVG/CSS a mano** (barras de ocupación por slot, línea de tiempo por agente como segmentos `<div>` o `<rect>`), sin librería de gráficos. Fallback: uPlot solo si se quiere una serie temporal densa. Para robustez: indicador de conexión y **grabar el stream SSE a JSONL y reproducirlo** como respaldo.

### Cited Findings
- No se pudo leer la página de uPlot (GitHub rate-limited), ni de Recharts/visx/Observable Plot/ECharts: sin verificar tamaños y mantenimiento.
- `EventSource` expone `readyState` y evento `error` en reconexión, utilizables para el indicador "conectado / reconectando". — [MDN EventSource](https://developer.mozilla.org/en-US/docs/Web/API/EventSource)

### Inferences
- Las visualizaciones pedidas son rectángulos con ancho proporcional al tiempo; no requieren ejes, tooltips ni escalas complejas, así que una librería es peso muerto. uPlot es la opción habitual ligera para series, pero no se verificó.
- Replay: grabar en el scheduler cada snapshot/evento con marca de tiempo en `events.jsonl`; un endpoint `/replay?file=...&speed=1` emite el mismo formato SSE con los mismos tiempos relativos. Como el panel consume el mismo formato (y el snapshot completo es autosuficiente), no cambia el frontend. Es razonable y barato (~30 líneas). También sirve de respaldo si falla el servidor o los contenedores, junto con el video grabado que ya pide IDEA.md §7.
- Mostrar un banner "MODO REPLAY" cuando se reproduce un log, para ser honestos ante los jueces.
- Mostrar el número principal (espera con vs sin preempción) en tipografía enorme (≥ 64 px), y un indicador "en vivo / reconectando / replay" siempre visible.

### Gaps
- Comparativa de librerías de gráficos con fuentes primarias: no completada.

## 7. Cómo se sirve el panel y publicación

### Takeaway
Recomendado: **`dist/` de Vite servido como archivos estáticos por el mismo proceso del scheduler (Hono con `@hono/node-server/serve-static` + `streamSSE`)**, mismo origen, sin CORS. Fallback: un `index.html` + JS ya compilado dentro del repo (commit de `dist/`), o Caddy delante para TLS/HTTP/2. Evitar Vercel/Netlify para el stream en vivo.

### Cited Findings
- Hono + Node: `import { serveStatic } from '@hono/node-server/serve-static'`; `app.use('*', serveStatic({ root: './dist' }))`; `root` se resuelve contra el cwd (usar `import.meta.url` para ser robusto); aviso de seguridad: rutas sensibles no deben estar bajo el directorio servido. — [hono.dev Node.js](https://hono.dev/docs/getting-started/nodejs)
- Vercel Functions con Fluid compute: duración máxima 300 s en Hobby (por defecto y máximo), 800 s en Pro (1800 s en beta); las respuestas en streaming cuentan dentro de esa duración y se corta con 504. — [vercel.com/docs/functions/limitations](https://vercel.com/docs/functions/limitations)
- Caddy reenvía SSE sin buffering y soporta WebSocket (`stream_timeout`, `stream_close_delay` para cerrar flujos largos). — [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

### Inferences
- Un panel en Vercel hablando con el scheduler en otro origen exige CORS en el scheduler, HTTPS (si el panel es https, el SSE no puede ser http: contenido mixto) y expone el scheduler a internet; y una Function de Vercel no puede mantener un SSE indefinido (máx. 300 s en Hobby) si se proxiara. Más piezas que fallan en Wi-Fi de conferencia. El panel estático en Vercel sí sería posible (solo archivos), pero el scheduler del demo vive en un servidor/laptop; para el demo, lo más robusto es mismo origen.
- Fallback sin red: como scheduler y panel corren en el mismo servidor, puede levantarse todo en el portátil (`docker compose`) y abrir `http://localhost:PORT`; el modo replay (sección 6) funciona sin backend si el panel puede cargar un JSONL local.
- Publicación ("published online"): exponer el panel en modo **solo lectura** (SSE y estáticos públicos; los POST de submit/drain/kill desactivados por defecto o protegidos con un token en cabecera/variable de entorno, o escuchando solo en localhost/otra red), limitar conexiones SSE y tasa, y no incluir claves (Mistral) en el cliente. Para la evidencia pública basta la URL del panel en vivo o un replay hospedado + el video. Son recomendaciones propias; no se encontró una fuente específica.

### Gaps
- Comportamiento exacto de límites de WebSocket/SSE en Netlify y Cloudflare: no investigado.
- Requisitos concretos de "publicado online" de la plataforma del hackathon: sin verificar (según DECISIONES.md, detrás de login de Discord).

## Decisión resumida

| Decisión | Recomendada | Fallback |
|---|---|---|
| Framework + build | Vite 8 + React 19.3 + TS | Vite + Svelte 5 |
| Transporte | SSE + POST | Un WebSocket |
| Estado cliente | Snapshot completo a 4–10 Hz + eventos discretos; `useState`/store propio | Snapshot inicial + eventos incrementales |
| Animación | `<ViewTransition name>` (React 19.3) + `startTransition` | Motion `layoutId` |
| Estilos | Tailwind v4 (`@tailwindcss/vite`) + CSS propio | + shadcn/ui (sin verificar) |
| Gráficos | SVG/CSS a mano | uPlot (sin verificar) |
| Serving | Estático desde el scheduler (Hono serve-static + streamSSE) | `dist/` commiteado / Caddy delante |
| Robustez | Banner de conexión + replay JSONL | Video grabado |
