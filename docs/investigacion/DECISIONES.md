# Decisiones de la investigación — Agentes Preemptivos

Sábado 5 de diciembre de 2026, noche. Entrega: domingo 1:00 PM.

Esto es solo investigación: no se construyó ni se ejecutó nada. El bloque 1 se resolvió leyendo la documentación y los tipos de pi durable, sin correr la prueba. Lo que solo se confirma ejecutando está listado en la sección 1 como lo primero que hay que hacer al empezar a construir.

Actualizado con las correcciones que salieron de la investigación de stack (`STACK.md`, misma noche). Los datos nuevos los releí en el código, el README y los issues de pi durable 1.8.0, salvo donde dice subagente o inferencia.

Cada dato dice quién lo comprobó: **yo** (leí la fuente directamente) o **subagente** (lo leyó un subagente en la fuente indicada; conviene mirarlo a ojo antes de ponerlo en una slide). Lo que no tiene fuente primaria dice **sin verificar** y no va al pitch.

## Resumen: qué cambia respecto a IDEA.md

1. **pi durable sirve, y mejor de lo que asumía IDEA.md**, pero no como lo describe. No hay almacenamiento compartido ni `pause()`. Hay un almacenamiento por agente, que un solo proceso puede escribir a la vez, y la pausa se arma con piezas que ya existen (gate antes de una tool, cierre del harness, `resume()` en otro proceso).
2. **Nadie preempta agentes en curso por prioridad.** Los orquestadores durables con prioridad solo ordenan lo que está en cola.
3. **El producto se cuenta como "agentes interrumpibles"**, no solo "lo urgente no espera". La misma pausa sirve para tres cosas: darle el lugar a algo urgente, desplegar sin matar agentes y sobrevivir a la caída de una máquina. La segunda es la que tiene mejor evidencia pública.
4. **Un solo usuario: el equipo dev que opera agentes en segundo plano.** Los laboratorios salen del pitch.
5. **Salen del MVP y del demo:** tiers de precio, time-slicing, los 1.000 agentes simulados y el modo gateway.

---

## 1. Resultado del bloque 1: pi durable

**Veredicto: ✅ sirve, con cambios de diseño. Confirmado por lectura, no por ejecución.**

Versión revisada: `@earendil-works/pi-durable` 1.8.0, publicada el 3 de diciembre de 2026 (yo, registro de npm). El primer análisis se hizo sobre la 1.1.0; el README se triplicó desde entonces.

| Supuesto de IDEA.md | Lo que dice la documentación 1.8.0 (yo) | Consecuencia |
|---|---|---|
| Checkpoint en cada paso | Cada tarea "saves a checkpoint at every step". La intención de una tool se guarda antes de ejecutarla. La salida parcial se publica para quien observa como máximo cada 100 ms, pero llega al disco con retraso: una caída pierde hasta `persistWithinMs`, 1 s por defecto. | Se cumple. Tras una caída puede faltar hasta el último segundo de una respuesta o de la salida de una tool. |
| Almacenamiento compartido (Postgres, Redis) | Solo memoria, SQLite, JSONL, IndexedDB y SQLite de Cloudflare Durable Objects. "One process writes a storage at a time; there is no cross-process locking." | Un archivo SQLite por agente. El scheduler decide con un lease qué worker lo abre. |
| Pausar entre pasos | No hay `pause()`. Un hook `beforeTool` puede devolver `{ sleep: { signals } }` y la llamada queda estacionada antes de ejecutarse; el agente "holds no process" mientras tanto. El gate solo se evalúa cuando el modelo pide una tool: estacionar una petición al modelo quedó "deferred by decision" (issue 12026). Las tools de una misma ronda corren en paralelo por defecto (`toolExecution: "parallel"`). Cada clave de señal sirve una sola vez. | Pausa cooperativa: gate que revisa si el scheduler pidió pausa. Mientras el modelo genera no hay punto de pausa, y si esa respuesta es la final el agente termina en vez de pausarse. Las tools que ya pasaron su gate siguen hasta terminar. Cada pausa usa una clave de señal nueva. |
| Reanudar en otra máquina | `Harness.open(storage)` y `harness.resume()`: "Work interrupted by a crash or close stays pending". Reabrir el harness despierta los gates estacionados. | Reanudar es abrir el archivo en otro worker y llamar a `resume()`. |
| Abortar una llamada en vuelo | `harness.close()`: "A close is not a crash: a request it stopped is sent again", y no cuenta para el límite de reinicios. | Pausa forzada: cerrar el harness. La llamada al modelo en vuelo se reenvía. Una tool en ejecución que no sea `replay: "safe"` no se repite: al reabrir, el modelo recibe un error `interrupted`. El `bash` integrado no declara `replay`. |
| Tools que no se repiten | Tras una caída, una tool `replay: "safe"` se vuelve a ejecutar. Las demás le devuelven al modelo un error `interrupted` con la salida guardada hasta ahí. | Es la respuesta a "¿y si se pausa mandando un correo?". |
| Caída de un worker | Son dos contadores. Una petición al modelo cortada por una caída cuenta como intento fallido de `settings.retry`: 3 reintentos, base de 2.000 ms y tope de 60.000 ms por defecto (`agent.js`). Los demás cortes cuentan contra `restartLimit`: tras 5 seguidos la tarea termina. | La escena de `kill -9` funciona, pero tendrá una espera visible: el vencimiento del lease más el backoff de `settings.retry`. |

