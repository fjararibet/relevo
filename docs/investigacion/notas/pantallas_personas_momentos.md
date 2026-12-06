# Pantallas: personas y momentos de uso

Nota de método. Fecha de referencia: 5-dic-2026. Se leyeron `README.md`, `REQUISITOS.md`, `public/index.html`, `public/app.js`, `docs/scheduler.md`, `IDEA.md`, las secciones 6 y 7 de `DECISIONES.md`, `HACKATHON.md` y la propuesta de Relevo (`origin/feat/relevo-demo`). Las fuentes externas se leyeron de dos maneras, y la nota las distingue:

- **[texto]**: la cita se cotejó contra el texto bruto de la página o del PDF (descargado y buscado con `grep` o `pdftotext`).
- **[extracto]**: la cita llegó a través de WebFetch, que entrega un extracto hecho por un modelo pequeño. El sentido es fiable; la literalidad no se cotejó contra el HTML.

**Las personas de esta nota son hipótesis.** No hubo entrevistas ni observación de usuarios. Son lo que Nielsen Norman Group llama proto-personas: "a lightweight form of ad-hoc personas created with no new research", con el riesgo declarado de que "they are often an inaccurate representation of your users" [extracto] (https://www.nngroup.com/articles/persona-types/). Las frecuencias de uso de la tabla también son supuestos.

---

## Conclusión

1. **La pantalla inicial de hoy está hecha para quien prueba el scheduler, no para quien lo opera.** El lugar principal lo ocupan el formulario «Nuevo lote» (con duraciones en milisegundos) y el límite de cupos. Sirve al constructor y al ensayo del demo. No contesta la pregunta de ninguna otra persona en cinco segundos.
2. **El número que manda es la espera de lo urgente, no la ocupación.** El requisito 2 dice que el trabajo de fondo puede ocupar todos los cupos: el 100 % de ocupación es el estado normal del producto. El síntoma es «hay una urgente esperando, y lleva N segundos». La literatura de colas y de SRE coincide en vigilar la latencia y no el tamaño ni la saturación sola.
3. **Falta el dato que cuenta la historia: quién cedió a quién y cuánto esperó la urgente.** Hoy el historial lista eventos por ejecución (`yield`, `resume`, `step_start`) sin enlazar la urgente con la que cedió. Ese enlace es lo que necesitan el guardia, el análisis posterior y el jurado.
4. **Tres momentos se resuelven mejor fuera del panel:** lanzar la urgente durante un incidente (CLI o API), saber cuándo termina un trabajo (notificación) y drenar para desplegar (comando que bloquea e informa el progreso). Los orquestadores maduros lo hacen así.
5. **El jurado y el guardia necesitan la misma respuesta en cinco segundos:** qué está pasando, dicho en texto. Una sola pantalla sirve a los dos si el estado se lee sin interpretar una tabla. No hace falta una pantalla de demo aparte; basta un modo que oculte los formularios.
6. **Las lecturas de Relevo para gerencia no se pueden diseñar todavía.** La propia propuesta dice que hace falta una definición de éxito de negocio por flujo, y esa definición no existe. Operaciones y desarrollo sí se cubren con lo que el scheduler ya sabe.
7. **Pantallas que salen de esto:** (a) inicio de una sola pantalla con resumen; (b) detalle de una ejecución con su línea de tiempo; (c) historial filtrable; (d) simulador, separado del inicio; (e) vista de periodo para capacidad, que puede ser un reporte y no una pantalla en vivo. Fuera del panel: salida `--json`, un webhook de eventos y, cuando existan workers, un `drain` bloqueante.

---

## Hallazgos con fuente

### H1. Qué es un panel y para qué sirve

- Definición de Stephen Few: "A dashboard is a visual display of the most important information needed to achieve one or more objectives; consolidated and arranged on a single screen so the information can be monitored at a glance." Y sobre su alcance: "It quickly tells you what's happening, but not why it's happening [...] Diagnosis requires further investigation and detail." También: "The information on a dashboard must be tailored specifically to the requirements of a given person, group, or function; otherwise, it won't serve its purpose." [texto] — Few, "Dashboard Confusion", 20-mar-2004, https://www.perceptualedge.com/articles/ie/dashboard_confusion.pdf
- El libro de SRE define el panel como "An application (usually web-based) that provides a summary view of a service's core metrics", "prebuilt to expose the metrics most important to its users". [texto] — https://sre.google/sre-book/monitoring-distributed-systems/
- El mismo capítulo fija las dos preguntas del monitoreo: "Your monitoring system should address two questions: what's broken, and why?" El qué es el síntoma; el porqué, la causa. [texto] — misma URL.
- Los primeros errores de la lista de Few: "Exceeding the Boundaries of a Single Screen", "Supplying Inadequate Context for the Data", "Displaying Excessive Detail or Precision"; el décimo, "Ineffectively Highlighting What's Important". [texto, solo los títulos] — Few, "Common Pitfalls in Dashboard Design", feb-2006, https://www.perceptualedge.com/articles/Whitepapers/Common_Pitfalls.pdf
- NN/g distingue panel operativo de analítico: "Operational dashboards aim to impart critical information quickly to users as they are engaged in time-sensitive tasks"; los analíticos "don't have the same level of time sensitivity". [extracto] — Laubheimer, 18-jun-2017, https://www.nngroup.com/articles/dashboards-preattentive/
- Sarikaya y otros analizaron 83 paneles y hallaron siete grupos, entre ellos decisión estratégica, decisión operativa y paneles estáticos para dar contexto. "Operational dashboards describe the current and near past in terms of immediately quantifiable metrics that can be tied to their responsible entities." Y sobre audiencias mixtas: "The challenge of designing for users with different levels of visual and analytic literacy cannot be addressed by assuming fixed designs for singular audiences." [texto] — "What Do We Talk About When We Talk About Dashboards?", IEEE TVCG / InfoVis 2018 (año de la revista sin verificar), preprint en https://alper.datav.is/assets/publications/dashboards/dashboards-preprint.pdf

### H2. Orden de la información

- Shneiderman: "Overview first, zoom and filter, then details-on-demand." [texto] — "The Eyes Have It", IEEE Visual Languages 1996, https://www.cs.umd.edu/~ben/papers/Shneiderman1996eyes.pdf
- NN/g, divulgación progresiva: "Progressive disclosure defers advanced or rarely used features to a secondary screen". Dos condiciones: "You must get the right split between initial and secondary features" y "It must be obvious how users progress from the primary to the secondary disclosure levels." [extracto] — Nielsen, 3-dic-2006, https://www.nngroup.com/articles/progressive-disclosure/
- Grafana: "A dashboard should tell a story or answer a question"; "Dashboards should reduce cognitive load, not add to it"; paneles jerárquicos "with drill-downs to the next level"; "Avoid dashboard sprawl". [extracto] — https://grafana.com/docs/grafana/latest/dashboards/build-dashboards/best-practices/
- Atributos preatentivos: "2D position and length are the two preattentive attributes that can be naturally mapped onto quantity". El color "should only be used to reinforce information that is already communicated in a different way". [extracto] — https://www.nngroup.com/articles/dashboards-preattentive/
- Workbook de SRE: las consolas deben resaltar la excepción: "Ensure pages link to relevant monitoring consoles, and that consoles highlight where the system is operating out of specification." [texto] — https://sre.google/workbook/on-call/

### H3. Qué medir: señales doradas, USE y latencia de cola

- Las cuatro señales doradas: "latency, traffic, errors, and saturation. If you can only measure four metrics of your user-facing system, focus on these four." Saturación: "How 'full' your service is [...] many systems degrade in performance before they achieve 100% utilization". [texto] — https://sre.google/sre-book/monitoring-distributed-systems/
- Método USE: "For every resource, check utilization, saturation, and errors." Saturación es "the degree to which the resource has extra work which it can't service, often queued". [extracto] — https://www.brendangregg.com/usemethod.html
- Grafana resume la diferencia: "The USE method tells you how happy your machines are, the RED method tells you how happy your users are." [extracto] — URL de Grafana de H2.
- Sidekiq, para operadores de colas: "Instead, monitor the queue latency. Queue latency is the difference between when the oldest job was pushed onto the queue versus the current time." Advierte que vigilar el tamaño da falsos positivos cuando se encolan muchos trabajos de golpe. [extracto] — https://github.com/sidekiq/sidekiq/wiki/Monitoring

### H4. Guardia: cómo llega, con qué, y qué pregunta primero

- Tiempos de respuesta: "Typical values are 5 minutes for user-facing or otherwise highly time-critical services, and 30 minutes for less time-sensitive systems. The company provides the page-receiving device, which is typically a phone." [texto] — https://sre.google/sre-book/being-on-call/
- Dos modos de pensar bajo estrés: "Intuitive, automatic, and rapid action" frente a "Rational, focused, and deliberate cognitive functions"; el segundo "is more likely to produce better results". [texto] — misma URL.
- El workbook da ejemplos de contexto físico: para una caída con impacto en ingresos, 5 minutos y "within arm's reach of a charged and authenticated laptop"; para un lote atascado, 30 minutos. [texto] — https://sre.google/workbook/on-call/
- Lo primero al recibir la página es medir el impacto: "the on-call is tasked with assessing the impact to users." [texto] — misma URL.
- Estudio de Google (20 incidentes, entrevistas a quienes respondieron): en la fase de triage "The on-caller's goal is to assess the situation quickly by examining the situation's blast radius"; preguntas comunes: "Do I need to address this issue immediately, or can this wait?". Mitigar va antes que entender: "An on-caller will always try to mitigate the issue or 'stop the bleeding' before uncovering the root cause." En todas las entrevistas partieron por métricas de salud en serie temporal; "On-callers typically used logs and traces only after they identified a component as broken". Los SRE, de guardia por varios servicios, aplican "a more generic approach"; los ingenieros de producto "consult logs earlier". [texto] — Chan y Cooper, "Debugging Incidents in Google's Distributed Systems", ACM Queue, mar-abr 2020, https://research.google/pubs/debugging-incidents-in-googles-distributed-systems/ (PDF: https://storage.googleapis.com/gweb-research2023-media/pubtools/5646.pdf)
- Estudio de 30 incidentes (15 por entrevista, 15 de reportes públicos): "The ideal detection is automated, timely and provides a specific starting point for the investigation." La investigación "is strongly organized around the concept of an incident timeline". "When the needed information was not so readily available and integrated into dashboards, investigation was cognitively more difficult." Siete de los quince incidentes de la primera fase los precipitó un despliegue de código o configuración. [texto] — Sillito y Kutomi, 2020, https://arxiv.org/pdf/2008.11192
- La app móvil de PagerDuty muestra en su inicio "top open incidents" y permite reconocer, reasignar, escalar, agregar una nota y ejecutar una acción automatizada desde el teléfono. [extracto] — https://docs.pagerduty.com/get-started/mobile-app
- incident.io: quien está de guardia debe "Know who they can escalate to, and how". [extracto] — https://incident.io/guide/on-call/every-company-needs-on-call. Esa guía no cubre el diseño de alertas ni el uso en móvil.

### H5. Alertas: accionables y en niveles

- SRE: "Every time the pager goes off, I should be able to react with a sense of urgency. I can only react with a sense of urgency a few times a day before I become fatigued. Every page should be actionable." [texto] — https://sre.google/sre-book/monitoring-distributed-systems/
- SRE, contra la vigilancia a ojo: los equipos "carefully avoid any situation that requires someone to 'stare at a screen to watch for problems.'" [texto] — misma URL.
- Workbook: "All alerts should be immediately actionable. There should be an action we expect a human to take immediately after they receive the page that the system is unable to take itself." Y sobre niveles: "multiple categories of alerts allow for proportional responses." [texto] — https://sre.google/workbook/on-call/ y https://sre.google/workbook/monitoring/
- PagerDuty: "An alert is something which requires a human to perform an action." "Notifications are useful, but they shouldn't be waking people up under any circumstance." Un despliegue exitoso es un evento informativo que no notifica a nadie. Una alerta sin pasos de resolución ni enlace a un runbook: "Alerts with neither of these things are useless." [extracto] — https://docs.pagerduty.com/ops-guides/incident-response-guide/alerting-principles
- Datadog propone tres niveles: registro, notificación y página. "Whenever possible, build your pages around symptoms rather than causes." [extracto] — Lê-Quôc, 30-jun-2015, https://www.datadoghq.com/blog/monitoring-101-alerting/
- Grafana: "Alerts should be designed for the first responder, not the person who created the alert." "Every alert should clearly explain why it exists, what triggered it, and how to investigate." [extracto] — https://grafana.com/docs/grafana/latest/alerting/guides/best-practices/

### H6. Frescura y visibilidad del estado

- Workbook: "Data more than four to five minutes stale might significantly impact how quickly you can respond to an incident." [texto] — https://sre.google/workbook/monitoring/
- NN/g, primera heurística: "A lack of information often equates to a lack of control." "A better way to build trust is to explicitly communicate the current system's status." [extracto] — Harley, 3-jun-2018, https://www.nngroup.com/articles/visibility-system-status/
- Límites de tiempo de respuesta: 0,1 s se percibe instantáneo; 1 s mantiene el hilo de pensamiento; "10 seconds is about the limit for keeping the user's attention focused on the dialogue." [extracto] — Nielsen, 1993, https://www.nngroup.com/articles/response-times-3-important-limits/

### H7. Audiencias distintas, mismos datos

- Workbook: "high-level management may want to view quite different information than SREs. Be specific about creating dashboards that make sense to the people consuming the content." [texto] — https://sre.google/workbook/monitoring/
- Entre los usos del monitoreo, el de planificación es distinto del de alerta: "Gain insight into trends in resource usage or service health for long-term planning." [texto] — misma URL.
- FinOps separa a Liderazgo ("Decision-Making and Prioritization Authority") de Ingeniería ("Cost Management and Resource Optimization", "Monitoring and Alerting"). La página no enumera qué pregunta hace cada rol. [extracto] — https://www.finops.org/framework/personas/

### H8. Qué muestran y cómo se usan los paneles de orquestadores

- **Encuesta de usuarios de Airflow 2022** (210 respuestas; es el único estudio con usuarios de un panel de orquestador que se encontró). Usos de la interfaz: "Monitoring Runs" 95,9 %, "Accessing Task Logs" 89,8 %, "Manually triggering DAGs" 85,2 %. Vistas más usadas: "List of DAGs" 89,4 %, "Task Logs" 81,4 %, "DAG Runs" 80,4 %; Gantt 21,4 %. "The top area for improvement is still the Airflow web UI (49.5%)", seguida por más telemetría para monitoreo y alertas (48 %). El 23,6 % declaró no usar ningún monitoreo. El 54 % eran ingenieros de datos. [extracto; las cifras se pidieron dos veces y coincidieron] — https://airflow.apache.org/blog/airflow-survey-2022/
- Airflow hoy: "The Home Page provides a high-level overview of the system state and recent activity", con indicadores de salud de sus componentes y accesos directos a lo fallido y a lo que está corriendo. [extracto] — https://airflow.apache.org/docs/apache-airflow/stable/ui.html
- Temporal: la interfaz web "provides users with Workflow Execution state and metadata for debugging purposes". Parte de una lista filtrable de ejecuciones; el detalle ofrece el historial como línea de tiempo, compacto o JSON. [extracto] — https://docs.temporal.io/web-ui
- Slurm responde «cuándo empieza lo mío» y «por qué no avanza» en la terminal: `squeue --start` informa "the expected start time [...] for pending jobs" y el campo REASON da "The reason a job is in its current state." Distingue PREEMPTED de SUSPENDED: "Job has an allocation, but execution has been suspended and CPUs have been released for other jobs." [extracto] — https://slurm.schedmd.com/squeue.html
- Slurm resuelve «avísame cuando termine» con notificación: `--mail-type` "Notify user by email when certain event types occur", con valores BEGIN, END, FAIL, REQUEUE y TIME_LIMIT_80, entre otros. [extracto] — https://slurm.schedmd.com/sbatch.html
- Kubernetes expone la preempción al usuario a propósito: el campo `nominatedNodeName` "gives users information about preemptions in their clusters". Documenta la brecha entre pedir la preempción y arrancar: "there is usually a time gap between the point that scheduler preempts victims and the time that Pod P is scheduled." Y dedica una sección a confusiones: "Pods are preempted unnecessarily", "Pods are preempted, but the preemptor is not scheduled". [extracto] — https://kubernetes.io/docs/concepts/scheduling-eviction/pod-priority-preemption/
- El drenado es un comando que bloquea. Kubernetes: "Once it returns (without giving an error), you can power down the node". Nomad: "By default the `node drain` command blocks until a node is done draining and all allocations have terminated", e imprime cada asignación que migra. [extracto] — https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/ y https://developer.hashicorp.com/nomad/docs/commands/node/drain

### H9. Primer uso de una herramienta para devs

- Postman llama al tiempo hasta la primera llamada "the most important metric you'll need for a public API"; esa primera llamada es "the first payoff a developer receives". Matiza: "can be the most important API metric, but it's not the only one." Es la opinión de un proveedor; la página no trae mediciones. [extracto] — 22-jul-2021, https://blog.postman.com/the-most-important-api-metric-is-time-to-first-call/
- Estados vacíos: "Totally empty states cause confusion about how and whether the system is working." Pueden "provide direct pathways for getting users started with key tasks." [extracto] — Kaplan, 19-sep-2021, https://www.nngroup.com/articles/empty-state-interface-design/
- En la web general: "To gain several minutes of user attention, you must clearly communicate your value proposition within 10 seconds." Los datos son de páginas web, no de herramientas de operación. [extracto] — Nielsen, 11-sep-2011, https://www.nngroup.com/articles/how-long-do-users-stay-on-web-pages/

### H10. Terminal, pantalla de pared y notificaciones

- Guía de CLI: "Make it easy to see the current state of the system." "If you change state, tell the user." "Display output as formatted JSON if --json is passed." "Show progress if something takes a long time." "Print something to the user in <100ms." [extracto] — https://clig.dev/
- Pantalla de pared: Grafana ofrece listas de reproducción y modo quiosco "to build situational awareness or to present your metrics to your team or visitors"; en quiosco "The main menu, navigation bar, and dashboard controls are hidden." [extracto] — https://grafana.com/docs/grafana/latest/dashboards/create-manage-playlists/
- Slack: los webhooks entrantes son "a way to post messages from apps into Slack" con un JSON, y admiten bloques de formato y componentes interactivos. [extracto] — https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/

### H11. El jurado

- Reglas del evento (ya en el repo): en la fase 1, uno o dos jueces ven pitch y demo en la mesa. Funcionalidad pesa 25 %: "¿El flujo principal funciona de principio a fin (no solo slides)?". El reto pide herramientas "que otro equipo instale el lunes". — `docs/investigacion/HACKATHON.md`
- Un juez de hackathones, en su blog: "A working demo, live, on the judge's screen or the team's laptop, beats a more ambitious project shown as slides almost every time." "Rehearse the opening thirty seconds out loud [...] That is where the score is set." Es la experiencia de una persona en tres eventos, no un estudio. [extracto] — https://dev.to/kurbaitaev/what-judges-actually-score-notes-from-a-year-of-hackathon-judging-3p4l

### H12. Estado del producto que condiciona las pantallas

- `main` implementa el MVP de `REQUISITOS.md`: un proceso, dos prioridades (urgente y de fondo), cupos y una página local. No hay workers, ni drenado, ni latidos en `src/`. `IDEA.md` describe el diseño con tres workers, `ap drain` y recuperación por latido.
- El panel consulta `/api/state` una vez por segundo. El snapshot trae `limit`, `occupied`, `available`, `queue`, `events` y `runs`. Cada evento tiene `seq`, `id`, `type`, `step` y `time`. No hay campo que enlace una cesión con la urgente que la provocó, ni tiempos de espera calculados. — `docs/scheduler.md`
- El estado `cancelling` y los eventos de plazo existen; el panel los muestra como filas del historial.
- La rama `origin/feat/estadisticas` agrega `src/stats.ts`, con cálculos de dimensionamiento (espera p95 estimada de una urgente según duración del paso y cupos) y de costo por pérdida de caché. No está en `main` y no se revisó a fondo.
- Relevo define tres lecturas del mismo mapa (gerencia, operaciones, desarrollo) y un recorrido empresa → área → flujo → paso → ejecución. Dice que la pantalla inicial "debe responder qué está ocurriendo y dónde conviene mirar" y que "El color ayuda a localizarla y el texto explica qué significa". Reconoce que para gerencia "cada flujo necesita una definición de éxito de negocio".

---

## Inferencias

Todo lo que sigue es razonamiento propio a partir de los hallazgos. Nada de esto se validó con usuarios.

### I1. Tabla persona × momento × preguntas × vista × frecuencia

La columna de frecuencia es un supuesto. «Guardia» y «mantenedor» pueden ser la misma persona en un equipo chico; se separan porque llegan con preguntas y dispositivos distintos.

| Persona (hipótesis) | Momento | Preguntas que debe responder | Vista que implica | Frecuencia supuesta |
|---|---|---|---|---|
| Quien instala por primera vez | Instalación y primer uso | ¿Arrancó? ¿Está conectado? ¿Qué hago ahora? ¿Vi una preempción con mis ojos? | Terminal: la salida de `npm start` con la dirección. Panel: estado vacío que explica y ofrece el escenario de aceptación en un clic (1 cupo, uno de fondo, uno urgente) | Una vez por persona |
| Quien mantiene la flota | Vigilancia rutinaria | ¿Todo normal? ¿Hay urgentes esperando? ¿Cuántos cupos ocupados? ¿Algo atascado cediendo o cancelando? ¿Fallas desde ayer? | Inicio de una pantalla. Lo deseable es no mirar: una alerta cuando una urgente espera más de un umbral | Diaria, segundos |
| Quien está de guardia | Incidente urgente | ¿Mi urgente ya corre? Si no, ¿cuánto lleva esperando y quién va a ceder? ¿Cuándo llega esa ejecución a su punto seguro? ¿Tengo que intervenir? | CLI o API para lanzar, con el estado en la respuesta. Notificación «arrancó tras N s». En el panel: franja de urgentes arriba y detalle de la ejecución, legibles en celular | Rara; es la de mayor costo si falla |
| Quien mantiene la flota | Despliegue con drenado | ¿Cuántas ejecuciones siguen activas? ¿Cuáles no llegan aún al punto seguro? ¿Ya es seguro reiniciar? ¿Dónde retomaron? | Comando que bloquea, imprime el progreso y termina con código de salida. Panel como apoyo. En el MVP de un proceso equivale a poner el límite en cero y esperar que `occupied` llegue a cero | Por despliegue |
| Guardia o mantenedor | Caída de un worker o del proceso | ¿Qué se cayó y cuándo? ¿Qué ejecuciones estaban activas? ¿Se reanudaron y desde qué paso? ¿Alguna herramienta quedó interrumpida sin repetirse? ¿Debo hacer algo? | Alerta fuera de la app con resumen y enlace. Panel: evento de recuperación con las ejecuciones afectadas y su paso | Rara |
| Mantenedor o guardia | Análisis posterior («qué pasó anoche») | ¿Qué pasó, en orden? ¿Cuánto esperó cada urgente? ¿Quién cedió a quién y cuántas veces? ¿Qué falló o venció su plazo? ¿Se repitió trabajo? | Historial filtrable por rango, tipo e identificador. Línea de tiempo por ejecución. Exportación por API | Tras cada incidente; semanal |
| Quien lanzó un trabajo | Seguimiento de su ejecución | ¿En qué estado está? ¿Por qué no avanza? ¿En qué paso va de cuántos? ¿Cuándo termina? ¿Perdió trabajo al ceder? | `ap ps` y `ap status <id>`. Notificación al terminar o fallar. Enlace directo al detalle de la ejecución | Por trabajo; varias al día |
| Quien lidera el equipo | Planificación de capacidad y costo | ¿Alcanzan los cupos? ¿Cuánto esperan las urgentes (mediana y p95)? ¿Cuánto se preempta y cuánto retrasa al trabajo de fondo? ¿Qué cambia si subo o bajo el límite? | Vista de periodo, analítica. Puede ser un reporte. La rama de estadísticas apunta aquí | Semanal o mensual |
| Jurado o visitante | Demostración (3 min) | ¿Qué es esto? ¿Qué problema resuelve? ¿Qué acaba de pasar? ¿Es real? ¿Cuánto mejora? | El mismo inicio, legible a dos metros, con el estado en una frase y la espera de la urgente con y sin preempción. Modo que oculta formularios | Una vez |
| Relevo: gerencia | Revisión diaria o semanal | ¿Qué resultado de negocio está pendiente, de qué área, y cuánto falta para su hora límite? | Resumen por área; quizás un informe enviado y no una pantalla | Diaria o semanal |
| Relevo: operaciones | Vigilancia e incidente | ¿Qué flujo corre, espera, está en pausa o falló? ¿Qué pasó en el último intento? | Mapa con conteos por estado y lista de excepciones; baja hasta la ejecución | Continua |
| Relevo: desarrollo | Construcción y depuración | ¿Qué recibió este paso, qué devolvió, de qué depende y qué puedo conectar después? | Detalle de paso y editor de flujo | Al construir o depurar |

### I2. Las preguntas que la pantalla inicial debe contestar sin hacer clic

Ordenadas de arriba hacia abajo. Entre paréntesis, la señal dorada a la que corresponde cada una (la correspondencia es una traducción propia de H3).

1. **¿El sistema está vivo y lo que veo es reciente?** Estado de conexión y hora del último dato. Ya existe el indicador «En vivo» / «Sin conexión · Reintentando»; falta la hora del último dato. (H6)
2. **¿Hay algo urgente esperando ahora, y cuánto lleva?** Un número y la espera de la más antigua. Es la latencia del producto. Si es cero, decirlo: «Ninguna urgente en espera». (latencia; H3, Sidekiq)
3. **¿Cuánta capacidad queda?** Ocupados sobre el límite. Ya existe. Lleno no es alarma. (saturación)
4. **¿Quién ocupa los cupos y quién está por ceder?** Una fila por cupo: ejecución, prioridad, paso, y la marca «cede al guardar este paso» cuando hay una urgente esperando. Hoy no existe: los cupos son dos números.
5. **¿Qué espera en cola, por prioridad, y cuántas están en espera durable?** Conteos primero; la lista después. Con 1.000 ejecuciones en espera, la lista no dice nada y el conteo sí. (tráfico)
6. **¿Algo falló, venció su plazo o lleva demasiado cancelando?** Excepciones resaltadas, con conteo desde el arranque o en la última hora. (errores)
7. **¿Qué fue lo último importante que pasó?** Una frase: «bg-12 cedió su cupo en el paso 3; urg-4 arrancó tras 4,2 s; bg-12 retomó en el paso 4». Es el dato que hoy falta (H12).
8. **¿Cuánto esperan las urgentes con preempción?** Mediana y máximo de la sesión. En el demo se compara con la corrida sin preempción; es el número principal del pitch según `DECISIONES.md` §6.

Las ocho caben en una pantalla si el formulario de lotes baja o pasa a una sección «Simulador», y si el historial completo queda como segundo nivel.

### I3. Qué momentos se resuelven mejor fuera del panel

| Momento | Mejor canal | Por qué |
|---|---|---|
| Lanzar la urgente durante un incidente | CLI o API, con respuesta que diga el estado («en cola detrás de 0 urgentes; cederá bg-12») | Quien está de guardia llega desde una página, con el celular y luego la terminal, y tiene minutos (H4). Abrir un formulario web es un paso de más. Además, en producción la urgente la lanza otro sistema, no una persona |
| Saber si lo urgente arrancó | Notificación con el tiempo de espera y un enlace | Evita que alguien mire la pantalla esperando (H5) |
| Saber cuándo termina mi trabajo | Notificación de término o falla (webhook; Slack como primer destino) y `ap status` | Es el patrón de Slurm (H8). Nadie abre un panel para esperar |
| Drenar para desplegar | Comando que bloquea, informa el progreso y devuelve código de salida | Es el patrón de Kubernetes y Nomad (H8), y se puede encadenar en el script de despliegue |
| Caída y recuperación | Alerta en niveles: página si quedó una urgente sin correr o la recuperación no cerró; notificación si se recuperó sola; registro siempre | PagerDuty y Datadog (H5): lo que no pide acción no despierta a nadie |
| Vigilancia rutinaria | Alerta por síntoma: «urgente esperando más de N s», «ejecución cancelando más de N s» | SRE: nadie debe mirar una pantalla para enterarse (H5). El síntoma es la espera, no los cupos llenos |
| Planificación de capacidad | Exportación por API y reporte | Es trabajo analítico, sin urgencia (H1, H7) |
| Instalación | Terminal y README | El primer resultado tiene que salir del comando de arranque (H9) |

Donde el panel sí es el mejor canal: entender qué es la preempción la primera vez, el vistazo rutinario, el análisis posterior con línea de tiempo y la demostración.

Para la entrega del 6-dic, lo barato de esta lista es: `/api/state` ya existe y sirve de API de lectura; un webhook con tres eventos (urgente arrancó, ejecución terminó o falló, recuperación tras reinicio) demuestra el uso fuera del panel sin construir una CLI completa.

### I4. Principios para ordenar la información, con su fuente

1. **Una pantalla, y resumen primero.** Lo más importante cabe sin desplazarse; el detalle queda a un clic. Fuente: Few (H1), Shneiderman y NN/g (H2).
2. **Síntoma arriba, causa abajo.** Arriba, lo que duele (urgentes esperando, fallas). Abajo y a demanda, el porqué (historial, pasos, eventos). Fuente: SRE y Few (H1).
3. **Cada bloque responde una pregunta que se puede nombrar.** Si no se puede decir qué pregunta contesta, sobra. Fuente: Grafana (H2).
4. **Medir la espera, no solo la ocupación.** La latencia de la cola urgente es la señal principal; la ocupación acompaña. Fuente: SRE, USE y Sidekiq (H3).
5. **Lo normal no llama la atención; la excepción sí.** Cupos llenos en gris; urgente esperando más del umbral, falla o cancelación larga, resaltadas. Fuente: Few, error 10 (H1); workbook (H2).
6. **El estado se dice en texto; el color solo refuerza.** Cantidades con longitud o posición, no con área ni con color solo. Fuente: NN/g (H2); coincide con Relevo (H12).
7. **Alertas accionables y en tres niveles.** Página si alguien debe actuar ya; notificación si puede esperar; registro para lo demás. Cada alerta dice qué pasó, por qué importa, qué hacer, y enlaza al detalle. Fuente: SRE, PagerDuty, Datadog y Grafana (H5).
8. **Nadie debe mirar la pantalla para enterarse.** El panel sirve cuando alguien llega con una pregunta, no como vigía. Fuente: SRE (H5).
9. **La frescura se ve.** Hora del último dato y estado de conexión siempre visibles; un dato viejo se marca como viejo. Fuente: workbook y NN/g (H6).
10. **La investigación se organiza como línea de tiempo.** Eventos en orden, con hora, filtrables, y con los cambios de configuración (límite de cupos, reinicios) en la misma línea. Fuente: Sillito y Kutomi; Chan y Cooper (H4).
11. **La preempción se explica sola.** Cada cesión dice quién cedió, a quién, en qué paso y cuánto tardó. Fuente: Kubernetes y Slurm exponen esto de forma deliberada (H8).
12. **Mismos datos, vistas distintas por audiencia.** No una pantalla que mezcle operación, análisis y gerencia. Fuente: workbook (H7), Few y Sarikaya (H1).
13. **El primer uso enseña y lleva a la primera acción.** El estado vacío explica qué se verá y ofrece el escenario de prueba. Fuente: NN/g y Postman (H9).
14. **La CLI muestra el estado, avisa los cambios y ofrece JSON.** Fuente: clig.dev (H10).

### I5. Riesgos de diseñar para la persona equivocada

- **Diseñar para quien construye (riesgo ya materializado).** El inicio actual es un banco de pruebas: formulario de lotes, milisegundos, «Opciones de prueba». Un visitante ve un formulario y dos números; no ve un sistema operando. No hay que borrarlo: hay que sacarlo del primer plano.
- **Diseñar solo para el jurado.** Animaciones y tarjetas que se mueven pueden ganar la mesa, pero la rúbrica pregunta si otro equipo lo instala el lunes. Un panel que parece una pieza de demo contradice el pitch. La salida es que lo vistoso sea el dato real: la frase de la cesión y el contador de espera.
- **Diseñar para el guardia como si mirara el panel.** Llega desde una alerta, con el celular, con cinco minutos y bajo estrés (H4). Si la respuesta a «¿arrancó lo mío?» exige abrir el escritorio y leer una tabla de cinco columnas, el producto falla en su caso central. Para esa persona se diseñan la notificación y el detalle de la ejecución, no una pantalla de pared.
- **Tratar los cupos llenos como alarma.** Viene de copiar paneles de infraestructura. Aquí la saturación es el diseño (requisito 2). Pintarla de rojo enseña a ignorar el rojo; es la fatiga que describe SRE (H5).
- **Diseñar para gerencia sin definición de éxito.** La lectura de gerencia de Relevo pide resultado de negocio y hora límite. Con los datos de hoy solo se pueden mostrar estados técnicos con etiquetas de negocio, y eso afirma más de lo que se sabe.
- **Diseñar para quien lidera con cifras de costo que no se midieron.** `main` corre un modelo local sin costo. Mostrar dólares exige precios supuestos; la rama de estadísticas ya advierte que hay que confirmarlos. Si se muestran, van marcados como estimación.
- **Diseñar para «miles de agentes» antes de tener diez reales.** Con mil filas, las listas dejan de servir y hacen falta conteos y filtros. Pero optimizar el inicio para mil esconde la historia de una sola preempción, que es lo que se entiende en cinco segundos.
- **Una pantalla para todos.** Juntar operación, análisis, simulador y gerencia en una vista no sirve bien a nadie. Few pide que el panel esté hecho a la medida de una función; Sarikaya advierte contra diseños fijos para audiencias únicas cuando las audiencias se mezclan (H1). Se atribuye a Alan Cooper la idea del «usuario elástico»; esa fuente está sin verificar.
- **Creer en las propias personas.** Son supuestos del equipo. NN/g advierte que las proto-personas suelen ser inexactas. El guardia y el mantenedor pueden ser la misma persona, y quien lanza la urgente puede ser un sistema.

### I6. Dispositivo y contexto

| Contexto | Quién | Qué necesita ahí | Consecuencia |
|---|---|---|---|
| Escritorio | Mantenedor, análisis posterior, capacidad, primer uso | Inicio completo, historial, detalle | Es el contexto principal del panel |
| Celular de guardia | Guardia | La alerta con la respuesta y un enlace; al abrirlo, la franja de urgentes y el detalle de una ejecución | No hacer una app. Que el inicio y el detalle se lean en pantalla angosta: las tablas de cinco columnas no cumplen |
| Pantalla de pared o proyector | Equipo, jurado | Estado legible de lejos, sin controles | Un modo (parámetro en la dirección) que oculte formularios y agrande el resumen. Sirve también al demo |
| Terminal | Mantenedor, autor del trabajo, guardia | Estado, lanzar, drenar; salida JSON | Es donde vive el usuario dev. El panel no debe ser la única puerta |
| Notificaciones | Guardia, autor del trabajo | Eventos que piden acción o cierran una espera | Un webhook genérico primero; Slack es un destino de ese webhook |

### I7. Lo que esto pide al backend

- Enlazar la cesión con su causa: en el evento `yield`, el identificador de la urgente que la provocó; o un evento «preempción» con los dos identificadores.
- Tiempo de espera por ejecución: hora de entrada a la cola y hora del primer `step_start`. Con eso salen las preguntas 2, 7 y 8 de I2.
- Conteos por estado en el snapshot, para no depender de la lista paginada.

No se revisó cuánto cuesta cada cambio en `src/scheduler.ts`.

---

## Vacíos

- **No hay investigación con usuarios de este producto.** Ninguna persona, pregunta ni frecuencia de esta nota se validó. Lo más barato antes de la entrega: preguntar a tres o cuatro equipos o mentores del evento qué mirarían primero y desde qué dispositivo. Eso también cubre la cita real que `DECISIONES.md` §6 pide conseguir.
- **No se encontró ningún estudio de usuarios de paneles de schedulers de agentes de IA.** Lo más cercano es la encuesta de Airflow de 2022: 210 respuestas, mayoría de ingenieros de datos, ya antigua. No se buscaron las ediciones posteriores.
- **Uso del celular en guardia:** no se encontró una cifra primaria de qué fracción de las alertas se atiende desde el teléfono. Solo consta que el dispositivo que recibe la página es normalmente un teléfono (SRE) y lo que la app de PagerDuty permite.
- **incident.io:** se leyó solo el capítulo de fundamentos de guardia. No trata diseño de alertas ni contexto móvil. No se leyó documentación de producto.
- **Few:** se leyeron dos artículos, no el libro *Information Dashboard Design*. Del segundo solo se cotejaron los títulos de los errores.
- **"My Philosophy on Alerting" de Rob Ewaschuk:** no se pudo leer (el documento exige sesión). El capítulo 6 del libro de SRE recoge sus ideas, pero esa relación no se verificó aquí.
- **Tiempo hasta el primer valor:** la única fuente leída es un artículo de Postman, que es opinión de proveedor y no trae datos. No se encontró un estudio que relacione ese tiempo con adopción.
- **Jurado:** la única fuente externa es el blog de un juez. No se sabe quién evalúa el Track 05, cuánto dura el pitch en mesa ni desde qué pantalla mirarán. Sigue sin verificar, como en `DECISIONES.md` §7.
- **Citas marcadas [extracto]:** no se cotejaron contra el HTML. Antes de usarlas en una lámina o en el pitch, abrir la URL y confirmar la frase.
- **Cooper y el «usuario elástico»:** sin verificar.
- **Brecha entre IDEA y `main`:** los momentos de drenado y de caída de un worker dependen de la arquitectura con varios workers, que no está en `main`. No se revisaron las demás ramas para saber si llega a la entrega.
- **Relevo:** no se abrió el prototipo `relevo.html` ni el cuestionario; solo la propuesta.
- **Accesibilidad y contraste del panel actual:** fuera del alcance; no se revisó `styles.css`.
