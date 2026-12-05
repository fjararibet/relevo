# Integración del worker de Agentes Preemptivos sobre pi-durable 1.8.0 y pi-ai 1.8.0

Fecha de la investigación: 5 de diciembre de 2026. Solo lectura de fuentes primarias; no se instaló ni ejecutó nada. Abreviaturas de fuentes usadas abajo:

- **README** = https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md
- **CHANGELOG** = https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md
- **types** = https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts (y `dist/types.d.ts`, `dist/harness/live.d.ts`, `dist/harness/agent.js` en el mismo paquete)
- **spec** = https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md (OJO: es la rama `main`, no la etiqueta 1.8.0; los puntos que contrasté contra `dist/` de 1.8.0 coinciden, pero puede haber texto más nuevo que el paquete)
- **CF** = https://developers.cloudflare.com/agents/harnesses/pi/ (Cloudflare documenta Pi 1.6.x; es referencia de diseño, no de 1.8.0)
- **pi-ai README** = https://unpkg.com/@earendil-works/pi-ai@1.8.0/README.md
- Issues en https://github.com/earendil-works/pi/issues/N

Hallazgos que corrigen o matizan el plan de DECISIONES.md (resumen para quien lea solo esto):

1. La pausa forzada (`close()`) NO es "solo se repite la llamada al modelo". Si en ese momento corre una tool que no sea `replay: "safe"` (y `bash`, `write`, `edit` no lo declaran; el default es `unsafe`), el modelo recibe un resultado de error `interrupted` y decide qué hacer. Solo se reenvía la petición al modelo en vuelo.
2. El gate `beforeTool` es el primitivo correcto para pausar, y es el único que se despierta solo al reabrir. Pero solo se evalúa cuando hay una tool call: la latencia de pausa incluye terminar la generación en curso. Gatear una petición al modelo está explícitamente diferido por los mantenedores (issue 12026, punto 3).
3. `watchEvents()`, `Conversation.viewState()` y `Harness.taskGraph()` ya no existen (eliminados en 1.5.0). Se usan `Conversation.watch()`, `watchDoc()`, `watchTaskGraph()` y `observeConversation()`.
4. No hay número de RSS por Harness en la documentación 1.8.0. El tamaño de un "slot" hay que medirlo.
5. Dos Harness vivos sobre la misma base no están soportados (issue 12026) y hay un reporte real de corrupción por dos procesos escribiendo el mismo archivo (issue 10811).

---

## 1. Abrir un Harness por agente y correr un agente hasta terminar

### Takeaway
La secuencia documentada es `openNodeSqliteStorage(file)` → `Harness.open(storage, { models, registry, ... }, context)` → `harness.root(context, { agent })` → `root.submit({ type: "input", content, requestId }, context)` → `submission.wait(context)`. Un Harness por archivo SQLite por agente es el modelo que usa el propio ejemplo de persistencia del README; un Harness también puede alojar miles de conversaciones, pero eso no sirve para mover agentes entre procesos.