Otros datos útiles para construir (yo):

- **Node 22.19 o superior**, según `engines` del paquete.
- **Modelos:** `pi-ai` trae proveedor nativo de Mistral (`MISTRAL_API_KEY`), un proveedor falso para pruebas (`faux`) y documenta cómo conectar "Any OpenAI-compatible API" con `createProvider` y `baseUrl`.
- **Panel:** `conversation.watch()`, `watchDoc()`, `harness.watchTaskGraph()`, `harness.observeConversation()` y `harness.usage()` (tokens y costo) dan el estado en vivo. `watchEvents()`, `viewState()` y `taskGraph()` existían en la 1.1.0 y se eliminaron en la 1.5.0. Un proceso puede abrir el almacenamiento de otro con `readOnly: true` solo para mirar, pero no está documentado que vea los cambios nuevos sin reabrir. Por eso el panel se alimenta de lo que cada worker reenvía al scheduler, no de leer los archivos de los agentes.
- **Sandbox por agente:** la opción `env` construye el entorno por conversación ("a directory per conversation or a container per conversation").
- **Costo de reanudar:** cada conversación guarda un identificador que se reenvía al proveedor para la caché de prompts y sobrevive a reabrir.

**Riesgos:**

- La API es experimental: "The API changes without notice between releases". Hubo 24 versiones desde el 19 de septiembre. **Fijar la versión exacta 1.8.0** de `pi-durable` y `pi-ai`.
- Las señales y los gates de `beforeTool` llegaron en la 1.6.0, hace dos semanas. Son la pieza más nueva de la que dependemos.
- **Dos procesos sobre un mismo archivo no dan un error limpio: lo dañan.** En el issue 10811 de pi, dos procesos escribieron el mismo SQLite, un documento `pi.live` quedó ilegible y el proceso entró en un bucle de reintentos hasta agotar la memoria (yo). El issue está cerrado, pero la regla sigue: un solo proceso por archivo. Según un subagente, los mantenedores también escriben en el issue 12026 que dos `Harness` vivos sobre una base no están soportados. Por eso el candado de archivo de la sección 4 es obligatorio.
- **No mezclar versiones ni extensiones entre workers.** pi durable migra el formato del archivo al abrirlo (yo, CHANGELOG) y pide reinstalar lo mismo tras un reinicio: "After a restart, install the same extensions again" (yo, README). Que una versión anterior ya no pueda abrir un archivo tocado por una más nueva lo reportó un subagente; no encontré la frase exacta, así que hay que tratarlo como cierto. Todos los workers corren la misma versión exacta y las mismas extensiones.
- **No existe una primitiva oficial de drenado.** Un usuario la pidió en el issue 12512, "allow pausing new task dispatch while draining active steps on shutdown", abierto desde el 25 de noviembre de 2026 y sin respuesta escrita de los mantenedores (yo). El drenado lo armamos nosotros con el gate y `close()`. Sirve también como evidencia de demanda, no como respaldo oficial.

**Lo primero que hay que ejecutar al construir** son las catorce pruebas de `STACK.md`, sección "Catorce pruebas antes de escribir el producto". Reemplazan a las cinco que había aquí. Van en dos tandas que corren en paralelo: la A decide el diseño de la pausa y se hace con el proveedor `faux`, sin gastar; la B valida el entorno (Mistral, la VM, el servidor y la memoria por agente).

