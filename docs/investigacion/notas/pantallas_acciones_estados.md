# Pantallas, acciones y estados del panel

Nota de método. Fecha de referencia: 5-dic-2026. Se leyeron `README.md`, `REQUISITOS.md`, `docs/scheduler.md`, `public/index.html`, `public/app.js`, `src/http.ts`, `src/scheduler.ts` (parcial), `src/server.ts`, `IDEA.md` §4.5 y §7, y `notas/panel_en_vivo_frontend.md` §7. Las páginas web se leyeron con WebFetch, que devuelve un resumen hecho por un modelo pequeño: las citas entre comillas son las que entregó esa herramienta y conviene abrir la URL antes de repetirlas en público. Lo que no se pudo confirmar en fuente primaria va marcado "sin verificar". Una comprobación se ejecutó en local (la capa `src/http.ts` con un backend falso, sin instalar dependencias ni tocar el repo); el resto es lectura.

Hay dos productos en los documentos y la nota los distingue. El **MVP en `main`** es un proceso, dos prioridades, un límite global de cupos y sin workers. El **diseño de `IDEA.md`** tiene workers, P0–P5, `preemptible` y `ap drain`. Las acciones que dependen del segundo se marcan como tales.

## Conclusión

1. **La versión publicada tiene que distinguir lectura de escritura en el servidor, no en los botones.** Hoy la API no tiene autenticación, acepta un lote de 1.000 agentes de 100 pasos de cualquiera que llegue al puerto y devuelve el historial completo en cada consulta. Los paneles de referencia que ofrecen solo lectura lo aplican en el servidor (Temporal rechaza las escrituras en su API HTTP; bull-board responde 405) y bull-board advierte expresamente que ocultar un botón no bloquea la ruta.
2. **Publicar detrás de HTTPS rompe hoy todos los formularios del panel.** `src/http.ts` compara la cabecera `Origin` con `'http://' + Host`. Con un proxy TLS delante el navegador envía `https://…` y el servidor responde 403 "Origen desconocido". Comprobado en local sobre la capa HTTP. La misma comprobación no protege nada: una petición sin `Origin` (curl) pasa.
3. **El jurado no debe llenar formularios para ver la preempción.** El recorrido del README exige fijar el límite en 1, lanzar un lote con 5.000 ms por paso y lanzar otro urgente antes de que termine el primer paso. La página, vacía, solo dice "Aún no hay eventos". Hace falta un botón que ejecute el escenario con parámetros fijos y lo narre.
4. **Las acciones del producto se dividen en dos familias con protecciones opuestas.** Pausar, reanudar, despertar, bajar el límite y drenar no pierden trabajo: son el argumento del producto y deben costar un clic, con vista previa del efecto y deshacer, sin diálogo. Cancelar, la pausa forzada y acortar un plazo sí pierden trabajo: confirmación con consecuencia concreta, y escribir el nombre o la cantidad solo cuando afectan a muchas ejecuciones.
5. **Faltan cuatro piezas baratas antes que cualquier acción nueva:** el actor y las acciones de operador en el historial (hoy un cambio de límite no deja rastro), un botón "Despertar" por fila en vez de copiar el ID a mano, el estado "ocupados por encima del límite" explicado, y una pausa de admisiones propia (el núcleo acepta límite 0, la API HTTP no).
6. **Drenar, cancelar en lote, cambiar prioridad y cambiar plazos se quedan en CLI o API para la entrega.** La paleta de comandos y las alertas a Slack no entran.

## Hallazgos con fuente

### Estado actual del repo (lectura de código y una prueba local)

- La API HTTP tiene cuatro rutas: `GET /api/state`, `POST /api/limit` (entero de 1 a 64), `POST /api/wake` (`{id}`; 409 si la ejecución no está esperando) y `POST /api/batches` (cantidad 1–1.000, pasos 1–100, `stepMs` 1–60.000, plazo y espera opcionales). No hay cancelar, pausar, reanudar, cambiar prioridad, drenar, marcar no interrumpible ni cambiar el plazo después del envío. — `src/http.ts`
- No hay autenticación ni roles. El servidor escucha solo en `127.0.0.1`, así que publicar exige un proxy o un túnel. — `src/server.ts`
- Prueba local (Node 22.23, `createHttp` con controles falsos): `POST /api/limit` con `Origin: http://host` → 200; con `Origin: https://host` → 403 `{"error":"Origen desconocido."}`; sin cabecera `Origin` → 200; `{"limit":0}` → 400; lote de 1.000 × 100 sin `Origin` → 201. El repo pide Node ≥ 24.12; la lógica probada no depende de la versión.
- `Scheduler.setLimit(0)` existe y "pausa las admisiones", pero la ruta HTTP impone mínimo 1 y el campo del panel también. — `docs/scheduler.md`, `src/http.ts`, `public/index.html`
- Al bajar el límite "los pasos activos conservan sus cupos hasta llegar al punto seguro. Por eso `occupied` puede superar temporalmente el nuevo límite". El panel muestra "Ocupados" y "Disponibles" sin explicar ese caso. — `docs/scheduler.md`, `public/index.html`
- El núcleo ya tiene los estados `cancelling` y `cancelled`, el evento `cancel_requested` y el callback `cancelParked`, usados solo al vencer un plazo. No hay método público de cancelación manual. — `src/scheduler.ts`
- Los eventos guardan `seq`, `id`, `type`, `step` y `time`. No guardan actor ni origen. `setLimit` no escribe ningún evento; el envío de un lote solo deja un `queued` por ejecución. — `src/scheduler.ts`
- `snapshot()` devuelve todos los eventos y todas las ejecuciones sin límite, y el panel lo pide una vez por segundo. La cola se pinta como una lista con todos los ID. — `src/scheduler.ts`, `public/app.js`
- Durante la reconciliación tras un reinicio "las admisiones quedan suspendidas", y un `runtime_error` o `recovery_error` "conserva el cupo" hasta cerrar y reabrir el scheduler. El panel no tiene un estado visible para ninguno de los dos. — `docs/scheduler.md`
- Estados que el panel ya cubre: "Conectando", "En vivo", "Sin conexión · Reintentando", "Esperando datos…", "Aún no hay eventos.", "Aún no hay ejecuciones.", "Sin ejecuciones en cola.", "Enviando…" y "No se pudo confirmar la solicitud." con el mensaje del servidor. La petición tiene un tiempo límite de 10 s. — `public/app.js`

