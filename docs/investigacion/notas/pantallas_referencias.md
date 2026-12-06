# Inventario de pantallas de los productos de referencia (estado a 5-dic-2026)

Nota de método. Se leyeron README.md, REQUISITOS.md, docs/scheduler.md, public/index.html, docs/investigacion/IDEA.md y la propuesta de Relevo (`origin/feat/relevo-demo`). Se revisaron 27 productos en documentación oficial, changelogs y repositorios. Las páginas se leyeron con WebFetch, que devuelve un resumen hecho por un modelo pequeño: las citas entre comillas son las que ese resumen marcó como textuales y conviene abrir la URL antes de usarlas en el pitch. No se abrió ningún producto en vivo ni se vieron capturas: todo sale de texto. Lo que no se confirmó en fuente primaria está marcado "sin verificar".

## Conclusión

1. **El mínimo esperado son cuatro pantallas y el panel actual tiene dos y media.** Casi todos los orquestadores traen: lista de ejecuciones con filtro por estado, detalle de una ejecución con línea de tiempo de pasos, vista de colas o concurrencia con el límite visible, y acciones sobre la ejecución (cancelar, reintentar). El panel actual tiene capacidad, cola por prioridad, historial global y tabla de ejecuciones. Le falta el **detalle de una ejecución** (su propia línea de tiempo) y **filtrar la tabla por estado**. Es lo primero que un evaluador que conozca Temporal o Inngest va a buscar.
2. **Nuestra pantalla diferenciadora ya existe en un producto, pero no en nuestra categoría.** Nomad muestra en su interfaz qué asignación desplazó a cuál y permite navegar en ambos sentidos. Kueue escribe el identificador del desplazador en el estado del trabajo desplazado. En los seis orquestadores durables y en los cinco gestores de agentes no se encontró nada equivalente. La frase correcta para el jurado es "ningún orquestador durable ni gestor de agentes lo muestra", no "nadie lo muestra".
3. **Lo que ninguno muestra, ni siquiera Nomad, es la cesión con reanudación:** cuánto tardó la víctima en llegar al punto seguro, cuánto esperó el urgente, en qué paso se reanudó la víctima y cuánto trabajo se repitió. En los schedulers de cluster el desplazado se expulsa; aquí cede y vuelve. Esa es la vista que hay que construir.
4. **La idea más barata y de más efecto para copiar es "¿por qué espera?".** Restate 1.7 muestra por cada invocación la condición que la bloquea y cuánto lleva esperando. Con los datos que ya tiene `snapshot()` se puede poner en cada fila en cola o en espera.
5. **Los gestores de agentes en segundo plano no tienen pantallas de capacidad.** Cursor, Devin, Codex, Claude Code en la web y Conductor muestran sesiones, conversación y diff. Ninguno expone colas, cupos ni workers. Es el hueco de producto para el usuario objetivo: quien opera agentes en sus propias máquinas no tiene dónde ver la contención.

## Hallazgos con fuente

### 1. Matriz pantalla × producto

Leyenda: **Sí** = confirmado en fuente primaria. **Parcial** = existe algo cercano, descrito en la celda. **s/v** = sin verificar (no apareció en lo leído; puede existir). **No** = la fuente indica que no existe o que queda fuera del producto. Las URL están en la sección 1.7.

#### 1.1 Orquestadores durables