Las pruebas 1 y 2 definen la arquitectura. El scheduler no se empieza hasta tenerlas:

1. Gate de `beforeTool` que estaciona la llamada, cerrar el harness, abrir el mismo archivo desde otro proceso, `resume()`: ¿la tool corre una sola vez y la corrida termina?
2. Dos procesos abriendo el mismo archivo, y el candado entre dos contenedores con `kill -9` al dueño: ¿el candado se libera cuando el proceso muere?

**Si la prueba 1 falla**, se usa solo la pausa forzada (`close()`), y entonces ninguna tool del demo puede quedar sin `replay: "safe"`. Las tools integradas no lo declaran (yo, `bash.js`; `write` y `edit`, subagente). Hay dos caminos documentados (yo, README): envolver la tool con `wrapTool()` o instalar una tool propia con el mismo nombre, que reemplaza a la integrada. Que `createCodingTools` permita marcar `replay` por tool no está documentado. Marcar una tool como segura solo vale si repetirla es inofensivo; para `bash` conviene una tool propia y acotada.

---

## 2. Competencia y frase diferenciadora

**Nadie encontrado hace exactamente esto.** La cobertura no es completa; ver los "sin verificar".

| Producto | Prioridades | ¿Interrumpe un run en curso por prioridad? | Fuente y quién |
|---|---|---|---|
| Cloudflare PiHarness (pi durable en Durable Objects) | No mencionadas | No describe scheduling entre agentes | developers.cloudflare.com/agents/harnesses/pi (subagente) |
| pi sobre Temporal | No mencionadas | No lo menciona | Blog de Temporal (subagente) |
| Temporal | Sí, en cola | No: "Lower priority Tasks remain in the backlog until all higher priority Tasks have dispatched". Ordena el despacho. | docs.temporal.io (yo) |
| Inngest, Hatchet, DBOS | Sí, en cola | No: solo orden de salida de la cola | Documentación de cada uno (subagente) |
| Restate | Planeadas | No: solo límites de admisión | docs.restate.dev (subagente) |
| Trigger.dev | Límites de concurrencia | No por prioridad. Es el mecanismo más parecido: "Concurrency is only released when a run reaches a waitpoint and is checkpointed". El run libera su lugar solo cuando él mismo decide esperar. | trigger.dev/docs/queue-concurrency (yo) |
| LiteLLM | Sí, para llamadas al modelo (beta) | No: prioriza la admisión de llamadas, no pausa agentes | docs.litellm.ai/docs/scheduler (subagente) |
| LangGraph, Mastra | No | No: la pausa es para esperar a un humano | Documentación de cada uno (subagente) |
| Kubernetes, Kueue | Sí | Sí, pero desalojan el pod: el proceso muere sin checkpoint del agente | kubernetes.io, kueue.sigs.k8s.io (subagente) |

**Sin verificar:** Vercel Workflow, Cloudflare Workflows, Portkey, OpenRouter, OpenAI Agents SDK, Letta, Claude Agent SDK, Cursor, Conductor, sesiones en segundo plano de Claude Code, el paquete `pi-agents`, Slurm y Ray. Por eso el pitch dice "no encontramos a nadie", no "nadie lo hace".

**Lo que ya existe de "rápido o barato"** (subagente): OpenAI Batch y Anthropic Message Batches dan 50 % de descuento a cambio de esperar. Es demanda probada por trabajo lento y barato, pero a nivel de llamada al modelo, no de agente.

**Frase diferenciadora:**

> Las colas durables deciden quién espera. Nosotros decidimos quién se pausa.

**Respuestas cortas:**

- *"Eso ya lo hace Temporal."* Temporal ordena lo que está en cola. Si los workers están ocupados con trabajo largo, lo urgente espera a que algo termine. Nosotros pausamos uno en su próximo checkpoint.
- *"Basta un gateway con prioridad."* Si tu único cuello de botella es la cuota del modelo, sí, y LiteLLM ya lo hace. Un gateway no libera la máquina ni el sandbox que ocupa el agente, no lo mueve a otro worker y no lo salva de un deploy.

---

## 3. Modelos