### Cómo ubican y nombran las acciones los productos de referencia

**Temporal**
- Desde la UI una ejecución puede "request a Cancellation", recibir un Signal o un Update (cada uno con un diálogo que toma un valor JSON), y "Reset and Terminate directly from the UI". Hay un botón "Start Workflow Like This One" que precarga los valores. — https://docs.temporal.io/web-ui
- Cancelar y terminar son dos verbos distintos: cancelar "records a `WorkflowExecutionCancelRequested` event" y deja correr la limpieza; "Workflow code cannot see or respond to terminations". — https://docs.temporal.io/cli/workflow
- Las operaciones en lote se seleccionan con `--query`; `--reason` es "Reason for batch operation… Defaults to user name"; `--yes` es "Don't prompt to confirm… Only allowed when --query is present"; `--rps` limita el ritmo. Existen `temporal workflow pause` y `unpause`, marcados como experimentales, con `--reason`. — https://docs.temporal.io/cli/workflow
- La UI tiene interruptores por acción y uno global: `disableWriteActions` ("disable every action in the Web UI that changes a Workflow Execution or Activity"), que además hace que el servidor de la UI rechace las escrituras en su API HTTP; y `workflowTerminateDisabled`, `workflowCancelDisabled`, `workflowSignalDisabled`, `workflowResetDisabled`, `batchActionsDisabled`, `startWorkflowDisabled`. Todos valen `false` por defecto. — https://docs.temporal.io/references/web-ui-configuration
- El diálogo exacto de las acciones en lote en la UI (confirmación, conteo): sin verificar; la doc de la UI no lo describe.

**Nomad**
- "Drain mode prevents any new tasks from being allocated to the node, and begins migrating all existing allocations away." Plazo por defecto de 1 hora (`-deadline`), `-force` para retirar de inmediato, `-no-deadline`, `-disable` para detener el drenaje, `-m` para un mensaje que queda en los metadatos del drenaje y `-yes` para saltar la confirmación. "Canceling the node drain command will not cancel the drain." — https://developer.hashicorp.com/nomad/commands/node/drain
- La elegibilidad (dejar de asignar) es una acción separada del drenaje: "While draining, a node will always be ineligible for scheduling", y se recomienda desactivar la elegibilidad de todos los nodos antes de drenar varios. El monitor avisa "Ctrl-C to stop monitoring: will not cancel the node drain". — https://developer.hashicorp.com/nomad/docs/manage/migrate-workloads
- Cómo se presenta el drenaje en la UI web de Nomad (botón, opciones, confirmación): sin verificar; el tutorial de la UI devolvió 404 y las búsquedas solo dieron la referencia del CLI.

**Kubernetes**
- `kubectl drain` marca el nodo como no planificable y desaloja los pods: "The given node will be marked unschedulable to prevent new pods from arriving." Se niega a continuar ante casos dudosos salvo con banderas explícitas: `--force` ("Continue even if there are pods that do not declare a controller"), `--delete-emptydir-data`, `--ignore-daemonsets`. `--disable-eviction` "will bypass checking PodDisruptionBudgets, use with caution". Tiene `--dry-run`, `--grace-period` y `--timeout`. — https://kubernetes.io/docs/reference/kubectl/generated/kubectl_drain/
- Deshacer es otro comando: `kubectl uncordon`. Los drenajes respetan los PodDisruptionBudget: los que dejarían menos réplicas sanas que el presupuesto "are blocked". — https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/
- En Kubernetes, `preemptionPolicy: Never` significa que el pod **no desaloja a otros**: "they cannot preempt other pods… Non-preempting pods may still be preempted". Es el sentido contrario al `--no-preempt` de `IDEA.md`, que significa "a este no lo interrumpan". La misma página advierte: "a malicious user could create Pods at the highest possible priorities, causing other Pods to be evicted/not get scheduled", y recomienda cuotas. — https://kubernetes.io/docs/concepts/scheduling-eviction/pod-priority-preemption/

**BullMQ y bull-board**
- Pausa global de cola: "When a queue is paused globally no workers will pick up any jobs from the queue"; los trabajos en curso terminan. También hay pausa local de un worker. — https://docs.bullmq.io/guide/workers/pausing-queues
- La prioridad se puede cambiar después de encolar: "use the `changePriority` method". — https://docs.bullmq.io/guide/jobs/prioritized
- bull-board: "Read-only mode disables every destructive action on a queue"; con él, la ruta de cualquier escritura "returns HTTP 405 Method Not Allowed". Y la advertencia clave: "allowRetries: false only hides the retry buttons, it doesn't block the retry API endpoint… Use readOnlyMode: true for real enforcement." — https://felixmosh.github.io/bull-board/recipes/read-only-mode

