# Pantallas de ejecuciones: la lista y el detalle

Fecha: 5-dic-2026. Frente: qué debe verse al listar las ejecuciones y al entrar a una.

Método: leí en el repo `README.md`, `REQUISITOS.md`, `docs/scheduler.md`, `public/index.html`, `public/app.js`, `src/durable.ts`, `src/scheduler.ts`, `src/http.ts`, `src/server.ts` y la sección 1 de `DECISIONES.md`. Las fuentes externas son documentación oficial leída con WebFetch, que devuelve el texto de la página resumido por un modelo pequeño: las citas entre comillas son las que entregó esa herramienta y conviene releerlas en la página antes de ponerlas en una slide. No vi capturas directamente; donde hablo de una captura es por su pie de imagen. Dos datos vienen de un resumen de búsqueda y no de la página: lo marco. Todo lo que es razonamiento mío va en "Inferencias".

## Conclusión

1. **Ningún producto revisado tiene un estado ni una marca para "cedió el cupo a otra ejecución y siguió".** Lo más cercano son estados de espera propia (`Waiting` en Trigger.dev, `suspended` en Restate) o de pausa manual (`Paused` en Temporal y en Restate). Nuestra lista hoy tampoco lo muestra: una ejecución que cedió queda en `queued`, igual que una que nunca empezó. Es el dato que distingue al producto y debe verse en la lista y en el detalle.
2. **La lista de casi todos tiene lo mismo:** identificador, tipo, estado, inicio, duración y filtros por estado y por tiempo. Lo que varía es la búsqueda (expresiones, lenguaje natural) y las acciones en lote (por filtro o por selección). Para el demo basta estado con filtro, paso k/n, cesiones, duración y plazo.
3. **El detalle converge en una línea de tiempo en cascada** con una barra por paso, los reintentos como barras aparte, las esperas en gris y un panel lateral con entrada y salida del paso elegido. Nuestra ejecución es lineal (no hay pasos anidados), así que alcanza un solo carril con tramos.
4. **Los productos que cobran o miden cómputo separan el tiempo ejecutando del tiempo esperando.** Inngest parte cada paso en tiempo en cola y tiempo en el servidor; Trigger.dev y Devin no cuentan las esperas. Para nosotros eso es "tiempo con cupo" frente a "tiempo cedida, en cola o en espera", y se calcula con los eventos que ya existen.
5. **Hoy faltan tres datos para contar bien la interrupción:** el motivo de cada `yield` (hay tres causas y el evento no las distingue), quién recibió el cupo y una marca de reinicio del proceso. Los dos primeros se pueden inferir en el navegador para el demo; el tercero necesita un evento nuevo.
6. **Tokens y costo no van al demo.** Con el modelo simulado no hay costo real que mostrar. Donde otros ponen tokens y costo, el demo debe poner pasos de modelo, rondas de herramienta y tiempo con cupo.
7. **Dato que toca el pitch:** Temporal tiene ahora "Workflow Pause" en prelanzamiento. Es manual: "Workflow Pause isn't an auto-pause policy" y "Operators must Pause and Unpause manually". No contradice la frase diferenciadora, pero la respuesta "eso ya lo hace Temporal" de `DECISIONES.md` §2 debe mencionarlo.

## Hallazgos con fuente

### 1. Anatomía de la lista de ejecuciones

**Columnas**

- Trigger.dev: "ID, Task, Status, Version, Started, Duration, Compute, Machine, and Queue", ajustables con un botón de columnas. — https://trigger.dev/docs/bulk-actions
- LangSmith, tabla de hilos: "each thread's first input, last output, start times, turn count, latency (P50/P99)", más tokens, costo y una columna de feedback. — https://docs.langchain.com/langsmith/threads
- Temporal: la página de Workflows "displays a table of all Workflow Executions within the retention period". La documentación no enumera las columnas. — https://docs.temporal.io/web-ui
- AgentOps: la lista de sesiones incluye "useful data about each such as total execution time" y las versiones del SDK. No nombra columnas. — https://docs.agentops.ai/v2/introduction
- DBOS no documenta columnas del Console, pero los campos de `WorkflowStatus` indican qué se puede listar: `workflow_id`, `status`, `name`, `created_at`, `updated_at`, `dequeued_at`, `completed_at`, `queue_name`, `executor_id`, `app_version`, `priority`, `workflow_deadline_epoch_ms`, `forked_from`, `parent_workflow_id`. — https://docs.dbos.dev/python/reference/contexts
- Restate, tabla `sys_invocation`: `status`, `retry_count`, `last_failure`, `created_at`, `scheduled_at`, `running_at`, `modified_at`, `completed_at`, `journal_size`, `pinned_deployment_id`. — https://docs.restate.dev/references/sql-introspection

**Filtros**