| Pantalla | Temporal Web UI | Inngest | Hatchet | Trigger.dev | Restate UI | DBOS Conductor |
|---|---|---|---|---|---|---|
| Resumen / overview | Parcial: al elegir namespace muestra "Recent Workflows" | Sí: tablero de métricas por entorno | Sí: "a redesigned overview page" (v0.110.5) | s/v | Sí: página de inicio con estados y atajos a invocaciones atascadas (1.7, prototipo) | Sí: estado de workflows y vistas agregadas |
| Lista de ejecuciones | Sí: tabla con filtros por estado, tipo, ID, tiempo y atributos | Sí: Runs con filtros y búsqueda CEL | Sí: runs con conteos y columnas persistentes | Sí: lista con filtros y acciones masivas | Sí: invocaciones con consulta y filtros | Sí: filtros por estado, versión, cola, nombre y rango |
| Detalle de ejecución | Sí: pestañas History (Timeline, All, Compact, JSON), Relationships, Workers, Pending Activities, Call Stack, Queries, Metadata | Sí: línea de tiempo de pasos con reintentos; vista en cascada | Sí: vista DAG, traza, pestañas de salida y de registro de eventos | Sí: traza por spans; traza de sesión de agente | Sí: línea de tiempo viva con reintentos, llamadas anidadas, awakeables y señales | Sí: línea de tiempo del workflow |
| Colas | Parcial: página de Task Queue con aviso si no hay worker | Parcial: gráfico de backlog, sin página de colas | s/v (métricas de cola solo por Prometheus) | Sí: página Queues | Sí: colas virtuales con sus límites (1.7); cola de un Virtual Object y quién tiene el acceso (1.5) | Sí: tablero Queues con activos contra límite y espera máxima |
| Workers / nodos | Sí: lista de workers por task queue con slots y CPU (vista previa pública) | No aplica (invoca funciones por HTTP); s/v | Sí: página de workers con filtros por etiqueta | s/v | Parcial: deployments de servicio, no nodos | Sí: ejecutores conectados por aplicación (vía resumen de búsqueda de la doc) |
| Capacidad / concurrencia | Parcial: slots por worker; prioridad y equidad sin pantalla descrita | Parcial: backlog y límites de concurrencia en métricas | Sí: "a Concurrency page shows every strategy and its keys" (v0.120.24) | Sí: página Concurrency con pausa y override de límite | Sí: límites por ámbito y condición de bloqueo | Sí: activos contra límite por cola |
| Programación / cron | Sí: Schedules con ejecuciones recientes y próximas | s/v | Sí: crons y ejecuciones programadas, disparables a mano | Sí: página por schedule con calendario de próximas ejecuciones | Parcial: invocaciones programadas pendientes | s/v en la consola (sí por CLI `dbosctl`) |
| Eventos / señales | Parcial: enviar Signal, Update y Query desde el detalle | Sí: página Events con payload y funciones disparadas | Sí: eventos con búsqueda | Parcial: páginas de webhooks y entregas | Parcial: señales y promesas dentro de la línea de tiempo | s/v |
| Métricas | No en la UI (endpoint OpenMetrics para herramientas externas) | Sí: estado, fallos, throughput, backlog; Insights con SQL | Parcial: histograma apilado de runs | Sí: página Query (TRQL) y widgets | s/v | Sí: agregados y tendencias; exportación OpenMetrics |
| Configuración | Sí: Settings (Cloud) | Sí: Settings > Integrations | Sí: ajustes de tenant y de workflow | Parcial: claves de API | Sí: tiempos de espera y retención por servicio | Sí: RBAC para usuarios y claves |
| Despliegues / versiones | Sí: Worker Deployments con estado de conexión y versión en rampa | s/v | Parcial: la página de workflows muestra "last deploy" | Sí: lista con grilla de actividad anual, página por despliegue, versiones "Current" / "Not promoted" | Sí: versiones por servicio, filtro por deployment para ver si ya drenó | Parcial: filtro por versión de aplicación |
| Auditoría | Sí: Audit logging (Cloud) | s/v | s/v | Sí: "a new audit log page" (v4.8.10) | s/v | s/v |
| Acciones masivas | Parcial: batch por consulta de visibilidad | Sí: cancelación masiva por función y rango | Parcial: "Replay as new" desde la tabla | Sí: bulk replay y cancel sobre selección o filtro | s/v | Sí: "Fork all matching workflows" desde un paso |
| Alertas | s/v | s/v | s/v en UI | Sí: Observability → Alerts, con botón "Watch" en colas | s/v | Parcial: por integración externa |
| Quién desplazó a quién | No encontrado | No encontrado | No encontrado (lo más cercano: log "cancelled due to concurrency") | No encontrado | No encontrado (muestra por qué espera, no quién cedió) | No encontrado |

#### 1.2 Orquestadores de datos

| Pantalla | Dagster | Airflow 3 | Prefect |
|---|---|---|---|
| Resumen / overview | Sí: Overview, "factory floor", con pestañas de runs, jobs, schedules, sensors, resources y backfills | Sí: Home con salud de MetaDatabase, Scheduler, Triggerer y Dag Processor | Parcial: dashboard como vista por defecto (doc 2.x; s/v en v3) |
| Lista de ejecuciones | Sí: Runs con filtro por job, ID, estado y etiqueta | Sí: lista de Dags con barra de runs recientes; pestaña Runs por Dag | Parcial: Flow Runs (doc 2.x; s/v en v3) |
| Detalle de ejecución | Sí: Gantt por op o asset, logs estructurados y crudos, botón Re-execute | Sí: Grid (mapa de calor de estados por run), Graph, vista de run con mini Gantt por tarea, vista de instancia con Logs, XCom y plantillas | s/v |
| Colas | s/v (cola de runs configurable; pantalla no confirmada) | Parcial: estado "queued" visible; sin página de cola | Sí en concepto: work queues con estado READY / PAUSED / NOT_READY y prioridad |
| Workers / nodos | Sí: Deployment con salud de daemons y agentes | s/v | Parcial: una cola está READY si un worker la consultó en los últimos 60 s |
| Capacidad / concurrencia | Sí: Deployment → Concurrency, "Add pool limit" | Sí: Admin > Pools con slots por pool | Parcial: límites por cola, por pool, globales y por etiqueta (pantalla s/v) |
| Programación / cron | Sí: Schedules y Sensors con ticks | Sí: schedule visible en la lista de Dags | Sí en concepto (pantalla s/v) |
| Eventos / señales | Parcial: ticks de sensores, eventos de assets | Sí: pestañas Events por Dag, run y tarea | Sí en concepto: eventos y automations (pantalla s/v) |
| Métricas | Parcial: Insights (Dagster+) | No en lo leído | s/v |
| Configuración | Sí: `dagster.yaml` visible en Deployment | Sí: Admin con Variables, Connections, Providers, Plugins, Config | Parcial: Blocks y Variables |
| Despliegues / versiones | Sí: code locations con recarga | Sí: pestaña Versions que compara dos versiones de un Dag (3.4.0) | Sí en concepto: Deployments |
| Auditoría | s/v | Parcial: Events registra disparos y cambios | Sí en Cloud: audit logs |
| Acciones masivas | Sí: Backfills | Sí: ventana de disparo con modo Backfill | s/v |
| Alertas | Sí (Dagster+) | No en lo leído | Parcial: automations y SLAs |
| Quién desplazó a quién | No encontrado | No encontrado | No encontrado |