**Sidekiq**
- La wiki dice sobre la UI web: "In a production application you'll likely want to protect access to this information", y da ejemplos de autenticación. No describe un modo de solo lectura. — https://github.com/sidekiq/sidekiq/wiki/Monitoring
- Pausar una cola en Sidekiq (función, edición y botón): sin verificar; las páginas de la wiki consultadas (Monitoring, Reliability, Pro Web UI) no lo mencionan.

**Inngest**
- Pausar una función: "Open the function in the dashboard and choose Pause from All actions". "Inngest does not interrupt a running step." Al pausar se elige qué pasa con las ejecuciones en curso (cancelación diferida o "immediate cancellation after the active step"). "A paused function does not start new runs from incoming events"; los eventos recibidos durante la pausa "do not run automatically" y se recuperan con un Replay que incluya el estado Skipped. — https://www.inngest.com/docs/guides/pause-functions
- Cancelación en lote por función y rango de tiempo, desde la UI o con `POST /v1/cancellations` (`app_id`, `function_id`, `started_after`, `started_before`, expresión `if` opcional). Los pasos en ejecución terminan; los siguientes no corren. — https://www.inngest.com/docs/platform/manage/bulk-cancellation
- Replay: desde "All actions" de la función; pide nombre, rango de tiempo y estados, y manda "Review the selection" antes de empezar. Advierte que crea ejecuciones nuevas y puede repetir efectos. — https://www.inngest.com/docs/platform/replay
- Si la UI muestra un conteo antes de confirmar una cancelación o un replay: sin verificar.

**Trigger.dev**
- Acciones en lote: se filtra la tabla o se marcan filas, se elige Replay o Cancel, se pone un nombre opcional y se confirma. La vista previa dice "You have individually selected 2 runs to be Replayed" y el botón dice "Replay 2 runs…". Luego hay una página de progreso ("Runs processed 2 / 2"). — https://trigger.dev/docs/bulk-actions
- Pausar un límite de concurrencia: "Pause a limit to stop every run holding it from being dequeued; runs that are already executing continue to completion." Recomienda pausar en vez de poner el total en 0 porque la pausa conserva la configuración: "The configured bounds are kept, and resuming restores them." — https://trigger.dev/docs/queue-concurrency
- Probar una tarea: acción "Test" junto a cada tarea, con payload JSON, opciones (cola, etiquetas, reintentos, duración máxima, retraso), "Recent runs" para precargar y "Templates" para guardar configuraciones. — https://trigger.dev/docs/run-tests

**Hatchet**
- La cancelación es cooperativa: Hatchet envía la señal y "The task can then check for the cancellation signal". Cancelar y reproducir en lote se hace por lista de ID o por filtros "similar to the list of filters on task runs in the Dashboard". — https://docs.hatchet.run/home/cancellation, https://docs.hatchet.run/home/bulk-retries-and-cancellations

**Slurm** (referencia añadida: es el scheduler con preempción y suspensión más antiguo de la lista)
- `scontrol suspend` y `resume`: "Only a privileged user or an account coordinator can suspend jobs"; `resume` lleva la nota "Use with caution". `hold` impide que arranque un trabajo pendiente. Prioridad: "An unprivileged user can only decrease job priority". Plazo: "Only a privileged user can change this parameter." — https://slurm.schedmd.com/scontrol.html

### Acciones destructivas o de alto impacto

- Carbon gradúa la protección en tres niveles. Bajo impacto: "Delete the data upon click or tap without further warning." Moderado: "Ask for confirmation of the delete, with guidance about what will occur". Alto: "In addition to presenting a dialog, have the user type the name of the resource they are deleting (manual confirmation)." — https://carbondesignsystem.com/patterns/common-actions/
- Carbon, diálogos: "If the action is destructive or irreversible then use a transactional danger modal"; "Clearly describe the action being confirmed and explain any potential consequences"; "Both the title and the button should reflect the action that will occur." — https://carbondesignsystem.com/patterns/dialog-pattern/
- Nielsen Norman Group: "Use a confirmation dialog before committing to actions with serious consequences." "Do not use confirmation dialogs for routine actions." "Be specific and inform users about the consequence of their action." "For particularly dangerous operations, require a nonstandard action from the user to confirm." Y, donde se pueda, "do go to great lengths to provide undo". — https://www.nngroup.com/articles/confirmation-dialog/
- NN/g, control y libertad: "Support undo and redo"; "The Cancel option should be easy to find and quick to execute." — https://www.nngroup.com/articles/user-control-and-freedom/
- GOV.UK: "Only use warning buttons for actions with serious destructive consequences that cannot be easily undone by a user." Recomienda un paso adicional de confirmación con el botón de advertencia solo en ese paso final. Sobre el doble clic, pide pensarlo también "server-side". Sobre botones deshabilitados: "avoid them if possible". — https://design-system.service.gov.uk/components/button/
- Atlassian: el mensaje que confirma una acción riesgosa debe "ask people whether they want to proceed, explain any reasons why they may not wish to proceed, and offer commit buttons for proceeding or canceling", con título legible por sí solo y cuerpo de una o dos frases. — https://atlassian.design/foundations/content/designing-messages/warning-messages
- Polaris: la guía de Shopify pide mostrar el alcance total en la confirmación ("Delete 2,430 products" en vez de "Delete selected products") y reservar el tono crítico para acciones difíciles de revertir. Sin verificar: salió de extractos del buscador sobre las guías de migración en shopify.dev; la página de Polaris redirigió y no se leyó.
- Línea de comandos (clig.dev): tres niveles. Leve: confirmar es opcional. Moderado: "You usually want to prompt for confirmation here" y "Consider giving the user a way to 'dry run' the operation". Severo: "Consider asking them to type something non-trivial such as the name of the thing they're deleting", con una bandera como `--confirm="name-of-thing"` para que siga siendo automatizable. `--no-input` desactiva todas las preguntas. — https://clig.dev/