| | Decisión | Estado |
|---|---|---|
| Principal | Mistral `mistral-small-latest`, por el proveedor nativo de `pi-ai` | Tool calling confirmado en docs.mistral.ai (subagente). Está en el catálogo de pi-ai 1.8.0 (yo) |
| Respaldo | Mistral `ministral-3b-latest`, más chico y rápido | Tool calling confirmado (subagente). Está en el catálogo de pi-ai 1.8.0 (yo) |
| Desarrollo sin gastar | Proveedor `faux` de `pi-ai` | Existe en el paquete (yo) |
| Velum Labs | No se puede recomendar todavía | Sin verificar: no hay documentación pública de su API de inferencia |

El catálogo de pi-ai solo incluye modelos con tool calling (subagente, README de pi-ai). `mistral-small-latest` figura ahí con `reasoning: true` y `ministral-3b-latest` con `reasoning: false` (yo): en el principal conviene fijar `thinkingLevel` de forma explícita, para que no gaste tiempo ni tokens razonando sin que lo decidamos (inferencia).

**Pendientes para personas, ahora:**

- **Reclamar los USD 40 de Mistral y activar el pago por uso.** Sin eso la API responde 402 (subagente, docs.mistral.ai).
- **Mirar el límite real de Mistral** en el panel de administración. Las cifras no están publicadas.
- **Preguntar en el stand de Velum:** URL base, si es compatible con OpenAI, qué modelo soporta tool calling y cuántas llamadas simultáneas aceptan. Si es compatible, se conecta con `createProvider` y `baseUrl`.

---

## 4. Qué es un slot, máquina de estados y reglas

### Qué es un slot

**Un slot es una unidad de la capacidad que el worker declara**, igual que los requests de CPU y memoria en Kubernetes. Lo ocupa un agente con su proceso, su directorio de trabajo y sus tools en ejecución. Un agente pausado no ocupa ninguno: solo un archivo en disco.

Respuesta a "¿por qué no corren todos a la vez?": porque cada agente activo ocupa memoria, un sandbox y una parte del límite de llamadas de tu API key, y una máquina fija tiene un tope. El quinto agente en una máquina para cuatro se queda sin memoria o recibe un 429.

Para que no sea un número arbitrario en el demo:

- Los agentes hacen trabajo real en un directorio propio (leer, editar, correr comandos). pi durable trae esas tools (`CodingTools`).
- Cada contenedor worker tiene un límite real de memoria, y los slots salen de ese límite y de la memoria medida por agente. No hay ninguna cifra publicada de memoria por `Harness`: hay que medirla (prueba 11 de `STACK.md`) antes de fijar cuántos slots da un worker.
- Un `Harness` abierto con su trabajo estacionado sigue reteniendo el contexto en memoria hasta `contextRetentionMs`, 10 minutos por defecto (yo, README). Para que "pausado" signifique "solo un archivo", el worker tiene que cerrarlo apenas quede estacionado.
- Si Mistral devuelve 429 con N agentes, ese N medido es un segundo tope, por API key. Es extensión, no MVP.

### Máquina de estados

```
queued ──asignar──▶ running ──pedir pausa──▶ pausing ──gate + close──▶ paused
   ▲                   │                        │                        │
   │                   ├──▶ done / failed       └─ timeout ─▶ close forzado
   │                   │
   │                   └── sin heartbeat ──▶ queued (época + 1)
   └──────────────── hay slot libre: reanudar en cualquier worker ◀──────┘
```

- `queued` y `paused` compiten en la misma cola. La única diferencia es que el pausado ya tiene trabajo guardado.
- **Propiedad:** el scheduler entrega un lease por agente con un número de época. Solo el worker con el lease vigente abre el archivo. En la pausa normal, el scheduler espera a que el worker confirme que cerró antes de reasignar. Tras una caída, el lease vence por falta de heartbeat.
- **Candado de archivo, obligatorio.** pi durable no rechaza escrituras por época, y dos procesos sobre un mismo archivo lo dañan (sección 1, Riesgos). El lease no basta: el worker toma un candado por agente antes de abrir el almacenamiento y lo suelta después de cerrarlo. Mecanismo propuesto: un archivo `.lock` por agente que es una base SQLite con una transacción `BEGIN EXCLUSIVE` retenida, que el sistema operativo suelta si el proceso muere (inferencia; es la prueba 2). Respaldo: proper-lockfile 4.1.2, que tras un `kill -9` no libera hasta que el candado caduca, 5 s como mínimo (subagente).
- **Límite honesto:** el candado es consultivo, solo protege de quien también lo pide. Y un lease puede vencer con el worker todavía vivo; como pi durable no comprueba la época, queda un riesgo residual que hay que decir si preguntan.