- Temporal: por Status, Workflow ID, Workflow Type, hora de inicio y de cierre, y cualquier atributo de búsqueda propio. La hora se puede ver en UTC, local o relativa. — https://docs.temporal.io/web-ui
- Trigger.dev: una caja "Describe your filters", Status, Tasks, "Created" (7 días por defecto), un interruptor "Root only" y "More filters". Los filtros también van en la URL (`statuses=FAILED`). — https://trigger.dev/docs/bulk-actions
- Inngest: "You can filter by status, queued or started time, or app". — https://www.inngest.com/docs/platform/monitor/inspecting-function-runs
- Dagster: "The Runs page lists all job runs, which can be filtered by job name, run ID, execution status, or tag." — https://dagster.io/docs/guides/operate/webserver
- Hatchet: rango de tiempo, estados, workflow y pares de metadatos adicionales; "these filters are very similar to the filters you can use in the Hatchet Dashboard". — https://docs.hatchet.run/v1/bulk-retries-and-cancellations
- DBOS, `list_workflows`: estado, nombre, ventanas de tiempo (creación, término, salida de cola), cola, versión de la app, `executor_id`, relación de fork o de padre y atributos; `sort_desc`, `limit` y `offset`. — https://docs.dbos.dev/python/reference/contexts
- LangSmith: conmutador entre Threads, Traces y Runs; filtros por entrada, salida, metadatos, etiquetas y llamadas a herramientas; filtros de traza (sobre la raíz) y de árbol (sobre los hijos). — https://docs.langchain.com/langsmith/filter-traces-in-application
- Devin: filtro "Created by" en la lista; los filtros de tipo de máquina y de skill quedaron solo en la página Sessions (nota del 13-nov-2026). — https://docs.devin.ai/release-notes/2026

**Búsqueda**

- Inngest: expresiones CEL sobre `event.data` y `output`, por ejemplo `output.success != true`, combinables con `&&` y `||`. — https://www.inngest.com/docs/platform/monitor/inspecting-function-runs
- LangSmith: texto completo sobre entradas y salidas. — https://docs.langchain.com/langsmith/filter-traces-in-application
- Devin: "Search sessions with Cmd/Ctrl+K; the inline search in the Sessions sidebar is removed" (23-nov-2026). — https://docs.devin.ai/release-notes/2026

**Orden**

- Ninguna de las páginas leídas describe el orden por columnas. DBOS expone solo `sort_desc` por fecha. — https://docs.dbos.dev/python/reference/contexts

**Acciones en lote**

- Trigger.dev: repetir o cancelar muchas ejecuciones; "Filter the runs table to target a group of runs, or select individual runs from the table". La página de la acción muestra el avance ("Runs processed 2 / 2") y un botón Abort. Solo se cancelan las que aún son cancelables. — https://trigger.dev/docs/bulk-actions
- Inngest: cancelación en lote por función y rango de tiempo, con una expresión opcional; "Replay" por función, rango de tiempo y estado, que "creates new executions". — https://www.inngest.com/docs/platform/manage/bulk-cancellation, https://www.inngest.com/docs/platform/replay
- Hatchet: cancelar en lote "using either their IDs or a set of filters"; repetir admite lo mismo, una lista de identificadores o filtros. — https://docs.hatchet.run/home/cancellation, https://docs.hatchet.run/v1/bulk-retries-and-cancellations
- Temporal: el lote documentado es por CLI con una consulta de visibilidad. No encontré documentada la selección por filas en la interfaz web (resumen de búsqueda sobre docs.temporal.io; sin verificar en la interfaz). — https://docs.temporal.io/cli/workflow

**Vistas guardadas**

- Temporal: "Saved Views let you save and reuse your frequently used visibility queries in the Temporal Web UI." Se guardan en el navegador, hasta 20 por usuario, y se comparten como URL. — https://docs.temporal.io/web-ui
- LangSmith: "Save as" guarda el filtro; "Saved filters are specific to one environment of one agent." — https://docs.langchain.com/langsmith/filter-traces-in-application
- Devin y Claude Code en la web organizan en vez de filtrar: carpetas, "Mark done replaces Archive: it moves a session to your Done folder while it keeps running", sesiones hijas plegadas bajo la madre; en Claude Code, archivar saca la sesión de la barra lateral y hay una pestaña Archived. — https://docs.devin.ai/release-notes/2026, https://code.claude.com/docs/en/claude-code-on-the-web

**Estado**

- Trigger.dev: Pending version, Delayed, Queued, Dequeued, Executing, Waiting, Completed, Canceled, Failed, Timed out, Crashed, System failure, Expired. Agrupa con ayudas: `isExecuting` son los estados que "count against concurrency limits" e `isWaiting` los que no. — https://trigger.dev/docs/runs
- Restate: `scheduled`, `pending` ("queued behind other invocations, for example on the same Virtual Object key or for a concurrency limit"), `ready`, `running`, `backing-off`, `suspended` ("waiting on some external input"), `paused`, `completed`. — https://docs.restate.dev/services/introspection
- DBOS: `ENQUEUED`, `DELAYED`, `SUSPENDED`, `PENDING`, `SUCCESS`, `ERROR`, `CANCELLED`, `MAX_RECOVERY_ATTEMPTS_EXCEEDED`. — https://docs.dbos.dev/python/reference/contexts
- Temporal: abiertos Running y Paused; cerrados Cancelled, Completed, Continued-As-New, Failed, Terminated, Timed Out. Running cubre también la espera: "The Workflow Execution is actively progressing or is waiting on something." — https://docs.temporal.io/workflow-execution
- Hatchet: `QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`. — https://docs.hatchet.run/agent-instructions/debug-run
- Devin (API): `working`, `blocked`, `expired`, `finished`, `suspend_requested`, `suspend_requested_frontend`, `resume_requested`, `resume_requested_frontend`, `resumed`. La página no define cada valor. — https://docs.devin.ai/api-reference/v1/sessions/retrieve-details-about-an-existing-session