#### 1.3 Schedulers de cluster

| Pantalla | Nomad UI | Headlamp / Lens / k9s | Kueue (KueueViz) | Run:ai | Slurm (sview, Open OnDemand) |
|---|---|---|---|---|---|
| Resumen / overview | Sí: Topology, todo el cluster en una vista | Sí: Lens Overview; k9s Pulses, "A top level dashboard of the state of affairs of your cluster" | Sí: tablero en tiempo real de workloads, colas y asignación | Sí: dashboards de cargas, usuarios y utilización | Parcial: Dashboard de Open OnDemand |
| Lista de ejecuciones | Sí: jobs con filtros Type, Status, Datacenter, Prefix | Sí: Pods, Jobs, CronJobs | s/v (vistas concretas no listadas en la doc) | Sí: tabla Workloads | Sí: pestaña Jobs de sview. Active Jobs de OOD: s/v |
| Detalle de ejecución | Sí: asignación con utilización, eventos de tarea, logs, reinicio | Sí: describe, logs, terminal | s/v | Sí: panel con Event history, Metrics, Logs, Pods, Terminal, YAML | Parcial: pasos del job desplegables en sview |
| Colas | s/v | No aplica | Sí según README: "queue utilization" (vistas s/v) | Parcial: estado Pending y columna de tiempo pendiente | Sí: pestaña Partitions |
| Workers / nodos | Sí: Clients (lista y detalle), Servers | Sí: vista Nodes | s/v | Parcial: columna de node pool | Sí: mapa de nodos junto a cada job o partición |
| Capacidad / concurrencia | Sí: CPU y memoria reservadas por cliente, proporcionales | Parcial: consumo por pod | Sí según README: "resource allocation" | Sí: cuota por proyecto y departamento, ratio de uso sobre cuota | Parcial: nodos por partición |
| Programación / cron | Parcial: forzar un job periódico | Sí: CronJobs | No aplica | s/v | No en lo leído |
| Eventos / señales | Sí: eventos de tarea y de cliente | Sí: vista Events | s/v | Sí: Event history por workload | No en lo leído |
| Métricas | Parcial: series de la sesión actual, sin historia | Parcial: métricas del cluster si se habilitan | s/v | Sí: utilización, GPU profiling | No en lo leído |
| Configuración | Parcial: editar la definición del job | Sí: recursos de configuración | No en lo leído | Sí: General settings | Parcial: modo Admin edita campos |
| Despliegues / versiones | Parcial: promover canarios | Sí: Deployments | No aplica | No aplica | No aplica |
| Auditoría | No en lo leído | Parcial: k9s vista RBAC | No en lo leído | s/v | No en lo leído |
| Quién desplazó a quién | **Sí**: ver sección 5 | No encontrado | **Sí en el objeto, no confirmado en KueueViz**: ver sección 5 | Parcial: columnas Preemptible y "Guaranteed time left"; el mensaje de preempción en la UI es s/v | No encontrado |

#### 1.4 Colas

| Pantalla | Sidekiq Web | bull-board |
|---|---|---|
| Resumen | Sí: Dashboard con historial y Live Poll | Sí: overview (captura "dashboard-overview" en el README) |
| Lista de trabajos | Sí: por conjunto (Queues, Retries, Scheduled, Dead) | Sí: por estado: latest, active, waiting, waiting-children, prioritized, completed, failed, delayed, paused |
| Detalle | Parcial | Sí: logs por trabajo; grafo de flujos padre-hijo |
| Colas | Sí: Queues con latencia; Pause / Unpause | Sí: una entrada por cola |
| Workers | Sí: Busy con procesos e hilos; Quiet y Stop | No en lo leído |
| Programación | Sí: Scheduled | Sí: página Schedulers con patrón, próxima y última ejecución |
| Métricas | Sí: Metrics con tiempo por clase de job y marcas de despliegue | Sí: métricas históricas opcionales (90 días) |
| Acciones | Sí: Retry Now, Add to queue, Kill, Kill All | Parcial: editar o quitar un scheduler |

#### 1.5 Observabilidad de agentes

| Pantalla | LangSmith | Langfuse |
|---|---|---|
| Lista de ejecuciones | Sí: trazas, runs e hilos por entorno del agente | Sí: trazas |
| Detalle | Sí: árbol de runs; vista Trajectory, "flat, ordered list of messages" | Sí: pestañas Tree, Timeline y Graph (modo agregado o expandido) |
| Sesiones | Sí: threads (varias trazas de una conversación) | Sí: Sessions como repetición de la conversación, con búsqueda interna |
| Métricas | Sí: dashboards predefinidos por entorno (Traces, LLM Calls, Cost & Tokens, Tools, Run Types, Feedback) y personalizados | Sí: dashboards personalizados de costo, latencia, volumen y calidad |
| Usuarios | Sí: pestaña Users de Monitoring | s/v |
| Alertas | s/v | Sí: aviso cuando una métrica cruza un umbral |
| Colas, workers, capacidad | No (no es un scheduler) | No (no es un scheduler) |

#### 1.6 Gestores de agentes en segundo plano

