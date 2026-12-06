# Demanda: qué les duele de verdad a quienes corren agentes (estado a 5 dic 2026)

Pregunta puesta a prueba: "La idea es buena, pero no vemos tanta demanda. Quien necesita una cantidad enorme de agentes a la vez suele tener plata para comprar más hardware, y el resto no necesita tantos agentes. ¿Hay un público con más demanda?"

Convenciones. Cada dato dice de qué tipo es: **testimonio** (un usuario u operador contando lo que le pasó), **proveedor** (lo afirma quien vende algo relacionado, con interés) o **encuesta / telemetría** (con metodología). Los textos de issues de GitHub los leí crudos con la API de GitHub. Los textos de páginas web los extrajo el lector automático de la herramienta de búsqueda: conviene mirarlos a ojo antes de ponerlos en una slide. Lo que solo vi en un resumen del buscador dice **sin verificar**.

---

## Conclusión

1. **La duda del equipo acierta en el diagnóstico y falla en la causa.** Acierta: "lo urgente espera detrás de la flota" es el dolor con menos evidencia de los cuatro que busqué (3 testimonios de usuario, todos sin reacciones, más 1 reconocimiento de proveedor), y ninguna encuesta lo lista como problema. Falla: quien corre muchos agentes no choca con el hardware. Choca con la **cuota del proveedor del modelo**, con el **gasto en tokens** y con la **atención humana para revisar**. Ninguno de los tres se arregla comprando máquinas, y los tres le pasan a un solo dev con un plan de USD 200, no solo a empresas grandes.

2. **El equipo típico corre pocos agentes.** Mediana de 5 agentes por equipo (Temporal, n=554); 69 % de los devs usa un solo agente en su flujo (Stack Overflow, n≈1.100). Pero una sola persona lanza abanicos de 5 a 299 subagentes en una corrida (issues de Claude Code), y ahí es donde se rompe: por 429, no por RAM.

3. **Hay un público con más demanda, y es otro encuadre de la misma tecnología.** Los dolores bien documentados que el mecanismo "pausar en un punto seguro y reanudar" ataca son, en este orden:
   - corridas con varios agentes que chocan con la cuota compartida y **pierden el trabajo y los tokens ya gastados** (evidencia fuerte: telemetría de Datadog, decenas de issues);
   - **progreso perdido por caídas, reinicios y timeouts** (22,2 % en la encuesta de Temporal);
   - **despliegues y reinicios que matan ejecuciones largas** (evidencia media: 6 operadores independientes y 2 reconocimientos de proveedor).
   La preempción por prioridad queda cuarta o quinta. Sirve como demo, no como titular de demanda.

4. **El "cupo" contado en número de agentes es la unidad equivocada para el dolor más fuerte.** Un usuario lo dice textual: "The concurrency knob is a crude proxy for the real constraint (input tokens/minute)". Lo que piden es admisión que conozca la tasa de tokens, pausa en vez de muerte al llegar al límite, y reanudación escalonada que no reescriba toda la caché a la vez. La simulación del equipo ya mide justo eso último (retoma por caché).

5. **Dos hallazgos que tocan DECISIONES.md.** (a) La frase "lo urgente espera detrás de un lote" ya tiene cita primaria: la documentación de LangSmith y tres issues (abajo, A1). (b) LangSmith ya publicó prioridad de runs en beta, pero solo ordena la cola: "A run that already has a slot keeps it". Confirma el diferenciador (pausar al que ya corre) y a la vez muestra que el incumbente consideró suficiente no hacerlo.

---

## Hallazgos con fuente

### A. Evidencia del dolor actual

#### A1. Un trabajo urgente espera detrás de trabajo largo o de un lote

**Encontré 3 testimonios de usuario y 1 reconocimiento de proveedor. Fuerza: débil a media.** Son directos y recientes, pero ninguno tiene reacciones de otros usuarios y dos vienen de repos de 2 estrellas o menos.