**Duración**

- Temporal muestra Start Time, Close Time y Duration en la cabecera del detalle. — https://docs.temporal.io/web-ui
- Trigger.dev tiene columnas Duration y Compute separadas, y no cuenta las esperas largas: "we do not count waits longer than 5 seconds towards the compute cost or duration". — https://trigger.dev/docs/bulk-actions, https://trigger.dev/docs/run-usage
- Devin: "While sleeping, Devin does not consume usage." — https://docs.devin.ai/admin/billing/usage

### 2. Anatomía del detalle

**Cabecera**

- Temporal: Start Time, Close Time y Duration; Run Id; Workflow Type; Task Queue; Parent; SDK; State Transitions; y un bloque aparte "Input and Results" ("Results are not available until the Workflow finishes."). — https://docs.temporal.io/web-ui
- Inngest: identificadores de la ejecución y del disparador, el evento que la disparó, estado, error y acciones en la cabecera. — https://www.inngest.com/docs/platform/monitor/inspecting-function-runs
- LangSmith: panel lateral del hilo con número de turnos, horas de inicio, latencia y costo desglosado por tokens de entrada y de salida. — https://docs.langchain.com/langsmith/threads

**Línea de tiempo de pasos**

- Inngest: cascada donde "Each bar is a span. Its position and length match its start time and duration within the run." Las barras van coloreadas por estado. — https://www.inngest.com/docs/platform/monitor/traces
- Trigger.dev: pie de captura "the span tree on the left and the timeline on the right (0ms to 7.4s)"; el inspector de la derecha tiene pestañas Overview, Detail, Context y Metadata. — https://trigger.dev/docs/how-it-works, https://trigger.dev/docs/replaying
- Temporal ofrece cuatro vistas del mismo historial: Timeline ("A chronological or reverse-chronological order of events with a summary"), All, Compact ("A logical grouping of Activities, Signals and Timers") y JSON. La línea de tiempo agrupa los eventos de una actividad en "a single Activity row that spans the duration of the activity" y dibuja las señales como puntos (blog del 10-oct-2023). — https://docs.temporal.io/web-ui, https://temporal.io/blog/lets-visualize-a-workflow
- Dagster: "The upper left pane contains a Gantt chart, indicating how long each asset or op took to execute." — https://dagster.io/docs/guides/operate/webserver
- Restate: "The UI now shows a live timeline of execution steps, including retries, nested RPC calls, and events" (1-oct-2025). El diario registra "Every LLM call, tool execution, routing decision, and state change". — https://restate.dev/blog/announcing-restate-1-5, https://docs.restate.dev/ai/patterns/observability-control
- DBOS: el Console muestra una línea de tiempo de la traza con el workflow, sus pasos y sus workflows hijos. Cada paso tiene `function_id`, `function_name`, `output`, `error`, `started_at_epoch_ms` y `completed_at_epoch_ms`. — https://docs.dbos.dev/python/tutorials/workflow-management, https://docs.dbos.dev/python/reference/contexts
- AgentOps: "On the left, a time visualization of all your LLM calls, Action events, Tool calls, and Errors"; a la derecha, el detalle del evento elegido. La versión 2 ofrece vistas Timeline, Tree y Message. — https://docs.agentops.ai/v1/usage/dashboard-info, https://docs.agentops.ai/v2/concepts/core-concepts
- Langfuse: el detalle de una traza de agente tiene una pestaña "Graph" junto a Tree y Timeline. — https://langfuse.com/docs/observability/features/agent-graphs
- LangSmith, vista de hilo: Trajectory (conversación con llamadas a herramientas y subagentes), Turns (una tarjeta por turno) y Details (entradas, salidas, metadatos, tiempos y errores del paso elegido). — https://docs.langchain.com/langsmith/threads
- Devin: "All shell commands, code edits, and browser activity will be logged in one unified view"; hacer clic en un comando salta a ese punto del tiempo. Desde el 26-oct-2026, "The Progress and Shell tabs are merged into a single Activity view". — https://docs.devin.ai/work-with-devin/devin-session-tools, https://docs.devin.ai/release-notes/2026

**Checkpoints**

- Ningún producto leído marca los checkpoints como hito propio en la línea de tiempo. El checkpoint es el paso completado: en Restate, la entrada del diario; en DBOS, el paso con salida guardada; en Temporal, el evento del historial.
- LangGraph sí los expone como objetos con identificador: `get_state_history` los lista ("History is in reverse chronological order") y se puede reanudar desde uno. — https://docs.langchain.com/oss/python/langgraph/use-time-travel
- Trigger.dev hace el checkpoint al esperar, no en cada paso: "uses CRIU (Checkpoint/Restore In Userspace) to create a checkpoint of the task's entire state"; una espera de menos de 60 segundos "doesn't checkpoint". — https://trigger.dev/docs/how-it-works

**Reintentos**