| Pantalla | Cursor (cloud agents) | Devin | Codex cloud | Claude Code en la web | Conductor |
|---|---|---|---|---|---|
| Lista de sesiones | Parcial: app web y iOS para iniciar y gestionar; lista no descrita | Parcial: listado por API con filtros; UI s/v | Parcial: la CLI lista conversaciones recientes y su estado | Sí: barra lateral de sesiones; pestaña Archived | Parcial: un workspace por tarea; barra lateral s/v |
| Detalle de sesión | Sí: conversación, cambios y artefactos (capturas, videos, logs) | Sí: pestaña Progress con comandos, ediciones y navegador; Shell, IDE, Browser | Sí: archivos cambiados y resultados | Sí: chat más tarjeta Changes con `+42 -18` y vista diff con comentarios por línea | Sí: diff, terminal y ruta de revisión por workspace |
| Vocabulario de estado | s/v | Sí (API): `working`, `waiting_for_user`, `waiting_for_approval`; suspendido por `inactivity`, `user_request`, `total_session_limit_exceeded` | s/v | s/v | s/v |
| Capacidad / cola | No: "You can run as many agents as you want in parallel" | No encontrado (hay motivo de suspensión por límite total de sesiones) | No encontrado | No: las sesiones paralelas comparten los límites de uso de la cuenta | No encontrado |
| Entornos / configuración | Sí: Dashboard con el entorno y build de cada agente | Parcial: sugerencias de configuración de máquina | Sí: entornos con repos, script, red y secretos | Sí | s/v |
| Análisis posterior | No en lo leído | Sí: Session Insights con Issue Timeline, tamaño de sesión y uso de ACU | No en lo leído | No en lo leído | Parcial: Checks |
| Tomar el control | Sí: "Take control of the agent's desktop" | Sí: IDE y navegador interactivos | No en lo leído | Sí: `--teleport` lleva la sesión al terminal | Sí: es local |
| Programación | No en lo leído | No en lo leído | No en lo leído | Sí: tareas programadas en la nube | No en lo leído |

Advertencia sobre Cursor: `cursor.com/docs/background-agent` respondió con una redirección 308 a `docs.grok.com/build/agents-window/cloud-agent`, una página titulada "Grok Build Cloud Agents" que sigue citando `cursor.com/agents` y `.cursor/environment.json`. La marca es inconsistente; no se investigó la causa. De forma parecida, `developers.openai.com/codex/cloud` redirige a `learn.chatgpt.com/docs/cloud`.

#### 1.7 Fuentes de la matriz

- Temporal: https://docs.temporal.io/web-ui · https://temporal.io/blog/replay-2026-product-announcements · https://temporal.io/changelog/product-area/ui · https://github.com/temporalio/ui/releases (v2.53.2 a v2.59.0)
- Inngest: https://www.inngest.com/docs/platform/monitor/inspecting-function-runs · https://www.inngest.com/docs/platform/monitor/observability-metrics · https://www.inngest.com/docs/platform/monitor/insights · https://www.inngest.com/blog/enhanced-observability-traces-and-metrics · https://www.inngest.com/docs/platform/manage/bulk-cancellation · https://www.inngest.com/docs/guides/pause-functions
- Hatchet: https://docs.hatchet.run/reference/changelog/platform (leído hasta v0.74.4) · https://docs.hatchet.run/v1/task-eviction · https://docs.hatchet.run/v1/workers.md · https://docs.hatchet.run/home/concurrency
- Trigger.dev: https://trigger.dev/changelog · https://trigger.dev/changelog/v4-8-9 · https://trigger.dev/changelog/session-trace · https://trigger.dev/changelog/monitoring-alerts · https://trigger.dev/changelog/override-concurrency-limits · https://trigger.dev/docs/queue-concurrency · https://trigger.dev/docs/management/queues/pause.md · https://trigger.dev/docs/runs
- Restate: https://www.restate.dev/blog/announcing-restate-ui · https://www.restate.dev/blog/announcing-restate-1-5 · https://restate.dev/blog/announcing-restate-1-7 · https://docs.restate.dev/develop/local_dev
- DBOS: https://dbos.dev/blog/what-is-dbos-conductor · https://dbos.dev/blog/new-in-dbos-june-2026 (las páginas de docs.dbos.dev llegaron vacías; ver Vacíos)
- Dagster: https://dagster.io/docs/guides/operate/webserver · https://dagster.io/docs/guides/operate/managing-concurrency/concurrency-pools
- Airflow: https://airflow.apache.org/docs/apache-airflow/stable/ui.html · https://airflow.apache.org/docs/apache-airflow/stable/administration-and-deployment/pools.html
- Prefect: https://www.prefect.io/docs/llms.txt · https://www.prefect.io/docs/v3/concepts/work-pools.md · https://docs.prefect.io/2.10.0/ui/ (versión 2.x, vía resultado de búsqueda)
- Nomad: https://developer.hashicorp.com/nomad/docs/monitor/inspect-workloads · https://developer.hashicorp.com/nomad/docs/monitor/inspect-cluster · https://developer.hashicorp.com/nomad/docs/monitor/cluster-topology
- Kubernetes: https://k9scli.io/ · https://docs.lenshq.io/ (índice) · https://headlamp.dev/docs/latest/
- Kueue: https://kueue.sigs.k8s.io/docs/tasks/manage/enable_kueueviz/ · https://raw.githubusercontent.com/kubernetes-sigs/kueue/main/cmd/kueueviz/README.md · https://kueue.sigs.k8s.io/docs/concepts/preemption/
- Run:ai: https://run-ai-docs.nvidia.com/saas/workloads-in-nvidia-run-ai/workloads · https://run-ai-docs.nvidia.com/saas/platform-management/runai-scheduler/scheduling/quick-starts/over-quota · https://run-ai-docs.nvidia.com/self-hosted/platform-management/aiinitiatives/organization/projects
- Slurm: https://slurm.schedmd.com/sview.html · https://osc.github.io/ood-documentation/latest/ (índice)
- Sidekiq: https://raw.githubusercontent.com/sidekiq/sidekiq/main/web/locales/en.yml (nombres de pestañas y acciones) · https://github.com/sidekiq/sidekiq/wiki/API · https://github.com/sidekiq/sidekiq/wiki/Metrics
- bull-board: https://github.com/felixmosh/bull-board · https://raw.githubusercontent.com/felixmosh/bull-board/master/packages/api/src/constants/statuses.ts
- LangSmith: https://docs.langchain.com/langsmith/observability-concepts · https://docs.langchain.com/langsmith/dashboards
- Langfuse: https://langfuse.com/docs/observability/overview · https://langfuse.com/docs/observability/features/agent-graphs · https://langfuse.com/docs/observability/features/sessions
- Gestores de agentes: https://docs.grok.com/build/agents-window/cloud-agent (destino de la redirección desde cursor.com) · https://docs.devin.ai/work-with-devin/devin-session-tools · https://docs.devin.ai/product-guides/session-insights · https://docs.devin.ai/sdk/api/DevinApi/SessionResponse/variables/StatusDetail.md · https://learn.chatgpt.com/docs/cloud · https://code.claude.com/docs/en/claude-code-on-the-web · https://www.conductor.build/docs/ · https://www.conductor.build/docs/concepts/parallel-agents