| Fecha | Tipo | Cita | Fuente |
|---|---|---|---|
| 23 oct 2026 | Testimonio, en pi mismo | "For about an hour, every codemode script in the parent session failed after its full 60 s wait". "Waiters sit in one FIFO with no session key ... every other session in the process is locked out until they finish." Una sesión interactiva quedó bloqueada por sus propios 2 subagentes de fondo. Cerrado con admisión justa, explícitamente sin preempción: "Running scripts are not preempted". | https://github.com/earendil-works/pi/issues/11350 |
| 15 oct 2026 | Testimonio (pedido de función), 0 reacciones | "Those background conversations issue LLM requests continuously, and the urgent one has to wait behind them." Dice que se nota más con inferencia local o autoalojada y "whenever several conversations share a provider quota". | https://github.com/OpenHands/OpenHands/issues/18484 |
| 25 nov 2026 | Testimonio, repo de 2 estrellas, escrito por el dueño | "A User-requested urgent Task waits hours behind routine work. The only workarounds are cancelling and re-queueing other Tasks, or raising max_workers, which here would make the overload worse." | https://github.com/Thanhbinh1905/posse/issues/1245 |
| sin fecha (Agent Server 0.18.0) | Proveedor | "Without run priority, the queue is first come, first served": "a burst of background runs makes an interactive chat wait behind them." La solución que publicaron no pausa nada: "A run that already has a slot keeps it"; "Priorities do not age, so under sustained load ... runs at less urgent priorities can wait indefinitely." Beta, solo Python. | https://docs.langchain.com/langsmith/run-priority |