- Inngest: "Retry attempts appear as separate spans", con una insignia de intento ("Attempt 2"). Al desplegar un paso fallido se ve el error y el tiempo de cada reintento. — https://www.inngest.com/docs/platform/monitor/traces
- Temporal: "We also show a retry icon with the current attempt number for Activities that are attempting to retry." Hay una pestaña Pending Activities. — https://temporal.io/blog/lets-visualize-a-workflow, https://docs.temporal.io/web-ui
- Trigger.dev: cada intento es un nodo ("Attempt 1") bajo la raíz; un intento tiene identificador, estado y salida o error. — https://trigger.dev/docs/runs
- Restate: `retry_count` y `last_failure` en `sys_invocation`; `num_attempts` y `num_errors` en `sys_vqueues`. — https://docs.restate.dev/references/sql-introspection

**Esperas**

- Inngest: barras grises para `step.sleep` y `step.waitForEvent`; el detalle muestra "Sleep until" con la fecha, y para la espera de evento el nombre, la expresión de coincidencia y el timeout. — https://www.inngest.com/docs/platform/monitor/traces
- Restate: `sleep_wakeup_at` en la entrada del diario ("If this entry represents a sleep, indicates wakeup time."). — https://docs.restate.dev/references/sql-introspection
- Temporal: eventos `TimerStarted` (con `start_to_fire_timeout`) y `TimerFired`; la señal recibida es `WorkflowExecutionSignaled`, con nombre, argumentos e identidad de quien la envió. — https://docs.temporal.io/references/events
- Trigger.dev: los tokens de espera tienen estados `WAITING`, `COMPLETED` y `TIMED_OUT` y etiquetas para filtrarlos en el panel. — https://trigger.dev/docs/wait-for-token

**Cola frente a ejecución**

- Inngest: al desplegar un paso, la barra se parte en "Inngest" (tiempo en cola) y "Your server" (ejecución). "A high queue delay points to scheduling or capacity; a long server span points to your function code or a dependency." — https://www.inngest.com/docs/platform/monitor/traces

**Entradas y salidas de cada paso**

- Inngest: pestañas Input y Output con JSON formateado; la de error se abre sola en un paso fallido. — https://www.inngest.com/docs/platform/monitor/traces
- Restate: `restate invocations journal <id> --all --payload` agrega "inputs, outputs and state values". — https://docs.restate.dev/services/introspection
- AgentOps: "the exact prompt and completion for a given LLM call". — https://docs.agentops.ai/v1/usage/dashboard-info
- Phoenix: "Phoenix trace tree with the input and output of a selected span" (pie de captura). — https://arize.com/docs/phoenix/tracing/llm-traces
- OpenAI Agents SDK: `RunConfig.trace_include_sensitive_data` decide si los spans de generación y de función guardan entradas y salidas; vale `True` por defecto. — https://openai.github.io/openai-agents-python/tracing/

**Registros**

- Dagster: "The bottom pane displays filterable events and logs emitted during execution", con un conmutador entre eventos estructurados y el registro crudo de stdout y stderr. — https://dagster.io/docs/guides/operate/webserver
- Trigger.dev: los registros aparecen dentro de la traza, cada uno con un punto en la línea de tiempo. — https://trigger.dev/docs/replaying
- Hatchet: registro de eventos del ciclo de vida (`QUEUED`, `STARTED`, `FINISHED`, `FAILED`, `CANCELLED`, cada uno con mensaje y hora) separado de los registros de la aplicación. — https://docs.hatchet.run/agent-instructions/debug-run

**Tokens y costo**

- LangSmith: "The trace tree shows the most detailed view of token usage and cost (for a single trace)", con totales por traza y desglose por paso. El costo sale de una tabla de precios por modelo o lo envía el cliente. — https://docs.langchain.com/langsmith/cost-tracking
- Langfuse: tokens y costo solo en observaciones de tipo `generation` y `embedding`. No estima: "Langfuse no longer estimates token counts from inputs and outputs." Si faltan, la cabecera de la generación avisa "usage not submitted" o "no cost". — https://langfuse.com/docs/observability/features/token-and-cost-tracking
- AgentOps: por cada llamada al modelo registra modelo, proveedor, tokens de entrada y de salida y "The estimated cost of the interaction". — https://docs.agentops.ai/v2/concepts/core-concepts
- Phoenix: "Track token usage and latency per conversation." — https://arize.com/docs/phoenix/tracing/llm-traces/sessions
- Devin: el uso por sesión se ve en Session Insights, que además clasifica la sesión por tamaño (XS a XL). — https://docs.devin.ai/admin/billing/usage, https://docs.devin.ai/product-guides/session-insights
- Trigger.dev: `costInCents`, `baseCostInCents` y `durationMs` por ejecución, vía API. — https://trigger.dev/docs/run-usage

**Metadatos**

- Temporal: pestañas Workers, Relationships (árbol de padres e hijos), Call stack, Queries y Metadata. — https://docs.temporal.io/web-ui
- OpenAI Agents SDK: una traza lleva `workflow_name`, `trace_id`, `group_id` ("to link multiple traces from the same conversation") y `metadata`. Tipos de span por defecto: agente, generación, función, guardrail y handoff. — https://openai.github.io/openai-agents-python/tracing/
- Langfuse: `user_id`, `session_id`, `tags`, `metadata`, entorno y versión. — https://langfuse.com/docs/observability/data-model

### 3. Cómo muestran "fue interrumpida y siguió"

**Qué proceso o worker corrió cada tramo**