### Registro de auditoría

- Kubernetes define qué responde una auditoría: "what happened? when did it happen? who initiated it? on what did it happen? where was it observed? from where was it initiated? to where was it going?" — https://kubernetes.io/docs/tasks/debug/debug-cluster/audit/
- Temporal guarda el actor y el motivo dentro del historial de la propia ejecución: en `WorkflowExecutionTerminated`, `reason` es "The reason the Client gave for termination" e `identity` es "The identity of the Client that requested termination". Señales y cancelaciones también llevan `identity`. La identidad la declara el cliente. — https://docs.temporal.io/references/events
- Nomad guarda el mensaje del operador con la operación: `-m` queda en los metadatos del drenaje como "message" al activar y "cancel_message" al desactivar. — https://developer.hashicorp.com/nomad/commands/node/drain

### Permisos y modo público de solo lectura

- Grafana, paneles compartidos externamente: "Anyone with the URL can access the dashboard." Son de solo lectura y no admiten variables. Advierte: "Sharing your dashboard externally could result in a large number of queries to the data sources used by your dashboard." Solo corren las consultas guardadas en el panel. El dueño puede "Pause access" (bloquea y conserva el enlace) o "Revoke access". — https://grafana.com/docs/grafana/latest/dashboards/share-dashboards-panels/shared-dashboards/
- Grafana, acceso anónimo: rol por defecto Viewer; "The number of anonymous devices is not limited by default" y existe `device_limit`. La propia página dice que los paneles públicos son "a more secure way to share dashboards". — https://grafana.com/docs/grafana/latest/setup-grafana/configure-security/configure-authentication/anonymous-auth/
- Temporal y bull-board aplican la lectura en el servidor (ver arriba).
- Precedente de demo pública con escritura: NetBox dice "This is a demo instance of NetBox for public use" y "Data is reset nightly at 04:00 UTC"; pide crear una cuenta. — https://demo.netbox.dev/
- Riesgos según OWASP API Security Top 10 (2023). API4, consumo de recursos sin restricción: "Successful attacks can lead to Denial of Service or an increase of operational costs." API5, autorización por función rota: la separación poco clara "between administrative and regular functions" lleva a que un atacante acceda a "administrative functions". — https://api-security.owasp.org/editions/2023/en/0x11-t10

### Estados vacíos y primer uso

- NN/g, tres pautas para estados vacíos: "Use Empty States to Communicate System Status", "…to Provide Learning Cues", "…to Provide Direct Pathways for Key Tasks". "Totally empty states cause confusion about how and whether the system is working." — https://www.nngroup.com/articles/empty-state-interface-design/
- Carbon distingue "sin datos todavía" (decir qué aparecerá y dar el siguiente paso: "Be specific about what will be available in the space when data is there"), vacío por acción del usuario (búsqueda sin resultados) y vacío por error ("Provide guidance about why there is no data"). Para el primer uso propone contenido inicial con el que el usuario pueda "interact with data and learn the system by tinkering". — https://carbondesignsystem.com/patterns/empty-states-pattern/
- Temporal: `temporal server start-dev` levanta servidor y UI en un comando ("View the Web UI… at: http://localhost:8233"); "By default, Workflow Executions are lost when the server process dies". — https://docs.temporal.io/cli/server
- Inngest Dev Server: detecta apps en puertos y rutas comunes; desde la UI se usa **Invoke** para llamar una función con un JSON o **Test Event** para enviar un evento, y luego se abre **Runs**. — https://www.inngest.com/docs/dev-server
- Trigger.dev: "Test" por tarea, con ejecuciones recientes y plantillas (ver arriba).
- Tiempo hasta el primer valor: Postman lo llama "time to first call" y lo presenta como "the most important metric you'll need for a public API"; la primera llamada es "the first payoff in the journey that simultaneously shows a developer the what, how, and why". El artículo no da cifras. — https://blog.postman.com/the-most-important-api-metric-is-time-to-first-call/

### Errores y conexión perdida

- `navigator.onLine` no sirve para decidir: "this property is inherently unreliable, and you should not disable features based on the online status, only provide hints when the user may seem offline." — https://developer.mozilla.org/en-US/docs/Web/API/Navigator/onLine
- NN/g, mensajes de error: "Display the error message close to the error's source." "Use noticeable, redundant, and accessible indicators." "Concisely and precisely describe the issue." "Offer constructive advice." "Preserve the user's input." — https://www.nngroup.com/articles/error-message-guidelines/
- Lo ya recogido sobre `EventSource` (reconexión automática, `readyState`, `Last-Event-ID`) está en `panel_en_vivo_frontend.md` §2 y no se repite.

### Paridad entre panel, CLI y API; teclado