### Tres reglas

1. **Prioridad con envejecimiento.** Un slot libre va al trabajo de mayor prioridad efectiva. La prioridad efectiva mejora con el tiempo de espera, para que un P5 no espere para siempre.
2. **Preempción solo hacia arriba.** Si no hay slot y llega algo de prioridad estrictamente mayor que el agente interrumpible de menor prioridad, ese agente pasa a `pausing`. La comparación usa la prioridad base, no la envejecida: el envejecimiento ordena la cola, pero no le da a un trabajo viejo el derecho de expulsar a otro (inferencia, a partir de cómo separa Slurm la edad de la preempción). Nunca se preempta a uno de igual o mayor prioridad, y un agente recién reanudado no se vuelve a pausar hasta completar al menos una ronda. Si no llega a su checkpoint en un plazo, se cierra por la fuerza.
3. **Colocación y recuperación.** Al reanudar se elige el worker con más slots libres. Si un worker deja de dar heartbeat, sus agentes vuelven a la cola con época nueva. Drenar un worker es pausar todos sus agentes y dejar de asignarle.

Los tiers "rápido" y "preemptivo" pasan a ser una marca por trabajo: `preemptible: true | false`.

---

## 5. Stack

| Pieza | Decisión | Respaldo |
|---|---|---|
| Lenguaje | TypeScript en todo, sobre Node 24 (parche 24.12 o superior). pi durable y pi-ai fijos en 1.8.0 | Node 22.19 o superior |
| Estado de los agentes | Un SQLite de pi durable por agente, en un volumen local que comparten los contenedores | Fuera del demo: subir el archivo a un object storage al pausar y bajarlo al reanudar |
| Hospedaje | Una VM con Docker Compose: scheduler, 3 workers y Caddy delante para el HTTPS | Otra VM, o la laptop con el mismo compose. Fly.io solo sirve con object storage, que no es parte del demo |
| Estado del scheduler | `node:sqlite` en el proceso del scheduler; workers conectados por WebSocket | better-sqlite3 13.2.0 |
| Servidor | Hono 4.13.23 + `@hono/node-server` 2.1.11 + `ws` 8.23.1 | Fastify 5.12.8 |
| Panel | Vite 8 + React 19.3.1, estático, servido por el scheduler, con SSE | Svelte 5.60.2; para la animación, Motion |
| CLI | `ap` con commander 15.1.0 | `util.parseArgs` de Node |

Esta tabla es el resumen. El detalle por componente, con versiones, razones y fuentes, está en `STACK.md` (todo subagente, salvo lo que este documento marca como "yo"). Dos respaldos de la versión anterior quedan descartados: Postgres para el estado del scheduler, porque agrega un servicio que el MVP no necesita, y Next.js en Vercel para el panel, porque una función de Vercel corta una respuesta en streaming a los 300 s en el plan Hobby (subagente, vercel.com/docs/functions/limitations).

Por qué un solo servidor: en Fly.io un volumen se adjunta a una sola máquina y en Render un disco es accesible por una sola instancia (subagente, documentación de cada uno). En Railway hay un volumen por servicio y sin réplicas; que se pueda montar en varios servicios está sin verificar. Además, el modo WAL de SQLite exige que todos los procesos estén en el mismo host (subagente, sqlite.org/wal.html). Contenedores en una misma VM lo cumplen si el archivo está en un volumen local.

**Frase honesta para el pitch:** "Los tres workers del demo son contenedores separados en un mismo servidor que comparten disco. La migración entre máquinas físicas está diseñada con object storage, pero no es parte del demo."

Precios (subagente, páginas oficiales): Hetzner CPX22 a €19,99 y CPX32 a €35,99 al mes; DigitalOcean con 8 GiB y 4 vCPU a US$48 al mes. Siguen sin verificar los de Fly y R2.

**Riesgo de alta:** Hetzner puede pedir documento de identidad o prepago a una cuenta nueva antes de procesar el pedido (subagente, docs.hetzner.com). El criterio para elegir no es el precio: usar el proveedor donde alguien del equipo ya tenga cuenta con tarjeta.

