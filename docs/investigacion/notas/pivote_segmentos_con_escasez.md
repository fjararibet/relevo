# Pivote: qué públicos tienen un recurso escaso que sus agentes se disputan

Fecha: sábado 5 dic 2026, noche. Entrega: domingo 6 dic, 13:00.

Pregunta: partiendo del público y no del producto, ¿quién tiene hoy un recurso escaso de verdad, que no se arregla comprando más, que sus agentes se disputan? ¿Cuántos son, cómo se llega a ellos y piden prioridades, pausa o colas?

Esta nota construye sobre [demanda_dolores_agentes.md](demanda_dolores_agentes.md) ("nota de demanda") y [pivote_direcciones.md](pivote_direcciones.md) ("nota de direcciones"). No repite sus citas: las refiere por sección.

Cómo leí cada dato:

- **API**: respuesta directa de la API de GitHub o de npm, consultada hoy. Los textos de issues, README y changelogs los leí crudos.
- **directo**: leí el texto completo de la página.
- **extracto**: el lector automático me devolvió citas de la página. Mirarlas a ojo antes de ponerlas en una slide.
- **buscador**: solo vi el resumen del buscador. Es indicio y va marcado **sin verificar**.

Las reacciones de un issue cuentan todos los emojis. "Testimonio" es un usuario contando lo que le pasa; "proveedor" es quien vende algo relacionado.

## Conclusión

1. **Ningún segmento muestra demanda fuerte de preempción entre agentes.** Donde la gente escribe "priority" y "preempt" con esas palabras es en los servidores de inferencia local, a nivel de petición y no de agente, en issues de 0 a 5 reacciones. Donde hay cientos de reacciones es en la cuota de los planes de suscripción, y ahí piden otra cosa: más cuota, reanudar solo al reponerse y cambiar de cuenta.

2. **La duda del equipo se confirma en el segmento más grande.** Quien lanza abanicos sobre un plan y se queda corto compra más cuentas. La petición de cuota más apoyada en el orquestador más grande (orca, 158.266 estrellas) empieza así: "I have several managed subscription accounts registered on one Orca host (2 Claude Max, 4 Codex)". No pide prioridad: pide que el cambio de cuenta sea automático.

3. **"Pausar el abanico cuando se acaba la cuota" ya no es un hueco.** Claude Code lo entregó el 14 sep 2026 (v2.1.271: los workflows pausan en el límite y continúan al reponerse, "instead of dropping the affected agents"). gastown trae un "Scheduler" con tope de concurrencia para no agotar el límite. oh-my-claudecode publicó el 26 nov 2026 un guardia que retiene las llamadas de todas las sesiones al 97 % de la ventana, con excepción para una sesión interactiva. Esto corrige a la nota de demanda, que decía "nadie encontrado que pause un abanico entero". Lo que sigue fallando es la reanudación (nota de demanda, issue 103207).

4. **El único segmento donde el cupo es hardware que no se compra el lunes es la inferencia local**, y es el único que usa el vocabulario del producto. Un usuario midió su chat cayendo de 98,6 a 33,7 tokens por segundo con 7 flujos de fondo y escribió: "More parallel slots cannot fix this". Ollama no tiene prioridad. llama.cpp cerró dos peticiones como "not planned". vLLM sí la tiene. La evidencia es consistente y reciente, pero poco profunda: unos ocho testimonios y peticiones en ocho meses, ninguno con más de 5 reacciones.

5. **Recomendación: coincido con la nota de direcciones en la base (1 + 10: operación de Pi Durable, deploy primero) y discrepo en la tercera escena.** No presentaría la cuota como "lo siguiente": es donde los incumbentes avanzan más rápido y donde el usuario compra más. Pondría en su lugar la inferencia local como el público de la escena de preempción: "una GPU, varios agentes; el cupo es el slot del servidor". Responde la duda del equipo con un caso donde comprar más no es la salida, encaja con el eje "inferencia local" del track y casi no cambia el producto.

6. **Segmento nuevo que no estaba en la lista: la máquina del propio dev.** Con 5 a 16 agentes de código en un portátil, lo que se agota es CPU, RAM, simuladores y candados de build. Hay testimonios vívidos ("load average to ~726 with swap full") y varios usuarios construyendo su propio semáforo, pero casi sin reacciones, y el producto actual no gobierna esas sesiones.

## Hallazgos con fuente

### Segmento 1. Abanicos de agentes sobre un plan de suscripción o una cuota compartida

**Quién.** Un dev o un equipo chico que corre de 5 a decenas de sesiones de Claude Code, Codex u otro agente de código en paralelo, con uno de los orquestadores de abajo, sobre uno o varios planes de suscripción.

**Recurso escaso y por qué no se compra más.** La ventana de uso del plan (5 horas y semanal). Sí se compra más, y eso es lo que pasa: varias cuentas por persona.

**Tamaño.**