- Temporal ofrece las mismas operaciones en UI y CLI (cancelar, terminar, señalar, reset), y reserva para el CLI la selección por consulta con `--query`, `--yes` y `--rps`. — https://docs.temporal.io/cli/workflow
- Nomad: `?` abre el panel de atajos; la navegación es por secuencias (`g j` para Jobs, `g c` para Clients); mantener Shift muestra pistas en pantalla; se pueden desactivar y reasignar. La referencia no lista atajos para acciones que cambian estado. — https://developer.hashicorp.com/nomad/docs/reference/keyboard-commands
- GitHub: su paleta de comandos (Ctrl/Cmd+K) permite "navigate, search, and run commands", sigue "in public preview" y viene desactivada por defecto. — https://docs.github.com/en/get-started/accessibility/github-command-palette
- clig.dev: `--json` para salida estructurada, `--dry-run` para describir sin ejecutar. — https://clig.dev/

### Alertas y notificaciones salientes

- Google SRE: "Every page should be actionable." "If a page merely merits a robotic response, it shouldn't be a page." Pregunta de control: "Does this rule detect an otherwise undetected condition that is urgent, actionable, and actively or imminently user-visible?" Para lo no crítico propone un panel con registro. "Email alerts are of very limited value." — https://sre.google/sre-book/monitoring-distributed-systems/
- Trigger.dev agrupa sus alertas por lo que vigilan. En colas: "Depth getting too high", "Oldest run waiting too long", "Concurrency usage spiking", "A queue stalling", "Scheduling delay climbing". Canales: correo, Slack y webhook (POST JSON con secreto para verificar). — https://trigger.dev/docs/troubleshooting-alerts
- Hatchet: alertas de fallos a Slack y correo con ventana de agrupación. Sin verificar: la única fuente encontrada es una copia de la documentación en un dominio que no es el oficial.

## Inferencias

Todo lo de esta sección es recomendación propia, derivada de los hallazgos. Ninguna tabla ni lista de aquí viene de una fuente.

### 1. Catálogo de acciones

Pantallas a las que se refiere la tabla: **Resumen** (capacidad y cola; ya existe), **Lanzar** (formulario de lote; ya existe), **Ejecuciones** (tabla; ya existe), **Detalle** de una ejecución (no existe; puede ser un panel lateral), **Workers** (no existe; depende del diseño con workers) e **Historial** (ya existe).

| Acción | Dónde vive | Riesgo | Protección recomendada | ¿En la API actual? |
|---|---|---|---|---|
| Lanzar un lote | Lanzar; CLI `submit` | Bajo hasta unas decenas; medio en lotes grandes (ocupa la cola y multiplica el historial) | Sin diálogo. El botón dice la cantidad ("Lanzar 1.000 agentes"). Sobre un umbral, línea de vista previa con cantidad × pasos. Clave de idempotencia generada en el cliente, porque tras un tiempo límite el usuario reintenta y hoy duplicaría el lote | Sí, `POST /api/batches` (sin idempotencia) |
| Ejecutar el escenario guiado | Resumen, estado vacío | Bajo si los parámetros son fijos y hay uno a la vez | Parámetros fijos en el servidor, un escenario simultáneo, enfriamiento global. Es la única escritura abierta al público | No |
| Despertar o señalar | Botón por fila en Ejecuciones y en Detalle, solo en estado "En espera"; CLI | Bajo | Sin confirmación. El 409 se traduce a "ya no estaba esperando". Quitar el campo de ID escrito a mano | Sí, `POST /api/wake` |
| Cambiar el límite de cupos | Resumen; CLI | Medio. Bajarlo no cancela nada, pero frena todo; subirlo puede saturar la máquina | Vista previa en línea antes de aplicar ("De 8 a 2: 6 ejecuciones cederán en su próximo punto seguro; ninguna se cancela"). Aviso con "Deshacer" que restituye el valor anterior. Tope máximo fijado por configuración. Queda en el historial con actor | Sí, `POST /api/limit` (1–64) |
| Pausar y reanudar admisiones | Resumen, interruptor junto al límite; CLI | Medio; reversible y sin pérdida | Sin diálogo. Franja permanente "Admisiones en pausa desde las 12:03 (quién)". Modelarla como un indicador aparte y no como límite 0, para que reanudar restituya el límite (criterio de Trigger.dev) | No. El núcleo acepta 0; HTTP y panel imponen mínimo 1 |
| Pausar una ejecución a mano | Fila y Detalle; CLI `pause` | Bajo: cooperativa y sin pérdida | Sin confirmación. Estado intermedio visible "Pausando: cederá al guardar el paso 3" | No |
| Reanudar una ejecución pausada | Fila y Detalle; CLI `resume` | Bajo | Sin confirmación. Si no hay cupo: "En cola, 3 por delante" | No |
| Cambiar la prioridad | Detalle; CLI | Medio: subir a urgente puede hacer ceder a otra y adelanta a toda la cola de fondo | Vista previa ("Pasará delante de 12 en cola y hará ceder a 1 de fondo"). Bajar no pide nada | No |
| Marcar no interrumpible | Al lanzar; después, en Detalle; CLI | Medio-alto: acapara cupos y deja lo urgente esperando | Mostrar en Resumen cuántos cupos están ocupados por no interrumpibles. Advertir si la acción deja todos los cupos sin posible víctima. Tope configurable | No (solo existe en el diseño de `IDEA.md`) |
| Fijar o cambiar el plazo | Al lanzar; después, solo CLI o API | Alto al acortar: al vencer se cancela el paso activo | Mostrar siempre la hora absoluta y el efecto ("Vence a las 14:32; al vencer se cancela"). Acortar pide confirmación; alargar no | Solo al lanzar (`deadlineMs`) |
| Cancelar una ejecución | Detalle y menú de fila; CLI | Alto: irreversible | Diálogo con consecuencia concreta ("Se cancelará fondo-17 en el paso 4 de 10. No se puede reanudar.") y botones con verbo: "Cancelar ejecución" / "Mantener". Pedir motivo opcional. Estado "Cancelando" hasta el acuse | No. El núcleo ya tiene `cancelling` y `cancelParked` para plazos |
| Forzar la pausa o matar un paso | Solo CLI | Alto: corta herramientas que no son seguras de repetir | Bandera explícita y nombre exacto de la ejecución. No se ofrece en el panel | No |
| Cancelar o despertar en lote | Solo CLI o API | Alto | Selección por filtro, `--dry-run` que imprime la cantidad, confirmación escribiendo la cantidad, `--yes` para automatizar, `--reason` | No |
| Dejar de asignar a un worker | Workers; CLI | Bajo | Sin confirmación; reversible con un clic | No (no hay workers) |
| Drenar un worker | Workers; CLI `drain` | Alto impacto y sin pérdida mientras no venza el plazo de pausa forzada | Vista previa ("Pausará 3 agentes y dejará de asignar a worker-1"), plazo visible, botón "Detener drenaje" durante todo el proceso, mensaje de motivo. Progreso "2 de 3 pausados" | No (no hay workers) |
| Reintentar una ejecución fallida | Detalle | Medio: puede repetir efectos | Fuera de la entrega | No |
| Borrar historial o datos | Solo fuera de línea | Alto | No se ofrece | No |