### 2. Mínimo esperado y diferenciadoras

**Mínimo esperado.** Aparecen en casi todos los productos de la familia indicada.

| Pantalla | Dónde se confirma | En el panel actual |
|---|---|---|
| Lista de ejecuciones filtrable por estado | Los 6 durables, los 3 de datos, Nomad, Run:ai, sview | Tabla sin filtro ni búsqueda |
| Detalle de una ejecución con línea de tiempo de pasos | Los 6 durables, Dagster, Airflow, Nomad, Run:ai, Langfuse, LangSmith | No existe: solo el historial global |
| Acciones sobre la ejecución (cancelar, reintentar o re-ejecutar) | Temporal, Inngest, Trigger.dev, Restate, DBOS, Dagster, Airflow, Sidekiq | Solo "despertar" |
| Colas o concurrencia con el límite visible y editable | Trigger.dev, Hatchet, DBOS, Restate, Dagster, Airflow, Sidekiq, bull-board | Sí: capacidad y cola por prioridad |
| Programación | Temporal, Hatchet, Trigger.dev, Dagster, Airflow, Sidekiq, bull-board | No (fuera del MVP) |
| Workers o nodos, en los autohospedados | Temporal, Hatchet, DBOS, Dagster, Nomad, Sidekiq, sview | No (un solo proceso en el MVP) |

**Diferenciadoras.** Las tiene uno o pocos productos.

- Motivo de espera por ejecución: Restate 1.7.
- Enlace de preempción en ambos sentidos: Nomad.
- Topología de capacidad proporcional: Nomad.
- Despliegues como objeto de primera clase con drenaje visible: Restate, Temporal (Worker Deployments), Trigger.dev.
- SQL sobre ejecuciones dentro del panel: Inngest Insights, Trigger.dev Query; Restate construye toda su UI sobre SQL.
- Vistas guardadas compartibles por URL: Temporal.
- Traza de sesión de agente en una sola línea de tiempo: Trigger.dev.
- Alertas creadas desde el objeto que se mira (botón "Watch"): Trigger.dev.
- Bifurcar muchas ejecuciones desde un paso: DBOS.
- Marcas de despliegue sobre los gráficos: Sidekiq.
- Análisis posterior de una sesión de agente: Devin Session Insights.
- Página de auditoría: Trigger.dev, Temporal Cloud, Prefect Cloud.

### 3. Estructuras de navegación