- Temporal lo guarda por evento: `WorkflowTaskStarted.identity` es "The identity of the Worker that picked up the Workflow Task"; `WorkflowTaskCompleted` agrega `worker_deployment_name` y `deployment_version`; `ActivityTaskStarted` trae `identity` y `attempt`. La pestaña Workers muestra los que están sondeando la cola. — https://docs.temporal.io/references/events, https://docs.temporal.io/web-ui
- Restate: `pinned_deployment_id` ("The ID of the service deployment that started processing this invocation, and will continue to do so"), `last_attempt_deployment_id` y `last_attempt_server`. Cuenta las suspensiones: `num_suspensions` es "Number of times this entry has been moved to the suspended stage." — https://docs.restate.dev/references/sql-introspection
- DBOS: `executor_id` y `app_version` por workflow, y se puede listar por ellos. — https://docs.dbos.dev/python/reference/contexts
- Trigger.dev: columnas Version y Machine en la lista. Tras un checkpoint, "The checkpoint is loaded back into a new execution environment"; la página no dice si es otra máquina. — https://trigger.dev/docs/bulk-actions, https://trigger.dev/docs/how-it-works

**Pausa manual con autor y motivo**

- Temporal, Workflow Pause (prelanzamiento; Server v1.30.0+, UI v2.47.2+; en Cloud, "Pre-release access is invite-only"): la ejecución queda con `ExecutionStatus="Paused"` y los eventos de pausa y reanudación incluyen identidad, motivo e identificador de la solicitud. Mientras está pausada, "No new Workflow Tasks are dispatched" e "In-flight Activity attempts aren't interrupted". Los temporizadores siguen: "Workflow Pause doesn't stop time from passing." No es automática: "Workflow Pause isn't an auto-pause policy", "Operators must Pause and Unpause manually." La página no menciona prioridades ni cupos de worker. — https://docs.temporal.io/encyclopedia/workflow/workflow-pause
- Temporal, pausa de actividad: "Stops retries. In-flight execution continues unless the Activity uses Heartbeat." La interfaz muestra quién hizo la operación, cuándo y por qué. — https://docs.temporal.io/activity-operations
- Restate: "invocations can now pause instead of failing when exhausting their retries"; la pausada "keeps the journal and ownership of virtual objects" y se lista y se reanuda desde la interfaz. Al reanudar se puede elegir otro despliegue. — https://restate.dev/blog/announcing-restate-1-5, https://docs.restate.dev/services/invocation/managing-invocations

**Sesiones de agentes de código**

- Devin: "When a session is idle, Devin goes to sleep", por defecto a los 5 minutos, y despierta con un mensaje. Si la causa fue otra, lo dice: "when a Devin session goes to sleep because of an infrastructure problem, the chat now says so" (4-nov-2026). También: "Devin can set itself reminders to wake up in the future" (11-nov-2026). — https://docs.devin.ai/admin/billing/usage, https://docs.devin.ai/release-notes/2026
- Claude Code en la web: "Cloud sessions stop after a period of inactivity and the session's VM is reclaimed." Al reabrir se aprovisiona una VM nueva y la página separa lo que vuelve ("Restored": el historial de la conversación) de lo que no ("Not restored": comandos de shell, subagentes y tareas programadas). El propio agente recibe el aviso: "Claude Code tells Claude which commands stopped." — https://code.claude.com/docs/en/claude-code-on-the-web
- Cursor: `cursor.com/docs/cloud-agent` redirige hoy a `docs.grok.com/build/agents-window/cloud-agent`, que documenta "Cloud Agents (formerly Background Agents)". Corren "in isolated VMs in the cloud" y entregan "screenshots, videos, and logs". La página no describe estados ni pausas. — https://docs.grok.com/build/agents-window/cloud-agent
- Codex cloud (`developers.openai.com/codex/cloud` redirige a `learn.chatgpt.com/docs/cloud`): se puede "list recent cloud chats and check their status" y revisar archivos cambiados y resultados. La página no describe estados, registros ni interrupciones. — https://learn.chatgpt.com/docs/cloud

**Lo que nadie muestra**

- En ninguna página leída aparece una marca de "desalojada por una ejecución de mayor prioridad" ni el identificador de quien recibió el lugar.

### 4. Acciones desde el detalle

**Cancelar**

- Temporal distingue pedir la cancelación (cooperativa) de terminar: "Workflow Executions can request a Cancellation, send a Signal or Update, or Reset and Terminate directly from the UI." — https://docs.temporal.io/web-ui
- Restate distingue cancelar ("Cooperates with your handler code to roll back any changes made so far"; "Cancellation is non-blocking. The API call may return before cancellation completes.") de matar ("Only use as a last resort after trying other fixes."). — https://docs.restate.dev/services/invocation/managing-invocations
- DBOS cancela en el límite del paso: una ejecución en curso se interrumpe al comienzo de su siguiente paso. — https://docs.dbos.dev/python/tutorials/workflow-management
- Inngest: un paso que ya corre termina primero; después la ejecución queda cancelada y no corren más pasos. — https://www.inngest.com/docs/platform/manage/bulk-cancellation
- Trigger.dev: cancelar detiene la ejecución, impide reintentos y cancela las hijas en curso. — https://trigger.dev/docs/runs

**Señalar o despertar**