Tres reglas de nombres que salen de las referencias:

- **Cancelar no es matar.** Usar "Cancelar" para la petición cooperativa que espera el punto seguro y reservar otro verbo, solo en CLI, para el corte forzado. Es la distinción cancel/terminate de Temporal y coincide con el estado `cancelling` que el scheduler ya tiene.
- **Dejar de asignar no es drenar.** Son dos acciones con riesgo distinto en Nomad y Kubernetes; juntarlas en un botón obliga a confirmar siempre.
- **"No interrumpible", no "sin preempción".** En Kubernetes "non-preempting" significa lo contrario (no desaloja a otros). Para alguien que viene de ahí, `--no-preempt` se lee al revés. Sugerencia: `--no-interrumpible` o `preemptible: false` con la frase "nunca cede su cupo" al lado.

Orden de construcción si solo hay horas: (1) lectura y escritura separadas en el servidor y arreglo del `Origin`; (2) escenario guiado; (3) botón "Despertar" por fila; (4) acciones de operador en el historial; (5) vista previa y deshacer del límite; (6) pausa de admisiones; (7) cancelar una ejecución. Lo demás, después de la entrega.

### 2. Estados a diseñar por pantalla

**Toda la página**
- Conectando sin datos todavía (hoy aparecen guiones y "Esperando datos…").
- En vivo.
- Datos atrasados: falló la última consulta. Mostrar "Última actualización hace 8 s", atenuar las cifras y conservar lo escrito en los formularios. No desactivar acciones por `navigator.onLine`; basarse en el fallo de la propia consulta.
- Sin conexión prolongada: mismo estado, con "Reintentar ahora" y el respaldo (video o replay).
- El servidor se reinició: el demo de recuperación lo provoca a propósito. Decirlo ("El scheduler se reinició a las 12:04; estado recuperado") en vez de dejar que el panel parpadee.
- Reconciliación en curso: admisiones suspendidas tras el reinicio. Hoy es invisible.
- Solo lectura: franja fija que dice qué se puede hacer y cómo se obtiene el modo operador. Las acciones no se muestran deshabilitadas, se omiten.
- Modo replay, si se usa el respaldo grabado: franja "Reproducción grabada".
- Error del servidor (5xx) frente a rechazo de la petición (400, 403, 409, 413): textos distintos.

**Resumen (capacidad y cola)**
- Sin actividad, primer uso: una frase que explica qué se va a ver y el botón del escenario.
- Con cupos libres.
- Saturado sin urgentes en cola.
- Preempción pendiente: hay una urgente esperando un punto seguro. Es el momento central del producto y hoy no tiene representación ("1 urgente espera; fondo-3 cederá al guardar el paso 2").
- Ocupados por encima del límite, tras bajarlo ("5 ocupados de 2: 3 cederán en su próximo punto seguro").
- Admisiones en pausa.
- Cupo retenido por error del runtime o de recuperación, con la acción que lo resuelve.
- Todos los cupos en ejecuciones no interrumpibles (cuando exista la marca).
- Cola vacía; cola larga (primeros N más el total, no los 1.000 ID).
- Límite en edición: valor escrito y no aplicado, vista previa, aplicando, aplicado con deshacer, rechazado.

**Lanzar**
- En reposo con valores por defecto útiles; validación junto al campo; enviando; enviado con enlace a las ejecuciones creadas; rechazado con el mensaje del servidor; resultado desconocido por tiempo límite ("No sabemos si el lote entró; revisa Ejecuciones antes de reintentar"); no disponible en solo lectura.

**Ejecuciones**
- Vacío de primer uso; vacío por filtro; lista larga con paginación.
- Por fila: en cola (con posición), en curso (paso n de m), cediendo o pausando, pausada, en espera de señal manual, en espera con temporizador (hora de despertar), cancelando, finalizada, fallida, cancelada por plazo, cancelada a mano.
- Acción de fila en curso, hecha o rechazada ("ya no estaba esperando").
- Llegan cambios mientras se mira otra página de la tabla: aviso "hay cambios", sin mover las filas bajo el cursor.

**Detalle de una ejecución** (nueva)
- Cargando; no encontrada; línea de tiempo de pasos con cesiones y reanudaciones; plazo con hora absoluta y tiempo restante; sin plazo; acciones disponibles según el estado; ejecución terminal (sin acciones).