### Cited Findings
- Apertura con SQLite: `const harness = await Harness.open(await openNodeSqliteStorage("./session.sqlite"), { models, registry }, context); const root = await harness.root(context); harness.resume();` y "`resume()` starts the task scheduler; submitting or waiting starts it too." — [README, Persist and Resume](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Firma: `Harness.open<Tool>(storage: Storage, options: HarnessOptions<Tool>, context: Context): Promise<Harness>` — [dist/harness/harness.d.ts](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/harness.d.ts)
- `openNodeSqliteStorage(path: string, options?: NodeSqliteStorageOptions): Promise<SqliteStorage>`; las opciones son `NodeSqliteDatabaseOptions & SqliteStorageOptions` (`prefix`, `mode`, `walAutoCheckpointPages`, `busyTimeoutMs`) — [dist/storage/sqlite/node.d.ts](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/storage/sqlite/node.d.ts), [chord sqlite/node.d.ts](https://unpkg.com/@earendil-works/chord@1.8.0/dist/sqlite/node.d.ts)
- Importaciones del Quick Start: `BACKGROUND_CONTEXT` de `@earendil-works/chord/context`; `createModels` de `@earendil-works/pi-ai/models`; `createRegistry, Harness, AssistantEntry` del paquete raíz; `openNodeSqliteStorage` de `@earendil-works/pi-durable/storage/sqlite/node` — [README, Quick Start](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- `root()` "returns the root conversation, creating it on first use with the given agent choices"; `submit()` "durably admits your input and returns a `Submission`"; `wait()` "resolves once the input is answered (`done`) or has failed (`unanswered`, with a reason)". El resultado `settled` trae `status`, `type` y `answer` (id de entrada). — [README, Quick Start](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Toda llamada async recibe un `Context` de Chord; "`BACKGROUND_CONTEXT` never cancels"; "Cancelling a wait only cancels that wait, never the work." — [README, Quick Start](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- `Harness.open` no despacha nada: "No handler dispatches during open" y las tareas solo corren tras `resume()` o una llamada que pida progreso (`submit`, `wait`, `signal`, `waitForIdle`, ...). Los lectores nunca habilitan scheduling. — [spec §2.2](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Reintento idempotente: `root.submit({ type: "input", content: "Hello", requestId: "greeting-1" }, context)` devuelve la misma submission; `harness.submission(id)` "reacquires a submission by ID, for example to wait for it after a restart". — [README, Persist and Resume](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Ajustes de agente por conversación con `root(context, { agent: { model: { provider, modelId }, cwd, thinkingLevel, maxTurns, instructions, extensions, tools } })` o `conversation.configure(change, context)`; `maxTurns` acota las rondas de tools por run. — [README, Per-Conversation Agent](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Varias conversaciones en un solo Harness: `harness.createConversation({ ownership: { kind: "ownerless" } }, context)`. El CHANGELOG 1.x reporta benchmarks con 2048 y 4096 conversaciones en una sola Session ("2048 conversations went from 100 to 805 agent runs per second"). — [README, More Conversations](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [CHANGELOG](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md)
- Cloudflare, el diseño de referencia, usa un Harness por Durable Object (una sesión = un almacenamiento) y le da un SQLite propio con prefijo `pi_`. — [CF](https://developers.cloudflare.com/agents/harnesses/pi/)
- Mover una sola conversación entre almacenes no está soportado: el issue 12568 ("export one idle conversation and resume it in another store") está abierto y sin implementar; el 11026 (borrar una conversación) también está abierto. — [#12568](https://github.com/earendil-works/pi/issues/12568), [#11026](https://github.com/earendil-works/pi/issues/11026)

### Inferences
- Un Harness por agente con su propio archivo es lo correcto para un scheduler que mueve agentes entre procesos: la unidad de movimiento (el archivo) coincide con la unidad de propiedad (un proceso escribe un almacenamiento a la vez). Meter varios agentes como conversaciones en un archivo obligaría a mover o bloquear todos juntos y no hay API para exportar uno.
- El worker debería guardar, por agente, el `requestId` que usó en `submit()` (por ejemplo el `jobId`). Así, tras reabrir, repetir el `submit` con el mismo `requestId` devuelve la submission existente y se puede hacer `wait()` sin depender de memoria del scheduler.
- Un registry por Harness (`createRegistry()` por agente) permite construir la extensión de pausa con una clausura sobre el id del agente, sin mapas globales. El README dice "Registry: the extensions this process installed", un registro que "your process owns".

### Gaps
- Veredicto: **confirmado en la documentación** (README Quick Start y Persist and Resume; types).
- No documentado: el costo de abrir un Harness sobre un archivo con historial largo (tiempo de `open` y recuperación); hay que medirlo.
- No documentado: si `submit()` con el mismo `requestId` después de que la submission ya se resolvió devuelve el `Submission` ya settled sin error (el README solo muestra el caso "retried").

---

## 2. Pausa cooperativa en un límite seguro (gate `beforeTool` frente a hooks con `hookTask`)

### Takeaway
`beforeTool` con `{ sleep: { signals } }` es el primitivo correcto y el único que se reactiva solo al reabrir el Harness. Solo se evalúa cuando el modelo emite tool calls, así que la latencia de pausa es "lo que falte para la siguiente tool call". Un hook `afterTools` o `onYield` con `hookTask()` puede estacionar el agente antes de la siguiente petición al modelo, pero esas tareas no se despiertan solas al reabrir y hay que entregarles una señal.

### Cited Findings
- Regla del gate: "A `beforeTool` hook can return `{ sleep: { signals?, until? } }` to park the call before it runs ... Every wake runs the call's checks again from the top, every `beforeTool` hook included, so the gate reads its key with `api.readSignal()` and passes, blocks, or sleeps again on a new key". — [README, Gates before a tool runs](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- "The first `block` or `sleep` stops the chain. The call executes only once a whole pass ends without either; after that, `beforeTool` never runs again for it." — [README, Gates](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- "Installing or removing extensions, and reopening the Harness, wake parked gates, so the gates installed now decide. Memoize deadlines ... and keep a gate's side effects idempotent: it runs again on every wake." — [README, Gates](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Spec: un call parqueado en sus gates "is woken, with no `wake`, when a registry publication occurs while it sleeps, when its sleep commits under a snapshot the registry has since replaced, and at the first scheduling pass after open." — [spec §7.2](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Reglas de la señal: "One wait per key: the wake that uses a key consumes it, and a second sleep on it is rejected. A second wait for the same kind of signal uses a new key (`ci-1`, `ci-2`)." Un sleep necesita `until`, `signals` no vacío, o ambos. — [README, Signals](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [spec §5.6](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- `invalid_park`: "A sleep that breaks a rule (no `until` and no signals, a key that already served a wait) ends the call with an `invalid_park` error result." Es decir, el modelo recibe un error y la tool no corre. — [README, Gates](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Una señal que llega antes del sleep se conserva: "Early signals: a value that arrives before the task sleeps on its key is kept, and the sleep wakes at once." Resultados de `harness.signal(taskId, token, key, value, context)`: `delivered`, `duplicate`, `invalid`, `closed`, `not_found`. "Nothing checks who sends a signal." — [README, Signals](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- API: `defineSignal({ name, version, schema })` (schema de `@earendil-works/pi-schema`, p. ej. `obj({ allow: bool() })`), `Signal.key("k")`, `hook(ToolTask, { beforeTool })`, `defineExtension({ name, hooks })`. El `HookApi` expone `taskId`, `conversationId`, `readSignal`, `memo`, `now()`, `snapshot()`, `entry()`, `entries()`. El hook `beforeTool(call: ToolHookCall, api: HookApi, context)` devuelve `{ arguments?, block?, sleep? }`; "A throw blocks." — [types](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts)
- Ejemplo oficial de gate con aprobación por argumentos y plazo memoizado: [test/examples/44-approval-gate.ts](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/test/examples/44-approval-gate.ts). El ejemplo guarda en un `Map` propio `key → { taskId }` (lo que el README llama "whatever shows the question keeps the task ID").
- Los hooks leen estado confirmado: "Hooks read committed documents (`api.snapshot()`) and the conversation's raw history". Los hooks "run off the Session line, so reads see what is committed when they run". — [README, Hooks](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [types](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts)
- Hooks de tarea: `afterTools(assistant, results, api, context)` "runs once a round's tools are done; may return tasks to run before the round ends"; `onYield` decide si una respuesta final vale; ambas se construyen con `hookTask(Task, input)` y "Parking: these tasks may sleep on a signal, for example a person's answer, so the Session holds no process while it waits." — [README, Work before an answer stands](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Un task propio (no una tool) que duerme con `signals` solo se despierta con una señal (o `until`): "Open keeps sleeping tasks asleep, and their deadlines survive any number of reopens". El despertar automático al abrir se documenta solo para "a tool call parked at its gates". — [spec §5.6 y §2.2](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Rondas paralelas: el default es `toolExecution: "parallel"`; "every call gets its task at once and they run in parallel", y la generación espera con `allSettled`. Si el ajuste es `sequential` (o una tool declara `executionMode: "sequential"`) "only the first call gets its task now and the rest wait in `pending`". — [agent.js (resolveSettings)](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/agent.js), [spec §8.3](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Mientras la petición al modelo está en curso no hay forma de estacionar: "Hooks never park the generation: its hooks sit in the middle of its phases, where a rerun would repeat a model request." Y el tracking issue lista "`beforeRequest` sleeping (gating a model request): deferred by decision." — [spec §7.2](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md), [#12026](https://github.com/earendil-works/pi/issues/12026)
- Los gates llegaron en 1.6.0 (2026-11-20): "Gates: a `beforeTool` hook may return `{ sleep: { until?, signals? } }` ... every wake, every registry publication, and every open run the whole `call` phase again". — [CHANGELOG 1.6.0](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md)
- Cloudflare enlaza a estas mismas secciones para aprobaciones: "To hold a call for a person's approval, park it with a beforeTool hook and deliver the answer with harness.signal()". — [CF, Limitations](https://developers.cloudflare.com/agents/harnesses/pi/)

### Inferences
- Cómo se entera el hook de que hay pausa: lo más barato es una bandera en memoria del proceso (clausura por agente), que se activa cuando el worker recibe "pedir pausa". Es coherente con que el hook corre en el proceso del worker. Alternativa durable: un documento propio (`defineDoc`) que el hook lee con `api.snapshot()`, pero exige un commit para escribirlo y otro para limpiarlo antes de reanudar; sin limpiar, el gate del proceso nuevo volvería a dormir. La bandera en memoria tiene la ventaja de que en el proceso nuevo no existe, así que el gate re-evaluado al abrir simplemente pasa.
- Reanudar en otro proceso no necesita entregar ninguna señal: al abrir el Harness la tool parqueada se re-evalúa y, sin bandera, pasa. La señal solo hace falta si se reanuda en el mismo proceso. Ahí hay dos opciones documentadas: entregar `harness.signal(taskId, Resume, key, ...)` con el `taskId` que el gate guardó (`api.taskId`), o instalar de nuevo la misma extensión (un cambio de registry "wakes parked gates"). La segunda es inferida de la frase "Installing or removing extensions ... wake parked gates".
- El gate debe dormir con una clave única por pausa (por ejemplo `pause-<epoch>`) y sin `until`. Si durmiera de nuevo sobre una clave ya consumida, el modelo recibiría `invalid_park` en vez de ejecutar la tool.
- Rondas paralelas: cada tool call tiene su propio gate. Con la bandera puesta, las que aún no pasaron el gate se estacionan; las que ya pasaron terminan. La generación espera a las ejecutando. Mientras corre una tool que ya pasó su gate el agente no está "todo estacionado". Un agente con `toolExecution: "sequential"` solo tiene un gate pendiente a la vez.
- Agente en plena generación sin tool call: no hay punto de pausa. Si la respuesta resulta ser la final, el run termina y el agente se libera solo (done). Si la respuesta lleva tool calls, el gate se evalúa al empezar cada tool task. La latencia máxima de pausa cooperativa es el resto de la generación más las tools ya lanzadas. Para acotarla, el plan de DECISIONES (cierre forzado tras un plazo) es necesario.
- Hook `afterTools` + `hookTask`: ofrece un punto de pausa entre rondas, antes de la siguiente petición al modelo (útil para no pagar otra generación al preemptar). Costo: es una tarea nueva por ronda, hay que entregarle la señal explícitamente tras reabrir (hallarla con `harness.inspect()` o `watchTaskGraph()`), y es menos probado (ejemplo 46 solo cubre una pregunta a una persona). Recomendación inferida: gate `beforeTool` como mecanismo principal; `afterTools` como mejora opcional si la latencia medida es mala.
- `conversation.abort()` NO sirve como pausa: marca las tareas abortadas y la run termina `aborted` (`runFailure` reason `aborted`), no se reanuda sola.

### Gaps
- Veredicto parcial: **confirmado en la documentación** (gate, claves de un solo uso, `invalid_park`, despertar al abrir); **inferido** (bandera en memoria, reanudar en el mismo proceso reinstalando la extensión, cómo se comportan las tools paralelas ante una bandera que cambia entre gates); **no documentado: hay que probarlo** (re-dormir un gate sobre una clave no consumida tras un cambio de registry o reapertura sin señal; que un gate dormido sobre `signals` sin `until` no cuente reinicios; qué ve el modelo si el proceso nuevo no tiene instalada la extensión del gate: según el README una extensión desinstalada simplemente deja de aplicarse, sin error).
- No documentado: latencia real del gate bajo carga (cuántos ms entre pedir la pausa y que todas las tools estén `sleeping`).
- No documentado: que un hook `afterTools` pueda estacionar la ronda siguiente sin ser parte de un humano en el ciclo; el único ejemplo es el 46.

---

## 3. Saber cuándo es seguro cerrar ("todo estacionado")

### Takeaway
La señal documentada para "nada necesita un proceso" es `harness.wake()` con `active === false` (y sin `at`), observable vía `onWake`. `waitForIdle()` no sirve: cuenta el trabajo estacionado como vivo y nunca resuelve mientras el gate duerme. Para distinguir "estacionado" de "terminado" se usa además `harness.inspect()`.

### Cited Findings
- Tipo: `Wake = { readonly active: boolean; readonly at?: number }`. `active`: "some task can run now or is running, or a reconcile pass such as open's recovery has not landed yet"; `at`: "the earliest sleep not yet due". "Neither: nothing needs a process until new work is submitted." "Tasks blocked on a missing or unmigratable definition, `completing` tasks, and waits on live tasks do not count". — [types](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts)
- "A Session whose live work is all parked is therefore not active, though idle waits still include that work: a host decides whether its process must stay up from `wake()`." — [spec §5.6](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- "A signal ... The task sleeps on a key and holds no process meanwhile; `harness.wake()` is not `active` for it, and `at` is its deadline, if any." — [README, Signals](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- `onWake?: (wake: Wake) => void`: con él "the Harness arms no timer for [sleeps]: it calls `onWake` after open and whenever `Harness.wake()` changes", en un microtask "after the commit that changed the value was adopted"; "It may call `wake()` and `resume()`, and must not block." — [types](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts)
- Estados de tarea del grafo: `pending`, `running`, `waiting` (con `on` y `policy`), `sleeping` (con `until` y `signals`), `completing`. "After a restart, tasks that were `running` show as `pending` until they run again." — [README, Task Graph](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- `harness.inspect(context)`: "Live tasks and unsettled submissions. Writes nothing and runs no task code." Devuelve `{ scheduling: "paused" | "running" | "closing", tasks: TaskInspection[], submissions }` con estados `running`, `pending`, `waiting`, `sleeping`, `completing`, `blocked`. — [types](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts)
- `Conversation.waitForIdle()`: resuelve cuando no queda tarea viva no-background; spec: "idle waits still count that work as live". Un call estacionado "keeps its run busy: new messages queue ... Stop is the way out." — [types](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts), [spec §12](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- `pi.live.tools[i].status` toma `"pending" | "running" | "sleeping" | "waiting" | "done"`; una tool parada en su gate aparece como `sleeping`. — [dist/harness/live.d.ts](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/live.d.ts), [spec §8.4](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Ejemplo 44 imprime `harness.wake()` mientras el call está `sleeping` (es el uso oficial de `wake()` como diagnóstico). — [ejemplo 44](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/test/examples/44-approval-gate.ts)

### Inferences
- Condición de "todo estacionado" propuesta: `wake().active === false && wake().at === undefined` y, vía `inspect()`, `tasks.length > 0` y ningún `running` ni `pending` (solo `sleeping`/`waiting`). Si `tasks` está vacío, el agente terminó y no hay nada que pausar (no confundir con estacionado).
- Como la generación espera a las tools (`waiting`, que "do not count"), mientras alguna tool siga ejecutándose `active` es `true`; solo pasa a `false` cuando todas se estacionaron o terminaron. Eso es exactamente "puedes cerrar ahora".
- La alternativa a `onWake` es consultar `wake()` cada vez que el gate informa que durmió una tool (la clausura puede llamar a un callback del worker).

### Gaps
- Veredicto: **confirmado en la documentación** (`wake()`, `onWake`, estados) y **inferido** (la combinación exacta de condiciones).
- No documentado: la ventana de carrera entre "la última tool dejó de correr" y "wake() pasa a inactive" (onWake corre en un microtask posterior al commit). Hay que probar que no se cierra un instante antes de que se commitee el sleep.
- No documentado: comportamiento de `wake()` cuando el agente tiene hooks `afterRun` pendientes o compaction en segundo plano (la compaction puede ocupar el scheduler mientras la conversación parece estacionada).

---

## 4. Semántica exacta de `harness.close(context)`

### Takeaway
`close()` no es una caída: no cuenta para `restartLimit`, no escribe resultados y deja las tareas en `pending`; una petición al modelo detenida se reenvía; una tool en ejecución se corta y, si no es `replay: "safe"`, el modelo verá un resultado `interrupted` al reabrir. Cierra esperando a que el código de las tareas retorne, así que la latencia depende de que tools y hooks respeten la señal de aborto.

### Cited Findings
- "A close is not a crash: a request it stopped is sent again." — [README, Failures and Recovery](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- `restartLimit`: "How many times in a row a task may be cut off by a crash, eviction, or reset (a close does not count) without changing its state before it ends instead of running again". — [types, HarnessSettings.restartLimit](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts)
- Spec: "Close writes no task outcome; it writes the tasks it stopped back as `pending`, so a reopen counts no restart for them." Cerrar "seals mutation admission and task reservation, signals invocations, and ends every watch" y "joins task, tool, and hook invocations, including code that ignores its signal, then closes Storage. Once `close()` resolves, no invocation code of this Harness runs and no handler holds Storage, so a new Harness may open the same Storage." — [spec §2.2 y §5.1](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- "Closing waits for running task code to return, so code that ignores its abort signal delays `closed`." `harness.closed` es una promesa que resuelve `{ kind: "closed" }` o `{ kind: "failed", error }`. "Cancelling a `close()` call cancels only that wait; shutdown continues." — [README, Errors](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [spec §2.2](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Tool ejecutando al cerrar: "A close and a crash both leave `execute`, so a replay-unsafe run is never repeated." La reapertura "commits an `interrupted` error result from the slot's durable partial output". Si es `replay: "safe"`, "it executes again with the stored arguments ... without `beforeTool`". — [spec §8.4](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md); README: "the tool reruns on reopen only when it is declared `replay: "safe"`; otherwise the model gets an `interrupted` error result with the output committed so far." — [README, Tools](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Tool estacionada al cerrar: "A restart while the call is parked runs no tool code, also for a tool that is not replay-safe." — [README, Tools that park](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- El `bash` integrado no declara `replay` (no hay `replay` en `dist/tools/bash.js`), y el default es "Whether an interrupted execution may rerun on recovery. Default `unsafe`." Al abortarse devuelve "Command aborted". — [dist/tools/bash.js](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/tools/bash.js), [types, ToolRegistration.replay](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts)
- La salida parcial se confirma con retraso: "A crash loses at most about [`persistWithinMs`, default 1 s] of an answer or of tool output"; "Deferred commits are stored ... at close". — [README, Watching](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [spec §4.1](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Descripción externa del costo del cierre durante trabajo en vuelo: "`Harness.close()` calls `TaskScheduler.join()` which aborts active invocations immediately and resets them to `pending`. No work is lost, but in-flight LLM calls or non-idempotent tools get cut off mid-step and retried after restart." Piden una primitiva de drenado (`pause()`/`drain()`), issue abierto y sin respuesta de mantenedores. — [#12512](https://github.com/earendil-works/pi/issues/12512)
- Tras `close()`: operaciones nuevas rechazan, `resume()` lanza, los handles pertenecen al Harness viejo ("must be reacquired after reopen"). `Submission.wait()` de una submission ya resuelta sí resuelve. — [spec §2.2](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Un bug de 1.4.0, corregido (PR 11961), dejaba recursos de sesión del proveedor vivos tras `close()`; el cierre ahora hace una limpieza acotada a los ids de ese Harness. — [#11676](https://github.com/earendil-works/pi/issues/11676)

### Inferences
- Corrección a DECISIONES.md y IDEA.md §4.3: "pi durable trata el cierre como una pausa ... solo se repite la llamada al modelo que estaba en vuelo" es cierto solo si ninguna tool no segura corría. Un `close()` forzado en medio de una tool `bash`/`write`/`edit` no repite la tool: el modelo recibe `interrupted` y tiene que decidir. Para el demo, o las tools declaran `replay: "safe"` o la pausa forzada se acepta como "el agente ve un error y reintenta".
- Latencia del cierre forzado: tiempo hasta que retornan las tools y hooks activos. Una tool propia debe respetar `context.abortSignal`. `bash` lo respeta (devuelve "Command aborted"); un comando largo debería abortarse rápido, pero no hay medición.
- El costo token de la petición en vuelo cortada: se reenvía entera tras reabrir, con posible pérdida de caché de prompt. El texto parcial se guarda como mucho 1 s tarde, y cómo trata el resultado parcial un cierre (si queda entrada abortada) no está descrito para `close()`; sí para la caída.

### Gaps
- Veredicto: **confirmado en la documentación** (no cuenta para `restartLimit`, reenvío de la petición, tools no seguras reciben `interrupted`, espera de código en ejecución).
- No documentado: cuánto tarda en la práctica un `close()` con una petición HTTP en streaming (si el abort corta el socket de inmediato) y con `bash` ejecutando un proceso largo; si NodeExecutionEnv mata el proceso hijo (la clase mantiene `activeChildPids`, pero no leí la implementación).
- No documentado: si, tras un `close()` durante streaming, se aplica backoff antes del reenvío (el README solo dice "sent again"; la sección de backoff habla de caídas).

---

## 5. Reanudar en otro proceso: qué debe ser idéntico y cómo se entera del resultado

### Takeaway
La receta es abrir el mismo archivo con el mismo registry (mismas extensiones y herramientas), misma versión de paquetes y mismo reloj, y llamar a `harness.resume()`. El resultado se recupera con `harness.submission(id)` + `wait()` o repitiendo `submit` con el mismo `requestId`. Mezclar versiones es peligroso: la base escrita por una versión nueva no la entiende una vieja.

### Cited Findings
- "After a restart, install the same extensions again; pending tasks of an extension's `tasks` resume once it is installed." "Nothing in the registry is stored; conversations store extension names." Una extensión desinstalada: "conversations that select it just stop getting it until it is installed again". — [README, Reload y Per-Conversation Agent](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Tareas cuya definición falta quedan bloqueadas: "Such a task stays `pending`, `waiting`, or `sleeping` and is **blocked**: the scheduler skips it and reconsiders it whenever the registry changes." `onReport` informa `task_outdated` con razón `missing_task`, `task_too_old` o `migration_failed`. — [spec §2.2](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md), [README, Failures](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Reloj: "Sleep deadlines are stored on `now`, so every process that opens one storage must use the same clock." `now` por defecto es `Date.now`. — [README, Sleeping and Waking Up](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Versionado: "`pi.tool` is version 4 and `pi.generation` version 3; a database written by this version is not meant to be opened by an older Harness, which would block these tasks (`task_too_old`) and treat a sleep without `until` as due." (1.6.0) — [CHANGELOG 1.6.0](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md). SQLite: "A database migrated by a newer version is refused by an older one" y "Opening applies pending schema migrations in one transaction". 1.8.0 sube el esquema a la versión 3: "`SqliteStorage` migrates existing rows with schema version 3". — [spec §11.2](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md), [CHANGELOG 1.8.0](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md)
- Cloudflare, sobre el mismo riesgo: "A new Pi minor version can store conversations in a format the previous one cannot read ... Roll forward to fix a bad deploy instead." y cada release de `agents` soporta una sola minor de Pi. — [CF, Install](https://developers.cloudflare.com/agents/harnesses/pi/)
- Estado tras reabrir: "Open changes surviving `running` tasks to `pending`, keeps `waiting` tasks waiting and `sleeping` tasks asleep (a tool call parked at its gates is asked again at the first scheduling pass)". — [spec §2.2](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Cada conversación guarda un UUIDv7 en `pi.provider` reenviado como `sessionId` al proveedor "for provider prompt-cache and session affinity. It survives reopen, retries, reset, compaction, and model changes". — [README, Persist and Resume](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- El `cwd` por conversación vive en `pi.agent` y "the environment is built from the current `cwd` at each use"; tras una recuperación "a tool rerun after recovery builds its environment again, with the conversation's current `cwd`". — [README, Per-Conversation Agent](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [spec §12](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Resultado: `await harness.submission(id, context)` devuelve un `Submission`; `wait(context)` resuelve a un registro `done`/`unanswered`. Si la run falló sin respuesta: `docs["pi.live"].runFailure` y `root.submit({ type: "continue" }, context)` la reanuda sin mensaje nuevo. — [README, Busy Conversations](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Sobre dos procesos y un archivo: "One process writes a storage at a time; there is no cross-process locking." — [README, Storage](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md). Advertencia de los mantenedores en el tracking issue: "Two live Harnesses on one database are not supported (seen hanging in a test that tried it)." — [#12026](https://github.com/earendil-works/pi/issues/12026). Un usuario real reportó que dos procesos escribiendo el mismo SQLite dejó un documento `pi.live` con una cadena de deltas irrecuperable y un bucle de reintentos que consumió memoria hasta el OOM; el reporte dice "(the README says one process per storage, and we now take a lock)". — [#10811](https://github.com/earendil-works/pi/issues/10811)
- Un caso de 1.4.0 con `kill -9` en plena generación dejó conversaciones sin consumir nuevas submissions tras reiniciar (issue 11635, cerrado); el CHANGELOG 1.5.0 cambia lo que ocurre con una petición en vuelo tras una caída. — [#11635](https://github.com/earendil-works/pi/issues/11635), [CHANGELOG 1.5.0](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md)

### Inferences
- Checklist de identidad entre workers: (1) mismas versiones exactas de `pi-durable`, `pi-ai`, `chord`, `pi-schema`, `pi-telemetry`; (2) mismo código de extensiones, tools, signals y tasks (nombre y versión); (3) mismo `now` (en un mismo servidor, el reloj del sistema ya lo es); (4) el `cwd` del agente absoluto y montado en la misma ruta en todos los workers (porque `cwd` se guarda como cadena); (5) mismas credenciales y proveedor (el `modelId` se guarda como nombre; `models` se lee en cada uso); (6) en un despliegue, subir todos los workers de la versión a la vez o drenar antes: un worker viejo que abra un archivo tocado por uno nuevo bloquea tareas.
- Un `submit` repetido tras reabrir con el mismo `requestId` es el camino más robusto para obtener el resultado sin saber el `submissionId`. Alternativa: guardar el `submissionId` devuelto la primera vez.
- Es el lease del scheduler más un candado de archivo del sistema operativo lo que protege del doble dueño; pi-durable no lo hace. La prueba 4 de DECISIONES (dos procesos sobre un archivo) es necesaria y los dos reportes de arriba justifican tomarla en serio: el modo de fallo no es un error limpio sino corrupción silenciosa o bucle.

### Gaps
- Veredicto: **confirmado en la documentación** (registry, reloj, versiones, esquemas, `submission(id)`); **inferido** (checklist y estrategia de despliegue).
- No documentado: si abrir con una extensión de pausa ausente emite algún aviso (según README, no).
- No documentado: tiempo de reapertura de un archivo grande y si hay trabajo en la reconciliación del `open` que bloquee la carga.
- No documentado: comportamiento real con dos procesos sobre el mismo archivo SQLite (solo los reportes anteriores).

---

## 6. Caídas (crash) y backoff

### Takeaway
Una caída durante una petición al modelo cuenta como intento fallido bajo `settings.retry` (por defecto 3 reintentos, base 2000 ms, tope 60000 ms) y la siguiente petición espera el backoff, visible en `pi.live.generation.retry`. Se puede achicar con `settings.retry` para que el demo no se quede esperando. Otras tareas se cuentan contra `restartLimit` (default 5).

### Cited Findings
- "A model request the host died during is a failed attempt under `settings.retry`: its partial answer is kept as an aborted entry, the next attempt waits for the backoff (shown in `docs["pi.live"].generation.retry`), and with no retry left the run ends with `docs["pi.live"].runFailure` reason `interrupted`." — [README, Failures and Recovery](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Valores por defecto en 1.8.0: `DEFAULT_RETRY_POLICY = { enabled: true, maxRetries: 3, baseDelayMs: 2000, maxAgentDelayMs: 60000 }`. `settings.retry` es `Partial<ConversationRetryPolicy>`, por lo que se puede pasar `{ baseDelayMs: 100 }`. — [dist/harness/agent.js](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/agent.js), [types](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts)
- "Other work is counted: open counts each task a crash, eviction, or reset cut off, and a new state the task commits starts the count over. Once the count reaches `settings.restartLimit` (default 5; `Infinity` never ends a task for it), the task ends": una tool con resultado de error (`restart_limit`), una run con `runFailure` `restart_limit`, o una tarea propia `faulted`. "Every task running when a process dies is counted, not only the one that killed it." — [README, Failures](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Reports: `onReport(report)` con `kind` entre `storage_failed`, `task_faulted`, `task_interrupted` (con `reason` y `restarts`), `migration_failed`, `task_outdated`, `task_error`, `extension_error`, `host_error`, `listener_error`. — [README, Reports](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- "Queued inputs after a failed run": `settings.afterFailedRun` = `keep` (default) | `continue` | `withdraw`. — [README](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Cambio de 1.5.0: "A generation whose model request was in flight when the host died no longer resends it on open: the attempt counts as failed under `settings.retry`." — [CHANGELOG 1.5.0](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md)
- Con `kill -9` el contenido en streaming se pierde hasta `persistWithinMs` (default 1000 ms) y "a stream that crashes in its first second may leave no aborted entry, and that attempt's usage is not recorded". `settings.progress.persistWithinMs: 0` guarda cada actualización. — [README, Watching](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [CF, Recovery](https://developers.cloudflare.com/agents/harnesses/pi/)
- Reporte de usuario: en Durable Objects, reinicios de una tool que solo espera cuentan contra `restartLimit` aunque nada se haya caído; propone `api.progressed()` (issue abierto). Una tool que se estaciona en lugar de esperar en memoria "accrues no restarts while parked". — [#11846](https://github.com/earendil-works/pi/issues/11846), [#12026](https://github.com/earendil-works/pi/issues/12026)
- Cloudflare: en una caída durante streaming "The request counts as a failed attempt under settings.retry, so Pi calls the model again after the retry backoff." — [CF, Recovery](https://developers.cloudflare.com/agents/harnesses/pi/)
- Un bug de 1.1.0 (issue 10811, cerrado): si una fase lanza y el commit que registra el fallo también falla, el scheduler reintentaba en un bucle de microtareas hasta agotar la memoria. — [#10811](https://github.com/earendil-works/pi/issues/10811)

### Inferences
- La espera visible tras `kill -9` durante una generación es al menos `baseDelayMs` (2 s por defecto); la fórmula exacta de crecimiento (¿exponencial?) no la leí. Para un demo, poner `settings.retry: { baseDelayMs: 100, maxRetries: 3 }` debería reducirla; no usar `enabled: false`, porque entonces la run termina `interrupted` y no continúa.
- Un `kill -9` con una tool no segura en ejecución produce un resultado `interrupted` para el modelo (no repite la tool); con `replay: "safe"` se re-ejecuta. Un agente que dormía en un gate no gasta reinicios.
- Cinco caídas seguidas sin cambiar el estado (`restartLimit`) terminan la tarea; si el demo mata workers repetidamente en el mismo punto de la tool, conviene subir `restartLimit`.

### Gaps
- Veredicto: **confirmado en la documentación** (valores por defecto, reglas, `onReport`); **inferido** (fórmula del backoff y su efecto en el demo); **no documentado: hay que probarlo** (duración real del backoff tras `kill -9`, y que `baseDelayMs` pequeño sea aceptado).
- No documentado: cuánto tarda un nuevo worker en detectar y retomar (en Cloudflare el heartbeat es de 30 s, pero eso es propio de ese host; aquí lo decide el scheduler).

---

## 7. Tools: replay, parks, idempotencia y las tools integradas

### Takeaway
`defineTool` permite `replay: "safe"`, `control: { terminate: true }` y parks; `read/write/edit/bash` de `CodingTools` no declaran `replay`, así que son `unsafe` por defecto y `bash` no es seguro de repetir. Un resultado `interrupted` es lo que ve el modelo tras una caída o un cierre forzado en una tool no segura.

### Cited Findings
- Firma: `defineTool({ name, description, parameters: obj({...}), execute: async (args, api, context) => ({ output: [{ type: "text", text }] }) })`, con `replay?: "safe" | "unsafe"` ("Default `unsafe`"), `executionMode?: "parallel" | "sequential"`, `callers`, `deferred`, `outputLimits`, `structuredOutputSchema`, `cancel`. — [types](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts), [README, Tools](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- "Each call runs as its own durable task. Its intent is committed before `execute()` runs. If the process dies mid-call, the tool reruns on reopen only when it is declared `replay: "safe"`; otherwise the model gets an `interrupted` error result with the output committed so far. A replay-safe call cut off `settings.restartLimit` times in a row ends with a `restart_limit` error result". "Throwing from `execute()` gives the model an error result." `control: { terminate: true }`: "when every result of the round asks for it, the run ends without another model request." — [README, Tools](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Parks de tools: `{ kind: "sleep", signals?, until?, checkpoint? }` o `{ kind: "wait", on, policy, checkpoint? }`; al despertar `execute()` corre otra vez con los mismos argumentos y `api.wake` / `api.checkpoint`; idempotencia con `api.memo("ci.run", crypto.randomUUID(), context)` "memoized before the external call, so a rerun finds the same build"; `cancel` limpia trabajo externo. "A park that breaks a rule (both `sleep` and `wait`, a used key, a task the call does not own) ends the call with an `invalid_park` error result." — [README, Tools that park](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- CAMBIO 1.6.1: los parks son planos y etiquetados (`{ kind: "sleep", ... }` en vez de `{ sleep: { ... } }`); el README de 1.6.0 mostraba la forma vieja. En los gates, `{ sleep: {...} }` se mantiene así (es el resultado del hook, no un park de tool). — [CHANGELOG 1.6.1](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md)
- Built-ins: "`@earendil-works/pi-durable/tools` provides `read`, `write`, `edit`, and `bash`, and the `CodingTools` extension with all four. They touch files and processes only through the call's environment." `bash` "Execute a bash command in the current working directory ... Optionally provide a timeout in seconds"; el código fuente no declara `replay`. — [README, Tools](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [dist/tools/bash.js](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/tools/bash.js)
- Para sobrescribir: "A later extension's tool with the same name replaces an earlier one"; `createBashTool({ commandPrefix })` y `wrapTool()`; el ejemplo 29 muestra "a same-name bash for some conversations". `createCodingTools({ images })` permite variantes. — [README, Tools](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Cloudflare da la regla práctica: "Mark a tool `replay: "safe"` when running it twice is harmless, such as a read or a whole-file write. Leave other tools unsafe, such as an edit that would fail on text it already replaced, or a call that charges a card." — [CF, Recovery](https://developers.cloudflare.com/agents/harnesses/pi/)
- Una tool parqueada tras un reinicio no corre código: "A restart while the call is parked runs no tool code". `maxTurns` acota rondas. — [README](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)

### Inferences
- `read` es naturalmente repetible y `write` de archivo completo también (según el criterio de Cloudflare), pero ambos están declarados `unsafe` por defecto; para el demo se pueden envolver con `wrapTool` o reinstalar versiones con `replay: "safe"` (no leí si `createCodingTools` ofrece una opción para eso; no la vi en la documentación). `edit` y `bash` no son repetibles en general.
- Para las tools propias del demo (evals, revisión de PR, hotfix), declarar `replay: "safe"` donde sea idempotente reduce el efecto de un `close()` forzado o un `kill -9` a "se repite la tool".

### Gaps
- Veredicto: **confirmado en la documentación**, salvo "no documentado: hay que probarlo" para si `createCodingTools` permite marcar `replay: "safe"` por tool.

---

## 8. Entorno y sandbox por agente

### Takeaway
La opción `env` de `Harness.open` recibe `{ conversationId, cwd, read }` y construye un `ExecutionEnv` por llamada; el entorno estándar es `NodeExecutionEnv({ cwd })`, que es un directorio, no un aislamiento. No hay entorno Docker integrado; existen el remoto por SSH de `@earendil-works/pi-env` y la interfaz `ExecutionEnv` para escribir uno propio, con suite de conformidad.

### Cited Findings
- `env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? process.cwd() })`, y "`env` builds the execution environment for each tool call, section rendering, and `runtime.env()`. It receives the conversation's ID, its agent `cwd`, and committed reads, so one function serves a directory per conversation or a container per conversation". "A throw from `env` becomes the call's error result. Without an environment, the built-in tools fail with an error result." "A fresh environment object per call is fine." — [README, Environment](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- `NodeExecutionEnv` en `@earendil-works/pi-durable/env/node`: `constructor({ cwd, shellPath?, shellEnv?, watch? })`; `id`: "Every local environment sees the same files"; mantiene `activeChildPids`. — [dist/env/node.d.ts](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/env/node.d.ts)
- "A custom `ExecutionEnv` sets `id` so that equal ids see the same files at the same paths, for example one id per container." Es `interface ExecutionEnv extends FileSystem, Shell`; incluye lectura de archivos (`readTextFile`, `openBinaryReader`, `openDirReader`) y `exec(command | argv, options, context)`. "A custom environment can check itself with `registerEnvConformance()` from `@earendil-works/pi-durable/testing`". — [README, Environment](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [dist/env/index.d.ts](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/env/index.d.ts)
- Ejemplo 28 (sandbox por conversación): un documento de aplicación guarda la ruta del sandbox; la función `env` la lee con `read.snapshot(Sandbox, conversationId, ctx)` y devuelve `new NodeExecutionEnv({ cwd })`; "Here a sandbox is a directory; a hosted product would return an ExecutionEnv that runs inside the conversation's container." — [ejemplo 28](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/test/examples/28-sandbox-per-conversation.ts). (En el README del paquete el ejemplo figura como 28; la numeración del encargo decía 29, que es el de override de tool.)
- `@earendil-works/pi-env` 1.8.0 existe en npm: "Remote execution environments for Pi Durable: a small daemon deployed over SSH and its ExecutionEnv client" (`RemoteExecutionEnv`, `LocalExecutionEnv`). — [registro npm](https://registry.npmjs.org/@earendil-works/pi-env), [README de pi-env](https://unpkg.com/@earendil-works/pi-env@latest/README.md)
- "`NodeExecutionEnv` does not [implement `listFiles`]; pi-env's `RemoteExecutionEnv` and `LocalExecutionEnv` do." — [README, Environment](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- 1.8.0 exige `flushDir` en todo `FileSystem` personalizado (cambio incompatible solo si se implementa el sistema de archivos propio). — [CHANGELOG 1.8.0](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md)
- `cwd` por agente: `agent: { cwd: "/work/repo" }` en `root()` o `configure()`. — [README, Per-Conversation Agent](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)

### Inferences
- Para el demo, `NodeExecutionEnv({ cwd: "/data/agents/<id>/work" })` basta como "directorio de trabajo propio"; no impide que `bash` salga del directorio ni limita memoria o CPU. Los límites de memoria por contenedor worker de DECISIONES §4 son la contención real.
- Un entorno de contenedor por agente exigiría escribir un `ExecutionEnv` completo (sistema de archivos más `exec`) y pasarlo por la suite `registerEnvConformance`; es un trabajo grande y no entra en el plazo. Un `NodeExecutionEnv` subclassed que ejecute dentro de `docker exec` solo cubriría `exec`, no los lectores de archivos.
- El `cwd` debe ser el mismo en cualquier worker (volumen montado en la misma ruta); si no, un agente reanudado en otro worker usaría otra carpeta.

### Gaps
- Veredicto: **confirmado en la documentación** (opción `env`, `NodeExecutionEnv`, interfaz, suite de conformidad, pi-env); **inferido** (qué costaría un Docker propio).
- No documentado: la lista exacta de métodos mínimos que `registerEnvConformance` exige y cuánto trabajo es pasarla (no leí `dist/testing/env-conformance`).
- No documentado: si `NodeExecutionEnv` mata el árbol de procesos de `bash` al abortarse.

---

## 9. Almacenamiento: SQLite, propiedad por proceso y visor de solo lectura

### Takeaway
`openNodeSqliteStorage(file, options)` usa `node:sqlite` con WAL y `synchronous = NORMAL`; "One process writes a storage at a time; there is no cross-process locking", así que la exclusión es responsabilidad del scheduler. Un visor puede abrir en solo lectura, pero no está documentado si ve los commits del escritor en vivo; el panel debería alimentarse desde el worker.

### Cited Findings
- Tabla de backends: SQLite "One database file. WAL mode with `synchronous = NORMAL`: commits survive process crashes; the newest may be lost on power or host failure." JSONL "Keeps the whole history in memory too, so memory grows with it; use SQLite for long-running agents." — [README, Storage](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Prefijo: `{ prefix: "pi_" }` en `openNodeSqliteStorage(path, options)`; "A prefix must be a SQLite identifier and cannot begin with `sqlite_`"; "Changing the prefix does not migrate existing data." — [README, Storage](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Implementación Node (Chord): `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL`, `wal_autocheckpoint` por defecto 1000 páginas, `busyTimeoutMs` por defecto 5000 ms, transacciones de escritura con `BEGIN IMMEDIATE`, y `PRAGMA wal_checkpoint(TRUNCATE)` al cerrar en modo lectura-escritura. `mode: "read-only"` abre con `new DatabaseSync(path, { timeout, readOnly: true })` y no configura nada ("transactions are deferred (`BEGIN`), reading one snapshot"). — [chord sqlite/node.js](https://unpkg.com/@earendil-works/chord@1.8.0/dist/sqlite/node.js), [chord sqlite/node.d.ts](https://unpkg.com/@earendil-works/chord@1.8.0/dist/sqlite/node.d.ts)
- "One process writes a storage at a time; there is no cross-process locking." Abrir JSONL también escribe. — [README, Storage](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Visor: "A process that only shows a session another one drives opens it with `readOnly: true`: open recovers nothing, and every write, `resume()`, and every call that would run tasks rejects with `ReadOnlySession`." Y "SQLite storage opens as usual: SQLite's file locks keep it safe beside the writer." Con `readOnly`: `wake()` siempre inactivo y `onWake` nunca se llama; "Reopening without it to write recovers as usual: the viewer counted no restart." — [README, Persist and Resume](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [spec §2.2](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- "Other readers of Storage, such as another process, a replica, or an export, see held changes once they are stored" (los commits diferidos tardan hasta ~1 s). — [spec §4.1](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Requiere Node `>=22.19.0` (engines); depende de `@earendil-works/chord`, `pi-ai`, `pi-codemode`, `pi-images`, `pi-schema`, `pi-telemetry` (todas 1.8.0 salvo `pi-images` 0.1.1). — [package.json](https://unpkg.com/@earendil-works/pi-durable@1.8.0/package.json)
- Un Harness puede alojar muchas conversaciones y "documents that nothing observes" salen de memoria tras `documentRetentionMs`. — [README, Settings](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Los límites de la API de almacenamiento: el commit es "one SQL transaction is one storage call". — [spec §11.2](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)

### Inferences
- Con `BEGIN IMMEDIATE` y `busy_timeout` de 5 s, un segundo escritor no recibe un error inmediato: espera el candado de SQLite por transacción. A nivel SQLite eso evita la corrupción de páginas, pero el estado en memoria de cada Harness diverge (por eso el issue 10811 vio un delta de documento irrecuperable). Conclusión inferida: el candado de archivo del sistema operativo (de DECISIONES) debe tomarse antes de `openNodeSqliteStorage`, no solo confiar en SQLite.
- WAL exige memoria compartida entre procesos (`-shm`), por lo que solo es válido en el mismo host/volumen local; coincide con la decisión de un servidor único con docker compose. Montajes entre contenedores del mismo kernel funcionan normalmente, pero no es una garantía de la documentación.
- Un visor `readOnly` (SQLite `mode: "read-only"` + `Harness.open(..., { readOnly: true })`) lee un snapshot al abrir; el README no dice que reciba los commits posteriores del escritor. Un panel basado en reabrir periódicamente puede servir, pero lo más barato y sin riesgo es que el worker (que sí tiene los commits) reenvíe el estado al scheduler.

### Gaps
- Veredicto: **confirmado en la documentación** (WAL, `synchronous=NORMAL`, `prefix`, `readOnly`, sin candado entre procesos); **inferido** (consecuencias del `BEGIN IMMEDIATE`, WAL y volúmenes); **no documentado: hay que probarlo** (si un visor read-only ve commits nuevos sin reabrir; qué pasa al abrir en solo lectura un archivo que no tiene `-wal` o que otro proceso está checkpointeando).
- No documentado: la aparición de `ExperimentalWarning` de `node:sqlite` en Node 22.19+ (el adaptador usa `node:sqlite`).
- No documentado: recomendación oficial para mover un archivo entre hosts; solo el issue abierto 12568 y la nota "A failed Session is reopened from Storage".

---

## 10. Observabilidad para el panel

### Takeaway
En 1.8.0 la forma de observar es `conversation.watch()` (vista con `docs["pi.live"]`, `pi.usage`, `pi.inbox`, `pi.agent`), `watchDoc(...)`, `watchTaskGraph()`, `observeConversation()` y `harness.usage()`. `watchEvents()`, `viewState()` y `taskGraph()` fueron eliminados en 1.5.0. El camino más barato para reenviar "paso N, tool Y, tokens Z" es un `watchDoc` sobre `pi.live` y `pi.usage`, o un `observeConversation` síncrono con un callback mínimo.

### Cited Findings
- Eliminaciones en 1.5.0: "Removed the Chord state getters `Session.documentState()`, `Conversation.viewState()`, and `Harness.taskGraph()` ... use `watchDoc()`, `Conversation.watch()`, and `Harness.watchTaskGraph()`." y "Removed `watchEvents()` and its types `AgentEvent`, `AgentEventStream` ... A renderer renders state instead of assembling it from events". — [CHANGELOG 1.5.0](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md)
- `root.watch(context, window?)` devuelve un `WatchHandle`; `watch.value` es el estado actual; `watch.start(async (call) => { if (call.kind !== "value") return; const { value, ops } = call; ... })`; `watch.stop()`. "value.docs["pi.live"]: the run, the running generation (streamed partial, retry, deferred), tool calls (output, details), compactions, and why the last run ended without an answer (runFailure)"; también `pi.inbox`, `pi.usage`, `pi.agent`, `pi.provider`. Las confirmaciones: los parciales se confirman cada 100 ms como máximo y los watches los ven al instante. Los fines: `stopped`, `aborted`, `ended` (cierre del Harness), `listener_error`, `failed`. — [README, Watching a Conversation](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Estructura de `pi.live` (tipos 1.8.0): `run?: { taskId, inputs, turns, first?, afterRun?, yield? }`, `generation?: { attempt, message?, retry?: { at, error }, deferred? }`, `tools?: ToolSlot[]` con `{ callId, name, status: "pending"|"running"|"sleeping"|"waiting"|"done", output?, details?, taskId? }`, `nestedTools`, `compactions`, `runFailure?: { reason, ... }`. `RunFailureReason`: `model_error`, `no_model`, `aborted`, `reset`, `faulted`, `orphaned`, `interrupted`, `restart_limit`, `nothing_to_answer`, `turn_limit`. — [dist/harness/live.d.ts](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/live.d.ts)
- "`docs["pi.live"].run.turns`; it survives restarts" (contador de rondas de tools). — [README, Per-Conversation Agent](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Uso y costo: "`const usage = await harness.usage(context); // { models: { "openai/gpt-6-sol": Usage }, tools: {...} }`" y por conversación `docs["pi.usage"]` ("Failed and aborted attempts count too"). — [README, Usage and Cost](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Grafo de tareas: `harness.watchTaskGraph(context)` entrega `call.value.tasks` con `node.id`, `node.kind`, `node.state.status` (`pending`, `running`, `waiting` con `on`, `sleeping`, `completing`), `owner`, `conversationId`. — [README, Task Graph](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Observadores síncronos para adaptadores: `harness.observeConversation(id, observer, context)`, `observeTaskGraph(observer, context)`, `observeDoc(token, ...scope, observer, context)`; "`advance` only records the change: no awaits, no Harness calls, no throws, and quick, since every commit waits for it." — [README, Watching](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Agrupación: los commits que ocurren mientras corre un callback se entregan juntos ("folded"); pasado 10.000 operaciones pendientes llega un reemplazo de raíz. "Nothing is replayed." — [README, Watching](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Telemetría: `HarnessOptions.telemetry` acepta un `TelemetryContext` de `@earendil-works/pi-telemetry` (no-op si se omite); spans `pi.durable.submit`, `pi.durable.phase`; eventos `pi.durable.entry`, `pi.durable.submission`, `pi.durable.checkpoint`, `pi.durable.replay`, `pi.durable.report`; métricas `pi.durable.phase.duration` (ms), `pi.durable.tasks.active`, `pi.durable.reports`. "Attributes contain IDs and control metadata, never messages, arguments, or results." `DURABLE_TELEMETRY_SCHEMA` documenta los tipos. — [README, Quick Start](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- `onReport` para errores y `onWake` para actividad. — [types](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts)
- Retraso: los observadores ven el estado confirmado y "Partial answers and tool output are committed at most every 100 ms by default". — [README](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)

### Inferences
- Un `watchDoc(LiveDoc, conversationId, ctx)` (documento de `pi.live`) más otro sobre `pi.usage` evitan recibir el transcript y su ventana de entradas. Del `pi.live` salen: ¿en qué ronda va? (`run.turns`), ¿qué tool corre? (`tools[].name` con `status === "running"`), ¿está en reintento tras caída? (`generation.retry`), ¿terminó con fallo? (`runFailure`). Los tokens salen de `pi.usage` (el tipo `UsageState` no lo leí en detalle).
- El worker debe estrangular los reenvíos (por ejemplo, 1 mensaje por segundo por agente) porque `pi.live` cambia cada 100 ms al hacer streaming; el contenido parcial (`generation.message`) no debe mandarse al scheduler.
- El worker conoce los cambios de fase por sus propios hooks (los hooks `afterTools`/`afterTool` y el gate), lo que es más barato que observar documentos. Pero un hook no ve el streaming del modelo.

### Gaps
- Veredicto: **confirmado en la documentación** (APIs de observación y su eliminación de las antiguas); **inferido** (la combinación más barata y la frecuencia de reenvío).
- No documentado: costo de CPU de un watch por agente con muchas conversaciones; forma exacta del tipo `UsageState` (tokens de entrada/salida/caché) y de `Usage` de pi-ai; si `watchDoc` sobre `pi.live` entrega el árbol completo o solo ops (el README dice que entrega `value` más `ops`).
- No documentado: nombre del estado del agente para "esperando modelo" (se infiere de `generation` presente).

---

## 11. Modelos: Mistral, endpoints compatibles con OpenAI y proveedor `faux`

### Takeaway
Mistral es un proveedor integrado: `mistralProvider()` desde `@earendil-works/pi-ai/providers/mistral` (inferido por el patrón de OpenAI y por el mapa de exportaciones `./providers/*`), clave en `MISTRAL_API_KEY`, ids como `mistral-small-latest` y `ministral-3b-latest` están en el catálogo (que solo incluye modelos con tool calling). Cualquier endpoint compatible con OpenAI se conecta con `createProvider({ ..., api: openAICompletionsApi() })`. `fauxProvider()` entrega respuestas guionadas, incluidas tool calls.

### Cited Findings
- Fábrica de Mistral (`dist/providers/mistral.js` en 1.8.0): `mistralProvider()` crea `createProvider({ id: "mistral", name: "Mistral", baseUrl: "https://api.mistral.ai", auth: { apiKey: envApiKeyAuth("Mistral API key", ["MISTRAL_API_KEY"]) }, models: Object.values(MISTRAL_MODELS), api: mistralConversationsApi() })`; la API es `mistral-conversations`. — [providers/mistral.js](https://unpkg.com/@earendil-works/pi-ai@1.8.0/dist/providers/mistral.js)
- Mapa de exportaciones del paquete: `"./providers/*"` → `./dist/providers/*.js`; el Quick Start de pi-durable usa `import { openaiProvider } from "@earendil-works/pi-ai/providers/openai"`. Tabla de variables: "Mistral | `MISTRAL_API_KEY`". — [package.json de pi-ai](https://unpkg.com/@earendil-works/pi-ai@1.8.0/package.json), [README pi-durable Quick Start](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [pi-ai README, Environment Variables](https://unpkg.com/@earendil-works/pi-ai@1.8.0/README.md)
- "The chat catalog only includes models that support tool calling (function calling), as this is essential for agentic workflows." — [pi-ai README](https://unpkg.com/@earendil-works/pi-ai@1.8.0/README.md)
- Catálogo de chat de Mistral en 1.8.0 (`dist/providers/data/mistral.json`): `codestral-2508`, `codestral-latest`, `deepseek-v4-1-flash-1017`, `magistral-medium-latest`, `ministral-14b-2512`, `ministral-14b-latest`, `ministral-3b-2512`, `ministral-3b-latest`, `ministral-8b-2512`, `ministral-8b-latest`, `mistral-large-2512`, `mistral-large-4`, `mistral-large-latest`, `mistral-medium-2604`, `mistral-medium-latest`, `mistral-small-2603`, `mistral-small-latest`, `voxtral-small-2507`, `voxtral-small-latest`, `zai-glm-5-3`, `zai-glm-5-3-flash`, `zai-glm-5-4`. `mistral-small-latest`: contexto 262144, maxTokens 256000, entrada texto+imagen, `reasoning: true`. `ministral-3b-latest`: contexto 131072, `reasoning: false`. — [providers/data/mistral.json](https://unpkg.com/@earendil-works/pi-ai@1.8.0/dist/providers/data/mistral.json)
- Uso en el modelo del agente: `{ model: { provider: "openai", modelId: "gpt-6-sol" } }` (formato `ModelRef`); `models.setProvider(provider)`. — [README pi-durable](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Endpoint compatible con OpenAI: `createProvider({ id: 'ollama', name, baseUrl: 'http://localhost:11434/v1', auth: { apiKey: { name: 'Ollama', resolve: async () => ({ auth: {} }) } }, models: [ollamaModel], api: openAICompletionsApi() })` con `openAICompletionsApi` de `@earendil-works/pi-ai/api/openai-completions.lazy`; el modelo es `Model<'openai-completions'>` con `id, name, api, provider, baseUrl, reasoning, input, cost, contextWindow, maxTokens`. Para claves reales: `auth: { apiKey: envApiKeyAuth('My proxy API key', ['MY_PROXY_API_KEY']) }`. — [pi-ai README, createProvider()](https://unpkg.com/@earendil-works/pi-ai@1.8.0/README.md)
- Compatibilidad: `openai-completions` envía los mensajes de sistema como `system` salvo `api.openai.com`; `compat.supportsDeveloperRole`, `compat.supportsReasoningEffort: false` para servidores que no lo soportan. — [pi-ai README](https://unpkg.com/@earendil-works/pi-ai@1.8.0/README.md)
- `faux`: `fauxProvider({ tokensPerSecond?, provider?, models? })` devuelve `{ provider, getModel(), models, setResponses([...]), appendResponses, getPendingResponseCount(), state.callCount }`. Respuestas con `fauxAssistantMessage([fauxThinking(..), fauxToolCall('echo', { text: 'package.json' })], { stopReason: 'toolUse' })` y `fauxText(...)`. "Responses are consumed from a queue in request start order. If the queue is empty, the faux provider returns an assistant error message with `errorMessage: "No more faux responses queued"`." "The intended use is one deterministic scripted flow per handle. If you need independent concurrent flows, create separate faux providers with distinct `provider` ids." "Usage is estimated at roughly 1 token per 4 characters ... prompt cache reads and writes are simulated". `tokensPerSecond` pace el streaming. — [pi-ai README, Faux Provider for Tests](https://unpkg.com/@earendil-works/pi-ai@1.8.0/README.md)
- Uso con durable (ejemplos oficiales 44 y 28): `const faux = fauxProvider(); const models = createModels(); models.setProvider(faux.provider);` y `agent: { model: { provider: "faux", modelId: "faux-1" } }`, con `import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux"`. — [ejemplo 44](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/test/examples/44-approval-gate.ts)
- `createModels()` + `models.setProvider(...)`; también un `builtinModels()` pesado ("imports all catalogs and every built-in provider factory"). `HarnessOptions.models` acepta `Models | (() => Models)`. — [pi-ai README](https://unpkg.com/@earendil-works/pi-ai@1.8.0/README.md), [types](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts)
- Cloudflare pasa modelos propios por `createAI` y `models.setProvider(this.ai.provider)`, el mismo patrón. — [CF](https://developers.cloudflare.com/agents/harnesses/pi/)

### Inferences
- Importación correcta de Mistral: `import { mistralProvider } from "@earendil-works/pi-ai/providers/mistral"; models.setProvider(mistralProvider()); agent: { model: { provider: "mistral", modelId: "mistral-small-latest" } }`. El nombre del proveedor `"mistral"` viene de `createProvider({ id: "mistral" })`; la ruta de importación se deduce del patrón de OpenAI, del archivo `dist/providers/mistral.js` y del `exports` con comodín.
- `mistral-small-latest` y `ministral-3b-latest` están en el catálogo, así que tienen tool calling según el propio filtro del paquete. La decisión de DECISIONES (small principal, 3b de respaldo) es coherente.
- Como `mistral-small-latest` está marcado `reasoning: true`, conviene fijar `thinkingLevel` explícito en el agente para no gastar tokens ni latencia sin querer (no leí la semántica de los niveles).
- Velum: si ofrece una API compatible con OpenAI chat completions, entra con la receta de Ollama (cambiando `baseUrl`, `auth` y el modelo).
- Para pruebas sin gasto, el guion de `faux` debe re-encolarse en el proceso nuevo tras un `close()`/reanudación (la cola vive en memoria del proceso); cada Harness del mismo proceso necesita su propio `fauxProvider({ provider: "faux-<agente>" })` y su propio `createModels()`. La caída simulada de un agente se prueba matando el proceso y re-guionando las respuestas restantes.

### Gaps
- Veredicto: **confirmado en la documentación** (factoría, variable de entorno, ids, `createProvider`, `faux`); **inferido** (la ruta de importación exacta `.../providers/mistral`; la ruta `providers/faux` sí está confirmada en el ejemplo 44).
- No documentado: error que devuelve Mistral con pago por uso no activado (el 402 de DECISIONES viene de otra fuente); límite de peticiones por clave; comportamiento de `mistral-conversations` con varios tool calls paralelos.
- No documentado: si `faux` soporta simular una respuesta lenta que se pueda interrumpir con `close()` (existe `tokensPerSecond`; no hay evidencia de abort mid-stream en las pruebas).

---

## 12. Problemas conocidos que pueden afectar a un host multiproceso

### Takeaway
Los puntos más relevantes son: dos escritores sobre un archivo corrompen silenciosamente (reporte real), no hay primitiva oficial de drenado, no hay `beforeRequest` que duerma, la API cambia entre versiones menores y los archivos no son legibles por versiones anteriores, y hay un conjunto de bugs de recuperación de 1.4 a 1.6 ya cerrados que conviene reprobar con 1.8.0.

### Cited Findings
- #10811 (cerrado, 1.1.0): dos procesos escribieron el mismo archivo SQLite; una cadena de deltas de `pi.live` quedó irrecuperable, y el scheduler reintentó en un bucle de microtareas con 4,19 millones de reports en 19 minutos hasta el OOM. — [#10811](https://github.com/earendil-works/pi/issues/10811)
- #12026 (abierto, tracking de trabajo suspendible): "Two live Harnesses on one database are not supported (seen hanging in a test that tried it)"; "`beforeRequest` sleeping (gating a model request): deferred by decision"; "A park is a sleep or a wait, not both". — [#12026](https://github.com/earendil-works/pi/issues/12026)
- #12512 (abierto): no existe `pause()`/`drain()`; `close()` aborta invocaciones activas inmediatamente. — [#12512](https://github.com/earendil-works/pi/issues/12512)
- #11846 (abierto): reinicios que solo esperan cuentan contra `restartLimit` (en Durable Objects). — [#11846](https://github.com/earendil-works/pi/issues/11846)
- #12306 (abierto): no hay forma de retener trabajo restaurado por id mientras se admite trabajo nuevo; en 1.5.2 someter un input nuevo liquidó como `unanswered/interrupted` una entrada vieja de otra conversación en el mismo almacén. — [#12306](https://github.com/earendil-works/pi/issues/12306)
- #11635 (cerrado, 1.4.0): tras `kill -9` durante una generación larga, las conversaciones que cruzaron el reinicio dejaban nuevas submissions en `placed` para siempre. — [#11635](https://github.com/earendil-works/pi/issues/11635)
- #11892 (cerrado, 1.5.0): tareas atascadas en `waiting` o `completing` con tools paralelas; arreglado en 1.5.1. — [CHANGELOG 1.5.1](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md)
- #10857 (cerrado): en Durable Objects una tarea dormida solo despertaba con la siguiente petición; arreglado con `onWake`. — [#10857](https://github.com/earendil-works/pi/issues/10857)
- #11139 (cerrado): bucle infinito con respuesta de generación con error; origen de `interrupted` y `restart_limit`. — [CHANGELOG 1.5.0](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md)
- El README abre con "**Experimental.** The API changes without notice between releases." — [README](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Los issues abiertos de nuevos contribuidores se cierran automáticamente ("auto-closed by default"; los mantenedores reabren los valiosos), así que "cerrado" no siempre significa resuelto. — [#12512, texto del bot](https://github.com/earendil-works/pi/issues/12512)
- Cambios 1.5.0 a 1.8.0 relevantes (CHANGELOG): 1.5.0 elimina `watchEvents`/`viewState`/`taskGraph()`, `Storage.commit()` por lotes, `HarnessOptions.readOnly`, `onReport` con `kind`, `SessionEnd` etiquetado (`kind`, antes `reason`), los progresos parciales diferidos; 1.5.1 JSONL `readOnly`, compaction por conversación; 1.6.0 señales, gates, parks de tools, `hookTask` (antes `runEndTask`), `pi.tool` v4 y `pi.generation` v3 (no legibles por versiones anteriores), `until` opcional; 1.6.1 parks, `Wrap`, `onYield`, `SignalState` y `CommitResult` etiquetados; 1.7.0 sin entradas; 1.8.0 esquema SQLite v3, texto plano en índices, `FileSystem.flushDir` obligatorio, procesador `pi-images`. — [CHANGELOG](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md)
- Búsquedas de issues con "gate", "lock", "sleep", "close" dieron pocos resultados fuera de los citados (la búsqueda de GitHub trae pocos por consulta); no se encontró un issue específico sobre `harness.close()` mientras hay un gate durmiendo. — búsquedas con `gh search issues` en el repo (23 consultas combinadas, 5 de diciembre de 2026)

### Inferences
- Un host multiproceso debe tratar "dos Harness sobre el mismo archivo" como estado de falla duro y prevenirlo con un candado de archivo antes de abrir; el modo de fallo no es un error limpio.
- No hay API oficial de drenado; la pausa cooperativa del plan (gate más `close()`) llena justo el hueco que pide el issue 12512, y es un argumento de relevancia para el pitch (no un respaldo oficial).
- Las pruebas del "Paso cero" de DECISIONES deben incluir las repeticiones de los escenarios de #11635 (`kill -9` durante generación) y de #10811 (evitar dos escritores).

### Gaps
- Veredicto: **confirmado en la documentación y los issues** para lo citado; **no documentado: hay que probarlo** para `close()` con gate dormido y para escenarios multiproceso.
- La búsqueda no es exhaustiva (la API de búsqueda devolvió resultados limitados); puede haber issues relevantes no listados. No leí los comentarios completos de todos los issues.

---

## 13. Huella de memoria por Harness abierto y definición de "slot"

### Takeaway
La documentación 1.8.0 no da ninguna cifra de RSS por Harness (las cifras de memoria del README son del procesador de imágenes). Lo documentado son los mecanismos que acotan la memoria (`contextRetentionMs`, `documentRetentionMs`) y que un Harness con trabajo estacionado cuenta como inactivo. El tamaño de un slot hay que medirlo.

### Cited Findings
- `contextRetentionMs`: "inactive conversations (idle, or all live work parked) keep their context in memory this long"; por defecto 600000 ms (10 min). `documentRetentionMs`: "loaded documents nothing observes stay in memory this long after their last use; observed ones always"; por defecto 10 min, `0` los suelta tras usarlos, `Infinity` los conserva. — [README, Settings](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [types, HarnessSettings](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/types.d.ts), [agent.js](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/harness/agent.js)
- "A conversation whose live non-background work is all `sleeping`, `waiting`, or `completing` counts as inactive, since parked work holds no invocation however long it waits." — [spec §5.1](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Los watches fijan los documentos observados en memoria: "An observed document never leaves." — [spec §4](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md)
- Benchmarks de rendimiento (no de memoria): una Session con 2048 conversaciones alcanzó 805 runs por segundo con el modelo simulado ("CPU per run flat at about 1.6 ms"). — [CHANGELOG](https://unpkg.com/@earendil-works/pi-durable@1.8.0/CHANGELOG.md)
- El adaptador de SQLite de Node cachea hasta 256 sentencias preparadas por conexión (`STATEMENT_CACHE_LIMIT = 256`); cada Harness tiene su propia conexión y su WAL. — [chord sqlite/node.js](https://unpkg.com/@earendil-works/chord@1.8.0/dist/sqlite/node.js)
- Memoria del procesador de imágenes (si se usara `read` de imágenes): pi-images 18 MiB de pico para una foto de 12 Mpx; Photon 229 MiB; "an idle process may not run [collection] for a while". — [README, Tools](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- El runtime de código QuickJS (`codemode`) acepta `memoryLimitBytes` (ejemplo con 256 MiB); no es parte de `CodingTools`. — [README, Code Mode](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Hay scripts de benchmark en el repo: `npm run bench:storage`, `bench:storage:memory`, `bench:tool-output`, `bench:nested-tools`. — [README, Design Documents](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)

### Inferences
- Un agente pausado (Harness cerrado) no ocupa memoria del worker: coincide con "un pausado solo ocupa un archivo". En cambio un Harness abierto con un agente estacionado en un gate retiene su contexto hasta `contextRetentionMs`; si el worker no cierra de inmediato, conviene bajar ese ajuste.
- Definición de slot: lo razonable es un Harness abierto (más su proceso hijo bash y su directorio) por slot, con el número de slots calibrado midiendo el RSS del worker con N Harness corriendo (con `faux` y con Mistral) y dejando margen para `bash`. Cada Harness agrega SQLite, WAL, caché de sentencias y la memoria del modelo de lenguaje; el costo marginal por agente es medible con un script simple, pero no está publicado.
- Un proceso Node por slot da aislamiento y un límite de memoria real (cgroup por contenedor), pero cuesta más RSS base; varios Harness en un proceso Node comparten el runtime. Como el README dice que un proceso escribe un almacenamiento a la vez, ambas formas son válidas; la segunda es la que el diseño de DECISIONES asume (N slots por worker).

### Gaps
- Veredicto: **no documentado: hay que probarlo** (RSS por Harness abierto; RSS de un Harness estacionado; cuánto baja tras `close()`).
- No encontré la afirmación del encargo de que el README mencione "RSS numbers" fuera de los números del procesador de imágenes; si existe en otra fuente (docs de Cloudflare: límite de 128 MB por isolate, citado solo para imágenes) no está vinculada a un Harness.

---

## 14. Lista consolidada: lo que no está documentado y hay que probar primero

### Takeaway
Hay once pruebas, ordenadas por riesgo, que cierran los huecos. Las primeras cuatro coinciden con las cinco de DECISIONES §1, con puntos añadidos por esta investigación.

### Cited Findings
- Fuente del orden de riesgo: lo citado en las secciones 2 a 6 y 12 de este documento (gate, `close()`, `kill -9`, doble escritor). Referencias: [README](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md), [spec](https://raw.githubusercontent.com/earendil-works/pi/main/packages/durable/docs/spec.md), [#12026](https://github.com/earendil-works/pi/issues/12026).

### Inferences
1. **Gate y reapertura (crítico).** Un agente con `faux` que llama una tool; bandera puesta antes de la tool; el gate devuelve `{ sleep: { signals: [Resume.key("pause-1")] } }`; esperar `wake()` inactivo y `inspect()` con `sleeping`; `close()`; abrir el mismo archivo desde otro proceso con el mismo registry sin bandera; `resume()`; verificar que la tool corre una sola vez y el run termina `done`.
2. **Tools paralelas con gate:** dos tool calls en una ronda con la bandera puesta entre los gates; verificar que ambas terminan estacionadas o completas, y que `wake()` pasa a inactivo solo entonces.
3. **`close()` en medio de una petición al modelo** (faux con `tokensPerSecond` lento): ¿se reenvía una sola vez?, ¿hay backoff?, ¿cuánto tarda el `close()`?
4. **`close()` en medio de una tool** `bash` (sleep 30) y de una tool propia `replay: "safe"`: ¿cuánto tarda el cierre?, ¿qué ve el modelo al reabrir (`interrupted` vs re-ejecución)?, ¿se mata el hijo de `bash`?
5. **`kill -9` en los mismos dos momentos** y con el gate dormido: medir el backoff real con `retry.baseDelayMs` por defecto (2000) y con 100; confirmar que el gate dormido no gasta `restartLimit`.
6. **Dos procesos sobre el mismo archivo** (para dimensionar el candado del OS); comprobar con el candado que el segundo no abre.
7. **Mismo proceso, reanudar sin cerrar:** señal con `harness.signal(taskId, Resume, key, ...)` y, alternativamente, reinstalar la extensión; ¿se despierta el gate? ¿qué pasa si la bandera sigue puesta (re-dormir sobre la misma clave)?
8. **Visor de solo lectura** (`mode: "read-only"` + `readOnly: true`) con un escritor activo: ¿ve commits nuevos sin reabrir?
9. **Tool-calling real con Mistral** `mistral-small-latest` y `ministral-3b-latest` (importación `providers/mistral`, `MISTRAL_API_KEY`, `thinkingLevel` por defecto de un modelo `reasoning: true`); ver tokens en `harness.usage()`.
10. **Medición de RSS** de un worker con 1, 4 y 8 Harness abiertos (activos y estacionados) para fijar el número de slots; y tiempo de `Harness.open` con un archivo de 200 rondas.
11. **Mensajes de versión:** abrir un archivo creado con 1.8.0 desde un proceso con otra versión (solo para confirmar el rechazo y para documentar la regla de despliegue "todos los workers a la vez").

### Gaps
- Todas las pruebas anteriores son pendientes: no se ejecutó nada en esta investigación.
- Fuentes no revisadas: el texto completo de `dist/testing/env-conformance`, el cuerpo de `UsageState`, la implementación interna del backoff (`generation.js`) y los comentarios completos de los issues 11635 y 12306.
