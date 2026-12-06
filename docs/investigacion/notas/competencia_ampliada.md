# Competencia ampliada: quién pausa, quién preempta, quién mata

Fecha: 5 dic 2026. Cierra la lista "sin verificar" de [DECISIONES.md §2](../DECISIONES.md) y pone a prueba la frase "no encontramos a nadie que pause un agente en curso para darle su lugar a otro".

Método: lectura de fuentes primarias con WebFetch y WebSearch, más el registro de npm, la API de GitHub y el código de vLLM por `curl`. Cada dato dice cómo lo leí:

- **directo**: leí el texto de la página o del archivo tal cual.
- **extracto**: WebFetch me devolvió citas extraídas por un modelo auxiliar; la cita es de la página, pero conviene mirarla a ojo antes de ponerla en una slide.
- **buscador**: solo vi el resumen del buscador sobre la página oficial. Cuenta como indicio, no como verificado.

Lo que no tiene fuente primaria dice **sin verificar**.

## Conclusión

1. **La frase se sostiene para productos, pero no como está escrita.** No encontré ningún producto que, ante una ejecución urgente sin cupo, elija solo a un agente en curso de menor prioridad, lo pause en un punto seguro y lo reanude después. Sí encontré tres cosas que un juez puede citar en contra de "nadie": la pausa externa ya es una función de varias plataformas durables, los schedulers de clúster preemptan procesos desde hace años, y hay papers que preemptan tareas de agentes.
2. **Lo que nadie junta es la política con el mecanismo.** LangGraph Agent Server tiene desde noviembre de 2026 las dos mitades (prioridad de runs y drenado cooperativo con reanudación en otra réplica) y su documentación dice que no las une: "A run that already has a slot keeps it". Es la mejor cita a favor del pitch y, a la vez, el competidor más cercano.
3. **Dos filas de DECISIONES.md quedaron viejas.** LangGraph ya no es "sin prioridades", y "nadie pausa un run en curso" es falso si se lee como "nadie puede pausar": AWS Lambda durable functions, Cloudflare Workflows, Restate y Temporal tienen un botón de pausa. Ninguno lo dispara por prioridad.
4. **Frase recomendada:** "No encontramos ningún producto que decida solo a quién pausar: las plataformas durables tienen el botón de pausa, y los schedulers de GPU preemptan matando o congelando el proceso."

## Hallazgos con fuente

### 1. Tabla (mismo formato que DECISIONES.md §2)

**Plataformas de workflows y agentes**