- Temporal: señal desde la interfaz con un solo argumento; para más, la CLI. — https://docs.temporal.io/web-ui
- Trigger.dev: un token de espera se completa con `wait.completeToken(tokenId, output)` o con un POST a la URL que devuelve. La página no documenta completarlo desde el panel. — https://trigger.dev/docs/wait-for-token
- Restate: reanudar una invocación pausada o en backoff, "instructing Restate to retry immediately". — https://docs.restate.dev/services/invocation/managing-invocations
- Devin: un mensaje despierta la sesión; desde el 2-dic-2026, "Clicking or focusing anywhere inside a sleeping session now wakes it". — https://docs.devin.ai/release-notes/2026
- Claude Code: `claude --cloud` con un identificador de sesión encola un mensaje en una sesión en curso. — https://code.claude.com/docs/en/claude-code-on-the-web

**Reintentar o repetir**

- Inngest: Rerun en la cabecera; "Send to Dev Server" envía el evento al entorno local. — https://www.inngest.com/docs/platform/monitor/inspecting-function-runs
- Trigger.dev: Replay arriba a la derecha; "creates a new run in the selected environment", con el payload editable. — https://trigger.dev/docs/replaying
- Hatchet: Replay "will create a new instance of the task, starting from the failed task". — https://docs.hatchet.run/v1/bulk-retries-and-cancellations
- Dagster: "Re-execute a run using the same configuration by clicking the Re-execute button." — https://dagster.io/docs/guides/operate/webserver
- Temporal: "Start Workflow Like This One", que copia solo el primer argumento. — https://docs.temporal.io/web-ui

**Repetir desde un paso**

- Inngest: "Rerun from step", eligiendo el paso en la traza. — https://www.inngest.com/docs/platform/monitor/traces
- Temporal, Reset: "The Event History is copied from the original execution up to and including the reset point." Solo son puntos válidos los eventos de tarea de workflow. — https://docs.temporal.io/workflow-execution/event
- Restate: "You can restart an invocation while retaining a part of the journal of the previous execution." Solo desde la interfaz. — https://docs.restate.dev/services/invocation/managing-invocations
- DBOS: `rewind_workflow(workflow_id, start_step=...)` vuelve a ejecutar el mismo identificador desde un paso; solo en estado terminal. — https://docs.dbos.dev/python/tutorials/workflow-management

**Bifurcar**

- DBOS: se bifurca haciendo clic en un paso de la línea de tiempo del Console. La copia tiene identificador nuevo, hereda entradas y pasos hasta el elegido y puede correr en otra versión de la app (`application_version`); la copia guarda el identificador del original en `forked_from`. — https://docs.dbos.dev/python/tutorials/workflow-management, https://docs.dbos.dev/python/reference/contexts
- LangGraph: `update_state` sobre un checkpoint anterior "creates a new checkpoint that branches from the specified point". Los nodos anteriores no se repiten; los posteriores sí, y "LLM calls, API requests, and interrupts fire again and may return different results." — https://docs.langchain.com/oss/python/langgraph/use-time-travel
- Restate: "Restart as new" crea otra invocación con la misma entrada y sin progreso; guarda el origen en `restarted_from`. — https://docs.restate.dev/services/invocation/managing-invocations, https://docs.restate.dev/references/sql-introspection

**Advertencia común**

- Inngest pide identificar, antes de repetir, qué efectos externos ya ocurrieron, porque una repetición puede volver a ejecutarlos. — https://www.inngest.com/docs/platform/monitor/inspecting-function-runs

### 5. Qué tenemos hoy (leído en el código de `main`)

**El panel**

- "Ejecuciones" es una tabla con cuatro columnas: Ejecución, Estado, Prioridad y Paso. Pagina de 25 en 25. No tiene filtros, búsqueda, orden ni filas con enlace. — `public/index.html`, `public/app.js`
- Para despertar hay que pegar el identificador en un formulario. No hay acción por fila. — `public/index.html`
- No existe una vista de detalle. El historial global mezcla todas las ejecuciones.

**Lo que entrega la API**

- `GET /api/state` devuelve por ejecución solo `id`, `status`, `priority` y `step`. — `src/scheduler.ts` (`snapshot`)
- Devuelve además todos los eventos de todas las ejecuciones en cada consulta, sin límite. — `src/scheduler.ts` (`snapshot`)
- Rutas de escritura: `/api/limit`, `/api/wake` y `/api/batches`. No hay ruta para cancelar ni para consultar una ejecución. — `src/http.ts`

**Lo que está guardado y no se expone**

- Tabla `runs`: `steps` (total), `deadline`, `wakeAt`, `waitAfterStep`, `stepMs`, `waitMs`, `queueSeq`. — `src/scheduler.ts`
- Documento `sched.exec` de Pi Durable: `phase` (con `safe_point` y `resuming`, que el scheduler no distingue), `wait` (clave y vencimiento), `waitedStep`, `wokenStep`, `lastGrant`, `abortReason`, `detail` y el guion del simulador. — `src/durable.ts`
- `transcript(execId)` devuelve los mensajes guardados, con las llamadas a herramientas como `nombre(argumentos)`. Ninguna ruta HTTP lo usa. — `src/durable.ts`
- `abort(execId, reason)` existe en el adaptador. `Scheduler` no tiene un método público para cancelar: hoy solo cancela el plazo. — `src/durable.ts`, `src/scheduler.ts`

**Lo que no está guardado**