- **Ámbito arriba, objetos a la izquierda.** El ámbito es namespace (Temporal), entorno (Inngest, Trigger.dev, LangSmith), tenant (Hatchet) o cluster (Lens, k9s). Temporal agregó en 2026 "Projects" para agrupar namespaces. Dagster usa navegación superior: Overview, Assets, Runs, Deployment. Airflow agrupa lo administrativo en Admin. Nomad tiene una barra lateral global con una sección Cluster que incluye Topology. Fuentes: https://docs.temporal.io/web-ui · https://temporal.io/changelog/product-area/ui · https://dagster.io/docs/guides/operate/webserver · https://airflow.apache.org/docs/apache-airflow/stable/ui.html · https://developer.hashicorp.com/nomad/docs/monitor/cluster-topology
- **Tres niveles de detalle: lista → detalle → pestañas.** Temporal: workflow → siete pestañas. Airflow: Dag → run → instancia de tarea, cada nivel con pestañas. Trigger.dev unificó tareas y agentes en un mismo layout con pestañas de runs, cola y schedules. Run:ai abre el detalle como panel lateral ("SHOW DETAILS") sin salir de la tabla. Inngest permite expandir un run en la lista y abrirlo en página completa. Hatchet abre las tareas en panel lateral. Fuentes: las de cada producto en 1.7.
- **Búsqueda global.** Inngest: Cmd/Ctrl + K para apps, funciones y eventos. Lens: paleta de comandos. k9s: todo es teclado, con modo de filtro para acotar recursos. Dagster muestra un control de búsqueda en la cabecera. Fuentes: https://www.inngest.com/docs/platform/monitor/observability-metrics · https://docs.lenshq.io/ · https://k9scli.io/
- **Filtros en la URL.** Temporal comparte una vista guardada por URL; las vistas se guardan "stored locally in your browser", hasta 20, y un tiempo relativo se convierte en absoluto al compartir. En Trigger.dev el filtro vive en la URL: el changelog dice que un filtro de URL que no se puede interpretar se ignora con una advertencia en vez de limpiar todos los filtros. En Temporal la task queue del detalle es un enlace que filtra la lista ("Make workflow details task queue a filter link"). Fuentes: https://docs.temporal.io/web-ui · https://trigger.dev/changelog/v4-8-9 · https://github.com/temporalio/ui/releases
- **Lenguaje de consulta en la lista.** Inngest: CEL (`output.success != true`). Temporal: List Filter sobre atributos de búsqueda. Trigger.dev: TRQL. Restate: SQL sobre `sys_invocation`. Fuentes: las de cada producto.
- **Actualización en vivo.** Nomad actualiza listas y detalles sin recargar. Sidekiq tiene "Live Poll" con botón para detenerlo. KueueViz usa WebSocket. Fuentes: https://developer.hashicorp.com/nomad/docs/monitor/inspect-workloads · locale de Sidekiq · https://kueue.sigs.k8s.io/docs/tasks/manage/enable_kueueviz/
- **Gestores de agentes: otra forma.** Barra lateral de sesiones, conversación al centro, panel de cambios a la derecha, y archivar al terminar. Claude Code en la web: "Sessions appear in the sidebar at claude.ai/code"; archivar quita la sesión de la lista y hay una pestaña Archived. Conductor: revisar el diff, abrir PR, fusionar y archivar el workspace. Fuentes: https://code.claude.com/docs/en/claude-code-on-the-web · https://www.conductor.build/docs/

### 4. Diez ideas que vale copiar

1. **"¿Por qué espera?" en cada fila.** Restate 1.7 muestra la cola virtual de cada invocación, sus límites, la condición que la bloquea ("why are they waiting?") y cuánto lleva esperando. Es un prototipo temprano según el propio anuncio. https://restate.dev/blog/announcing-restate-1-7
2. **Preempción como enlace navegable en ambos sentidos.** Nomad muestra "which allocation caused an allocation to be preempted" y la relación inversa; se puede ir del job a la asignación desplazada, de ahí a la que la desplazó y de ahí a su job. https://developer.hashicorp.com/nomad/docs/monitor/inspect-workloads
3. **Filtro "solo desplazados".** En el detalle de un cliente, Nomad filtra la tabla a "preempted allocations". Aquí sería un filtro "cedieron cupo" en la tabla de ejecuciones. https://developer.hashicorp.com/nomad/docs/monitor/inspect-cluster
4. **Capacidad dibujada, no contada.** La topología de Nomad dibuja cada asignación proporcional a lo que reserva, y al hacer clic une con líneas las asignaciones del mismo job. Resalta en rojo los clientes vacíos. Para nosotros: una fila de cupos con la ejecución que ocupa cada uno. https://developer.hashicorp.com/nomad/docs/monitor/cluster-topology
5. **Tabla de colas con "activos contra límite" y "espera máxima".** DBOS Conductor resume encolados, activos, completados y fallidos, y por cola muestra salud, "active versus limit" y "max wait". Run:ai agrega una columna de tiempo total pendiente por workload. https://dbos.dev/blog/what-is-dbos-conductor · https://run-ai-docs.nvidia.com/saas/workloads-in-nvidia-run-ai/workloads
6. **Control del límite en el mismo lugar donde se mira, con vuelta al valor original.** Trigger.dev: menú "Override limit" en la cola, y después se restablece al valor definido en código o al del entorno. Pausar una cola no corta lo que corre: "Runs that are currently executing will continue to completion." https://trigger.dev/changelog/override-concurrency-limits · https://trigger.dev/docs/management/queues/pause.md
7. **Pausa con opciones explícitas sobre lo que está en curso.** Inngest, al pausar una función, hace elegir cómo terminan las ejecuciones existentes: pausar después del paso activo o cancelar después del paso activo. "Inngest does not interrupt a running step." Es el mismo contrato que nuestro punto seguro, dicho en el diálogo. https://www.inngest.com/docs/guides/pause-functions
8. **Drenaje visible: "¿ya se vació?".** Restate filtra las invocaciones en curso por deployment para ver si la versión vieja ya drenó, y deja borrarla cuando drenó. Sidekiq pone los botones Quiet y Stop por proceso en la página Busy. Nomad muestra el estado del drenaje y cómo se ejecuta. https://www.restate.dev/blog/announcing-restate-ui · https://github.com/sidekiq/sidekiq/wiki/API · https://developer.hashicorp.com/nomad/docs/monitor/inspect-cluster
9. **Línea de tiempo con vista compacta y vista de sesión.** Temporal ofrece Timeline, Compact (agrupa actividades, señales y timers) y JSON sobre la misma historia. Trigger.dev pone todas las ejecuciones de una sesión de agente en una sola línea de tiempo, con filtro "Errors only" y "View live run". https://docs.temporal.io/web-ui · https://trigger.dev/changelog/session-trace
10. **Marcas de eventos operativos sobre los gráficos.** Sidekiq dibuja una línea vertical en los gráficos en el momento de cada despliegue (`Sidekiq::Deploy.mark!`). Para nosotros: marcar cada cesión y cada reinicio sobre el gráfico de espera. https://github.com/sidekiq/sidekiq/wiki/Metrics