| Producto | Prioridades | ¿Interrumpe un run en curso por prioridad? | Fuente y quién |
|---|---|---|---|
| LangGraph Agent Server (LangSmith Deployment) | Sí, beta desde 0.18.0 (12 nov 2026): entero de -5 a 5 por run | No: "When every worker slot is busy, the waiting run with the most urgent priority starts next" y "A run that already has a slot keeps it". Aparte, sí drena y reanuda en otra réplica al apagar: "runs in flight at shutdown drain and resume on another worker" (por defecto desde 0.20.0rc1, 25 nov 2026, Postgres y langgraph 1.2.15+). El modo `interrupt` de double-texting corta un run, pero por un mensaje nuevo en el mismo hilo, no por prioridad. | docs.langchain.com/langsmith/run-priority, /agent-server-changelog, /double-texting (extracto) |
| AWS Lambda durable functions | No las documenta | No por prioridad. Pausa manual por API, cooperativa: "Your code keeps running until it saves its next checkpoint [...] Lambda saves that checkpoint and ends the invocation". Reanuda "from its last checkpoint on the same function version". | docs.aws.amazon.com/lambda/latest/dg/durable-pause-resume.html (directo) |
| Cloudflare Workflows | No: `WorkflowInstanceCreateOptions` solo acepta `id`, `params`, `retention` | No por prioridad. `pause()` manual; estado `waitingForPause`: "instance is finishing the current work to pause". Las instancias `waiting` o `paused` no cuentan para el límite de concurrencia; sobre el límite, "Instances above the limit are queued". | developers.cloudflare.com/workflows/build/workers-api/, /reference/limits/ (extracto) |
| Cloudflare Agents | No las menciona | No. "Scheduling" es diferir o repetir una tarea (delay, fecha, cron). Un deploy o una expulsión cortan el trabajo: "Work in flight at that moment stops". | developers.cloudflare.com/agents/api-reference/schedule-tasks/ (extracto) |
| Vercel Workflow (Workflow SDK) | No las documenta | No. La suspensión nace dentro del workflow (`sleep`, hooks); no documenta pausa externa ni límites de concurrencia en la página leída. | workflow-sdk.dev/docs/foundations/workflows-and-steps (extracto) |
| Restate | Planeadas: "Invocation priorities" figura como "planned follow-up" | No por prioridad. Pausa manual desde la 1.6 (CLI, UI, HTTP): las invocaciones "pause wherever they are" y siguen "exactly where they stopped". Sobre el límite de concurrencia, quedan "held in their queue until a slot frees up". | docs.restate.dev/services/flow-control, restate.dev/blog/a-remote-control-for-your-agents, 13 feb 2026 (extracto) |
| Temporal (novedades 2026) | Sí, en cola; GA el 5 may 2026 (buscador) | No. Workflow Pause existe en pre-release y es manual: "Operators must Pause and Unpause manually", "Auto-pause policies are not supported", "In-flight Activity attempts aren't interrupted". Worker Versioning avisa cuando una versión quedó drenada; los workflows fijados terminan en su versión. | docs.temporal.io/encyclopedia/workflow/workflow-pause, /production-deployment/worker-deployments/worker-versioning (extracto) |
| OpenAI Agents SDK | No las menciona | No. Pausa para aprobación humana y `cancel(mode="after_turn")` con `RunState` para reanudar; la durabilidad la delega a integraciones (DBOS, Airflow y otras). | openai.github.io/openai-agents-python/running_agents/ (extracto) |
| Claude Managed Agents | No las documenta | No. El cliente puede mandar `user.interrupt`; la sesión se pausa sola al llegar al presupuesto: "it pauses and goes idle with the stop reason `budget_reached`". Estados `rescheduling`, `running`, `idle`, `terminated` (buscador). | platform.claude.com/docs/en/managed-agents/sessions (directo); session-operations (buscador) |
| Claude Agent SDK | No las menciona | No. Guarda la conversación, no el entorno: "Sessions persist the conversation, not the filesystem". Reanudar en otra máquina exige mover el archivo o un `SessionStore`: "Session files are local to the machine that created them". | code.claude.com/docs/en/agent-sdk/sessions (directo) |
| Claude Code, sesiones en segundo plano | No documenta prioridad ni límite de sesiones | No lo documenta. "Each background session is a full Claude Code conversation that keeps running without a terminal attached". | code.claude.com/docs/en/agent-view (buscador) |
| Cursor cloud agents | No las menciona | No lo documenta. "You can run as many agents as you want in parallel"; los snapshots son de la configuración base del entorno. La URL cursor.com/docs/cloud-agent redirige a docs.grok.com con marca "Grok Build". | docs.grok.com/build/agents-window/cloud-agent (extracto) |
| Conductor (conductor.build) | No las menciona | No lo documenta. Corre agentes de código en paralelo en un Mac, cada tarea con "its own workspace, branch, files, terminal, diff, and review path". | conductor.build/docs (extracto) |
| `pi-agents` (npm, 0.44.0, 27 nov 2026) | No | No. Se define como "a thin bridge from Pi to pi-durable": agentes con nombre dentro de un proceso de Pi, con iniciar, mensajear y detener. El README no contiene "priority", "preempt", "pause" ni "queue". Depende de pi-durable 1.7.0. | registry.npmjs.org/pi-agents, github.com/mavam/pi-agents (directo) |
| Letta | No las menciona en la página leída | No lo documenta. Solo vi endpoints de cancelación listados. | docs.letta.com/guides/agents/overview (extracto) |
| AWS Bedrock AgentCore Runtime | No las menciona | No. Una microVM por sesión, hasta 8 h; se detiene por inactividad (15 min por defecto), por tiempo máximo o con `StopRuntimeSession`. Lo que está en memoria se pierde: "Any data stored in memory or written to disk persists only for the compute lifecycle", salvo el almacenamiento de sesión configurado. | docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-sessions.html (directo) |
| Google ADK y Agent Runtime | No las menciona | No. La pausa es para esperar un evento externo (firma, aprobación) y se reanuda por webhook con el estado de sesión en SQLite o Cloud SQL. | developers.googleblog.com, 12 may 2026 (extracto) |
| Microsoft Foundry Agent Service | No las menciona | No lo documenta. Los agentes alojados tienen "session-level state persistence" y escalado automático. | learn.microsoft.com/en-us/azure/ai-foundry/agents/overview (directo) |
| OpenRouter | `service_tier` (`flex`, `priority`) que se reenvía al proveedor | No: es un nivel de servicio por llamada al modelo, no una cola ni una pausa de agentes. | openrouter.ai/docs/guides/features/service-tiers (buscador) |
| Portkey | Reenvía `service_tier` al proveedor (changelog abr 2026) | Sin verificar: no encontré documentación propia de cola o prioridad. | portkey.ai/docs/changelog/2026/april (buscador) |