- Estrellas (API, 5 dic 2026): anomalyco/opencode 231.251; anthropics/claude-code 158.236; openai/codex 137.423.
- Orquestadores de agentes en paralelo (API): stablyai/orca 158.266 (creado el 17 mar 2026); ruvnet/ruflo 82.911; code-yeongyu/oh-my-openagent 71.331; Yeachan-Heo/oh-my-claudecode 41.217; manaflow-ai/cmux 29.085; BloopAI/vibe-kanban 28.916; getpaseo/paseo 27.195; winfunc/opcode 22.486; gastownhall/gastown 19.006; ParadevAI/Paradev 17.186; siteboon/claudecodeui 14.921; smtg-ai/claude-squad 8.930; generalaction/emdash 6.346.
- orca suma 196,5 M de descargas en los archivos de sus últimos 100 releases (API). La cifra está inflada por las actualizaciones automáticas y no es base de usuarios.
- Financiamiento: Conductor, en la nota de direcciones §4. No encontré financiamiento de orca (el buscador devolvió empresas homónimas): sin verificar.
- Que 39 % de los devs profesionales usaba Claude Code en el trabajo entre mayo y julio de 2026 (JetBrains): sin verificar, el blog devolvió 403. Que Claude Code tiene 6,8 M de usuarios semanales: estimación de un tercero, sin verificar.
- Claude Code limita a 20 los subagentes simultáneos por defecto desde la v2.1.217 (21 jul 2026): "so one message can't fan out unbounded background agents". La v2.1.269 (11 sep 2026) agregó `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS` (1–256) "for inference-bound fan-outs" (API, CHANGELOG.md de anthropics/claude-code; fechas del registro de npm).

**Evidencia de demanda (testimonios, API).**

| Fecha | Reacciones | Cita o título | Fuente |
|---|---:|---|---|
| 3 ene 2026 | 728 (1.505 comentarios) | "Instantly hitting usage limits with Max subscription" | https://github.com/anthropics/claude-code/issues/16157 |
| 18 jun 2026 | 557 | "rate-limit cost per token jumped ~10-20x ... draining the 5h budget in 2-3 prompts" | https://github.com/openai/codex/issues/28879 |
| 24 mar 2026 | 545 | "Claude Max plan session limits exhausted abnormally fast" | https://github.com/anthropics/claude-code/issues/38335 |
| 25 sep 2026 | 221 | "Headless `claude -p` ... uses ~1.8× more of the 5-hour window per token than interactive `cli`, same workload" | https://github.com/anthropics/claude-code/issues/97074 |
| 4 may 2026 | 96 | "Feature Request: Auto-resume CLI session when usage limit resets" | https://github.com/openai/codex/issues/21073 |
| 13 sep 2026 | 16 (28 comentarios) | "Long-running agent work still stops dead when the active account hits its 5-hour or weekly window, even though the other accounts have plenty of quota left"; "on a fleet of parallel agents that happens several times a day"; "Reacting only to a hard 429 is too late and loses work." | https://github.com/stablyai/orca/issues/20512 |
| 22 nov 2026 | 10 | "Per-bot Claude account binding" | https://github.com/stablyai/orca/issues/46994 |
| 6 ene 2026 | 7 | Cambio de instancia consciente del límite: los rigs "go idle during throttling, requiring manual intervention" | https://github.com/gastownhall/gastown/issues/232 |
| 29 ene 2026 | 3 | "For folks on Claude Pro or Max plans, when we hit our usage limit for a given period, everything comes to a halt." | https://github.com/gastownhall/gastown/issues/1066 |
| 4 sep 2026 | 4 | El auto-continue se ofrece en una sola sesión; las otras sesiones concurrentes "stay parked until manually retried" | https://github.com/anthropics/claude-code/issues/92004 |

Lo que no encontré: ninguna petición con reacciones que diga "que lo de fondo se aparte cuando yo escribo". En `anthropics/claude-code`, una búsqueda de títulos con "reserve" o "headroom" más cuota, interactivo y fondo dio 0 resultados. En orca hay 124 issues con "priority", "queue" o "pause" en el título; los seis con más reacciones (3 como máximo) tratan de mensajes de seguimiento y de la interfaz, no de cuota.

**Quién ya lo resuelve.**

- **Claude Code** (CHANGELOG.md, API): v2.1.229, 12 ago 2026, "stagger same-prefix sibling agents so subsequent agents read the cached prompt prefix instead of re-paying it"; v2.1.271, 14 sep 2026, "Improved dynamic workflows to pause when you hit your usage limit and continue automatically when it resets, instead of dropping the affected agents"; v2.1.318, 3 nov 2026, "Fixed workflows re-running finished agents when resumed after a usage limit"; v2.1.323, 12 nov 2026, lo mismo en la app de escritorio.
- **gastown** (README y docs/design/scheduler.md, API): "Config-driven capacity governor for polecat dispatch. Prevents API rate limit exhaustion by batching dispatch under configurable concurrency limits"; `gt scheduler pause` y `resume`. Motivo: "slinging N beads spawns N polecats simultaneously, exhausting API rate limits, memory, and CPU". Es un tope de concurrencia sin prioridades.
- **oh-my-claudecode** (README y tools/five-hour-guard/README.md, API): `omc wait`, "Auto-resume Claude Code sessions when rate limits reset". Desde el 26 nov 2026, "Five-hour limit guard", "for people who run many Claude Code sessions at once on one Claude subscription": al 97 % de la ventana "every tool call of every session that loads the hook waits until the window resets"; "Nothing is denied ... the waiting tool calls continue exactly where they stopped". Tiene `exclude`: "session id prefixes whose tool calls are never held. Use it for a session that has to stay able to answer during a pause". Es lo más cercano que encontré a "el fondo cede, lo interactivo sigue", y es un hook de Python de una semana de vida, sin reacciones que lo pidan.
- **orca**: muestra el uso y cuándo se repone, y permite cambiar de cuenta a mano ("Usage & Accounts", README).
- Los README de orca, vibe-kanban, cmux, paseo, claude-squad, Paradev y emdash no mencionan prioridad ni preempción (búsqueda de texto sobre los README crudos; no revisé su documentación completa).