---

## 6. Impacto: frase y números

**Frase:**

> Un agente largo hoy solo tiene dos salidas cuando estorba: esperarlo o matarlo. Nosotros agregamos la tercera: pausarlo en segundos y que siga después, sin perder nada.

**Número principal: se mide en el demo.** Tiempo que espera el trabajo urgente sin preempción (hasta que termina un agente) contra con preempción (hasta el próximo checkpoint). No inventar la cifra antes de medirla; el "19 min" del video es ilustrativo.

**Números con fuente para respaldar:**

| Dato | Cifra | Fuente y quién |
|---|---|---|
| Desplegar mata el trabajo en curso | "this is expected behavior as existing runs are cancelled and restarted with the new revision" | Base de conocimiento oficial de LangChain (yo) |
| Los agentes ya corren mucho tiempo | El percentil 99,9 de duración de un turno en Claude Code pasó de menos de 25 min a más de 45 min entre octubre de 2025 y enero de 2026. Es la cola larga, no el caso típico. | Anthropic, "Measuring AI agent autonomy in practice", feb. 2026 (subagente) |
| Capacidad interrumpible es mucho más barata | Spot: hasta 90 % en AWS y Azure, hasta 91 % en GCP. Aviso previo de 2 min en AWS. | Páginas oficiales (subagente) |
| Ya se paga menos por esperar | 50 % de descuento en OpenAI Batch y Anthropic Message Batches | Documentación oficial (subagente) |
| Varios agentes chocan con el límite | "teammates frequently hit 429 (rate limit) and 529 (overloaded)" con 5 agentes | Issue 44481 de anthropics/claude-code (subagente) |
| Base instalada | pi: 125.759 estrellas en GitHub. pi-durable: 1.825.979 descargas semanales en npm (28 nov a 4 dic). Son descargas brutas, infladas por CI y dependencias. | API de GitHub y de npm (yo) |

**Sin verificar, no usar:**

- "Lo urgente espera detrás de un lote": solo aparece en blogs de terceros. Es la frase central del video y la que menos evidencia pública tiene. **Hay que conseguir la cita real en la hackathon.**
- Capacidad ociosa o tiempos de cola en flotas de agentes: sin fuente.
- Límites de entrada de OpenAI: el subagente dudó de los nombres de modelos que devolvió la página. Mirar en el navegador antes de citar.

---

## 7. Encaje como devtool

**Historia dev principal: el equipo de guardia contra su propia flota nocturna.** De noche corren evals, revisiones de PR y migraciones, que ocupan los slots. Llega un incidente y el agente que lo atiende no puede esperar. Es la historia original del video, con trabajos de devs.

Por qué esta y no las otras:

- **Cuota compartida entre servicios** tiene la mejor evidencia, pero ahí un gateway con prioridad ya resuelve el problema. Sería competir con LiteLLM usando una solución más pesada.
- **Flotas de agentes de código** es donde el slot es más real, pero la evidencia del dolor es débil (subagente). Queda como el tipo de trabajo que corre en la flota, no como titular.

**Modo de adopción del MVP: solo pi durable, detrás de una interfaz `Runner`** (`start`, `requestPause`, `resume`). Sin modo gateway y sin segundo adaptador.

- Respuesta a "¿y si no uso pi durable?": "El scheduler habla con una interfaz de tres métodos. pi durable es el primer adaptador. El siguiente es LangGraph, que ya permite detener un grafo entre nodos y reanudarlo desde otro proceso con el mismo `thread_id`" (subagente, docs.langchain.com).
- El subagente recomendó construir uno o dos adaptadores más. No lo recomiendo con el tiempo que queda: LangGraph es Python y partiría el esfuerzo.

**Qué premian estos jueces:** los dos referentes son piezas que un dev conecta en minutos. Kapso dice "Connect in 2 minutes, integrate this afternoon" (subagente). El pitch abre con el dolor en una frase y el demo, y cierra con la instalación en un comando.

Sin verificar: quiénes evalúan el Track 05. La presentación muestra jurado y mentores sin empresa ni track.

**Frase que une quién instala y quién se beneficia:**