**Schedulers de clúster y de GPU**

| Producto | Prioridades | ¿Interrumpe un run en curso por prioridad? | Fuente y quién |
|---|---|---|---|
| Slurm | Sí (partición o QOS) | Sí, con cuatro modos. `SUSPEND`: "The preempted jobs will be suspended, and later the Gang scheduler will resume them", pero "the suspended jobs will still use memory on the allocated nodes". `REQUEUE`: "Preempts jobs by requeuing them (if possible) or canceling them". `CANCEL`: "The preempted job will be cancelled". `GANG` es time-slicing (30 s por defecto). La página de preempción no menciona checkpoint. | slurm.schedmd.com/preempt.html, /gang_scheduling.html (extracto) |
| NVIDIA Run:ai | Sí, más preemptible o no | Sí: "may pause a running workload and temporarily reassign its GPU resources". El checkpoint es del usuario: "It is the responsibility of the script developer"; "By default, you will have 30 seconds to save your checkpoints" (hasta 5 min); al volver "will run the same startup script as on the first run". | run-ai-docs.nvidia.com, checkpointing-preemptible-workloads (extracto) |
| Nomad | Sí | Sí, matando: "kill existing allocations"; solo con "priority delta of 10 or greater". No documenta checkpoint. | developer.hashicorp.com/nomad/docs/concepts/scheduling/preemption (extracto) |
| Volcano | Sí | Sí, desalojando pods: "the gang plugin will evict some pods". No menciona checkpoint. | volcano.sh/en/docs/plugins/, /actions/ (extracto) |
| YuniKorn | Sí, con garantías por cola | Sí, sobre pods: habla de "preempted pods that restart". No menciona checkpoint. | yunikorn.apache.org/docs/design/preemption/ (extracto) |
| AWS Batch | Sí | Solo con "quota management": "AWS Batch stops a SCHEDULED, STARTING, or RUNNING job to create capacity for a RUNNABLE job"; el job vuelve a la cola: "re-queued as RUNNABLE". Sin checkpoint. Ampliado a SageMaker Training en mar 2026 (buscador). El fair-share solo ordena. | docs.aws.amazon.com/batch/latest/userguide/preemption.html (directo) |
| Ray y Anyscale | Ray core: no documenta prioridad. Anyscale job queues: sí (`0` es la más alta) | No: en Anyscale un job, una vez programado, "runs until completion". | docs.ray.io/en/latest/ray-core/scheduling/, docs.anyscale.com/platform/jobs/job-queues (extracto) |
| Modal | No documenta prioridad entre trabajos | Preempta por capacidad de la plataforma, no por prioridad del usuario: "All Modal Functions are subject to preemption by default"; "Modal will gracefully terminate the Function and restart it on the same input". El checkpoint es del usuario. | modal.com/docs/guide/preemption (extracto) |
| Instancias spot | No aplica | El proveedor avisa y corta. AWS: "a warning that is issued two minutes before Amazon EC2 stops or terminates your Spot Instance". GCP: "The shutdown period for Spot VMs is best effort and up to 30 seconds". | docs.aws.amazon.com (directo), docs.cloud.google.com/compute/docs/instances/spot (extracto) |
| vLLM | Sí, por petición (`--scheduling-policy priority`) | Sí, pero a nivel de petición de inferencia y por falta de memoria de KV: el scheduler dice "Preempt the lowest-priority request". No sabe qué es un agente. | github.com/vllm-project/vllm, `vllm/v1/core/sched/scheduler.py` (directo) |
| NVIDIA Dynamo | Sí, en router y motor | No: la prioridad "does not preempt admitted work". Su planificador ThunderAgent (experimental) sí pausa sesiones de agente, pero por presión de caché KV: "pauses sessions that are waiting on tools when KV cache is under pressure"; "Running generation is allowed to finish". | docs.nvidia.com/dynamo/dev/user-guides/agents/ (extracto) |

