# Pivote: en qué otros productos se puede convertir lo construido

Fecha: sábado 5 dic 2026, noche. Entrega: domingo 6 dic, 13:00.

Pregunta: partiendo del activo y no del público, ¿en qué productos se puede convertir esta tecnología, cuáles tienen demanda demostrada y cuál conviene contar mañana?

Método: lectura del repo (`main` y las ramas `feat/relevo-demo`, `feat/estadisticas`, `feat/validacion-openai`), más web. Cada dato dice cómo lo leí:

- **API**: respuesta directa de la API de GitHub, npm o PyPI Stats, consultada hoy.
- **directo**: leí el texto completo de la página.
- **extracto**: WebFetch me devolvió citas extraídas por un modelo auxiliar; la cita es de la página, pero conviene mirarla a ojo antes de ponerla en una slide.
- **buscador**: solo vi el resumen del buscador. Es indicio, no verificación.

Lo que no tiene fuente primaria dice **sin verificar**. La tabla de competencia por producto está en [competencia_ampliada.md](competencia_ampliada.md); aquí no se repite.

## Conclusión

1. **La duda del equipo es correcta, pero apunta al recurso equivocado.** La máquina nunca fue el cuello de botella: la propia validación midió ~23 KiB de disco y 120–190 KB de RAM por agente pausado, y un costo por tarea dominado por tokens (USD 0,75 a 1,60 simulados). Quien necesita más agentes no compra hardware, compra cuota, y la cuota no se compra con tarjeta: se asigna por organización y por nivel de uso. Vender "más agentes por máquina" no tiene comprador. Hay que dejar de contarlo.
2. **No hace falta cambiar de producto. Hay que cambiar de qué escasea y a quién le pasa.** Lo que sí le ocurre a cualquier equipo con cinco agentes largos, no con cinco mil, son tres eventos: un deploy, un 429 y algo urgente. El scheduler ya resuelve los tres con el mismo mecanismo (ceder en un punto seguro).
3. **La demanda de las dos funciones centrales quedó demostrada por el competidor más grande, en las últimas siete semanas.** LangChain (USD 3.000 M de valoración, "more than 7,000 organizations") lanzó entre octubre y noviembre de 2026 drenado cooperativo con reanudación en otra réplica y prioridad de runs. Su documentación da el motivo con las palabras que al pitch le faltaban ("a burst of background runs makes an interactive chat wait behind them") y admite el hueco: "no running run is stopped". Pi Durable, con 125.765 estrellas, no tiene ninguna de las dos y hay issues abiertos que las piden.
4. **Dirección elegida: 1 + 10, con la preempción como diferenciador.** "La capa de operación que le falta a Pi Durable: desplegar, quedarse sin cuota y atender lo urgente sin matar ningún agente." La escena de deploy va primero porque es la de mejor evidencia y la que ya funciona con dos líneas de cambio. La cuota (dirección 2) entra como tercera escena solo si queda construida.
5. **Dos frases del pitch actual quedaron viejas y un juez puede refutarlas.** "LangChain reconoce que desplegar cancela los runs" ya no describe el presente: desde la 0.20.0rc1 (25 nov 2026) el Agent Server drena y reanuda por defecto. Y "1,8 M de descargas semanales" no es base instalada de gente que hospeda Pi Durable: no pude atribuir de dónde vienen.
6. **Descartadas con nombre de quien ya lo resuelve:** sesiones que duermen (Cloudflare Agents, y el propio Pi Durable), supervisión humana (LangGraph, Cloudflare, HumanLayer), repetición y auditoría (LangSmith, Langfuse), Relevo (n8n y la categoría entera), flota en spot (sin evidencia de demanda para agentes) y orquestador personal (la demanda más alta de todas, pero es otro producto y está saturado).

## Hallazgos con fuente

### 0. Inventario: qué hay de verdad

En `main`, probado:

- Scheduler de un solo proceso sobre SQLite (`src/scheduler.ts`, 381 líneas): dos prioridades, FIFO dentro de cada una, cupos configurables, cesión en punto seguro, plazos con cancelación, espera durable con `wake` por señal o temporizador, reconciliación tras reinicio. `setLimit(0)` existe y "pausa las admisiones".
- Adaptador a Pi Durable 1.8.0 (`src/durable.ts`, 1.050 líneas): un permiso por paso, de modo que el agente nunca encadena un paso sin autorización. Modelo simulado (`faux`); no hay ninguna llamada a un modelo real.
- Panel local (`public/`): cupos, lanzar lotes, cola por prioridad, historial en vivo, ejecuciones, despertar. Sondea una vez por segundo.
- Pruebas: preempción, plazos, matar y reiniciar el proceso, despertar una de 1.000 ejecuciones en espera.