Menciones que no entraron en las diez: vistas guardadas y la vista predefinida "Task Failures" de Temporal; ventana de protección contra preempción ("Guaranteed time left") de Run:ai, que coincide con nuestra regla de no volver a pausar a un recién reanudado; motivo de suspensión como dato estructurado en Devin (`inactivity`, `user_request`, `total_session_limit_exceeded`); Hatchet distingue en el SDK `ErrTaskEvicted` (se va a reanudar) de `ErrTaskCancelled`; pestaña Workers en el detalle de un workflow de Temporal, que avisa si nadie atiende la cola.

### 5. Lo que ninguno muestra y nuestro producto necesita

Primero, lo que sí existe, para no afirmar de más:

- **Nomad** muestra quién desplazó a quién en la UI (ideas 2 y 3). https://developer.hashicorp.com/nomad/docs/monitor/inspect-workloads
- **Kueue** lo registra en el objeto: el workload desplazado recibe las condiciones `Evicted` (razón `Preempted`) y `Preempted` (razón, por ejemplo, `InClusterQueue`) con el mensaje "Preempted to accommodate a workload (UID: …" seguido del JobUID y "due to prioritization in the ClusterQueue". El desplazador se busca con `kubectl get workloads.kueue.x-k8s.io --selector=kueue.x-k8s.io/job-uid=<JobUID>`. Que KueueViz lo dibuje está sin verificar. https://kueue.sigs.k8s.io/docs/concepts/preemption/
- **Run:ai** marca cada workload como Preemptible y muestra "Guaranteed time left". El texto del evento de preempción en su Event history está sin verificar. https://run-ai-docs.nvidia.com/saas/workloads-in-nvidia-run-ai/workloads
- **Hatchet** libera el cupo de una tarea durable que espera (eviction) y puede hacerlo por falta de capacidad, pero solo cuando la tarea ya está esperando, no cuando trabaja. Cómo lo muestra el panel está sin verificar. https://docs.hatchet.run/v1/task-eviction
- **Trigger.dev** declara que las ejecuciones en espera "do not count against your concurrency limits". https://trigger.dev/docs/runs

Lo que no se encontró en ninguno de los 27 productos:

1. **La cesión completa como un solo registro.** Quién cedió, a quién, en qué paso, cuánto tardó en llegar al punto seguro, cuánto esperó el urgente y en qué paso se reanudó la víctima. Nomad y Kueue enlazan desplazador y desplazado, pero allí el desplazado se expulsa y se replanifica; no hay reanudación que mostrar.
2. **El estado intermedio "cediendo".** Una ejecución que ya recibió la petición y sigue en su paso hasta el punto seguro. Inngest y Trigger.dev describen el comportamiento en la documentación de pausa, pero no se halló un estado visible por ejecución.
3. **La espera contrafactual.** Cuánto habría esperado el urgente sin preempción. Es el número del pitch y ningún panel lo calcula.
4. **Historia por cupo.** Qué ejecución ocupó cada cupo a lo largo del tiempo. La topología de Nomad es una foto: la documentación dice que no muestra información histórica de reservas.
5. **Trabajo conservado y trabajo repetido al reanudar.** Qué pasos ya estaban guardados y cuál se repitió. DBOS y Restate muestran la línea de tiempo y permiten reiniciar desde un paso, pero como acción manual, no como resultado de una cesión.
6. **Reconciliación tras un reinicio.** Qué autorizaciones quedaron pendientes al caer el proceso y qué se decidió con cada una (confirmada, reintentada, fallida). DBOS describe la recuperación automática como comportamiento, sin pantalla.
7. **En espera durable sin cupo, a escala.** Un contador de ejecuciones dormidas que no consumen capacidad, junto a los cupos libres. Es el criterio de aceptación de las 1.000 ejecuciones.
8. **Para Relevo: el mapa por área.** Ningún producto revisado agrupa ejecuciones por área de negocio con un resultado de negocio como estado. Lo más cercano son agrupaciones técnicas: el linaje global de assets de Dagster, "Projects" de Headlamp y de Temporal Cloud.

## Inferencias

Todo lo de esta sección es razonamiento propio a partir de los hallazgos; no está en las fuentes.