**Sandboxes con pausa y reanudación.** Ninguno documenta prioridades ni scheduling; son el mecanismo, no la política.

| Producto | Qué guarda | Límite relevante | Fuente y quién |
|---|---|---|---|
| E2B | Disco y memoria: "all running processes, loaded variables, data" | Pausar cuesta "approximately 4 seconds per 1 GiB of RAM"; reanudar, cerca de 1 s | docs.e2b.dev/sandbox/persistence (extracto) |
| Fly Machines suspend | "CPU registers, memory contents, open file handles" | No recomendado sobre 2 GB; el snapshot se pierde si "The machine is migrated to a different host" | docs.fly.io/reference/suspend-resume (extracto) |
| Modal Sandbox snapshots | Disco, directorio o memoria (alpha) | "Snapshotting a Sandbox will currently cause it to terminate"; restaura solo "on the same exact instance type"; cierra las conexiones TCP abiertas | modal.com/docs/guide/sandbox-snapshots (extracto) |
| Firecracker | Memoria y estado del hardware emulado | "Snapshots must be resumed on an software and hardware configuration which is identical"; "Guest network connectivity is not guaranteed to be preserved after resume" | github.com/firecracker-microvm/firecracker, docs/snapshotting (extracto) |
| CRIU | Proceso o contenedor: "freeze a running container [...] and checkpoint its state to disk" | Kubernetes expone el checkpoint (beta desde 1.30) pero no documenta una API nativa de restauración | criu.org, kubernetes.io/docs/reference/node/kubelet-checkpoint-api/ (extracto) |
| Daytona | Disco al detener; pausa y reanudación solo en sandboxes de VM | Detalle del ciclo de vida sin verificar (la página se truncó) | daytona.io/docs/en/sandboxes/ (extracto parcial) |
| Kubernetes Agent Sandbox, GKE Pod snapshots | Hibernación y snapshot del pod; GKE describe moverlo a otro nodo | Sin verificar más allá del buscador | agent-sandbox.sigs.k8s.io/docs/ (buscador) |

**Papers y proyectos que aplican scheduling de sistema operativo a agentes**

| Trabajo | Qué preempta | Diferencia con nosotros | Fuente y quién |
|---|---|---|---|
| AIOS (arXiv 2403.16971, v5 de ago 2025; 6,6k estrellas) | Una generación del modelo, por round-robin: "If suspended by the scheduler mid-generation, the context manager snapshots the intermediate results" | Corta llamadas al modelo por turnos de tiempo, no agentes por prioridad; no describe mover entre máquinas. Menciona prioridad solo como scheduler derivable. | arxiv.org/html/2403.16971v5 (extracto) |
| SAP, "Autonomous Event-Driven Multi-Agent Orchestration" (arXiv 2606.20058, v2 de 28 sep 2026) | La tarea activa de un agente: "the Task Manager can [...] preempt the active task for higher-priority work", en puntos donde "deterministically checks for higher-priority tasks" | Es lo más parecido. Es investigación, evaluada con "a single orchestration worker"; no describe persistencia durable ni reanudar en otra máquina. | arxiv.org/html/2606.20058v2 (extracto) |
| Autellix (arXiv 2502.13965, feb 2025) | Llamadas al modelo dentro del motor de inferencia: "preempt and prioritize LLM calls" | Optimiza el servidor de inferencia propio, no cupos de agentes. | arxiv.org/abs/2502.13965 (extracto) |
| Agent.xpu (arXiv 2506.24045) | Inferencia en un SoC: "fine-grained preemption [...] to guarantee reactive responsiveness without starving proactive work" | Un solo dispositivo; no es un agente entre máquinas. | arxiv.org/abs/2506.24045 (extracto) |
| Crab (arXiv 2604.28138, abr 2026) | Nada: es checkpoint y restauración de sandboxes de agentes, "checkpoints are taken only at turn boundaries" | Mecanismo para spot y tolerancia a fallos; su cola de prioridad es de trabajos de checkpoint, no de agentes. | arxiv.org/html/2604.28138v1 (extracto) |
| gpueue (GitHub, PR 189 fusionado el 2 nov 2026) | Jobs de GPU: "checkpoints the lower-priority jobs [...] (CRIU + cuda-checkpoint, GPU state included)" y "restored automatically" | Jobs de GPU genéricos, proyecto chico; la prueba en GPU real figuraba como "not run yet". | github.com/kaito4681/gpueue/pull/189 (extracto) |
| ZEOS (GitHub, 32 estrellas, v0.1.0) | Jobs de LLM: "a higher-priority event preempts within one token boundary" | Proyecto inicial de un solo proceso. | github.com/metacognitionai/zeos (extracto) |