> Lo instala en una tarde quien mantiene los agentes del equipo. Desde ese día, quien está de guardia no espera detrás de la flota nocturna, y un deploy no le mata el trabajo a nadie.

---

## 8. Checklist de entrega

Confirmado en la presentación oficial (yo, hackinfrafuturo.cl/welcome):

- [ ] Cierre de entregas: **domingo 1:00 PM**. Evaluación de 1:45 a 6:00 PM.
- [ ] Requisito: "Publícalo online. Evidencia pública de lo que construiste, en cualquier red social."
- [ ] Fase 1 en la mesa: uno o dos jueces ven pitch y demo en vivo y comparan con el equipo siguiente.
- [ ] Bloquear el Track 05 en hackinfrafuturo.cl/tracks. Un clic decide por todo el equipo.

Sin verificar, porque la plataforma está detrás de un login de Discord. **Alguien del equipo tiene que mirarlo ahora:**

- [ ] Dónde y cómo se entrega: formulario, repo, URL.
- [ ] Si exigen repo público o URL desplegada además de la publicación en redes.
- [ ] Qué pasa si se entrega tarde.
- [ ] Si hay reglas sobre material hecho antes del evento (el video y estos documentos).
- [ ] Duración del pitch en mesa y en la final.

**Plan B de track:** ninguno encaja bien. El menos malo es el 04 (Industrias Olvidadas), que menciona agentes, pero obligaría a cambiar la historia. Si el 05 sigue abierto, bloquearlo ya.

---

## Respuestas de una frase para el jurado

1. **"¿Por qué no corren todos a la vez?"** Porque cada agente activo ocupa memoria, un sandbox y parte del límite de tu API key; uno pausado solo ocupa un archivo.
2. **"¿Esto no lo hace Temporal o LangGraph?"** Temporal ordena la cola y LangGraph pausa para esperar a un humano; ninguno saca a un agente que ya corre para darle su lugar a otro.
3. **"¿Qué pasa si se pausa mandando un correo?"** La pausa normal ocurre antes de ejecutar una tool, nunca en medio. La pausa forzada y una caída sí pueden cortar una: en ese caso pi durable solo repite las tools marcadas como seguras, y de las demás le avisa al modelo que quedaron interrumpidas para que decida qué hacer.
4. **"¿Cuánto cuesta retomar?"** Abrir un archivo. El agente ya enviaba su contexto completo en cada paso, así que pausar no agrega un envío; en el peor caso se pierde la caché de prompts del proveedor.
5. **"¿Quién lo usa el lunes?"** El equipo que ya corre agentes en segundo plano en sus propias máquinas.
6. **"¿Y si mi agente no usa pi durable?"** Hoy no; el scheduler habla con una interfaz de tres métodos y el siguiente adaptador es LangGraph.

---

## Cambios recomendados a IDEA.md

| Sección | Cambio | Por qué |
|---|---|---|
| Título y §1 | Agregar la idea de "agentes interrumpibles": la misma pausa sirve para prioridad, deploy y caída | Es más amplia y tiene mejor evidencia que "lo urgente espera" sola |
| §2, sección 02 | Reemplazar "se persiste en almacenamiento compartido" por "cada agente guarda su estado en su propio archivo; el scheduler decide qué máquina lo abre" | pi durable no tiene bloqueo entre procesos |
| §2, sección 04 | Quitar la grilla de 1.000 agentes y el time-slicing | Rotar trabajo en lote lo atrasa todo, y simularlo baja la nota de Funcionalidad |
| §2, sección 05 | Mantener el balanceo, diciendo que en el demo las máquinas son contenedores | Honestidad sobre el volumen compartido |
| §2, sección 06 | Reemplazar los tiers de precio por `preemptible: true/false` y "corre la flota en capacidad interrumpible" | Un equipo que instala una librería no le paga tiers a nadie |
| §3 | Quitar la fila "Qué pasó cuando falló" o dejarla como extra | El replay no está en el MVP |
| §4.1 | Cambiar el diagrama: scheduler con su propio SQLite, workers por WebSocket, un SQLite por agente | Sección 5 de este documento |
| §4.3 | Describir la pausa real: gate antes de una tool, cierre del harness y cierre forzado tras un plazo | No existe `pause_requested` en pi durable; se arma con hooks |
| §4.4 | Quitar el quantum de K pasos. Agregar leases con época y la regla de no preemptar hacia el mismo nivel | Evita el ping-pong y el doble dueño |
| §4.5 | Agregar `ap drain worker-1` y la interfaz `Runner` | Deploy sin matar agentes; respuesta a "¿y si no uso pi durable?" |
| §5 | Corregir "cada reanudación vuelve a enviar el contexto": el agente ya lo envía en cada paso | El costo extra real es perder la caché de prompts |
| §5 | Agregar el riesgo de versión: API experimental, fijar 1.8.0 | 24 versiones en menos de tres meses |
| §6 MVP | Cambiar los agentes de ejemplo por trabajos de devs (evals, revisión de PR, hotfix) y el modelo por Mistral | Historia dev; Velum sin verificar |
| §6 Stretch | Subir "drenar un worker" a MVP. Quitar el contador de costo estimado | El drenaje es barato y es la escena con mejor evidencia |
| §7 guion | Escenas: incidente que preempta, la víctima sigue en otro worker, drenar un worker para desplegar, `kill -9` | Tres usos de la misma pausa, todos reales |
| §8 pitch | Reemplazar "tiers" y "miles de agentes" por la frase diferenciadora y la frase de impacto de este documento | Coherencia con todo lo anterior |