- El evento `yield` no dice por qué. El código lo emite en tres casos: hay una urgente en cola, el límite bajó, o el paso se confirmó durante una recuperación tras reinicio. — `src/scheduler.ts` (`settle`)
- Ningún evento registra el arranque del proceso. La tabla `events` no tiene índice por `id`.
- `resume` se emite al readmitir desde la cola con progreso previo, venga de una cesión, de un despertar o de un reintento. — `src/scheduler.ts` (`start`)
- Tokens y costo: `DECISIONES.md` §1 dice que Pi Durable expone `harness.usage()`. El adaptador no lo llama.

## Inferencias

Todo lo de esta sección es razonamiento propio a partir de los hallazgos. Nada de esto se ejecutó.

### Lo que se desprende de los productos

- [inferencia] El patrón común del detalle es cascada más inspector lateral. Los productos con árbol de spans lo necesitan porque sus ejecuciones anidan llamadas. La nuestra es una secuencia, así que un carril único con tramos comunica lo mismo con menos interfaz. Las cuatro vistas de Temporal no se justifican aquí.
- [inferencia] La separación de Inngest entre cola y ejecución es la analogía más útil. Para nosotros los tramos son: en cola, con cupo (paso de modelo o ronda de herramienta), cedida, en espera durable.
- [inferencia] Que nadie marque "desalojada por prioridad" es coherente con `DECISIONES.md` §2: nadie lo hace, así que nadie lo dibuja. Es una oportunidad de pantalla, no solo de motor.
- [inferencia] La cancelación de DBOS en el límite del paso y su reanudación desde el último paso completado son la misma mecánica que nuestro punto seguro, pero accionada a mano. Con Workflow Pause de Temporal pasa igual. La diferencia defendible es la decisión automática por prioridad y la devolución del cupo, no la pausa en sí.
- [inferencia] Devin y Claude Code tratan como dato de primera clase el motivo de una interrupción y qué se perdió. Nuestro equivalente es decir, en cada cesión, por qué cedió y que no se perdió nada: reanudó en el paso k+1.

### Propuesta: la lista

Para el demo de mañana, con el modelo simulado:

| Columna | De dónde sale | Trabajo |
|---|---|---|
| Ejecución (id corto, copiable) | `runs.id` | Solo navegador |
| Estado visible | `status` más el último evento de esa ejecución | Solo navegador |
| Prioridad | `runs.priority` | Ya está |
| Paso k de n | `step` ya llega; `steps` está en la tabla | Agregar `steps` al `SELECT` de `snapshot` |
| Cesiones | Contar eventos `yield` por id | Solo navegador |
| Duración | Del evento `queued` al evento terminal o a ahora | Solo navegador |
| Plazo | `runs.deadline`, como cuenta regresiva | Agregar `deadline` al `SELECT` |
| Acción | Despertar, solo si está en espera | Solo navegador; la ruta existe |

- [inferencia] **Estado visible.** Separar tres casos que hoy se ven como "En cola": "En cola" (sin progreso), "Cedió el cupo · en cola" (último evento `yield`) y "Despertada · en cola" (último evento `wake`). Es el cambio más barato y el que más cuenta la historia del producto.
- [inferencia] **Filtros.** Fichas de estado con su conteo, que al pulsarlas filtran, y un selector de prioridad. Con 1.000 ejecuciones en espera, la prueba de recuperación pasa a ser filtrar "En espera" y pulsar Despertar en una fila, en vez de copiar un UUID.
- [inferencia] **Búsqueda.** Por prefijo de identificador. Nada más.
- [inferencia] **Orden.** Por defecto, activas primero y después por entrada. Sin orden por columna.
- [inferencia] **Fuera del demo:** vistas guardadas, acciones en lote, búsqueda sobre entradas y salidas, columnas configurables, filtro por lote. Para un lote haría falta guardar el identificador del lote, que hoy no existe.

### Propuesta: el detalle

Para el demo:

- [inferencia] **Cabecera.** Id completo, estado visible, prioridad, paso k de n, plazo restante. Dos duraciones: total y con cupo. Contadores: cesiones y esperas. Si está en espera con temporizador, "despierta a las HH:MM:SS" (necesita `wakeAt` en la respuesta).
- [inferencia] **Línea de tiempo de un carril.** Un tramo por intervalo entre eventos consecutivos de esa ejecución:
  - `queued` a primer `step_start`: en cola.
  - `step_start` k al evento siguiente: paso k con cupo. Impar es llamada al modelo y par es ronda de herramienta, por la convención del simulador.
  - `yield` a `resume`: cedida.
  - `wait` a `wake`: en espera durable.
  - `cancel_requested` al terminal: cancelando.
- [inferencia] **Punto seguro.** Una marca al final de cada tramo de paso. La hora es la del evento siguiente, porque `settle` guarda el checkpoint y escribe ese evento en la misma transacción.
- [inferencia] **Cesión.** En la marca de `yield`, una etiqueta "cedió el cupo a <id>" con enlace al detalle de la urgente, y en `resume`, "reanudó en el paso k+1". El receptor se infiere en el navegador: es el siguiente `step_start` de otra ejecución en el orden global de `seq`. Sirve para el guion del demo con un cupo. Con varios cupos y cesiones simultáneas puede equivocarse.
- [inferencia] **Tabla de eventos de esa ejecución** debajo, con las mismas columnas del historial. Se filtra en el navegador, porque `snapshot` ya trae todos los eventos.
- [inferencia] **Acción.** Despertar, que ya existe. Cancelar solo si sobra tiempo: requiere un método nuevo en `Scheduler` que marque `cancelling`, aborte el controlador y cubra las ejecuciones en cola y en espera. Tocar la máquina de estados la víspera es el mayor riesgo de esta lista.
- [inferencia] **Tokens y costo.** No mostrarlos. Langfuse marca "usage not submitted" en vez de estimar; nosotros ni siquiera tenemos un modelo con precio. Mostrar en su lugar: llamadas al modelo, rondas de herramienta y tiempo con cupo.