### 2. Veredicto

**"No encontramos a nadie" se sostiene si se dice completo; la versión corta ya no.**

- Con la definición entera (prioridad decide, la víctima es un agente en curso, se pausa en punto seguro sin perder trabajo, puede seguir en otra máquina, todo automático), no encontré ningún producto. El más cercano en producto es LangGraph Agent Server, que lo descarta por escrito. El más cercano en ideas es el paper de SAP, que preempta la tarea activa en checkpoints pero en un solo worker y sin durabilidad descrita.
- Tres recortes de la frase son refutables:
  - "Nadie pausa un agente en curso": falso. Lambda durable, Cloudflare Workflows, Restate y Temporal pausan desde fuera; Lambda espera al próximo checkpoint y Cloudflare termina el trabajo en curso, parecido a nuestro gate.
  - "Nadie preempta por prioridad conservando el trabajo": falso para jobs. Slurm `SUSPEND` conserva el proceso en memoria; gpueue hace checkpoint con CRIU y restaura solo.
  - "Nadie aplica preempción a agentes": falso en la literatura. AIOS y el paper de SAP lo hacen.

### 3. Respuestas de dos frases

**"Los schedulers de GPU y Slurm ya preemptan."** Preemptan procesos, no agentes: Slurm `SUSPEND` congela el job pero lo deja ocupando memoria en el mismo nodo, y `REQUEUE`, Kubernetes, Nomad o Run:ai lo matan o reinician y le dejan el checkpoint al código del usuario. Nosotros pausamos en el checkpoint que el agente ya tiene, antes de una tool; pausado ocupa un archivo y cualquier worker lo reanuda.

**"Un sandbox con snapshot ya resuelve esto."** El snapshot es el mecanismo para guardar memoria, no quien decide a quién pausar ni cuándo: E2B, Fly, Modal y Firecracker no documentan prioridades, congelan en cualquier instante (con una tool a medias y las conexiones cortadas) y atan la restauración al mismo tipo de máquina o al mismo host. Nosotros elegimos la víctima por prioridad y cortamos en un punto seguro; un snapshot puede ser la forma en que un `Runner` guarde el sandbox, y entonces se complementan.

### 4. Los tres más peligrosos para el pitch

1. **LangGraph Agent Server.** En seis semanas (16 oct a 25 nov 2026) sumó prioridad de runs, drenado cooperativo y reanudación en otra réplica. Le falta una regla para tener nuestro producto, y es justo el framework que DECISIONES.md nombra como siguiente adaptador. Además resuelve de fábrica la escena de "desplegar sin matar agentes" para quien ya usa LangGraph con Postgres.
2. **La pausa externa de las plataformas durables (AWS Lambda durable functions, Cloudflare Workflows, Restate, Temporal).** Un juez puede decir "es un bucle de 50 líneas sobre `PauseDurableExecution`", y en Lambda la pausa es cooperativa en el siguiente checkpoint. Nuestra respuesta tiene que ser la política: elegir víctima, no hacer ping-pong, leases, reasignar a otro worker.
3. **Scheduler de clúster más checkpoint de proceso (Run:ai o Kueue con CRIU; gpueue; Crab para sandboxes de agentes).** Es el sustituto que no necesita un runtime de agentes: preempta cualquier contenedor y funciona con cualquier framework. Su debilidad es el costo (segundos por GB, mismo hardware) y que corta en cualquier punto.

Mención aparte: **AIOS** no compite como producto, pero con 6,6k estrellas es la cita que un juez académico usaría contra la palabra "nadie".

## Inferencias

Todo lo de esta sección es razonamiento mío, no un dato de una fuente.