---

## Fuentes

- pi durable: https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md · https://github.com/earendil-works/pi
- pi durable, valores por defecto: https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/agent.js · tool `bash`: https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/tools/bash.js · cambios: https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md · especificación: https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md
- Issues de pi: https://github.com/earendil-works/pi/issues/12026 · https://github.com/earendil-works/pi/issues/10811 · https://github.com/earendil-works/pi/issues/12512
- pi-ai: https://unpkg.com/@earendil-works/pi-ai@1.8.0/README.md · catálogo de Mistral: https://unpkg.com/@earendil-works/pi-ai@1.8.0/dist/providers/data/mistral.json
- Descargas de npm: https://api.npmjs.org/downloads/point/last-week/@earendil-works/pi-durable
- Temporal: https://docs.temporal.io/develop/task-queue-priority-fairness
- Trigger.dev: https://trigger.dev/docs/queue-concurrency
- LangChain, deploy cancela runs: https://kb.langchain.com/articles/7667944497-how-do-i-resolve-cancellederror-in-langgraph-long-running-operations
- LangGraph, interrupciones: https://docs.langchain.com/oss/python/langgraph/interrupts
- Cloudflare PiHarness: https://developers.cloudflare.com/agents/harnesses/pi/
- pi sobre Temporal: https://temporal.io/blog/the-immortal-life-of-pi-running-the-pi-coding-agent-on-temporal
- Inngest: https://www.inngest.com/docs/guides/priority · Hatchet: https://docs.hatchet.run/home/priority · DBOS: https://docs.dbos.dev/python/tutorials/queue-tutorial · Restate: https://docs.restate.dev/services/flow-control
- LiteLLM: https://docs.litellm.ai/docs/scheduler
- Kubernetes: https://kubernetes.io/docs/concepts/scheduling-eviction/pod-priority-preemption/ · Kueue: https://kueue.sigs.k8s.io/docs/concepts/workload/
- OpenAI Batch: https://developers.openai.com/api/docs/guides/batch · Anthropic Batches: https://platform.claude.com/docs/en/build-with-claude/batch-processing
- Spot: https://aws.amazon.com/ec2/spot/ · https://docs.cloud.google.com/compute/docs/instances/spot · https://azure.microsoft.com/en-us/products/virtual-machines/spot
- Anthropic, autonomía de agentes: https://www.anthropic.com/research/measuring-agent-autonomy
- Issue de límites: https://github.com/anthropics/claude-code/issues/44481
- Mistral: https://docs.mistral.ai/studio/conversations/function-calling · https://docs.mistral.ai/admin/user-management-finops/tier
- Volúmenes: https://docs.fly.io/volumes/overview · https://docs.railway.com/reference/volumes · https://render.com/docs/disks · SQLite WAL: https://www.sqlite.org/wal.html
- Precios y alta: https://www.hetzner.com/cloud/regular-performance · https://docs.hetzner.com/general/security-and-identify/fraud-prevention-faq/ · https://www.digitalocean.com/pricing/droplets
- Hackathon: https://hackinfrafuturo.cl/welcome · Kapso: https://kapso.com · Croma: https://usecroma.com