- **Prioridad para la entrega del 6-dic.** Con un día, el orden que más cambia la lectura del demo es: (a) al pulsar una ejecución, mostrar solo sus eventos como línea de tiempo, con la cesión y la reanudación enlazadas al identificador de la otra ejecución; (b) una fila "Cesiones" que una `yield` de la víctima, `step_start` del urgente y `resume` de la víctima en un solo registro con las dos duraciones; (c) motivo de espera en la cola ("sin cupo: 1/1 ocupados", "esperando señal", "esperando temporizador hasta HH:MM:SS"); (d) filtro por estado en la tabla. Los eventos `step_start`, `yield`, `resume`, `wait` y `wake` con `seq`, `id`, `step` y `time` que describe docs/scheduler.md parecen bastar para (a), (b) y (d) sin tocar el scheduler; para (b) hay que emparejar eventos por orden, porque el evento `yield` no declara a quién se cedió: en `src/scheduler.ts` la tabla `events` solo guarda `id`, `type`, `step` y `time` (línea 216), y `yield` se emite también al bajar el límite y en la recuperación (línea 370), no solo por una urgente.
- **El dato que falta en el modelo.** Como la cesión no guarda el identificador del urgente que la provocó ni el motivo, la pantalla diferenciadora depende de una heurística en el cliente. Kueue resolvió lo mismo escribiendo el UID del desplazador en el desplazado. Agregar ese campo al evento `yield` es pequeño y hace la afirmación del pitch verificable.
- **Dibujar los cupos.** Con un máximo de 64 cupos, una fila de casillas con el identificador y la prioridad de quien ocupa cada una comunica la contención mejor que los dos números actuales. Es la versión mínima de la topología de Nomad.
- **Filtros en la URL.** Guardar vista, filtro e identificador seleccionado en la query string cuesta poco en un panel estático y permite que el jurado abra un enlace directo a la cesión del demo.
- **Vocabulario.** Los productos separan tres ideas que el panel hoy mezcla en "Estado": en cola por falta de capacidad, en espera de algo externo (señal, temporizador, persona) y pausado por un operador. Devin lo expresa como estado más motivo. Mostrar "estado + motivo" evita que `waiting` se lea como "en cola".
- **Posicionamiento.** La matriz sugiere dos familias sin intersección: orquestadores con colas, workers y límites pero sin noción de agente desplazado, y gestores de agentes con sesiones y diffs pero sin capacidad. El producto se ubica en la intersección. Para el horizonte de varios workers de IDEA.md, las pantallas a sumar son las de la familia cluster: lista de workers con cupos, drenaje visible y topología.
- **Qué no copiar para el demo.** SQL en el panel, alertas, auditoría, RBAC y dashboards personalizados aparecen en productos maduros y no aportan a la rúbrica en un día.

## Vacíos

- **No se vio ninguna interfaz.** Todo sale de texto de documentación y changelogs. Disposición, densidad y diseño visual quedan sin evaluar. Las capturas citadas en las fuentes no se pudieron leer.
- **Citas no literales garantizadas.** WebFetch resume con un modelo pequeño; las comillas pueden diferir del original en detalles.
- **DBOS.** `docs.dbos.dev/production/workflow-management` y `/production/conductor` devolvieron contenido vacío y otra ruta dio 404. La columna se apoya en dos entradas del blog oficial y en el resumen de un buscador.
- **Hatchet.** La documentación oficial no describe el panel; la columna sale del changelog de plataforma, leído solo en sus primeros 100.000 caracteres. La descripción de la página Workers con cupos activos contra capacidad viene de un espejo de terceros (mintlify.com): sin verificar.
- **Trigger.dev.** Las columnas de la página Queues (encolados, en curso, límite) no aparecen en lo leído. La descripción de una página Concurrency con gráficos de backlog por cola viene de un espejo de correo de terceros: sin verificar.
- **Temporal.** La página Workers, Worker Deployments y Batch se confirman por títulos de PR y por el anuncio de Replay 2026, no por documentación de la UI. No se confirmó que la UI muestre prioridad y equidad de task queues, ni los estados Draining y Drained de una versión.
- **Inngest.** No se confirmó cómo se ve una ejecución retenida por concurrencia o throttling en la traza, ni páginas de apps, sincronizaciones o auditoría.
- **Prefect.** No se halló documentación v3 de las pantallas; lo de UI viene de documentación 2.x vista en un resultado de búsqueda.
- **Dagster.** La línea de tiempo del Overview y la pantalla de cola de runs no se confirmaron.
- **Airflow.** La página leída no menciona vista Gantt independiente, Calendar ni Audit Log; puede que existan en otras versiones.
- **KueueViz.** La documentación y el README no enumeran sus vistas; el repositorio no se pudo listar (fallo de DNS y respuesta vacía de la API). No se sabe si dibuja las preempciones.
- **Run:ai.** No se leyeron las páginas de Nodes, Node pools ni el dashboard Overview. El texto del evento de preempción en la UI no se confirmó.
- **Slurm.** La página de sview solo describe Jobs, Partitions y el mapa de nodos. La app Active Jobs de Open OnDemand no se pudo leer.
- **Headlamp y Lens.** Solo se leyeron índices; las vistas concretas quedan sin verificar.
- **Gestores de agentes.** Listas de sesiones y estados visibles de Cursor, Codex y Conductor: sin verificar. La redirección de la documentación de Cursor a `docs.grok.com` no se investigó. Devin: la lista de sesiones en la UI no se leyó; los estados vienen de la referencia del SDK.
- **Fuera de alcance por tiempo.** Vercel Workflow, Cloudflare Workflows, AWS Step Functions, Argo Workflows, Ray Dashboard y Flower (Celery) no se revisaron.