- **[inferencia]** La fila de LangGraph en DECISIONES.md §2 ("No" prioridades, "la pausa es para esperar a un humano") quedó desactualizada para LangGraph Agent Server. La de la librería open source puede seguir siendo cierta; no la revisé.
- **[inferencia]** La respuesta "Eso ya lo hace Temporal" conviene ampliarla: "Temporal ordena la cola y tiene un botón de pausa manual, en pre-release y sin políticas automáticas; nosotros decidimos a quién pausar".
- **[inferencia]** La cita "A run that already has a slot keeps it" es el mejor respaldo externo de la frase diferenciadora: el competidor más cercano describe con sus palabras lo que no hace.
- **[inferencia]** El artículo de LangChain que DECISIONES.md usa como evidencia de que un deploy cancela runs describe un problema que LangGraph ya atacó en las versiones 0.17 a 0.20. Si esa evidencia va al pitch, hay que decir que aplica a quien no está en Postgres con langgraph 1.2.15 o superior, o a quien usa otro runtime.
- **[inferencia]** Nuestro punto débil frente a los sandboxes con snapshot: pi durable guarda la conversación y las tools pendientes, no los archivos ni los procesos del sandbox. Reanudar en otra máquina exige que el directorio de trabajo viaje (volumen compartido o snapshot). Conviene tener la respuesta preparada.
- **[inferencia]** La diferencia con Slurm `SUSPEND` que más pesa es el recurso liberado: Slurm libera CPU y GPU pero no memoria ni nodo; nuestra pausa libera el worker completo. Vale si el cuello de botella es memoria, sandbox o cuota del modelo, que es lo que afirma DECISIONES.md.
- **[inferencia]** Que cuatro plataformas ya tengan pausa manual (Restate la sumó en la 1.6, a inicios de 2026; no verifiqué las fechas de las otras tres) y que pi durable tenga abierto el issue 12512 apunta a demanda real por el drenado, y a que la preempción automática es el paso siguiente obvio. La ventana de novedad es corta.

## Vacíos

- **No revisé de nuevo** Inngest, Hatchet, DBOS, Trigger.dev, LiteLLM, Mastra, Kubernetes ni Kueue. Una búsqueda de cambios recientes sobre "preempt" en Inngest, Hatchet y Trigger.dev no devolvió resultados; eso no prueba que no existan.
- **Portkey:** sin documentación propia encontrada sobre cola o prioridad. Sin verificar.
- **Letta:** solo leí la página general. Su página "Long-running executions" quedó sin leer.
- **Claude Managed Agents:** los estados de sesión y el comportamiento de `rescheduling` los vi solo por el buscador, que además mostró dos definiciones distintas. Sin verificar.
- **Claude Code, sesiones en segundo plano:** solo buscador. No confirmé si hay un límite de sesiones simultáneas.
- **Cursor:** la documentación redirige a docs.grok.com con marca "Grok Build". No verifiqué el motivo ni si existe otra página con límites de concurrencia.
- **Conductor:** asumí conductor.build (la app de Mac). No revisé Conductor de Orkes/Netflix, que es un orquestador de workflows.
- **Slurm y checkpoint:** la página de preempción no lo menciona. Si Slurm conserva algún plugin de checkpoint queda sin verificar; lo confirmado es que `SUSPEND` mantiene la memoria ocupada y que `REQUEUE` reencola.
- **Azure Spot:** no leí el aviso de desalojo. Sin verificar.
- **Ray:** no revisé Ray Train (checkpoints ante spot) ni KubeRay con Kueue.
- **AWS Lambda durable functions:** no verifiqué la fecha de lanzamiento de pausa y reanudación ni si hay prioridad entre ejecuciones en otra página.
- **Maestro (arXiv 2606.12950, ICDCS 2026):** el buscador dijo que pausa trabajo de fondo en fronteras de etapa; el resumen de arXiv no lo confirma. Sin verificar; convendría leer el PDF.
- **Paper de SAP:** WebFetch leyó los primeros 100.000 caracteres de 181.874. La parte no leída puede matizar el alcance de la preempción.
- **Lanzamientos de los últimos seis meses:** dos búsquedas amplias no encontraron ningún producto que anuncie preempción de agentes por prioridad. La cobertura de un buscador no es exhaustiva.
- **Citas "extracto":** vienen de un modelo auxiliar que resume la página. Antes de poner una en una slide hay que abrir la URL y comprobar la frase.

## Fuentes