Contraste de volumen (búsqueda de GitHub, 5 dic 2026, conteo bruto sin filtrar relevancia): en `anthropics/claude-code` hay **766** issues con "rate limit" en el título y **1** con "priority queue" (y esa pide prioridad del lado del proveedor para planes caros: https://github.com/anthropics/claude-code/issues/14247, 16 dic 2025). En `openai/codex`, 170 contra 0. En `langchain-ai/langgraph`, 1 issue con "priority" en el título, y es de validación de configuración.

No encontré: ningún hilo de Hacker News, ningún blog de ingeniería de una empresa con nombre, ninguna encuesta. Lo que hay en blogs (tianpan.co, Baidu Cloud, Spheron) habla de peticiones a un servidor de inferencia, no de agentes, y es de terceros.

#### A2. Un despliegue o reinicio mata ejecuciones largas en curso

**Encontré 6 testimonios de operadores independientes y 2 reconocimientos de proveedor. Fuerza: media.** Dos tienen usuarios reales detrás (un cliente de LangSmith Cloud y una plataforma en producción).

| Fecha | Tipo | Cita | Fuente |
|---|---|---|---|
| 9 a 13 jul 2026 | Testimonio de cliente de LangSmith Cloud, con respuesta del proveedor | Usuario: runs "much longer than three minutes" terminan en `CancelledError`; dos runs de 20 a 30 minutos fueron "cancelled and resumed multiple times" y terminaron fallidos. Proveedor: "aggressive scale-down is terminating workers mid-run, and your long runs are outliving the shutdown grace period"; las señales "may not be scale-down at all" (rollouts, reciclaje de nodos, spot). El tope de gracia en Cloud es 3.600 s. | https://forum.langchain.com/t/long-running-run-getting-cancelled-by-aggressive-workers-scale-down/4126 |
| 14 oct 2026 | Testimonio de operador (blog de la plataforma UseAgent) | "A coding agent run on UseAgent can go for 25 minutes or more". "Our first blue/green promote drained for ten seconds and swapped, which kills both." Al alargar el drenaje: "One 25-minute run held admission closed for everyone else." Y: "Deploys were waiting on a person." | https://useagent.org/blog/deploying-long-running-ai-agents |
| 14 oct 2026 | Testimonio del mantenedor, repo de 9.864 estrellas | "restarts/deploys SIGKILL mid-drain and lose in-flight turns silently"; "There is no error and no warning: the drain simply doesn't complete." | https://github.com/MervinPraison/PraisonAI/issues/5815 |
| 5 dic 2026 | Testimonio, repo de 3 estrellas | "a restart interrupts every in-flight run"; un deploy "was held until no lead was running, because there is no safe way to restart under load". Pide "lets in-flight runs finish or checkpoint up to a deadline". | https://github.com/spacingmind/smind/issues/1207 |
| 16 oct 2026 | Testimonio, repo sin estrellas | "Worker deploy breaks in-flight runs": 39 intentos de paso fallidos en un run en curso tras un deploy. | https://github.com/rafarc21/fleetflare/issues/1119 |
| 8 oct 2026 | Testimonio, repo sin estrellas | "A process restart drops anything mid-flight". | https://github.com/Sam-Farooq/codegen-agent/issues/3 |
| "hace 1 año" | Proveedor (ya estaba en DECISIONES) | "this is expected behavior as existing runs are cancelled and restarted with the new revision." | https://kb.langchain.com/articles/7667944497-how-do-i-resolve-cancellederror-in-langgraph-long-running-operations |

Matiz que importa: LangSmith ya reencola y retoma desde el último checkpoint los runs cancelados por un apagado. El dolor del cliente no es que falte checkpoint, es que el ciclo cancelar y retomar se repite y el run termina fallido.

Sin verificar: dos PR que el buscador resumió (tembo/agent-studio 257, drenaje de 25 s; bitbaum/loki 902, "a deploy never kills a working agent — the drain waits up to 6h"). La API de GitHub devolvió 404 para ambos.

#### A3. Una caída o corte hace perder el trabajo de un agente largo

**Encontré 1 dato de encuesta y 6 testimonios. Fuerza: media a fuerte para "se pierde trabajo"; débil para "por una caída de máquina".** En los testimonios la causa casi nunca es que se cayó el servidor: es un límite de uso, un timeout o una interrupción.

| Fecha | Tipo | Dato o cita | Fuente |
|---|---|---|---|
| 25 ago 2026 | Encuesta de proveedor (Temporal, trabajo de campo de Qualtrics, 29 abr a 25 may 2026, n=554 usuarios de agentes) | A "In general, what limits you or your team's productivity?" (respuesta múltiple): "Lost progress and rework due to crashes and restarts" **22,2 %**; "Handling retries and timeouts w/ complex, repetitive code" 28,9 %; "Orchestrating long-running multi-step workflows" 27,4 %. | https://temporal.io/reports/state-of-development-2026 |
| 10 abr 2026 | Testimonio | Sesión remota de 90 minutos: "no artifacts were saved, no branches created, no plan updates persisted. The session results are completely lost". | https://github.com/anthropics/claude-code/issues/46213 |
| 20 feb 2026 | Testimonio, 5 reacciones | "It's crashed twice and each session doesn't save, so lost work!!" | https://github.com/anthropics/claude-code/issues/27184 |
| 15 jun 2026 | Testimonio, 35 comentarios, 22 reacciones | "if the user interrupts any of this, all intermediate work from every agent in the tree is lost. The entire token spend goes in the garbage." | https://github.com/anthropics/claude-code/issues/68619 |
| 17 jun 2026 | Testimonio | Un 429 en un abanico de 5 a 6 subagentes "wipes the entire run ... despite ~234K tokens and 53 tool-uses already spent". | https://github.com/anthropics/claude-code/issues/68968 |
| 24 jun 2026 | Testimonio | "the user loses the dropped agents' work AND the tokens already spent, then must restart the whole run." | https://github.com/anthropics/claude-code/issues/70498 |
| 8 jul 2026 | Testimonio (solo leí el título) | "`langgraph dev`: checkpoints never flushed mid-session ... (data loss on non-graceful exit)" | https://github.com/langchain-ai/langgraph/issues/8298 |

Volumen bruto: 1.233 issues de `anthropics/claude-code` contienen la frase "lost work" (de 110.833 issues; búsqueda sin filtrar causa).

#### A4. Varios agentes a la vez chocan con el límite de tasa o la cuota compartida

**Es el dolor mejor documentado de los cuatro. Encontré 1 fuente de telemetría, 1 encuesta, 9 issues leídas y 1 comentario de Hacker News. Fuerza: fuerte.**

| Fecha | Tipo | Dato o cita | Fuente |
|---|---|---|---|
| 21 abr 2026 (fecha del comunicado; la página del informe no trae fecha) | Telemetría de proveedor (Datadog, "more than a thousand" clientes) | Febrero 2026: "5% of all LLM call spans reported an error and 60% of those errors were caused by exceeded rate limits." Marzo 2026: 2 % de error y "rate limit errors accounted for almost a third of them", "nearly 8.4 million rate limit errors in total". "The issue compounds when long-lived agent loops hit provider rate limits or organization-specific concurrency caps." | https://www.datadoghq.com/state-of-ai-engineering/ |
| 14 abr 2026 | Encuesta (Pragmatic Engineer, más de 900 respuestas) | Cerca de 30 % dice haber chocado con límites de uso. "In my team, we are regularly hitting session limits with Claude." | https://newsletter.pragmaticengineer.com/p/the-impact-of-ai-on-software-engineers-2026 |
| 7 abr 2026 | Testimonio (ya estaba en DECISIONES) | Plan Max de USD 200 con 5 compañeros: "teammates frequently hit 429 (rate limit) and 529 (overloaded)". Pide "Request queuing in Agent Teams to avoid bursting above plan limits". | https://github.com/anthropics/claude-code/issues/44481 |
| 31 may 2026 | Testimonio | Flujo de 299 agentes: 366 errores 429 y solo 13 agentes con resultado, reportados como 299 completados. | https://github.com/anthropics/claude-code/issues/64177 |
| 31 may 2026 | Testimonio | "97 agent invocations, 2,077,133 subagent tokens": 37 reintentos en 34,5 s contra un límite ya agotado; se llevó cerca del 80 % de la ventana de 5 horas. | https://github.com/anthropics/claude-code/issues/64328 |
| 24 jun 2026 | Testimonio | Abanico de unos 40 agentes con tope 15: "Users must hand-guess a 'max concurrency' number with no feedback"; "The concurrency knob is a crude proxy for the real constraint (input tokens/minute)"; "15 → 10 → 5, waiting ~15 min between attempts". | https://github.com/anthropics/claude-code/issues/70498 |
| 6 sep 2026 | Testimonio (pedido de función) | "If each agent independently retries a 429, one throttled request can become a retry-amplification event across the agent fleet." | https://github.com/anthropics/claude-code/issues/92534 |
| 25 sep 2026 | Testimonio | Agentes de fondo muertos por el límite de uso; no se sabe cuáles habían terminado: "the parent has to inspect files to tell complete work from partial work". | https://github.com/anthropics/claude-code/issues/97130 |
| 18 oct 2026 | Testimonio con medición | "the orchestrator doesn't pause the run". 28 subagentes bloqueados 2 h 08 min reanudan en el mismo minuto con la caché vencida: 4,75 M de tokens de escritura de caché en tres minutos, "about a seventh of the output per dollar of warm operation". | https://github.com/anthropics/claude-code/issues/103207 |
| 29 jul 2025 | Testimonio (Hacker News) | "the new sub-agents feature (which is great) is effectively unusable with the current rate limits." | https://news.ycombinator.com/item?id=44721803 |
| vigente | Proveedor (Anthropic, documentación de costos de Claude Code) | "These rate limits apply at the organization level, not per individual user". Se puede limitar un workspace "to cap the workspace's share and protect other production workloads". | https://code.claude.com/docs/en/costs |

Volumen bruto: 766 issues con "rate limit" en el título en `anthropics/claude-code` (la más comentada, con 153 comentarios y 93 reacciones, es https://github.com/anthropics/claude-code/issues/29579, 28 feb 2026, que es un fallo de cuenta y no de concurrencia); 120 issues que mencionan a la vez "subagents" y "429"; 170 con "rate limit" en el título en `openai/codex`; 17 en `earendil-works/pi` (por ejemplo https://github.com/earendil-works/pi/issues/4707, 18 may 2026: el agente queda colgado en "Working" ante un 429).

Lo que ya existe del lado del incumbente: desde Claude Code v2.1.234 se puede "wait and continue the interrupted task automatically after the reset" (documentación de costos, misma URL). O sea, pausar al llegar al límite y seguir después ya es función del producto dominante, para una sesión. La issue 103207 muestra que para un abanico de subagentes todavía sale mal.

### B. Mapa de dolores de quienes llevan agentes a producción

Fuentes con metodología que leí:

- **LangChain, State of Agent Engineering.** Encuesta pública, 1.340 respuestas, 18 nov a 2 dic 2025; la página dice publicada el 12 jun 2026. Proveedor de evals y observabilidad. https://langchain.com/state-of-agent-engineering
- **Temporal, State of Development 2026.** Qualtrics, n=554 usuarios de agentes, 29 abr a 25 may 2026, publicada el 25 ago 2026. Proveedor de ejecución durable. https://temporal.io/reports/state-of-development-2026
- **"Measuring Agents in Production"** (arXiv 2512.04123, académico; 306 practicantes y 20 casos, abr a nov 2025; 86 sistemas en producción o piloto). https://arxiv.org/abs/2512.04123
- **Stack Overflow, encuesta de pulso sobre agentes.** Unas 1.100 respuestas, fines de abril de 2026, publicada el 27 may 2026. https://stackoverflow.blog/2026/05/27/agents-on-a-leash-agentic-ai-remains-mostly-monitored-at-work/
- **Datadog, State of AI Engineering 2026.** Telemetría de clientes, feb y mar 2026. Proveedor de observabilidad. URL arriba.
- **Faros, AI Engineering Report Q2 2026.** Telemetría de 22.000 devs en 4.000 equipos, dos años. Proveedor de métricas de ingeniería. https://www.faros.ai/research/ai-acceleration-whiplash
- **"Characterizing Faults in Agentic AI"** (arXiv 2603.06847v2, 7 may 2026; 13.602 issues y PR de 40 repos, 385 fallas analizadas a mano). https://arxiv.org/abs/2603.06847
- **Pragmatic Engineer**, más de 900 respuestas, publicada el 14 abr 2026. URL arriba.

Orden por evidencia (frecuencia y número de fuentes independientes). La columna "quién vende" es conocimiento general mío, no verificado en esta sesión salvo donde hay URL en otra parte de la nota.

| # | Dolor | Qué tan frecuente | Quién lo sufre | Quién ya vende solución |
|---|---|---|---|---|
| 1 | **Calidad, corrección y evals** | LangChain: principal barrera, 32 %. Académico: "reliability remains the primary development bottleneck". Stack Overflow: 47 % "strongly agree" que la exactitud es barrera. Temporal: "Unreliable outputs" 33,6 %. | Todos, en todos los tamaños | LangSmith, Braintrust, Arize, Langfuse. Mercado saturado. |
| 2 | **Seguridad y permisos** | Temporal: primer bloqueo de la autonomía, 39,5 %. LangChain: segundo en empresas de 2.000 o más, 24,9 %. Stack Overflow: 44 %. | Sobre todo empresas grandes | Sandboxes (E2B, Modal, Daytona), guardrails, gateways |
| 3 | **Supervisión y revisión humana** | Académico: 68 % de los agentes ejecutan menos de 10 pasos antes de necesitar a una persona; 74 % evalúa con humanos. Stack Overflow: 63 % "rarely or never let agents run entirely on autopilot". Faros: "5X Median Review Time" con alta adopción de IA. Temporal: "Getting human approvals into automated workflows" 27,6 %. | Equipos de código sobre todo | Revisores automáticos de PR (CodeRabbit, Graphite), interrupciones de LangGraph |
| 4 | **Costo en tokens** | Temporal: 30,7 % lo nombra como límite de productividad y 79,8 % dice que limita al menos algo. Stack Overflow: 38 % lo ve como barrera, bajando desde 53 %. LangChain: "less frequently cited ... than in previous years". Datadog: los tokens por petición "more than doubled for median customers". | Equipos chicos y planes baratos más que gerencia (75 % de los ejecutivos no lo ve como barrera, Stack Overflow) | Gateways (LiteLLM, Portkey), descuentos por lote de los proveedores, caché de prompts |
| 5 | **Confiabilidad y recuperación** (estado, reintentos, caídas) | Temporal: "Keeping state consistent across services" 35,7 % (primero de su lista), reintentos y timeouts 28,9 %, flujos largos 27,4 %, progreso perdido 22,2 %. 41,1 % tiene problemas con agentes a diario o más. Académico de fallas: "State Management Complexity" 14,1 % de las causas raíz. | Quien ya está en producción | Temporal, Inngest, Restate, DBOS, Trigger.dev, LangGraph, Vercel Workflow, Cloudflare, y pi durable. Mercado saturado. |
| 6 | **Observabilidad y depuración** | Temporal: "Isolating and debugging issues" 30,9 %. Pero LangChain: 89 % ya tiene observabilidad. Dolor frecuente y ya atendido. | Todos | Datadog, LangSmith, Langfuse, Arize |
| 7 | **Límites de tasa y capacidad del proveedor** | Datadog (telemetría, no opinión): entre un tercio y 60 % de los errores de llamadas a LLM. Pragmatic Engineer: cerca de 30 % chocó con límites. Las encuestas de LangChain y Temporal no lo ofrecen como opción, así que no aparece en ellas. | Quien corre varios agentes sobre una misma cuenta o clave; planes de suscripción | LiteLLM y Portkey (colas y prioridad por petición), niveles de prioridad de los proveedores, la espera automática de Claude Code |
| 8 | **Latencia** | LangChain: segunda barrera, 20 %. Pero el estudio académico dice que 66 % de los sistemas admite respuestas de minutos o más. Dolor de agentes de voz y de chat, no de agentes de fondo. | Startups con producto conversacional | Proveedores de inferencia rápida, niveles de prioridad |
| 9 | **Infraestructura, escala y concurrencia** | Temporal: "Challenging to operate at scale" 27,3 % (quinto bloqueo de ocho) y "Lacking production-grade infrastructure" 17,1 % (último de ocho). Académico de fallas: "Concurrency Issues" 1,4 % y "Resource Limit Violations" 1,9 % de las causas raíz. | Minoría | Plataformas de ejecución durable, sandboxes gestionados |
| 10 | **Scheduling, prioridad y preempción** | **Ninguna encuesta lo lista.** No aparece como opción ni como hallazgo en LangChain, Temporal, Stack Overflow, Datadog ni en el estudio académico. Solo los testimonios de A1. | Sin evidencia de un grupo definido | LangSmith (prioridad de cola, beta), Temporal, Trigger.dev, Inngest, Hatchet (prioridad de cola, ya citados en DECISIONES) |

**Dónde queda "scheduling, concurrencia y preempción": último.** Como dolor con nombre propio no existe en las encuestas. Aparece disuelto dentro de dos dolores que sí existen: el 7 (cuota) y el 5 (recuperación). El estudio de fallas es el dato más duro en contra: en 385 fallas reales de 40 repos de agentes, concurrencia y límites de recursos suman 3,3 % de las causas.

### C. Qué limita de verdad a quien corre muchos agentes

**Cuántos agentes corre un equipo.**

- Temporal (encuesta, n=554): a "How many agents are your team running, approximately?", "Respondents run a median of 5.0 agents"; media 10,7; solo 2,2 % corre 51 o más; un equipo respondió 256. La pregunta no dice "a la vez".
- Stack Overflow (encuesta, n≈1.100): 69 % usa un solo agente en su flujo, 17 % varios especializados, 16 % varios coordinados (suma 102; respuesta múltiple o redondeo).
- GitKraken (encuesta a su propia comunidad, n=554, jul 2026): entre usuarios de Codex y Cursor, "roughly 45% run parallel agents regularly". No da cuántos. https://gitkraken.com/reports/state-of-ai
- Practicantes (testimonio): "My ceiling for a typical session is somewhere around three to four threads" (Addy Osmani, 7 abr 2026, https://addyosmani.com/blog/cognitive-parallel-agents/). Que Martin Fowler maneja de 5 a 10 sesiones: sin verificar (resumen del buscador).
- El otro extremo, una sola persona con un abanico automático: 5 compañeros (issue 44481), 28 subagentes (103207), unos 40 con tope 15 (70498), 97 invocaciones (64328), 299 agentes (64177). Todas en una cuenta de suscripción.

**Qué limita, por orden de evidencia.**

1. **Atención humana para revisar.** Faros (telemetría de 22.000 devs): "5X Median Review Time", "+51% PR Size", "+28% Bugs per PR" con alta adopción. Simon Willison (5 oct 2025): "the natural bottleneck on all of this is how fast I can review the results." https://simonwillison.net/2025/Oct/5/parallel-coding-agents/ . Hacker News, 3 sep 2025: "the bottleneck is not how fast we can produce code but the speed at which we can review it and context switch." https://news.ycombinator.com/item?id=45111597 . Explica por qué la mediana es 5 y no 50.
2. **Cuota del proveedor.** Todo A4. Es el techo de quien automatiza el abanico y ya no revisa cada paso. Un plan de USD 200 no lo evita, y el error a veces dice expresamente que no es el límite del usuario: "Server is temporarily limiting requests (not your usage limit)" (issue 64177).
3. **Costo en tokens.** Anthropic (proveedor): "around $13 per developer per active day and $150-250 per developer per month"; los equipos de agentes usan "approximately 7x more tokens than standard sessions". Pragmatic Engineer: un CTO cuenta que finanzas frena el gasto; un fundador: "I cannot see how the spend on AI tools is fiscally sustainable in its current form".
4. **Hardware del host.** Evidencia escasa y mixta. A favor de que sí limita, para agentes de código que compilan y prueban en la máquina: "resources on the host system are a much bigger bottleneck than token efficiency/delivery from the LLM ... That all takes real compute and RAM on some real host" (Hacker News, 2 dic 2026, https://news.ycombinator.com/item?id=50732609); la issue de posse habla de "the machine was overloaded"; la de pi, de 2 workers por defecto. En contra: ninguna encuesta lo lista y Temporal deja "Lacking production-grade infrastructure" último con 17,1 %.
5. **Sandboxes.** No encontré ningún testimonio de usuario bloqueado por cupo de sandboxes. Solo páginas de proveedores con sus topes (por ejemplo, 20 sandboxes simultáneos en el plan gratuito de E2B: sin verificar, viene de una comparativa de terceros).

---

## Inferencias

Todo lo de esta sección es deducción mía, no dato.

- **El hardware es barato frente a los tokens, con los números del propio equipo.** La simulación da USD 0,748 por tarea de fondo con 53,2 tareas por hora (USD 1,603 con el otro modelo): entre USD 40 y USD 85 por hora en tokens. La VM de 8 GiB de la nota de despliegue cuesta USD 0,071 por hora. Los tokens cuestan del orden de 500 a 1.200 veces la máquina. Con precios simulados, pero el orden de magnitud aguanta. Por eso "tienen plata para más hardware" no cierra la discusión: el hardware nunca fue lo caro ni lo escaso.
- **La premisa de la duda mezcla dos públicos.** El equipo que revisa cada resultado corre pocos agentes y su techo es la revisión: ahí un scheduler no ayuda. Quien lanza abanicos automáticos (evals, migraciones, investigación, revisión masiva) corre decenas o cientos en ráfaga desde una sola cuenta y su techo es la cuota: ahí sí. El segundo público existe sin necesidad de ser una empresa grande.
- **El encuadre con más demanda es "tu abanico no pierde el trabajo cuando se acaba la cuota", no "lo urgente pasa primero".** El mismo mecanismo (parar en un punto seguro, guardar, reanudar) aplicado a tres disparadores: un 429 o límite de uso, un deploy, una caída. La prioridad queda como cuarto disparador.
- **El cupo debería medirse en tasa de tokens, no en número de agentes.** Lo pide la issue 70498, y DECISIONES ya anota el tope por clave de API como "extensión, no MVP". Para el pitch alcanza con decirlo; para el producto es la primera extensión con demanda.
- **La retoma por caché que el equipo ya simuló tiene un caso real que citar.** La issue 103207 mide el costo de reanudar 28 agentes a la vez con la caché fría. Es mejor evidencia para esa decisión de diseño que cualquier número propio.
- **Que LangSmith haya sacado prioridad sin preempción admite dos lecturas.** Hay clientes pidiendo prioridad (si no, no la construyen). Y juzgaron que ordenar la cola bastaba. La segunda lectura es una objeción previsible del jurado.
- **La espera de aprobación humana es un estado "pausado" natural.** Temporal mide 27,6 % con problemas para meter aprobaciones en flujos, y UseAgent cuenta que un run esperando a una persona le bloqueaba los deploys. Un agente que espera a un humano no debería ocupar cupo. Es una extensión coherente, sin evidencia directa de que alguien la pida así.
- **Recuperación tras caída es el dolor más medido de los que la tecnología toca y también el más atendido.** Temporal, Inngest, DBOS, Restate y el propio pi durable ya lo venden. Sirve de respaldo, no de diferenciador.

---

## Vacíos

- **No hay cita de una empresa con nombre** contando que un agente de guardia esperó detrás de su flota nocturna. La historia principal de DECISIONES §7 sigue sin un testimonio que coincida con ella. Las tres issues de A1 son de una persona con sus propias sesiones.
- **Ninguna encuesta pregunta por colas, prioridad ni preempción.** La ausencia puede ser falta de dolor o falta de pregunta. No lo pude distinguir.
- **No hay cifra de agentes simultáneos.** La pregunta de Temporal dice "running", no "a la vez". La mediana de 5 es una cota superior razonable, nada más.
- **No leí** el informe completo de JetBrains (su blog devolvió 403; que 58 % dedica más tiempo a revisar código es sin verificar), el de DORA, la parte de pago de Pragmatic Engineer, ni Reddit o Discord (no indexados por las herramientas que tuve).
- **Sesgo de los informes.** Temporal vende ejecución durable y su encuesta encuentra dolor de durabilidad; Datadog vende observabilidad; Faros, métricas; LangChain, evals. Los únicos sin producto en juego son los dos estudios de arXiv y Stack Overflow.
- **Los conteos de GitHub son brutos.** "lost work" o "rate limit" en una issue no implica que el caso sea de agentes en paralelo. Sirven para comparar órdenes de magnitud entre términos, no como cifra de un pitch.
- **Las citas de páginas web pasaron por un lector automático.** Las de GitHub no. Antes de una slide, abrir la URL.
- **Sin verificar:** los PR de tembo/agent-studio y bitbaum/loki; los topes de sandboxes; la cifra de Martin Fowler; el reparto completo de barreras de LangChain (está en imágenes); si la prioridad de runs de LangSmith tiene fecha de lanzamiento.

---

## Dolores con mucha evidencia que nuestra tecnología podría atacar

Ordenados por fuerza de la evidencia. "Nuestra tecnología" es: pausar y reanudar en un punto seguro, cola con prioridad y plazos, recuperación tras caída.

| # | Dolor | Evidencia | Qué pieza lo ataca | Quién ya está ahí |
|---|---|---|---|---|
| 1 | Una corrida con varios agentes choca con la cuota compartida y pierde el trabajo y los tokens gastados | **Fuerte.** Datadog (un tercio a 60 % de los errores de LLM son 429); cerca de 30 % chocó con límites (Pragmatic Engineer); 9 issues leídas, 766 por título | Admisión por cupo antes de lanzar; al recibir 429, pausar en el punto seguro en vez de morir; reanudar escalonado y por caché | Claude Code espera y continúa una sesión; LiteLLM encola peticiones. Nadie encontrado que pause un abanico entero |
| 2 | Progreso perdido por caídas, reinicios y timeouts | **Media a fuerte.** 22,2 % (Temporal, n=554); 6 testimonios | Recuperación tras caída con checkpoint por paso | Saturado: Temporal, Inngest, DBOS, Restate, LangGraph, pi durable |
| 3 | Un despliegue, reinicio o escalado hacia abajo mata ejecuciones largas | **Media.** 6 operadores independientes, 2 reconocimientos de LangChain | Drenaje: pausar todos en su próximo punto seguro y reanudar en la versión nueva, sin esperar a que terminen | LangSmith reencola desde el checkpoint, con plazo de gracia; el resto lo resuelve a mano |
| 4 | Tokens quemados en reintentos, rehacer trabajo y caché fría | **Media.** 79,8 % dice que el costo limita al menos algo (Temporal); issues 64328 y 103207 con medición | Pausa que no repite llamadas; retoma por caché; tope de gasto como plazo | Gateways con presupuesto; no coordinan la reanudación |
| 5 | Un agente que espera aprobación humana retiene su cupo y bloquea al resto | **Media para el dolor, sin evidencia para el encaje.** 27,6 % (Temporal); 68 % de los agentes necesitan a una persona antes de 10 pasos (académico); UseAgent | Tratar "espera a un humano" como pausa que libera el cupo | Interrupciones de LangGraph, sin scheduler |
| 6 | Un trabajo urgente espera detrás de trabajo de fondo | **Débil a media.** 3 testimonios sin reacciones, 1 reconocimiento de proveedor, ninguna encuesta | Preempción cooperativa: es la única pieza que nadie más tiene | Prioridad de cola sin preempción: LangSmith, Temporal, Trigger.dev, Inngest, Hatchet |

Lectura de la tabla: lo que solo nosotros hacemos (fila 6) es lo que menos gente pide, y lo que más gente pide (filas 1 a 3) se resuelve con el mismo mecanismo disparado por otra causa. La respuesta a "¿hay un público con más demanda?" es sí: quien lanza abanicos de agentes sobre una cuota compartida y quien despliega seguido con agentes largos corriendo. Ese público no necesita ser grande ni tener muchas máquinas.