Cambios de servidor que caben antes de la entrega, por orden de valor y riesgo:

1. [inferencia] Agregar `steps`, `deadline` y `wakeAt` al `SELECT` de `snapshot().runs`. Son columnas existentes; es una línea.
2. [inferencia] Opcional: `GET /api/runs/:id` con la fila, sus eventos y `transcript(id)`, para mostrar la conversación del simulador (`sim_work(...)`, "paso 2: 5000 ms"). Requiere pasar el adaptador a `createHttp`.
3. [inferencia] No tocar el esquema de `events` antes del demo.

Lo que requiere más trabajo o agentes reales:

| Qué | Qué falta |
|---|---|
| Motivo de la cesión y a quién | Columna de motivo en `events` (`urgente`, `límite`, `recuperación`) y el id que recibió el cupo |
| Tramos por proceso | Un evento de arranque con identificador de arranque; con varios workers, el id del worker en `step_start`, como `identity` en Temporal |
| Tokens y costo por paso y por ejecución | Llamar a `harness.usage()` con un modelo real y guardar el uso por paso; sin verificar qué devuelve con el proveedor simulado |
| Entrada y salida reales de cada paso | Mensajes y resultados de herramientas reales; política de datos sensibles, como el interruptor de OpenAI |
| Costo evitado por no perder trabajo | Tokens de los pasos conservados en cada cesión: el número que respalda el pitch |
| Cancelar con motivo y autor | Método de cancelación en el scheduler y `abortReason` expuesto |
| Repetir desde un paso, bifurcar | Semántica de fork de conversación en Pi Durable (el documento declara `fork: "initial"`; no investigado) y la advertencia de efectos externos repetidos |
| Lote, vistas guardadas, filtros en la URL | Identificador de lote y estado de filtros en la URL |
| Detalle con miles de eventos | Índice por `id` en `events` y dejar de enviar todo el historial en cada consulta |

- [inferencia] El envío de todo el historial en cada consulta crece con cada ejecución. Con el lote de 1.000 son miles de filas por segundo hacia el navegador. No lo medí. Si la pantalla se pone lenta en la prueba de recuperación, ese es el primer sospechoso.

## Vacíos

- **Capturas.** No vi ninguna imagen. La disposición de las pantallas la conozco por texto y pies de captura.
- **Panel de trazas de OpenAI.** La guía solo dice que las ejecuciones se inspeccionan en el Traces dashboard. Columnas, vista de detalle y filtros: sin verificar. — https://developers.openai.com/api/docs/guides/agents/tracing
- **DBOS Console.** Las páginas `docs.dbos.dev/production/workflow-management` y `.../conductor` llegaron vacías. Lo que sé del Console sale del tutorial de gestión de workflows.
- **Hatchet.** Qué worker corrió cada tarea y el diseño de la lista: sin verificar. Que la vista de traza muestra el número de reintento y que hay una vista DAG viene de un resumen de búsqueda del changelog, no de la página.
- **Temporal.** Columnas configurables y acciones en lote desde la interfaz web: sin verificar. Cómo se ve una ejecución pausada en la interfaz: la página no lo describe.
- **Dagster.** La página de reejecución dio 404. Las opciones "From failure" y "Selected steps" aparecen solo en respuestas de foro generadas por un asistente: sin verificar.
- **Restate.** "Execution then resumes by replaying the journal up to the suspension point" viene de un resumen de búsqueda sobre docs.restate.dev: sin verificar en la página.
- **Devin.** Un estado "Waiting" durante el sueño intencional apareció en un resumen de búsqueda y no en lo que alcancé a leer de las notas de versión (leí 100.000 de 293.000 caracteres): sin verificar. El significado de cada valor de `status_enum` no está documentado.
- **AgentOps.** El término "repetición de sesión" no aparece en las páginas actuales que leí; lo que documentan es la cascada de la sesión. Costo y estados finales en la interfaz: sin verificar.
- **Langfuse y Phoenix.** La lista completa de tipos de observación de Langfuse y las columnas de las tablas de Phoenix: sin verificar.
- **Inngest.** Si los pasos de IA muestran tokens o modelo: la página solo dice "AI metadata".
- **Cursor y Codex.** Las dos direcciones conocidas redirigen a otros dominios y las páginas de destino son generales. Estados, registros, detener y reanudar: sin verificar.
- **Vercel Workflow y Cloudflare Workflows.** No estaban en el encargo y no los revisé.
- **Nuestro código.** Todo lo de la sección 5 de hallazgos es lectura de `main`, sin ejecutar. No comprobé qué devuelve `harness.usage()` con el modelo simulado ni cuánto pesa la respuesta de `/api/state` con 1.000 ejecuciones. No revisé las ramas sin fusionar, salvo ver que `feat/estadisticas` no cambia `src/scheduler.ts`.