**Historial**
- Vacío; en vivo; en pausa porque el usuario navegó a otra página ("12 eventos nuevos"); acciones de operador distinguidas de los eventos del scheduler; ráfaga de eventos (agrupar "1.000 ejecuciones en cola" en una línea).

**Workers** (cuando existan)
- Sin workers conectados; activo; sin asignación nueva; drenando con progreso y plazo; drenado; sin latido; reconectado.

**Diálogos de confirmación**
- Abierto con consecuencia concreta; en curso con el diálogo abierto y el botón bloqueado contra el doble envío (y la misma protección en el servidor); error dentro del diálogo; el estado cambió mientras estaba abierto ("la ejecución ya terminó").

### 3. Modo público de la demo

Recomendación: **una instancia pública dedicada, de solo lectura, con una única escritura acotada (el escenario guiado), y un modo operador con token para todo lo demás.** La instancia del demo en vivo ante los jueces es otra, con su propio `DATA_DIR`, para que un visitante no altere el límite en mitad de la presentación.

1. **Aplicar la lectura en el servidor.** Una variable de entorno activa el modo público. En ese modo `POST /api/limit`, `/api/batches` y `/api/wake` responden 403 o 405 salvo que la petición traiga el token de operador en una cabecera. El panel pregunta al servidor en qué modo está y omite los controles. Es el modelo de `disableWriteActions` de Temporal y de `readOnlyMode` de bull-board.
2. **Corregir la comprobación de origen.** Comparar contra un origen público configurado (o contra el esquema que informa el proxy), no contra `http://` fijo. Sin esto, la versión con HTTPS no acepta ni las acciones del operador desde el navegador. Y no contarla como control de acceso: no detiene a curl.
3. **Una sola escritura pública: "Ver una preempción".** El servidor la ejecuta con parámetros fijos, una a la vez. Si ya hay un escenario en curso, el visitante lo ve en vivo en lugar de lanzar otro. Enfriamiento global de unos segundos entre escenarios.
4. **Acotar la lectura.** En modo público, `GET /api/state` devuelve los últimos N eventos y las ejecuciones activas más las últimas terminadas, no todo. Hoy cada visitante descarga el historial entero cada segundo, y un historial de un lote grande convierte la lectura en el punto débil (el riesgo que Grafana advierte para sus paneles públicos).
5. **Limpieza periódica.** Reiniciar los datos de la instancia pública cada cierto tiempo y decirlo en la página, como hace NetBox.
6. **Sin secretos en esa instancia.** Usar el modelo local sin credenciales, que ya es el modo por defecto del MVP.
7. **Interruptor de emergencia.** Un modo "solo replay" o una página estática con el video, por si la instancia se cae la mañana de la entrega.

Riesgos que quedan aunque se haga todo lo anterior: muchos visitantes simultáneos sobre un proceso de un solo hilo; el token de operador viaja en cada petición y hay que servir solo por HTTPS; un escenario público que se ejecuta en bucle llena el historial si no hay limpieza.

Si no hay tiempo para el token: publicar solo lectura estricta (todas las escrituras rechazadas) con un escenario que el servidor repite solo cada cierto tiempo. Se pierde el clic del visitante y se gana que no haya ninguna escritura pública.

### 4. Escenario guiado de primer uso

Objetivo de diseño propio, no una cifra de ninguna fuente: que alguien que no leyó nada vea una preempción completa en menos de un minuto, con un clic y sin escribir.

1. **Llegada.** La página abre con una frase ("Cuando llega algo urgente y no quedan cupos, un agente de fondo cede el suyo en un punto seguro y después sigue donde quedó"), el indicador de conexión y un botón: **Ver una preempción (unos 20 s)**. Debajo, el panel real, vacío, con cada zona rotulada con lo que mostrará.
2. **Arranque.** Al pulsar, el servidor fija un cupo y lanza un agente de fondo de varios pasos de pocos segundos. La narración, pegada a la zona de capacidad, dice: "fondo-1 ocupa el único cupo. Va en el paso 1 de 6."
3. **La urgencia la dispara el visitante.** Aparece un segundo botón: **Llegó un incidente: lanzar agente urgente**. Que sea un clic propio hace visible la causa. Si el visitante no lo pulsa antes de que el agente de fondo termine, el escenario se reinicia.
4. **La espera.** Narración: "urgente-1 está en cola. No se corta a fondo-1 a mitad de paso: se espera a que guarde el paso 2." El contador de espera del urgente corre a la vista.
5. **La cesión.** Se resalta la fila del historial "Cedió el cupo" y la narración cambia: "fondo-1 guardó el paso 2 y cedió el cupo. No perdió nada."
6. **El urgente corre y termina.** "urgente-1 esperó N s y terminó." La cifra se calcula con las marcas de tiempo del historial, no se escribe a mano.
7. **La reanudación.** Se resalta "Reanudada": "fondo-1 sigue en el paso 3. Los pasos 1 y 2 no se repiten."
8. **El número.** Una tarjeta final: espera del urgente con preempción (medida) frente a sin preempción (lo que le quedaba a fondo-1, calculado con sus pasos y duración, y rotulado como estimación).
9. **Qué sigue.** Tres salidas: repetir el escenario; ver el caso de recuperación tras un reinicio (en la instancia pública, como video o replay, porque el visitante no puede reiniciar el servidor); y el comando de instalación con el enlace al repositorio. Una línea aclara que la página pública es de solo lectura y que en local se controla todo.