En ramas, sin fusionar:

- `feat/estadisticas`: `src/stats.ts` (espera p50/p95 por prioridad, preempciones, utilización, pausas sobre el TTL del caché) y un simulador. Resultado simulado: con 8 cupos y 60 urgentes por hora, la espera p95 de una urgente baja de 178,10 s a 6,12 s y el fondo pasa de 53,4 a 53,3 tareas por hora.
- `feat/validacion-openai`: pausa 0,79 ms y retoma 1,47 ms en p95 con 1.000 agentes (modelo faux, Pi Durable 1.8.0).
- `feat/relevo-demo`: un HTML interactivo con datos simulados y la propuesta de producto.

No existe: varios workers, leases, la CLI `ap`, un comando de drenado, un modelo real, un paquete publicable (`"private": true`) ni una URL pública (el servidor escucha en `127.0.0.1`). La API HTTP rechaza un límite de 0 (`integer(input.limit, 'limit', 1, 64)` en `src/http.ts`) aunque el scheduler lo admite.

### 1. Desplegar sin matar agentes

- **Comparables y tracción.** Todos los motores durables lo resolvieron o lo están resolviendo, lo que prueba la demanda y agota la novedad fuera de Pi:
  - LangGraph Agent Server: "Hands off in-flight runs to another replica when a replica shuts down" (v0.17.0rc3, 16 oct 2026) y "Enables cooperative draining and resumption by default for Postgres deployments running langgraph 1.2.15 or later" (v0.20.0rc1, 25 nov 2026). Es una versión candidata. (extracto, https://docs.langchain.com/langsmith/agent-server-changelog). `requestDrain`: "stopping at the next superstep boundary. Does not cancel work that is already running" (extracto, https://reference.langchain.com/javascript/langchain-langgraph/index/RunControl/requestDrain).
  - El dolor que lo motivó, en su foro (9 jul 2026): runs de 20 minutos cancelados al reducir réplicas; respuesta del personal: "aggressive scale-down is terminating workers mid-run" y "on Cloud, the replica counts (min and max) are not currently customer-configurable" (extracto, https://forum.langchain.com/t/long-running-run-getting-cancelled-by-aggressive-workers-scale-down/4126).
  - El artículo que cita DECISIONES.md ("existing runs are cancelled and restarted with the new revision") sigue en línea pero dice "1 year ago" y no menciona el drenado nuevo (extracto, https://kb.langchain.com/articles/7667944497-how-do-i-resolve-cancellederror-in-langgraph-long-running-operations).
  - Temporal: USD 550 M de Serie E a USD 12.550 M (14 sep 2026), "more than 4,300 paying customers, up 139%", clientes que piden agentes que "work for days, weeks, or months" (extracto, https://temporal.io/blog/temporal-raises-usd550m-series-e-at-usd12-55b-valuation-ai). Worker Versioning en GA (buscador).
  - Restate: USD 20 M de Serie A (30 sep 2026), cliente nombrado Replit (extracto, https://techcrunch.com/2026/09/30/restate-lands-20m-as-the-need-for-durable-infrastructure-increases-with-ai-agents/). Su post del 11 mar 2026 plantea el problema: los agentes corren semanas, así que "executions will overlap with version upgrades" (extracto, https://restate.dev/blog/dealing-with-versioning-in-long-running-agents).
  - Trigger.dev: "Once locked it won't change versions, even if you deploy new versions" (extracto, https://trigger.dev/docs/versioning.md).
- **El hueco está en Pi Durable.**
  - Issue 12512, abierto el 25 nov 2026, 2 comentarios (un bot y el autor), 0 reacciones, asignado a un mantenedor: "`Harness.close()` calls `TaskScheduler.join()` which aborts active invocations immediately" y `waitForIdle()` "can easily outlast a 15-30s shutdown grace window" (API, https://github.com/earendil-works/pi/issues/12512).
  - Lo origina un proyecto concreto: FastAgent, issue 1091 "Graceful step drain on SIGTERM", abierto el 19 nov 2026. El repo tiene 68 estrellas (API, https://github.com/fastagent-sh/fastagent/issues/1091).
  - En Cloudflare, el mismo Pi Durable trata un deploy como una caída: "The runtime gives in-flight work 30 seconds, then the alarm restarts the object" (extracto, https://developers.cloudflare.com/agents/harnesses/pi/).
- **Quién compra y por qué ahora.** Quien hospeda Pi Durable en contenedores propios. Ahora porque el paquete tiene once semanas (primera versión el 19 sep 2026, registro de npm) y sus primeros anfitriones están llegando a producción.
- **Reutiliza.** Casi todo: el permiso por paso del adaptador ya es "deja de despachar pasos nuevos y deja que el activo termine y guarde". `setLimit(0)` más un reinicio es un drenado.
- **Falta.** Aceptar 0 en la API y el panel, un botón, un indicador "0 activos, seguro para desplegar" y ensayarlo.
- **Demo mañana.** Drenar, matar el proceso, reiniciar, reanudar: ningún paso repetido. Contraste: matar sin drenar deja una herramienta interrumpida.
- **Frase.** "Despliega cuando quieras: tus agentes terminan su paso, esperan y siguen en la versión nueva."
- **Mayor riesgo.** "LangGraph ya lo hace". Es cierto fuera de Pi; la respuesta honesta es "sí, desde octubre de 2026 y solo ahí; Pi Durable no".

### 2. El cupo es la cuota

- **Comparables y tracción.** La categoría de gateway está más que probada:
  - LiteLLM: 64.556 estrellas (API) y 29.317.840 descargas en PyPI la última semana (API, pypistats). Su reserva por prioridad "requires a LiteLLM Enterprise license" y no encola: "Keys whose priority pool is exhausted receive 429s" (extracto, https://docs.litellm.ai/docs/proxy/dynamic_rate_limit). Financiamiento: sin verificar.
  - OpenRouter: USD 113 M de Serie B a USD 1.300 M, mayo de 2026 (buscador, https://techcrunch.com/2026/05/26/openrouter-more-than-doubles-valuation-to-1-3b-in-a-year). Portkey: comprada por Palo Alto Networks, cierre el 29 may 2026 (buscador).
  - Los laboratorios ya venden clases de servicio: Priority, Standard y Batch en Anthropic; flex y fast en OpenAI (buscador, https://platform.claude.com/docs/en/api/service-tiers).
- **Evidencia del dolor a nivel de agente.**
  - La cuota es de la organización y no se compra al instante: "Limits are set at the organization level"; al tocar el tope de gasto "Retrying, including the SDK's automatic retries, fails until access resumes" y esa respuesta no trae `retry-after` (directo, https://platform.claude.com/docs/en/api/rate-limits). La misma página pide lo que hace un scheduler: "Start scheduled or bulk jobs at a low rate and spread requests evenly".
  - Con cinco o seis agentes ya ocurre: issue 68968 de anthropics/claude-code (17 jun 2026), un fan-out de 5 o 6 subagentes "wipes the entire run — no backoff or partial-result preservation"; issue 70498 (24 jun 2026), "429s drop agents mid-run and waste session tokens"; issue 96872, abierto, 429 con unas seis sesiones de escritorio al 26 % del plan (API, títulos).
  - La petición con más apoyo que encontré: issue 35744, "Auto-continue after subscription rate limit resets", 103 pulgares arriba, cerrado (API). Anthropic lo entregó en parte la semana del 10 al 14 ago 2026: casilla "Auto-continue when limits reset" solo en Desktop, y "The weekly-limit card doesn't offer it" (directo, https://code.claude.com/docs/en/whats-new/2026-w33).
  - Ensayo del CEO de Airbyte (22 jul 2026) que pide exactamente esta pieza: fondo compartido por proveedor, contrapresión y prioridad en la capa de orquestación, porque "the budget itself belongs to the org, account, or app making the calls, not to any one instance" (extracto, https://airbyte.com/blog/rate-limit-aware-agent-orchestration). Es un ensayo, no un producto.
  - No encontré ningún producto abierto que estacione al agente al agotarse la cuota y lo despierte al reponerse; solo bibliotecas de presupuesto compartido (buscador).
- **Quién compra.** El equipo que comparte una API key entre lo interactivo y lo de fondo.
- **Reutiliza.** Límite de cupos como tope de llamadas simultáneas, prioridad, temporizadores durables, `setLimit(0)`.
- **Falta.** Contar tokens por paso, leer `retry-after` y los encabezados `anthropic-ratelimit-*-reset`, y una pausa de admisiones con hora de fin guardada. Nada de eso existe.
- **Demo mañana.** Solo simulado: un botón "429, vuelve en 30 s" que pausa admisiones con cuenta regresiva y, al volver, despacha primero lo urgente.
- **Frase.** "Un gateway te devuelve 429. Nosotros estacionamos al agente y lo despertamos cuando vuelve la cuota, con lo interactivo primero."
- **Mayor riesgo.** DECISIONES.md ya lo dijo: para límites por minuto, un gateway con cola de prioridad basta y es más simple. La ventaja real solo aparece cuando la cuota tarda horas en volver.

### 3. Flota barata en capacidad interrumpible

- **Comparables.** SkyPilot, 10.931 estrellas (API), y la literatura de spot son de entrenamiento y lotes de GPU. La búsqueda no devolvió ningún producto ni reporte de agentes de LLM en spot; el único artículo que lo afirma está fechado en enero de 2027 y es promocional (buscador).
- **Por qué no.** Un agente es casi puro tiempo de espera de red. Ahorrar hasta 90 % de un costo de cómputo que es una fracción del costo en tokens no mueve a nadie (inferencia con los números de la validación del equipo).
- **Reutiliza poco para mañana.** Exige varias máquinas y mover el estado, que no existe.
- **Frase.** "Corre tu flota en spot sin perder trabajo."
- **Mayor riesgo.** No hay comprador identificable.

### 4. Orquestador personal de agentes de código

- **Comparables y tracción.** La demanda más alta de la lista:
  - Conductor: USD 22 M de Serie A de Spark y Matrix (30 mar 2026), "enormous user growth (10x since January)" (extracto, https://conductor.build/blog/series-a). Meta la compró el 4 nov 2026 y la nube se apagó el 20 nov (extracto, https://techcrunch.com/2026/11/04/meta-acquires-ai-coding-startup-conductor/).
  - Estrellas hoy (API): ruflo 82.910, vibe-kanban 28.916, ccusage 19.748, gastown 19.006, claude-squad 8.930, claude-auto-resume 819.
  - Límites semanales de Claude Code desde agosto de 2025, dirigidos a quienes lo corrían "continuously in the background, 24/7" (extracto, https://techcrunch.com/2025/07/28/anthropic-unveils-new-rate-limits-to-curb-claude-code-power-users/).
- **Hueco.** Ninguno de los resultados prioriza la sesión interactiva sobre las de fondo bajo una cuota compartida (buscador).
- **Reutiliza poco.** El adaptador gobierna conversaciones de Pi Durable, no sesiones de Claude Code o Codex. Haría falta otro adaptador y un modelo real.
- **Frase.** "Tus agentes de fondo usan la cuota que no estás usando y se apartan cuando tú escribes."
- **Mayor riesgo.** El proveedor lo absorbe (ya entregó el auto-continue) y el espacio está lleno de herramientas con decenas de miles de estrellas.

### 5. Sesiones que duermen

- **Ya resuelto.** Cloudflare Agents: "consumes zero compute when hibernated", con el ejemplo de 10.000 agentes activos el 1 % del tiempo (extracto, https://developers.cloudflare.com/agents/concepts/long-running-agents/); el paquete `agents` tiene 3.728.946 descargas semanales (API). Pi Durable ya lo da por sí solo (el agente estacionado "holds no process", DECISIONES.md §1). Claude Managed Agents no cobraría el tiempo inactivo (buscador, guías de terceros: sin verificar).
- **Reutiliza.** La prueba de 1.000 en espera ya pasa.
- **Frase.** "Mil agentes esperando no ocupan nada."
- **Mayor riesgo.** No hay nada propio que vender: es una propiedad de la base. Sirve como diez segundos de demo, no como titular.

### 6. Supervisión humana

- **Ya resuelto.** `interrupt` en LangGraph, `waitForApproval()` en Cloudflare Workflows (extracto, misma página de Cloudflare), HumanLayer con 13.004 estrellas (API) y financiamiento contradictorio entre fuentes (buscador: sin verificar). En Pi hay demanda escrita: issue 10852, "Pi Durable support for client-side tool execution and tool approval", abierto el 12 oct 2026, 4 comentarios (API).
- **Reutiliza.** Espera y `wake`. Falta la bandeja, la semántica de aprobar o rechazar y los canales.
- **Frase.** "El agente espera tu aprobación sin ocupar nada."
- **Mayor riesgo.** Es una función que cada motor ya trae; el scheduler aporta poco.

### 7. Relevo

- **Comparables.** n8n: 213.204 estrellas (API) y USD 5.200 M de valoración con la inversión de SAP en mayo de 2026 (buscador). Es la categoría de automatización visual, con Zapier, Make, Retool y la minería de procesos.
- **Reutiliza.** Casi nada: lo que existe es un HTML con datos simulados, y el scheduler es una pieza menor del producto.
- **Frase.** "El mapa de lo que corre en tu empresa, con prioridad cuando compiten por un recurso."
- **Mayor riesgo.** No se instala el lunes, compra una gerencia y no un dev, y un demo simulado castiga el 25 % de Funcionalidad.

### 8. Qué pasó

- **Ya resuelto.** LangSmith, "More than 7,000 organizations" (extracto, https://www.langchain.com/blog/series-c, 13 nov 2026); Langfuse, 38.247 estrellas (API), comprada por ClickHouse el 16 ene 2026 (buscador).
- **Reutiliza.** El historial de eventos. Falta la repetición paso a paso y la interfaz.
- **Frase.** "Repite cualquier ejecución desde sus checkpoints."
- **Mayor riesgo.** Categoría con ganadores y sin ventaja propia.

### 9. Plazos y garantías

- **Demanda.** Hay relatos de agentes desbocados y una recomendación de AWS de fijar condiciones de término (buscador). La cifra de USD 47.000 que se repite en blogs está sin verificar. No encontré ningún producto con tracción cuyo titular sea esto.
- **Reutiliza.** Los plazos con cancelación limpia ya están hechos y probados.
- **Frase.** "Cada agente con hora límite y cancelación limpia."
- **Mayor riesgo.** Es una función, no un producto. Se queda como línea de la lista de capacidades.

### 10. Extensión del ecosistema Pi Durable

- **Tracción de la base.** pi: 125.765 estrellas y 16.297 forks (API). pi-durable: 1.825.979 descargas semanales (28 nov a 4 dic); por mes, 1.882 en septiembre, 2.783.290 en octubre y 6.324.832 en noviembre (API de npm).
- **Descuento obligatorio.** `pi-coding-agent` (8.349.711 semanales) no depende de pi-durable. Cloudflare `agents` y Vercel `durable-harness` lo declaran como dependencia par opcional (registro de npm). No pude atribuir las descargas ni estimar cuántos equipos lo hospedan por su cuenta.
- **Señales de anfitriones reales** (API, todos abiertos y con 0 o 1 reacción): 12512 (drenado), 12306 "hold restored work while admitting new requests" ("we want the operator to choose which eligible work resumes"), 10852 (aprobaciones), 12507 (Postgres, con un adaptador "in production"). El 12306 describe lo que el scheduler ya hace al reconciliar.
- **Alternativas hospedadas.** Cloudflare PiHarness y Vercel `durable-harness/pi` (directo, https://vercel.com/docs/schedules/agents/pi, actualizado el 4 nov 2026). Quien esté ahí no necesita esto.
- **En el catálogo de paquetes de pi** (5.361 paquetes) no aparece ninguno de cola, drenado o prioridad para Pi Durable (extracto, https://pi.dev/packages). `pi-spark` salió en una búsqueda como motor con leases sobre Postgres; su README dio 404: sin verificar.
- **Falta.** Quitar `"private": true`, publicar con scope y un README de diez líneas.
- **Frase.** "El scheduler que le falta a Pi Durable."
- **Mayor riesgo.** API experimental con 24 versiones en once semanas, y un mantenedor que puede incorporar el drenado cuando quiera (el issue está asignado).

### Lo que valida el rumbo actual

La cita primaria que DECISIONES.md daba por faltante existe: la documentación de prioridad de runs de LangGraph (beta, Agent Server 0.18.0, 12 nov 2026) dice "a burst of background runs makes an interactive chat wait behind them", y limita: "no running run is stopped", "Priorities do not age", "runs at less urgent priorities can wait indefinitely" (extracto, https://docs.langchain.com/langsmith/run-priority.md). El scheduler del equipo resuelve la primera limitación; el envejecimiento está diseñado en IDEA.md y no construido.

### Referentes del track

Kapso: "The fastest way to add official WhatsApp to your product" (extracto, https://kapso.com). usecroma.com devolvió 404: sin verificar. El eje "Bloques que todavía duelen" de HACKATHON.md nombra colas y rate limiting de forma literal.

## Inferencias (marcadas como tales)

### Tabla comparativa (opinión mía, 1 a 5)

| Dirección | Demanda demostrada | Diferenciación | Reutilización | Factible mañana | Suma |
|---|---:|---:|---:|---:|---:|
| 1. Desplegar sin matar agentes | 5 | 3 | 5 | 5 | 18 |
| Rumbo actual: preempción por prioridad | 3 | 4 | 5 | 5 | 17 |
| 10. Extensión de Pi Durable | 3 | 4 | 5 | 4 | 16 |
| 2. El cupo es la cuota | 5 | 3 | 4 | 3 | 15 |
| 5. Sesiones que duermen | 4 | 1 | 4 | 4 | 13 |
| 9. Plazos y garantías | 2 | 2 | 4 | 4 | 12 |
| 4. Orquestador personal | 5 | 2 | 2 | 2 | 11 |
| 6. Supervisión humana | 4 | 1 | 3 | 3 | 11 |
| 8. Qué pasó | 4 | 1 | 2 | 2 | 9 |
| 3. Flota en spot | 1 | 2 | 3 | 2 | 8 |
| 7. Relevo | 4 | 1 | 1 | 2 | 8 |

La diferenciación de la dirección 1 es 3 y no 2 porque el hueco existe solo dentro de Pi. La demanda del rumbo actual es 3 porque LangChain construyó la prioridad, pero nadie ha pedido en público la preempción.

### Las tres mejores

1. **Desplegar sin matar agentes.** Es lo único que todos los motores durables tuvieron que construir, tiene un issue abierto y un proyecto con nombre que lo pide en Pi, y el equipo lo tiene a dos líneas de distancia. No depende de cuántos agentes corras: basta uno largo.
2. **Extensión de Pi Durable.** No es otra función, es el empaque y el comprador: convierte "un scheduler" en "lo que instala el lunes quien hospeda Pi Durable". Responde tres issues abiertos con código que ya existe.
3. **El cupo es la cuota.** Es la respuesta directa a la duda del equipo y el dolor más extendido, pero mañana solo se puede simular y el contraargumento del gateway es fuerte.

**Elegiría 1 + 10, sin abandonar la preempción.** El producto es el mismo. Cambia la frase ("operación de agentes durables" en vez de "más agentes por máquina"), el comprador (quien hospeda Pi Durable en sus contenedores) y el orden de las escenas (deploy primero). La preempción deja de ser la razón de compra y pasa a ser lo que nadie más tiene. La cuota se anuncia como lo siguiente, o se muestra si queda construida.

### Por qué no un pivote de producto esta noche

Las direcciones con más demanda (4 y 2) son las que menos reutilizan o las que solo se pueden simular. Un demo simulado de un producto nuevo pierde en Funcionalidad (25 %) más de lo que gana en Impacto (35 %). El replanteo conserva todo lo probado.

### Cambios para la elegida, en orden de prioridad

**Pitch de 30 segundos (propuesta):**

> "Pi Durable hace que un agente sobreviva a una caída. Pero lo que pasa todos los días en producción no son caídas: es un deploy, un 429 y algo urgente. Hoy, en los tres casos, tus agentes largos mueren o hacen esperar a alguien. Nuestro scheduler usa los checkpoints de Pi Durable para que el agente ceda en un punto seguro: se drena antes del deploy, le da el paso a lo urgente en segundos y sigue después donde quedó. LangChain acaba de construir drenado y prioridad para LangGraph, y aun así su documentación dice que no detiene un run en curso. Pi Durable, con 125 mil estrellas, no tiene ninguna de las dos y hay un issue abierto que lo pide. No necesitas mil agentes: con cinco ya te pasa."

Quitar del pitch: "miles de agentes", "LangChain reconoce que desplegar cancela los runs" como estado actual, "nadie drena", y las descargas de npm como base instalada.

**Guion del demo:**

1. Deploy (40 s). Agentes de fondo corriendo. "Drenar": los pasos activos terminan, el panel muestra 0 activos. Se mata y se reinicia el proceso. "Reanudar": cada uno sigue en su paso siguiente. Decir el número del issue.
2. Urgente (40 s). La escena actual: límite 1, fondo de dos pasos, urgente en medio. Mostrar la espera medida.
3. Dormidos (15 s). 1.000 en espera, cero cupos ocupados, despertar uno.
4. Cuota (30 s), solo si está construida. Si no, una frase: "lo siguiente es que el mismo freno se active solo con un 429".
5. Instalación (15 s). El comando y los callbacks `runStep` y `recoverStep`.

Frase honesta obligatoria: "el modelo del demo es simulado y todo corre en un proceso; el scheduler y la recuperación son reales".

**Panel y código, por orden:**

1. Aceptar límite 0 en `/api/limit` y en el campo del panel; botón "Drenar / Reanudar" e indicador "0 activos, seguro para desplegar". Menos de una hora. Ensayar tres veces el ciclo drenar, matar, reiniciar.
2. Tarjeta "Espera de lo urgente" con el último valor y el p95, fusionando `src/stats.ts` de `feat/estadisticas`. Es el número de impacto. Los 178 s contra 6 s son de simulación y hay que decirlo.
3. Publicar: URL pública o video más repo, según lo que exija la plataforma. Hoy el servidor solo escucha en local.
4. Nombres de trabajos de dev (`nightly-evals`, `pr-review`, `incident-fix`) en vez de identificadores opacos, y cambiar el título "Panel de agentes · Pi Durable" por el nombre del producto.
5. Solo si sobra tiempo: pausa de admisiones hasta una hora guardada, con cuenta regresiva, para la escena de cuota.
6. Opcional, decisión del equipo: comentar en el issue 12512 con el enlace al repo como evidencia pública. El repo de pi cierra automáticamente los issues de contribuyentes nuevos; un comentario breve y técnico es lo único razonable.

No tocar: Relevo, la grilla de mil agentes como titular, spot, tiers de precio.

### Respuesta a la duda, en una frase

"Tienes razón: nadie compra más agentes por máquina. Lo que vendemos es que un deploy, un 429 o una urgencia no le cuesten trabajo a ningún agente, y eso le pasa al equipo que tiene cinco."

## Vacíos

- **Cuántos equipos hospedan Pi Durable por su cuenta.** Es el número que decide si la dirección 10 es un nicho de decenas o de miles. Las descargas no lo responden. Señal disponible: cuatro issues de anfitriones, todos con 0 o 1 reacción.
- **Nadie pidió la preempción en público.** La prioridad sí tiene evidencia primaria; la cesión de un run en curso solo tiene la simulación del equipo. Sigue faltando una cita de un usuario real; la hackathon es el lugar para conseguirla.
- **El drenado no está ensayado como tal.** `setLimit(0)` seguido de SIGTERM debería dejar todo en punto seguro, pero ninguna prueba cubre ese ciclo completo desde la API.
- **Nada corrió con un modelo real.** Latencia, 429 reales y caché tras la pausa siguen sin medir (lo dice la propia validación).
- **Sin verificar:** financiamiento de LiteLLM, Hatchet y DBOS; cifras de Inngest y Trigger.dev (solo buscador); facturación en reposo de Claude Managed Agents; estado actual de HumanLayer; `pi-spark`; usecroma.com; la adquisición de Portkey y la valoración de n8n y OpenRouter (solo buscador, varias fuentes coinciden).
- **No investigado:** inferencia local con una sola GPU, donde el cupo sí es hardware que un dev individual no puede ampliar. Encaja con el eje "inferencia local" del track y podría ser una sexta escena o un público futuro.
- **Requisitos de entrega.** Sigue sin saberse si exigen URL desplegada (DECISIONES.md §8). Condiciona el punto 3 de la lista de cambios.
- **El changelog de LangGraph se leyó hasta la mitad** (100.000 de 232.807 caracteres); las entradas anteriores a la v0.15.9 no se revisaron.