**Encaje de pausar y reanudar.** Alto en el mecanismo y ya ocupado. La pausa en el límite existe. Lo que falta es ordenar quién sigue cuando queda poca cuota.

**Cuánto cambiar.** Mucho. El adaptador gobierna conversaciones de Pi Durable; estas sesiones son de Claude Code y Codex. Haría falta otro adaptador (hooks `PreToolUse`), leer las ventanas de uso y un modelo real.

**Canal.** Los repos de los orquestadores (issues y plugins), el directorio de plugins de Claude Code, Hacker News.

### Segmento 2. Inferencia local o autohospedada con pocas GPU

**Quién.** Una persona con un Mac o una caja con una GPU que sirve modelos a su chat y a sus agentes; un laboratorio, universidad o equipo con un servidor compartido; empresas con despliegues propios por regulación.

**Recurso escaso y por qué no se compra más.** Los slots de decodificación y la memoria de una GPU o de un equipo de memoria unificada. Es hardware físico: no se amplía con tarjeta ni el mismo día, y quien eligió lo local por privacidad o costo no puede mandar el excedente a la nube.

**Tamaño.**

- Ollama (proveedor, vía TechCrunch, 9 jul 2026, extracto): "used by over 8.9 million developers every month, sitting in 85% of the Fortune 500"; Serie B de USD 65 M liderada por Theory Ventures, USD 88 M en total. https://techcrunch.com/2026/07/09/popular-open-source-ai-developer-tool-ollama-raises-65m-grows-to-nearly-9m-users/
- Estrellas (API): ollama 189.271; llama.cpp 137.638; vLLM 98.275; LocalAI 50.715; exo 48.708; jan 46.464; llama-swap 6.397; gpustack 6.173.
- Dentro del ecosistema Pi: el issue "Official local LLM provider extension" tuvo 47 reacciones y 30 comentarios y se cerró como completado el 21 jul 2026: "It makes hooking Pi to llama.cpp/ollama/LM Studio/vLLM much more seamless" (API, https://github.com/earendil-works/pi/issues/3357). Es de los issues con más reacciones que vi en ese repo.
- Qué fracción de esos usuarios comparte un servidor entre varios agentes: sin dato.

**Evidencia de demanda.**

| Fecha | Tipo | Cita | Fuente |
|---|---|---|---|
| 29 nov 2026 | Testimonio con medición, 0 reacciones | "I run one Ollama server for two kinds of callers: me, chatting in a web UI, and agents and batch jobs that send many requests in the background." Su chat: 98,6 tok/s en vacío, 48,7 con 3 flujos de fondo, 33,7 con 7. "More parallel slots cannot fix this: the background requests are not wrong to run, my request just needs to go first." Lo resolvió en su fork: "Batch requests resume where they were; nothing is dropped"; "I run it in production". | https://github.com/ollama/ollama/issues/20006 |
| 5 oct 2026 | Testimonio, foro de NVIDIA, DGX Spark (extracto) | "I want interactive tasks to immediately preempt or take priority over background batch processing." Quien respondió armó una cola en Redis con un carril reservado y reportó que el primer token pasó de unos 10,9 s a 0,35 s, y que las prioridades por clave de LiteLLM no reordenaban bajo carga. | https://forums.developer.nvidia.com/t/prioritizing-compute-on-the-gb10/385139 |
| 10 may 2026 | Petición, 1 reacción, cerrada "not planned" | "llama.cpp currently processes requests in strict FIFO order with no mechanism to preempt or reorder in-flight requests." "For production inference serving with mixed workloads (e.g., real-time chat + batch processing), FIFO scheduling is a liability." | https://github.com/ggml-org/llama.cpp/issues/22916 |
| 30 abr 2026 | Petición, 1 reacción, 4 comentarios, cerrada por inactividad el 7 ago | "if we interrupt a lower-priority Model mid-request, we keep the connection open and resume the request once higher-priority requests are completed" | https://github.com/ggml-org/llama.cpp/issues/22560 |
| 16 abr 2026 | Petición, 2 reacciones, 27 comentarios, abierta | En vLLM, con la cola de ejecución llena, "even high-priority requests cannot preempt requests in the running queue". Dos PR abiertos la implementan (40087 y 54530): "low-priority requests could hold slots indefinitely while higher-priority ones starved". | https://github.com/vllm-project/vllm/issues/40004 |
| 9 nov 2026 | Proveedor (colaborador de GPUStack), 0 reacciones | "Enterprise workloads often share the same model deployment across interactive applications, critical business services, and background jobs." "Prioritize interactive requests over background processing." | https://github.com/gpustack/gpustack/issues/6739 |
| 30 mar 2026 | Mantenedor de llama-swap, 4 reacciones, cerrada como hecha | Estrategias de cola para reducir el cambio de modelos, con espera máxima "to prevent starvation". | https://github.com/mostlygeek/llama-swap/issues/612 |
| 20 oct 2026 | Proveedor (Red Hat, extracto) | "When a batch job floods that queue during a traffic spike, the chatbot's requests wait behind it." Menciona agentes: "An agentic workflow sits idle for minutes, then fires 5 concurrent chains." Cliente sin nombre: una plataforma del sector público con meta de 80 % de uso de GPU. | https://www.redhat.com/en/blog/shared-gpus-without-shared-latency-priority-aware-serving-in-red-hat-ai |

A nivel de agente y no de petición solo hay lo que ya trae la nota de demanda, A1: el issue 18484 de OpenHands (94.959 estrellas, 0 reacciones), que dice que se nota más con inferencia local, y el 11350 de pi.

Universidades (Yale, Duke, Arizona State, Brown) documentan servidores vLLM y Ollama compartidos, repartidos con Slurm: solo buscador, sin verificar. No encontré ninguna que pida prioridad entre agentes.

**Quién ya lo resuelve.** vLLM, con `--scheduling-policy priority`, a nivel de petición y con los límites de arriba. Red Hat AI (llm-d) con control de flujo por prioridad y equidad entre inquilinos. Ollama y llama.cpp no tienen prioridad: en Ollama el issue está abierto y sin respuesta, y en llama.cpp están cerrados sin atender. En el rastreador de LM Studio no encontré ninguna petición de prioridad; la más cercana pide una cola de mensajes del chat (6 reacciones, https://github.com/lmstudio-ai/lmstudio-bug-tracker/issues/980).

**Encaje de pausar y reanudar.** Es el mejor de los nueve en vocabulario: aquí la gente escribe "preempt", "resume where they were" y "nothing is dropped". Pero lo pide dentro del servidor, pausando la decodificación a mitad de una respuesta. El scheduler del equipo cede entre pasos, así que lo urgente espera a que termine la llamada en curso del agente de fondo, que en hardware local puede durar decenas de segundos.

**Cuánto cambiar.** Poco a medio. Apuntar el adaptador a un modelo local real y fijar los cupos al número de slots del servidor (`OLLAMA_NUM_PARALLEL`, `--parallel` en llama.cpp). El resto (cola, prioridad, cesión, panel) sirve tal cual.

**Canal.** Los issues citados de Ollama, llama.cpp y GPUStack; r/LocalLLaMA (no indexado por mis herramientas); el foro de NVIDIA; el catálogo de paquetes de pi.

### Segmento 3. Equipos que despliegan seguido con agentes largos corriendo

Ya cubierto: nota de demanda, A2 (6 operadores, 2 reconocimientos de proveedor), y nota de direcciones, §1 (LangGraph lo entregó entre octubre y noviembre de 2026; en Pi Durable está abierto el issue 12512).

Un dato nuevo, otro framework con el mismo hueco:

- Mastra (30.026 estrellas), issue 31496, 25 nov 2026, de un colaborador, 0 reacciones: `mastra.shutdown({ drainTimeout })` "drains whole runs", así que un pod puede esperar a todos, "which can take tens of minutes for long agent runs and exceeds any reasonable `terminationGracePeriodSeconds`", o abortar el paso en curso, y entonces otra réplica "reruns that tool call from the start, and that tool call may have side effects". Pide entregar los runs "at the next step boundary on shutdown" (API, https://github.com/mastra-ai/mastra/issues/31496).

**Recurso escaso.** Ninguno en sentido estricto: la escasez es la ventana de gracia del orquestador (15 a 30 s) frente a pasos de minutos. No se arregla comprando.

**Tamaño.** Sin cifra directa. Indirecta: 7 testimonios independientes en 5 meses y dos frameworks grandes (LangGraph, Mastra) que lo construyeron o lo tienen pedido.

**Cuánto cambiar.** Poco (nota de direcciones: aceptar límite 0 y un botón).

**Canal.** Issue 12512 de pi, issue 1091 de FastAgent, foro de LangChain.

### Segmento 4. Empresas en niveles bajos de cuota de API que mezclan lote e interactivo

**Quién.** Equipos con una clave de API compartida entre un producto interactivo y trabajos de fondo.

**Recurso escaso y por qué no se compra más.** Con los niveles vigentes de Anthropic (directo, https://platform.claude.com/docs/en/api/rate-limits) el límite por minuto del nivel inicial ya es alto: en "Start", 4.000 peticiones y 500.000 tokens de entrada por minuto para Claude Fable 5.2, y 2.000.000 para Opus 5.5 y Sonnet 5.5. Lo que frena es otra cosa:

- El tope de gasto mensual: USD 500 en Start, USD 1.000 en Build. "Once you reach your tier's spend cap, API usage pauses until 00:00 UTC on the first day of the next month, unless you request a higher limit sooner."
- Los límites de rampa: "After a sharp increase in usage, requests can return a 429 error even while you're under your ITPM and OTPM rate limits." La recomendación del proveedor: "Start scheduled or bulk jobs at a low rate and spread requests evenly, rather than sending everything at once."
- El nivel "Evaluation" para organizaciones nuevas, "with limits below the standard limits".

Subir de nivel es un trámite ("Request tier increase"), no una imposibilidad. La escasez es temporal y administrativa.

**Evidencia de demanda.** La telemetría de Datadog y la documentación de LangSmith ya están en la nota de demanda (A4 y A1). Nuevo, en el gateway más usado:

- LiteLLM 50054, 4 nov 2026, 0 reacciones, con reproducción: una petición de prioridad 0 de un segundo inquilino "waited **86.7s**, behind all 40 of the first tenant's `priority: 255` requests, versus **2.2s** when sent alone"; "So `priority` has no effect when the backend is the bottleneck." Lista tres peticiones anteriores de reparto justo "all closed by the stale bot rather than declined" (API, https://github.com/BerriAI/litellm/issues/50054).
- LiteLLM 13405, 8 ago 2025, 3 reacciones, cerrada como hecha: "multiple teams are served through the same proxy instance"; quieren que las claves de producción tengan preferencia sobre las de prueba "especially during high-load or rate-limited scenarios" (API, https://github.com/BerriAI/litellm/issues/13405).

**Tamaño.** LiteLLM: 64.556 estrellas y 29,3 M de descargas semanales en PyPI (nota de direcciones, §2).

**Quién ya lo resuelve.** Gateways y niveles de servicio de los proveedores (nota de direcciones, §2). El hueco medido está dentro del gateway.

**Encaje.** Medio. Un 429 por minuto se arregla con una cola de peticiones. La pausa de agente solo gana cuando la cuota tarda en volver: el tope mensual sí es ese caso ("pauses until ... the first day of the next month").

**Cuánto cambiar.** Medio: contar tokens, leer `retry-after` y el código `enforced_spend_limit_reached`, pausar admisiones con hora de fin.

**Canal.** Issues y Discord de LiteLLM; quienes instalan gateways.

### Segmento 5. Recursos escasos que no son cómputo

**Evidencia por recurso.**

- **Navegadores en la nube.** Browserbase (proveedor, extracto, https://docs.browserbase.com/guides/concurrency-rate-limits): 3, 25, 100 y 250+ navegadores simultáneos según el plan; "Browserbase assigns concurrency at the organization level"; al pasarse, "any subsequent request to create a new session will return an HTTP `429 Too Many Requests` error". No hay cola ni prioridad. Se compra más subiendo de plan.
- **Sandboxes.** E2B: 20 simultáneos en Hobby y 100 en Pro, ampliables de a 500 por USD 500 al mes (buscador, sin verificar). No encontré ningún testimonio de usuario bloqueado; coincide con la nota de demanda, C5.
- **Licencias.** Coder (proveedor, extracto, https://coder.com/docs/ai-coder/agents/licensing-usage): "Community and Premium licenses support up to five concurrently active agents deployment-wide"; "Agents queue when more than five agents are active at a time." La página no describe prioridad. Se compra más con la licencia superior.
- **Simuladores y dispositivos físicos.** Aquí sí hay cosas que no se compran. shepherd 2751, 4 oct 2026, 0 reacciones: las sesiones "compete for resources that no single agent session can see"; "a paired iPhone takes one install/debug session at a time"; pide "leases with a concurrency cap and queue across agent sessions" (API, https://github.com/erwins-enkel/shepherd/issues/2751). RocketSim 1008, 12 may 2026, del dueño, 1 reacción: "Today, agents can collide on the same Simulator" (API, https://github.com/AvdLee/RocketSimApp/issues/1008). t3code 17470, 9 oct 2026, 11 comentarios: los reclamos de dispositivo de un hilo "are never released" y dejan simuladores "in use" (API, https://github.com/pingdotgg/t3code/issues/17470).
- **Sesiones en la nube del proveedor.** Claude Code v2.1.302 (16 oct 2026) agregó un aviso para cuando una rutina no arranca por "your organization reaching its limit on concurrent cloud sessions" (CHANGELOG.md). cmux 56154, 25 nov 2026: "our team gets rate limited (machine cap, usage limits)" (API, título).
- **Cuentas con sesión única.** No busqué a fondo. Indicio: openclaw 195517, "a shared OAuth account's token rotation fails other in-flight runs with 401" (API, título, 1 reacción).

**Tamaño.** Sin cifra. Los issues son de 0 o 1 reacción.

**Quién ya lo resuelve.** Cada herramienta, a mano, con arriendos y semáforos propios.

**Encaje.** Bueno en concepto: un agente que no tiene el dispositivo espera en estado durable sin ocupar cupo. Pero preemptar a quien tiene el simulador a mitad de una prueba no es un punto seguro obvio.

**Cuánto cambiar.** Medio: cupos con nombre por tipo de recurso en vez de un solo contador.

**Canal.** Disperso. Comunidades de desarrollo móvil y de automatización de navegador.

### Segmento 6. Evals y CI contra tráfico de producción o agentes interactivos

No encontré evidencia de demanda. Búsqueda de GitHub: en `UKGovernmentBEIS/inspect_ai` hay 23 resultados con "rate limit", "priority" o "quota" en el título y todos tratan de reintentos y de respetar el límite, ninguno de prioridad frente a producción. En `promptfoo/promptfoo`, 1 issue de 2024. Hacker News en 2026 (búsqueda de Algolia): 0 historias para "evals rate limit production traffic".

El proveedor ya da la salida: límites por workspace para "cap the workspace's share and protect other production workloads" (nota de demanda, A4) y la API de lotes, que tiene límites propios (página de límites de Anthropic, directo).

**Cuánto cambiar.** Medio. **Canal.** Ninguno identificable. Sirve como ejemplo de trabajo de fondo, no como público.

### Segmento 7. Plataformas internas con varios equipos que comparten capacidad

**Quién.** El equipo de plataforma de una empresa que sirve modelos o agentes a varios equipos.

**Recurso escaso.** El presupuesto o la capacidad contratada, repartida entre equipos. Se puede comprar más, pero no lo decide quien sufre la espera.

**Evidencia.**

- Anthropic (proveedor) agregó en Claude Code v2.1.319, 6 nov 2026, `admin.pooled_conflict_rule` y `admin.pooled_priority_order` "to set which pooled group budget pays first for a developer in several groups" (CHANGELOG.md, API). Es reparto de presupuesto entre grupos.
- LiteLLM 13405 y 50054 (segmento 4): piden prioridad por clave y turnos justos entre inquilinos.
- Red Hat y GPUStack (segmento 2): prioridad y equidad entre inquilinos sobre GPU propias.
- Coder (segmento 5): cola al llegar a 5 agentes.

**Tamaño.** Sin cifra propia. La nota de demanda da el contexto: solo 2,2 % de los equipos corre 51 agentes o más (Temporal, n=554).

**Quién ya lo resuelve.** Gateways, las consolas de los proveedores, llm-d. Todo a nivel de petición o de presupuesto.

**Encaje.** Bajo hoy: pide multiinquilino, autenticación y reparto justo, que no existen.

**Cuánto cambiar.** Mucho. **Canal.** Venta a equipos de plataforma: lenta y fuera del alcance de una hackathon.

### Segmento 8. Usuarios del ecosistema Pi

**Quién.** Quienes hospedan Pi Durable en sus propios procesos.

**Tamaño (complementa la nota de direcciones, §10).**

- 1.540 archivos `package.json` públicos en GitHub nombran `@earendil-works/pi-durable` (búsqueda de código, API, 5 dic 2026). Incluye forks y ejemplos: es cota superior de proyectos públicos, no de equipos.
- Descargas semanales de adaptadores de terceros (API de búsqueda de npm): `@gscode1/pi-durable-postgres` 2.378; `central-pi-durable` 240; `@netzlabor/pi-durable-postgres` 144; `@flydotio/pi-durable-sprites` 231; `pi-pocket` 2.923. El paquete oficial `@earendil-works/pi-env`, 87.376.

**Qué piden (API).** 228 issues mencionan "durable"; el más votado es borrar una conversación (9 reacciones, 11 comentarios, https://github.com/earendil-works/pi/issues/11026). El resto tiene de 0 a 2. Los que tocan al scheduler:

- 12026, 11 nov 2026, del mantenedor: el trabajo suspendible ya está en el núcleo (señales, herramientas que se estacionan, `wake`). Queda fuera, por decisión, el punto que un scheduler de cuota necesita: "`beforeRequest` sleeping (gating a model request): deferred by decision." https://github.com/earendil-works/pi/issues/12026
- 11055, 16 oct 2026, 1 reacción: `beforeRequest` no puede frenar una petición; lo quieren para "a spend budget, a policy or account check, or a kill switch". Hoy abortan la conversación como parche. https://github.com/earendil-works/pi/issues/11055
- 12306 y 12512: en la nota de direcciones.

**Recurso escaso.** El de cada anfitrión: cuota, ventana de despliegue o GPU local.

**Quién ya lo resuelve.** Nadie dentro de Pi. El riesgo es el propio mantenedor: aterrizó el trabajo suspendible en un mes.

**Cuánto cambiar.** Poco. **Canal.** Issues de pi y https://pi.dev/packages.

### Segmento 9. América Latina y mercados con menos presupuesto

No encontré evidencia de que la restricción sea distinta en la región.

- El precio no baja: "Un token cuesta igual en México que en Silicon Valley" (columna de opinión de León Palafox, El Financiero, 9 jun 2026, extracto, https://www.elfinanciero.com.mx/opinion/leon-palafox1/2026/06/09/el-costo-del-codigo-con-ia-no-es-el-mismo-en-todos-lados/). El mismo texto dice que el argumento económico favorece a los agentes de pesos abiertos como Kimi o DeepSeek. Es opinión, sin datos de uso.
- Anthropic Economic Index, 15 sep 2025 (extracto, https://www.anthropic.com/research/economic-index-geography): "software development remains the most common use in every single country we track"; Brasil es tercero en participación del uso global. Las cifras por país de 2026 que circulan en LinkedIn: sin verificar.
- Planes baratos con cuota chica existen en todo el mundo, no solo en la región: GLM Coding Plan desde unos USD 18 al mes con ventana de 5 horas y tope semanal, Kimi desde USD 19 (buscador, sin verificar). Indicio de uso: en orca hay peticiones para mostrar la cuota de Z.ai GLM, Kimi y Antigravity (issues 18506, 40987 y 51771, esta última con 10 reacciones; API).
- No encontré encuesta, issue ni publicación sobre inferencia local por costo en América Latina.

**Cuánto cambiar.** No aplica. **Canal.** Comunidades locales; sin evidencia de un canal propio.

### Segmento adicional. La máquina del dev que corre varios agentes de código

**Quién.** Un dev con un portátil y entre 5 y 16 sesiones de agentes que compilan y prueban en local.

**Recurso escaso y por qué no se compra más.** CPU, RAM, simuladores y candados de build de una sola máquina. Un portátil no se amplía. La salida comprable es mover los agentes a máquinas en la nube.

**Evidencia.**

- claude-code 101193, 11 oct 2026, 0 reacciones, 7 comentarios: "11 agents plus a 5-agent workflow drove the load average to ~726 with swap full"; "seven parallel agents each running a pre-push verify queued on one shared cargo lock and turned a 17-minute gate into over two hours of wall clock"; "we wrote a machine-wide semaphore script (2 heavy slots)". Pide "A machine-wide scheduler across sessions" (API, https://github.com/anthropics/claude-code/issues/101193).
- Relacionados, abiertos: 91081, "Resource governance for agent-spawned process trees" (19 comentarios, 0 reacciones); 99267, el límite del Workflow "counts agents, not the weight of their local commands"; 88524, "Memory scales linearly with open sessions on macOS ... thrashing 16 GB machines" (API, títulos).
- rimusz/agent-task-runner 147, 1 dic 2026: cupos por tipo de tarea para que un host "runs only what it can without killing itself" (API).
- gastown justifica su scheduler también por "memory, and CPU" (segmento 1).
- Tracción de la salida comprable: "Launch HN: machine0 (YC S26) – Persistent CPU and GPU VMs from the CLI", 83 puntos, 18 ago 2026 (API de Algolia, id 49348136; no leí el hilo).

**Encaje.** Conceptualmente alto: es un cupo de hardware con trabajo interactivo y de fondo. En la práctica, bajo: hay que gobernar comandos pesados de sesiones de Claude Code y Codex, no pasos de Pi Durable.

**Cuánto cambiar.** Mucho. **Canal.** Los mismos orquestadores del segmento 1.

## Inferencias (marcadas como tales)

Todo lo de esta sección es deducción mía.

### Ranking

| Segmento | Demanda demostrada | Encaje con lo construido | Cambio | ¿Se arregla comprando más? |
|---|---|---|---|---|
| 1. Abanicos sobre suscripción | Fuerte para "se acaba la cuota" (cientos de reacciones); nula para "prioridad" | Bajo | Mucho | Sí: más cuentas |
| 3. Deploys con agentes largos | Media | Alto | Poco | No |
| 2. Inferencia local | Débil a media, y es la única con el vocabulario del producto | Medio a alto | Poco a medio | No |
| 8. Ecosistema Pi | Débil en volumen, precisa | Máximo | Poco | Depende del anfitrión |
| 4. Clave de API compartida | Media para el 429; débil para la mezcla lote e interactivo | Medio | Medio | Sí, con trámite |
| 7. Plataformas internas | Media, a nivel de gateway | Bajo | Mucho | Sí, pero decide otro |
| Máquina del dev | Débil (vívida, sin reacciones) | Bajo | Mucho | Sí: nube |
| 5. Recursos no cómputo | Débil | Medio | Medio | Casi siempre sí; dispositivos no |
| 6. Evals contra producción | No encontrada | Medio | Medio | Sí |
| 9. América Latina | No encontrada | No aplica | No aplica | No aplica |

Por demanda demostrada: 1, 3, 4, 7, 2, máquina del dev, 8, 5, 6, 9.
Por encaje: 8, 3, 2, 4, 5, 1, 7, máquina del dev.

### Lo que el ranking dice

- **La demanda y el encaje van en sentidos opuestos.** El segmento con más demanda (1) es donde menos sirve lo construido y donde el usuario sí compra más. Los de mejor encaje (8, 3, 2) tienen demanda media o débil. No hay un segmento que gane en las dos columnas.
- **El orquestador personal no es un buen pivote, aunque tenga la mayor demanda.** Tres razones: el proveedor absorbe cada función en semanas (cuatro cambios de Claude Code sobre abanicos y límite de uso entre agosto y noviembre); los usuarios pesados aíslan lo interactivo comprando otra cuenta (la petición de "Per-bot Claude account binding" es eso); y competir ahí es competir con repos de 30.000 a 160.000 estrellas.
- **La preempción entre agentes equivale, en la práctica, a una cola de peticiones con prioridad.** Si cada paso es una llamada al modelo y el agente cede entre pasos, el efecto es el mismo que ordenar las peticiones en el servidor. Por eso donde el servidor ya ordena (vLLM, llm-d), el scheduler aporta poco, y donde no ordena (Ollama, llama.cpp, LM Studio) aporta lo que falta sin tocar el servidor. Esa es la cuña del segmento 2.
- **Lo que el scheduler agrega sobre una cola de peticiones** es lo que la petición no sabe: qué agente lleva trabajo guardado, cuál reanudar primero, cuántos agentes admitir para no vaciar la caché de contexto de cada slot, y qué hacer en un reinicio. En local eso importa más, porque cada slot guarda su caché en memoria de GPU.
- **Pi Durable puede hablar con un servidor local.** Lo deduzco del cierre como completado del issue 3357 y de que exista un proveedor de llama.cpp integrado (issue 9528). No verifiqué que el paquete durable use esos proveedores sin cambios.
- **Tamaño del público de Pi que hospeda por su cuenta: cientos, quizá pocos miles.** Lo deduzco de las descargas de los adaptadores de Postgres de terceros (2.378, 240 y 144 por semana, con CI incluido). Es un nicho real y chico.

### ¿Coincido con pivote_direcciones.md?

**Coincido en lo principal.** No conviene cambiar de producto esta noche. El comprador más alcanzable es quien hospeda Pi Durable, y la escena de deploy debe ir primero: es el único dolor de evidencia media que no se arregla comprando y que el equipo tiene a dos líneas. El dato de Mastra lo refuerza.

**Discrepo en tres puntos.**

1. **La cuota no debería ser la tercera escena ni "lo siguiente".** La nota de direcciones la puntúa con 5 en demanda y dice que no encontró "ningún producto abierto que estacione al agente al agotarse la cuota". Hoy existen tres (Claude Code v2.1.271, el guardia de oh-my-claudecode, el scheduler de gastown). Un juez que use Claude Code lo sabe. Si se menciona, que sea acotado a Pi Durable, donde `beforeRequest` no puede frenar una petición (issue 11055) y el mantenedor lo aplazó.
2. **A la escena de preempción le falta un público, y la inferencia local se lo da.** La historia "guardia contra flota nocturna" sigue sin testimonio (nota de demanda, Vacíos). La de "una GPU, mi chat y mis agentes" tiene uno con medición, uno en el foro de NVIDIA y peticiones en cuatro proyectos. Responde la duda del equipo de frente: ahí el cupo es hardware y no se compra el lunes.
3. **"Tu abanico no pierde el trabajo cuando se acaba la cuota"**, que la nota de demanda propone como encuadre de mayor demanda, ya es función del incumbente. Sirve como contexto del dolor, no como promesa propia.

### Qué elegiría

**Pi Durable como comprador, deploy como primera escena, e inferencia local como el público de la preempción.** En una frase: "La capa de operación de Pi Durable: despliega sin matar agentes, y cuando tus agentes comparten una sola GPU, lo interactivo pasa primero y lo de fondo sigue después".

Por qué:

- Es la única combinación donde las dos escenas tienen un recurso que no se compra: la ventana de gracia de un deploy y una GPU física.
- No pide construir nada que no se pueda probar: los cupos ya existen y el número de slots del servidor es el límite.
- Encaja con dos ejes del track en `HACKATHON.md`: "inferencia local" y "colas, rate limiting".
- Para América Latina es la versión honesta del argumento de costo: quien no paga USD 200 por persona corre modelos abiertos en una máquina compartida. No tengo evidencia de que eso ocurra más en la región; es una hipótesis para decir como tal.

Lo que hay que decir sin adornos en el pitch: la evidencia de demanda es de pocos usuarios y reciente; vLLM ya ordena peticiones por prioridad; y el scheduler cede entre pasos, no a mitad de una respuesta.

Si queda tiempo mañana, en este orden: (1) la escena de deploy, como propone la nota de direcciones; (2) una diapositiva con la tabla del issue 20006 de Ollama como evidencia del público; (3) solo si un modelo local se conecta en menos de dos horas, repetir la escena de preempción contra Ollama con cupos igual a `OLLAMA_NUM_PARALLEL`. Si no, decirlo como siguiente paso. No tocar la cuota.

### Respuesta a la duda del equipo

"Tienen razón donde el recurso se compra: quien se queda sin cuota compra otra cuenta, y eso ya lo vimos escrito. Vendemos donde no se compra: en un deploy, porque el tiempo de gracia no se amplía, y en una GPU local, porque no llega el lunes."

## Vacíos

- **No hay cifra de cuántos comparten un servidor de inferencia local entre varios agentes.** Los 8,9 M de Ollama son usuarios mensuales declarados por la empresa, casi todos de un solo usuario y una sola petición a la vez.
- **Nadie pidió prioridad entre agentes sobre inferencia local con más de 5 reacciones.** Ocho señales coherentes no son demanda fuerte. El issue de Ollama tiene seis días y cero respuestas.
- **No probé nada.** Que Pi Durable funcione contra Ollama o llama.cpp, y que ceder entre pasos baje la espera en hardware local, son inferencias. Con pasos largos el beneficio puede ser menor que con preempción dentro del servidor.
- **No leí Reddit ni Discord.** r/LocalLLaMA es el lugar natural del segmento 2 y mis herramientas no lo indexan. La evidencia de ese segmento puede estar subestimada.
- **Los README no son la documentación completa.** Que orca, vibe-kanban, cmux, paseo, Paradev y emdash no prioricen lo interactivo lo deduzco de sus README y de sus issues, no de leer su código.
- **Financiamiento de orca, cmux, paseo, Paradev y vibe-kanban:** no lo encontré. Sin verificar.
- **Sin verificar (solo buscador):** la cifra de JetBrains (39 % usa Claude Code en el trabajo); los 6,8 M de usuarios semanales de Claude Code; los topes de E2B; los precios de GLM y Kimi; la documentación de las universidades; los índices por país de América Latina; los 52 M de descargas mensuales de Ollama.
- **América Latina:** no encontré ninguna fuente primaria sobre la restricción en la región. El segmento queda sin evidencia, no descartado.
- **Sesiones únicas y licencias por asiento:** una sola búsqueda. No lo doy por investigado.
- **Los conteos de GitHub son brutos**, igual que en la nota de demanda: sirven para comparar órdenes de magnitud. Las reacciones de los issues grandes de cuota (728, 557, 545) miden enojo con el límite, no con la concurrencia.
- **El hilo del foro de NVIDIA** lo leyó el lector automático y parte de la respuesta citada parece generada con IA, según el propio buscador. Abrirlo antes de citarlo.