Cada paso de la narración se engancha a un evento real (`step_start`, `yield`, `resume`, `finished`) y no a un temporizador, para que el texto no se adelante a lo que pasa. Si la conexión se pierde a mitad, la narración se detiene en "Reconectando…" y retoma con el estado actual.

### 5. Qué dejar solo en CLI o API

- **Drenar un worker.** El guion del demo ya lo ejecuta con `ap drain worker-1`, y el panel solo necesita mostrar el efecto. Añadir el botón después.
- **Pausa forzada y corte de un paso.** Nunca en el panel.
- **Operaciones en lote** (cancelar, despertar o repriorizar muchas): selección por filtro, `--dry-run`, `--yes`, `--reason`, límite de ritmo. Es donde Temporal las tiene más completas.
- **Cambiar el plazo de una ejecución ya enviada** y **cambiar la prioridad**: son correcciones raras y con efectos encadenados; en el panel basta con mostrarlas.
- **Subir el límite por encima del tope seguro** y cualquier ajuste de configuración del servidor (puerto, directorio de datos, modo público, token).
- **Mantenimiento de datos:** purgar historial, exportar, reiniciar la instancia pública.
- **Lanzamientos reales desde código:** el `submit` del SDK y del CLI. El formulario del panel queda como herramienta de prueba, que es lo que es en Inngest y Trigger.dev.

Paridad mínima que sí conviene: cada acción del panel es una ruta HTTP documentada, y el CLI llama a las mismas rutas. Un enlace "copiar como curl" junto a cada acción del panel da esa paridad casi gratis y enseña la API al mismo tiempo.

Teclado: para la entrega, ninguno. Después, navegación al estilo de Nomad (`?` para ver atajos, secuencias `g` para cambiar de vista) y ningún atajo para acciones que cambian estado. La paleta de comandos no se justifica con menos de una docena de acciones; la de GitHub sigue en vista previa y desactivada por defecto.

### Auditoría: propuesta mínima

- Registrar cada acción de operador como un evento más del historial, con: momento, actor, origen (panel, CLI, API), acción, objetivo, valor anterior y nuevo, y motivo opcional. Ejemplo de línea: "12:03:41 · operador (panel) · límite 8 → 1".
- Sin autenticación, el actor es declarado: el nombre de usuario del sistema en el CLI y la etiqueta del token en el panel. Es lo mismo que hace Temporal con `identity` y con el valor por defecto de `--reason`. Decirlo así y no presentarlo como identidad verificada.
- Mostrar estas líneas en el mismo historial en vivo, con otro estilo. Para el jurado, "el operador bajó el límite a 1" seguido de "fondo-3 cedió el cupo" explica la causa mejor que cualquier texto.

### Alertas: cuáles justifican salir del panel

Aplicando el criterio de urgente y accionable:

- **Sí:** una urgente lleva esperando más de un umbral sin que nadie ceda (la promesa del producto está rota, por ejemplo porque todos los cupos son no interrumpibles o un paso no llega nunca a un punto seguro); un cupo retenido por `runtime_error` o `recovery_error` (no se libera solo); un drenaje que alcanzó el plazo y forzó pausas; un worker sin latido (cuando existan).
- **Aviso al dueño, no alerta:** una ejecución cancelada por plazo o fallida.
- **No:** cesiones, reanudaciones y finalizaciones. Son operación normal y pertenecen al historial.

Para la entrega, ninguna. El primer paso posterior es un único webhook saliente con esos cuatro casos; Slack se arma encima de eso.

## Vacíos

- **UI de drenaje de Nomad:** no se pudo leer ninguna página que describa el botón, sus opciones ni su confirmación. Lo citado de Nomad es del CLI.
- **Pausa de colas en Sidekiq:** no confirmada en las páginas de la wiki consultadas; tampoco si su UI tiene un modo de solo lectura.
- **Diálogos de la UI de Temporal** para terminar, cancelar y operar en lote (si piden motivo, si muestran conteo): la documentación no los describe. Se confirmó que existen las acciones y sus interruptores de configuración.
- **Conteo previo en Inngest** para cancelación en lote y replay: la documentación no dice si la UI lo muestra.
- **Polaris:** la guía sobre acciones destructivas no se leyó en su página; solo extractos del buscador.
- **Alertas de Hatchet:** solo una copia no oficial de su documentación.
- **Fuente primaria sobre estados de "datos atrasados" en paneles en vivo:** no se encontró una guía de sistema de diseño específica. Las recomendaciones de la sección de estados se apoyan en MDN, en las pautas de mensajes de error de NN/g y en criterio propio.
- **Paneles públicos de schedulers o colas en producción:** no se encontró un ejemplo documentado de un panel de operación de colas expuesto al público con escritura. Los precedentes citados son Grafana (solo lectura) y NetBox (demo con cuentas y reinicio nocturno).
- **Cifras de tiempo hasta el primer valor:** ninguna fuente consultada da un umbral. El objetivo de "menos de un minuto" es propio.
- **Tamaño real de `GET /api/state` con historiales grandes:** no se midió. La afirmación de que crece sin límite sale de leer la consulta SQL, no de una prueba de carga.
- **La prueba del `Origin`** se hizo sobre `src/http.ts` aislado, con Node 22.23 y sin Pi Durable. No se probó detrás de un proxy TLS real ni con el servidor completo.
- **Requisitos exactos de "publicado online"** de la plataforma del hackathon: siguen sin verificar, igual que en las otras notas.
- **Pruebas con usuarios:** ninguna. El escenario guiado y la lista de estados no se han puesto delante de nadie.