- LangGraph Agent Server: https://docs.langchain.com/langsmith/run-priority · https://docs.langchain.com/langsmith/agent-server-changelog · https://docs.langchain.com/langsmith/double-texting
- AWS Lambda durable functions: https://docs.aws.amazon.com/lambda/latest/dg/durable-pause-resume.html
- Cloudflare: https://developers.cloudflare.com/workflows/build/workers-api/ · https://developers.cloudflare.com/workflows/reference/limits/ · https://developers.cloudflare.com/workflows/build/trigger-workflows/ · https://developers.cloudflare.com/agents/api-reference/schedule-tasks/
- Vercel Workflow: https://workflow-sdk.dev/docs/foundations/workflows-and-steps
- Restate: https://docs.restate.dev/services/flow-control · https://restate.dev/blog/a-remote-control-for-your-agents · https://docs.restate.dev/admin-api/invocation/pause-an-invocation
- Temporal: https://docs.temporal.io/encyclopedia/workflow/workflow-pause · https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning · https://temporal.io/changelog/priority-fairness-generally-available
- OpenAI Agents SDK: https://openai.github.io/openai-agents-python/running_agents/
- Claude: https://platform.claude.com/docs/en/managed-agents/sessions · https://platform.claude.com/docs/en/managed-agents/session-operations · https://code.claude.com/docs/en/agent-sdk/sessions · https://code.claude.com/docs/en/agent-view
- Cursor: https://docs.grok.com/build/agents-window/cloud-agent (destino de https://cursor.com/docs/cloud-agent)
- Conductor: https://www.conductor.build/docs/
- pi-agents: https://registry.npmjs.org/pi-agents · https://github.com/mavam/pi-agents
- Letta: https://docs.letta.com/guides/agents/overview
- AWS Bedrock AgentCore: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-sessions.html
- Google ADK: https://developers.googleblog.com/build-long-running-ai-agents-that-pause-resume-and-never-lose-context-with-adk/
- Microsoft Foundry Agent Service: https://learn.microsoft.com/en-us/azure/ai-foundry/agents/overview
- OpenRouter: https://openrouter.ai/docs/guides/features/service-tiers · Portkey: https://portkey.ai/docs/changelog/2026/april
- Slurm: https://slurm.schedmd.com/preempt.html · https://slurm.schedmd.com/gang_scheduling.html
- Run:ai: https://run-ai-docs.nvidia.com/saas/workloads-in-nvidia-run-ai/using-training/checkpointing-preemptible-workloads · https://run-ai-docs.nvidia.com/saas/platform-management/runai-scheduler/scheduling/workload-priority-control
- Nomad: https://developer.hashicorp.com/nomad/docs/concepts/scheduling/preemption
- Volcano: https://volcano.sh/en/docs/plugins/ · https://volcano.sh/en/docs/actions/
- YuniKorn: https://yunikorn.apache.org/docs/design/preemption/
- AWS Batch: https://docs.aws.amazon.com/batch/latest/userguide/preemption.html · https://aws.amazon.com/about-aws/whats-new/2026/03/aws-batch-quota-management-preemption-sagemaker
- Ray y Anyscale: https://docs.ray.io/en/latest/ray-core/scheduling/index.html · https://docs.anyscale.com/platform/jobs/job-queues
- Modal: https://modal.com/docs/guide/preemption · https://modal.com/docs/guide/sandbox-snapshots
- Spot: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/spot-instance-termination-notices.html · https://docs.cloud.google.com/compute/docs/instances/spot
- vLLM: https://raw.githubusercontent.com/vllm-project/vllm/main/vllm/v1/core/sched/scheduler.py
- NVIDIA Dynamo: https://docs.nvidia.com/dynamo/dev/user-guides/agents/priority-scheduling · https://docs.nvidia.com/dynamo/dev/user-guides/agents/thunder-agent-program-scheduler
- Sandboxes: https://docs.e2b.dev/sandbox/persistence · https://docs.fly.io/reference/suspend-resume · https://github.com/firecracker-microvm/firecracker/blob/main/docs/snapshotting/snapshot-support.md · https://criu.org/Main_Page · https://kubernetes.io/docs/reference/node/kubelet-checkpoint-api/ · https://www.daytona.io/docs/en/sandboxes/ · https://agent-sandbox.sigs.k8s.io/docs/
- Papers: https://arxiv.org/abs/2403.16971 (AIOS) · https://github.com/agiresearch/AIOS · https://arxiv.org/html/2606.20058v2 (SAP) · https://arxiv.org/abs/2502.13965 (Autellix) · https://arxiv.org/abs/2506.24045 (Agent.xpu) · https://arxiv.org/html/2604.28138v1 (Crab) · https://arxiv.org/abs/2606.12950 (Maestro)
- Proyectos: https://github.com/kaito4681/gpueue/pull/189 · https://github.com/metacognitionai/zeos
