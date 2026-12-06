# Pantallas: cómo hacer visible una preempción

Fecha: 5 de diciembre de 2026. Complementa a [`panel_en_vivo_frontend.md`](panel_en_vivo_frontend.md), que cubre el stack del panel. Esta nota cubre qué dibujar y con qué datos.

Método: lectura de fuentes primarias (documentación y código de cada producto) y una sonda local sobre `src/scheduler.ts` de `main` en modo simulador, sin Pi Durable, con Node 22.23.5. La sonda no modificó el repo. Las citas textuales están recortadas a frases cortas.

## Conclusión

1. **El panel actual no puede mostrar una preempción en sus contadores.** La cesión y el inicio de la urgente ocurren en el mismo milisegundo, así que «Ocupados» y «Disponibles» no cambian. Hoy la preempción solo existe como dos filas contiguas en la tabla de eventos.
2. **«Quién cedió a quién» se puede reconstruir hoy por inferencia, pero no está registrado.** El evento `yield` guarda `id`, `step` y `time`. No guarda la causa ni el beneficiario. La regla «el siguiente `step_start` es el beneficiario» falla cuando la cesión se debe a una reducción del límite: la sonda muestra una cesión seguida del `step_start` de otra ejecución de fondo que ya tenía cupo. Una regla más cuidadosa, que lleva la cuenta de quién tiene cupo, acertó en los cuatro casos que probé y alcanza para el demo.
3. **Los tres schedulers de cluster que revisé y que exponen el vínculo lo registran en el momento de decidir**, no lo infieren después: Kueue en el mensaje de la condición, Nomad en dos campos cruzados y Kubernetes en el evento de la víctima. Recomiendo lo mismo: agregar causa y beneficiario al `yield`. Es un cambio de pocas líneas en `settle()`.
4. **Para el demo (1 cupo, 2 agentes) la vista que más explica es una fila por ejecución**, no un carril por cupo. Con un solo cupo, el carril único mezcla a los dos agentes y esconde la espera. La fila por ejecución muestra la espera de cada uno como un tramo propio, que es el patrón de KernelShark y Perfetto.
5. **La pausa por preempción debe verse distinta de la espera en cola.** Perfetto separa «Runnable» de «Runnable (Preempted)» y KernelShark usa una barra hueca verde y otra roja. Si las dos esperas tienen el mismo color, la preempción se lee como una cola más.
6. **La animación sirve para el momento y la ficha para después.** La evidencia experimental dice que la animación es la peor forma para analizar y que funciona, con errores, para presentar. La ficha de preempción y la línea de tiempo se reconstruyen completas desde los eventos, así que una hora después se ve lo mismo.
7. **Faltan cuatro datos para las vistas pedidas:** causa y beneficiario del `yield`, un evento de cambio de límite, el total de pasos de cada ejecución en `snapshot()` y una marca de arranque del proceso. Sin el tercero no se puede decir «paso 1 de 3» ni calcular la espera sin preempción.
8. **`stats.ts` de `feat/estadisticas` cuenta cada `yield` como preempción.** Incluye las cesiones por reducción de límite y por recuperación, así que sobrecuenta.

## Hallazgos con fuente

### 1. Lo que hay hoy en el repo

Verificado leyendo `src/scheduler.ts`, `src/http.ts`, `public/app.js` y ejecutando la sonda.

- `snapshot()` devuelve `limit`, `occupied`, `available`, `queue` (dos listas de identificadores), **todos** los eventos y todas las ejecuciones con `id`, `status`, `priority` y `step`. No devuelve el total de pasos, el plazo ni la hora de entrada.
- La tabla `events` tiene cinco columnas: `seq`, `id`, `type`, `step`, `time`. No hay columna de causa ni de contraparte.
- `yield` se emite por tres causas distintas en la misma línea: `if (recovery || occupied > limit || urgent) this.enqueue(run, 'yield')`. El evento no dice cuál fue.
- `setLimit()` actualiza `settings` y no emite evento. El límite histórico no se puede reconstruir.
- `resume` se emite al salir de la cola con `checkpoint > 0`, venga de una cesión, de un `wake` o de un `retry`. No es exclusivo de la preempción.
- No hay identidad de cupo. `occupied` es un conteo de ejecuciones en `running` o `cancelling`.
- No hay evento de arranque del proceso. Tras una caída, la ejecución interrumpida aparece como activa durante todo el corte.
- El panel consulta `/api/state` una vez por segundo y recibe el historial completo en cada consulta.

Salida real de la sonda. Caso A, el del demo: 1 cupo, un agente de fondo de 3 pasos de 300 ms y una urgente que llega a los 100 ms.

```
seq  tiempo  ejecución  evento       paso
  1     0ms  fondo      queued       0
  2     1ms  fondo      step_start   1
  3   102ms  urgente    queued       0
  4   304ms  fondo      yield        1
  5   304ms  urgente    step_start   1
  6   505ms  urgente    finished     1
  7   506ms  fondo      resume       2
  8   506ms  fondo      step_start   2
  9   807ms  fondo      step_start   3
 10  1109ms  fondo      finished     3
```

`yield` y `step_start` de la urgente comparten milisegundo y son contiguos en `seq`. La urgente esperó 202 ms. Cálculo mío, no medición: sin preempción habría partido cerca de los 907 ms (304 más los 603 ms que duraron los dos pasos restantes), es decir, unos 805 ms de espera.

Caso B: 2 cupos, dos agentes de fondo, se baja el límite a 1 a los 100 ms. No hay ninguna urgente.

```
  5   302ms  fondo1     yield        1
  6   303ms  fondo2     step_start   2
```

`fondo1` cede por la reducción del límite y el evento siguiente es `fondo2` continuando con su propio cupo. Una regla ingenua diría que `fondo1` le cedió a `fondo2`.

Caso C: 2 cupos, tres agentes de fondo (uno en cola) y dos urgentes simultáneas.

```
  8   303ms  fondo1     yield        1
  9   303ms  urg1       step_start   1
 10   303ms  fondo2     yield        1
 11   303ms  urg2       step_start   1
 12   504ms  urg1       finished     1
 13   504ms  fondo3     step_start   1     <- nunca había corrido; pasa antes que las víctimas
 14   504ms  urg2       finished     1
 15   504ms  fondo1     resume       2
 19   806ms  fondo2     resume       2
```

Las dos preempciones se emparejan bien por contigüidad. `fondo2` estuvo en pausa 503 ms: 201 ms por la urgente y 302 ms porque `fondo3` pasó antes. La pausa de una víctima tiene dos componentes con responsables distintos. `validacion/dashboard/index.html` de `feat/estadisticas` ya advierte del mismo efecto con datos simulados («agentes varados»).

### 2. Catálogo de patrones visuales

| Patrón | Dónde se usa | Qué pregunta responde | ¿Aplica a nuestros datos? |
|---|---|---|---|
| Pista por CPU con un tramo por tarea | Perfetto: «The UI represents individual scheduling events as slices». KernelShark: «The CPU plots change colors as different tasks run on the CPU». [Perfetto](https://perfetto.dev/docs/data-sources/cpu-scheduling), [KernelShark](https://kernelshark.org/Documentation.html) | ¿Qué corría en cada recurso y cuándo? | Sí, con carriles sintetizados. No hay identidad de cupo. |
| Pista por hilo con su estado | Perfetto crea «one track for each thread» que permite «follow the evolution of the state of individual threads». KernelShark: en la pista por tarea los eventos son «for the given task regardless of what CPU it was on». Mismas URL | ¿Qué le pasó a esta ejecución? ¿Cuánto esperó? | Sí, directo desde los eventos. Es la vista del demo. |
| Dos tipos de espera con marca distinta | Perfetto traduce `R` como «Runnable» y `R+` como «Runnable (Preempted)». KernelShark: la barra hueca verde va de «woken up from a sleeping state to when it actually ran» y la roja indica que la tarea «was preempted by another task». Mismas URL | ¿Esperó porque llegó o porque la sacaron? | Sí. Cola tras `queued` o `wake` contra cola tras `yield`. |
| Vínculo causal como enlace navegable | Perfetto: mirar «woken by», que «indicates the thread that woke us up»; el enlace lleva a la pista del que despertó. [Caso de estudio](https://perfetto.dev/docs/case-studies/scheduling-blockages) | ¿Quién causó esto? | Sí, si se registra el vínculo. |
| Flecha entre tramos, solo al seleccionar | Perfetto: los flujos enlazan eventos relacionados y «The link is displayed as an arrow in the UI, when one of the events is selected». [Track events](https://perfetto.dev/docs/instrumentation/track-events) | ¿Qué tramo se conecta con cuál? | Sí. Una flecha por preempción en el demo. A escala, solo en la selección. |
| Latencia dibujada sobre la línea de tiempo | El código de Perfetto dibuja una línea en el instante del despertar, una flecha doble y «latency text if space permits». [waker_overlay.ts](https://flutter.googlesource.com/third_party/perfetto/+/HEAD/ui/src/plugins/dev.perfetto.Sched/waker_overlay.ts) | ¿Cuánto tardó en obtener el recurso? | Sí: de `queued` a `step_start` de la urgente. |
| Pista de contador | Perfetto: los valores numéricos en el tiempo se muestran «as a counter track». [Track events](https://perfetto.dev/docs/instrumentation/track-events) | ¿Cuántos había en cada momento? | Sí: ocupados, en cola por prioridad, en pausa. |
| Trazador de latencia máxima | ftrace `wakeup`: registra «the max latency that it takes for the highest priority task to get scheduled after it has been woken up». [ftrace](https://docs.kernel.org/trace/ftrace.html) | ¿Cuál fue la peor espera de lo más prioritario? | Sí: máximo y p95 de espera urgente. |
| Columna de razón de espera | Slurm: los códigos sirven para «identify why a pending job has not yet been started». `Priority` significa que hay trabajos de mayor prioridad y `Resources` que los recursos «are not available». `squeue` imprime la razón entre paréntesis en la columna de nodos. [Códigos](https://slurm.schedmd.com/job_reason_codes.html), [squeue](https://slurm.schedmd.com/squeue.html) | ¿Por qué no parte? | Sí, derivable del snapshot (sección de inferencias). |
| Estado cuyo nombre es la razón | Buildkite: un trabajo en `limited` «is waiting for another job ahead of it in the same concurrency group to finish». [Buildkite](https://buildkite.com/docs/pipelines/configure/workflows/controlling-concurrency) | ¿Qué límite lo detiene? | Sí. Alternativa barata a la columna de razón. |
| Posición en la cola | Kueue devuelve `positionInClusterQueue` y `positionInLocalQueue` por carga pendiente. [Visibility API](https://kueue.sigs.k8s.io/docs/tasks/manage/monitor_pending_workloads/pending_workloads_on_demand/) | ¿Cuántos tengo delante? | Sí: el índice en `queue`. Para fondo hay que sumar la cola urgente. |
| Inicio estimado | Slurm `squeue --start`: «Report the expected start time and resources to be allocated for pending jobs». [squeue](https://slurm.schedmd.com/squeue.html) | ¿Cuándo parto? | Parcial. Estimable para la primera urgente; poco fiable para fondo. |
| Suspendida contra terminada | Slurm distingue `S SUSPENDED` («execution has been suspended and CPUs have been released for other jobs») de `PR PREEMPTED` («Job terminated due to preemption»). [squeue](https://slurm.schedmd.com/squeue.html), [preempt](https://slurm.schedmd.com/preempt.html) | ¿La pausaron o la mataron? | Sí. Nuestra cesión equivale a la suspensión. La etiqueta tiene que decirlo. |
| Condición con razón y mensaje que nombra al otro | Kueue agrega dos condiciones a la víctima. El mensaje dice «Preempted to accommodate a workload (UID: …, JobUID: …) due to prioritization in the ClusterQueue». Razones enumeradas: `InClusterQueue`, `InCohortReclamation`, `InCohortFairSharing`, `InCohortReclaimWhileBorrowing`. [Preempción](https://kueue.sigs.k8s.io/docs/concepts/preemption/), [métricas](https://kueue.sigs.k8s.io/docs/reference/metrics/) | ¿Por qué me sacaron y por quién? | Sí. Es el modelo para la causa del `yield`. |
| Vínculo en ambos sentidos | Nomad: `PreemptedByAllocID` en la víctima y `PreemptedAllocs` en la que causó la preempción. La interfaz muestra «which allocation caused an allocation to be preempted as well as the opposite». [Conceptos](https://developer.hashicorp.com/nomad/docs/concepts/scheduling/preemption), [interfaz](https://developer.hashicorp.com/nomad/docs/monitor/inspect-workloads) | Desde cualquiera de los dos, ¿quién es el otro? | Sí. La ficha debe abrirse desde la víctima y desde la urgente. |
| Aviso antes de ejecutar | `nomad plan` agrega una sección «Preemptions:» con las asignaciones que caerían. Misma URL de conceptos | ¿A quién voy a sacar si lanzo esto? | Parcial. No hay víctima designada: cede la primera que llega a un punto seguro. Se pueden listar las candidatas. |
| Destino anunciado mientras se espera | Kubernetes: al preemptar, `nominatedNodeName` de la urgente «is set to the name of Node N». La documentación advierte que el pod «is not necessarily scheduled to the "nominated Node"». [Kubernetes](https://kubernetes.io/docs/concepts/scheduling-eviction/pod-priority-preemption/) | ¿Dónde voy a caer y qué espero? | Sí, como «esperando el punto seguro de X», con la misma cautela. |
| Evento en la víctima con el identificador del otro | Kubernetes: `"Preempted by %s %v on node %v"` con el tipo y UID del que preempta, y condición `DisruptionTarget` con razón `PreemptionByScheduler`. [executor.go](https://raw.githubusercontent.com/kubernetes/kubernetes/master/pkg/scheduler/framework/preemption/executor.go), [disrupciones](https://kubernetes.io/docs/concepts/workloads/pods/disruptions/) | Igual que Kueue | Sí |
| Fila por actividad agrupando sus eventos | Temporal: tres eventos relacionados «produce a single Activity row that spans the duration of the activity». Muestra un icono de reintento con el número de intento. [Blog](https://temporal.io/blog/lets-visualize-a-workflow) | ¿Qué duró cada cosa? | Sí: `step_start` más el evento siguiente forman un tramo. |
| Pausar el flujo en vivo | Temporal: «Ability to pause live Events to stop and investigate» y filtro de «Pending and Failed Events Only». [Changelog](https://temporal.io/changelog/updated-event-history-timeline-view-is-now-available) | ¿Puedo mirar esto sin que se mueva? | Sí. Un botón que congela la ventana de tiempo. |
| Gantt por ejecución | Airflow 2: «The Gantt chart lets you analyse task duration and overlap». [Airflow 2.10](https://airflow.apache.org/docs/apache-airflow/2.10.5/ui.html) | ¿Dónde se fue el tiempo? ¿Qué se solapó? | Sí |
| Tramo compuesto: espera gris y ejecución de color | Inngest: «A short gray segment for the wait comes first, then a status-colored segment for the execution». Con el desglose nuevo, «You no longer have to infer this from suspicious gaps». [Trazas](https://www.inngest.com/docs/platform/monitor/traces), [blog](https://www.inngest.com/blog/introducing-enhanced-traces) | ¿Cuánto fue cola y cuánto fue trabajo? | Sí. Es la forma más compacta de mostrar la espera. |
| El cupo se libera al esperar | Trigger.dev: una ejecución en `WAITING` «releases its concurrency slots». Inngest: las esperas «do not use a slot while they wait». Airflow permite decidir si las diferidas cuentan en el pool. [Trigger.dev](https://trigger.dev/docs/queue-concurrency), [Inngest](https://www.inngest.com/docs/guides/concurrency), [Airflow](https://airflow.apache.org/docs/apache-airflow/stable/administration-and-deployment/pools.html) | ¿Esta espera ocupa capacidad? | Sí. Es el requisito 3. Ninguno de estos productos cede un cupo a otra ejecución de mayor prioridad. |
| Cancelar la que corre para dejar pasar a la nueva | Hatchet `CANCEL_IN_PROGRESS`: una instancia en curso «will be cancelled to free up a slot». [Hatchet](https://docs.hatchet.run/home/concurrency) | — | Contraste para el pitch: aquí preemptar es matar. |
| Línea de tiempo de estados | Grafana: la visualización «shows state changes over time». [State timeline](https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/state-timeline/) | ¿En qué estado estuvo cada entidad? | Sí. Es la versión genérica de la fila por ejecución. |
| Misma carga, dos políticas, una línea de tiempo cada una | OSTEP capítulo 7: figuras de FIFO, SJF, STCF y Round Robin sobre los mismos trabajos, con una métrica. Define `T_response = T_firstrun − T_arrival`. [OSTEP](https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-sched.pdf) | ¿Qué cambia la política? | Sí. Es la base de la comparación con y sin preempción. |

Productos revisados que no aportan un patrón visual de preempción documentado:

- **Run:ai.** La tabla de estados no tiene «Preempted». Tiene una columna «Preemptible» y «Total pending time». [Workloads](https://run-ai-docs.nvidia.com/saas/workloads-in-nvidia-run-ai/workloads).
- **KueueViz.** Se describe como «real-time monitoring of Kueue workloads, queues, and resource allocation». La documentación no dice si muestra quién preemptó a quién. [KueueViz](https://kueue.sigs.k8s.io/docs/tasks/manage/enable_kueueviz/).
- **YuniKorn.** El documento de diseño fija reglas, por ejemplo «A task can only preempt a task with lower or equal priority», y un retardo de 30 s por defecto. No describe cómo lo ve el usuario. [Diseño](https://yunikorn.apache.org/docs/design/preemption).
- **Volcano.** Documenta las acciones `preempt` y `reclaim`. No documenta una vista. [Acciones](https://volcano.sh/en/docs/actions/).
- **sview de Slurm.** Muestra trabajos y particiones con «an optional map of the nodes». La página no describe cómo se ve una preempción. [sview](https://slurm.schedmd.com/sview.html).

### 3. Lo que tarda una preempción también se muestra

Kubernetes reconoce el intervalo entre la decisión y el efecto: «there is usually a time gap between the point that scheduler preempts victims and the time that Pod P is scheduled». [Fuente](https://kubernetes.io/docs/concepts/scheduling-eviction/pod-priority-preemption/). En nuestro caso ese intervalo es el tiempo hasta el punto seguro y es la cifra central del producto. En la sonda fue de 202 ms sobre un paso de 300 ms.

### 4. Animación y registro

- Robertson y otros (InfoVis 2008) compararon animación, trazas superpuestas y pequeños múltiplos: «Animation is the least effective form for analysis; both static depictions of trends are significantly faster than animation, and the small multiples display is more accurate». Para presentar, la animación fue la más rápida, pero «it does lead to many participant errors». [PDF](https://faculty.cc.gatech.edu/~stasko/papers/infovis08-anim.pdf).
- Tversky, Morrison y Betrancourt (2002): «Animations are often too complex or too fast to be accurately perceived. Moreover, many continuous events are conceived of as sequences of discrete steps. Judicious use of interactivity may overcome both these disadvantages». [PDF](https://hci.stanford.edu/courses/cs448b/papers/Tversky_AnimationFacilitate_IJHCS02.pdf).

### 5. Escala de los Gantt

Sakin e Isaacs (2024) revisaron 30 años de visualizaciones con Gantt. Los dominios de cómputo generan datos a «a scale beyond most Gantt chart implementations» y la estrategia habitual es «aggregating or eliding data and implementing interactions such as zooming, panning, and filtering». [arXiv 2408.04050](https://arxiv.org/html/2408.04050v2).

## Inferencias

Todo lo que sigue es propuesta o deducción mía a partir de los hallazgos.

### A. Vistas propuestas

**A1. Línea de tiempo por ejecución (la vista del demo).** Una fila por ejecución, eje horizontal de tiempo. Cuatro tipos de tramo:

- En curso: sólido, color de la prioridad, con el número de paso dentro.
- En cola tras llegar o despertar: hueco gris.
- En pausa tras ceder: hueco con trama, color de la prioridad. Es la marca que distingue la preempción.
- En espera durable: línea fina punteada. No ocupa cupo.

Marcas puntuales: rombo en cada punto seguro, y en la preempción una flecha vertical desde el fin del tramo de la víctima hasta el inicio del tramo de la urgente, con la espera de la urgente escrita sobre su tramo hueco. Con los datos del caso A:

```
           0      102        304       505/506        807       1109 ms
fondo      [== paso 1 ========]◆/////////[== paso 2 ====]◆[== paso 3 ==]✓
                               │ cedió
urgente           ░░ 202 ms ░░░▼[= paso 1 =]✓
```

**A2. Ocupación de cupos en el tiempo (carriles por cupo).** Un carril por cupo, numerados de 1 al límite. Como no hay identidad de cupo, se asigna el carril libre de menor número en cada `step_start` de una ejecución que no tenía cupo, y se conserva mientras encadene pasos. Con todos los cupos ocupados, la urgente cae en el carril que acaba de soltar la víctima y el relevo se ve en el mismo carril. Encima va una pista de contador con ocupados contra límite y otra con la cola por prioridad. Hay que avisar en la leyenda que el número de carril es de presentación.

**A3. Cola por prioridad con razón de espera.** Dos listas como hoy, más tres columnas: posición global, tiempo esperando y razón. Razones, todas derivables del snapshot actual:

| Razón | Condición |
|---|---|
| Espera un punto seguro | Urgente primera en su cola, sin cupos libres y con al menos una de fondo en curso. Mostrar las candidatas y cuánto lleva su paso. |
| Cupos ocupados por urgentes | Urgente primera en su cola y todas las activas son urgentes. |
| N urgentes delante | Urgente que no es la primera. |
| Urgentes primero | De fondo con la cola urgente no vacía. |
| N delante en su cola | De fondo con cola urgente vacía. |
| Cedió el cupo; retoma en el paso N | El último evento de la ejecución es `yield`. |
| Límite reducido | `occupied > limit`. |
| Admisiones en pausa | `limit = 0`. |

Las dos primeras equivalen a `Resources` de Slurm y la tercera y la cuarta a `Priority`. Para la primera urgente se puede mostrar una estimación: el próximo punto seguro llega en torno a la mediana de duración de paso menos lo que lleva el paso más antiguo de fondo.

**A4. Ficha de una preempción.** Un registro permanente por cada cesión causada por una urgente. Se abre desde la víctima, desde la beneficiaria y desde la flecha de A1.

```
Preempción · 12:03:07.304
fondo a1b2 cedió su cupo al guardar el paso 1 de 3.
Lo tomó urgente c3d4, que llevaba 202 ms en cola.

Urgente    esperó 202 ms. Sin preempción habría esperado cerca de 805 ms.
De fondo   en pausa 202 ms: 201 ms por la urgente, 1 ms en cola.
           Retomó en el paso 2. Pasos repetidos: 0.
```

La pausa de la víctima va desglosada en dos partes porque el caso C muestra que pueden tener responsables distintos. Si la víctima aún no retoma, la ficha lo dice y muestra el tiempo corriendo.

**A5. Espera con y sin preempción.** Tres piezas, de mayor a menor peso:

- El número grande: espera de la urgente medida, y al lado la espera sin preempción con la etiqueta «calculada».
- Dos líneas de tiempo apiladas con la misma carga y el mismo eje: arriba lo que pasó, abajo la repetición sin cesión. Es el formato de las figuras de OSTEP.
- A escala, la distribución: p50 y p95 de espera urgente en ambos casos y, como costo, la pausa p95 de las víctimas.

El cálculo sin preempción para un cupo es exacto una vez que la víctima termina: instante de la cesión más la duración observada de sus pasos restantes, menos la llegada de la urgente. Para varios cupos hace falta repetir la carga en un simulador de eventos discretos con las llegadas y duraciones observadas y la regla de cesión apagada. `validacion/sim.py` hace eso con carga sintética, no con el historial real.

### B. Datos por vista

| Vista | Sale hoy de `snapshot()` y los eventos | Falta |
|---|---|---|
| A1 Línea de tiempo por ejecución | Tramos en curso (`step_start` hasta el evento siguiente de la misma ejecución), en cola (`queued`, `yield`, `wake` o `retry` hasta `step_start`), espera durable (`wait` hasta `wake`), prioridad desde `runs`. | Total de pasos para «paso 1 de 3». Marca de arranque para dibujar una caída. |
| A2 Carriles por cupo | Ocupación reconstruida: suma uno en el `step_start` de una ejecución sin cupo y resta uno en `yield`, `wait` o terminal. `cancel_requested` y `runtime_error` conservan el cupo. | Límite histórico: evento de cambio de límite. Identidad de cupo no hace falta. |
| A3 Cola con razón | Posición, razón (tabla anterior), tiempo en cola desde el último evento de la ejecución. | Plazo de cada ejecución para mostrar «vence en». Indicador de reconciliación en curso: las admisiones se suspenden y el snapshot no lo dice. |
| A4 Ficha | Víctima, paso, instante, pausa (`yield` hasta `resume`), espera de la urgente, reintentos (`retry`). Beneficiaria por inferencia. | **Causa y beneficiaria registradas.** Total de pasos. |
| A5 Comparación | Llegadas y duraciones de paso observadas. | Total de pasos, sin el cual no se sabe cuánto le quedaba a la víctima mientras no termine. |

**¿Se puede reconstruir «quién cedió a quién» hoy?** Sí en el demo, con esta regla: recorrer los eventos por `seq` llevando la cuenta de quién tiene cupo. Tras un `yield` de V, la beneficiaria es la primera ejecución distinta de V que hace `step_start` **sin tener cupo**, siempre que antes no ocurra otra liberación (`yield`, `wait` o terminal de otra ejecución). Si ocurre, la cesión queda sin beneficiaria. Cuenta como preempción solo si la beneficiaria es urgente.

Implementé la regla en la sonda (unas 25 líneas) y la corrí en cuatro casos. Acertó en A y en C, y en B dio «sin beneficiaria». En un caso D, con el límite reducido y una urgente en cola a la vez, dos ejecuciones de fondo cedieron seguidas: la regla dejó la primera sin beneficiaria y asignó la segunda a la urgente. Es una lectura razonable, pero el código tenía dos condiciones verdaderas para la primera cesión y el registro no dice cuál pesó.

La regla es una inferencia y queda ambigua en estas situaciones, deducidas del código y no ejecutadas salvo la primera:

1. Límite excedido y urgente en cola a la vez (caso D): no se sabe por qué cedió la primera.
2. Tras un reinicio, toda ejecución recuperada cede. Si hay una urgente en cola, se lee como preempción.
3. La urgente que motivó la cesión vence antes de partir y el cupo lo toma otra ejecución, que puede ser de fondo. La cesión se clasifica como «no es preempción» aunque lo fue.
4. Una cesión por límite libera el cupo sobrante y después se sube el límite sin que medie otra liberación: la ejecución que entra parece beneficiaria.

Cambio mínimo recomendado, en orden de valor:

1. En `settle()`, la consulta que hoy hace `SELECT 1 ... priority = 'urgent' ... LIMIT 1` puede devolver el `id` de la primera urgente en cola. Guardarlo en el `yield` junto con la causa (`urgent`, `limit` o `recovery`). Requiere una o dos columnas nuevas en `events`, con el mismo `ALTER TABLE` que ya se usa para `runs`. Conviene nombrarlo «cedió por» y no «cedió a»: quien toma el cupo se confirma con su `step_start`.
2. Un evento al cambiar el límite, con el valor nuevo.
3. `steps` y `deadline` en `runs` del snapshot.
4. Un evento de arranque del proceso.
5. `GET /api/state?since=<seq>` para no reenviar todo el historial cada segundo.

Los puntos 1 a 3 son los que cambian lo que el panel puede afirmar. El 5 solo importa a escala.

### C. Qué funciona a cada escala

| Elemento | 1 cupo, 2 agentes | 64 cupos, 1.000 ejecuciones |
|---|---|---|
| Fila por ejecución (A1) | La vista principal. | No cabe. Se muestra solo para la selección: una ejecución, o la víctima y la beneficiaria de una ficha. |
| Carriles por cupo (A2) | Un solo carril: muestra el relevo, esconde la espera. Sirve como franja bajo A1. | 64 carriles finos coloreados por prioridad y no por ejecución. Con dos colores se lee como mapa: cuánto fondo, cuánta urgencia y dónde hubo relevos. |
| Flechas de preempción | Una, siempre visible. | Solo al seleccionar. En la vista general, una marca en el borde del carril. |
| Cola | Lista completa con razón. | Conteo por razón y los primeros de cada cola. Las 1.000 en espera durable van como un número, no como filas. |
| Ficha (A4) | Abierta al lado de la línea de tiempo. | Tabla de preempciones ordenable por pausa de la víctima, con la ficha al abrir una fila. Destacar las que no han retomado. |
| Comparación (A5) | Número grande y dos líneas de tiempo. | Distribuciones y percentiles. Las líneas de tiempo paralelas dejan de leerse. |
| Contadores | Ocupados, disponibles, en cola. | Pistas de contador en el tiempo: ocupados contra límite, cola por prioridad, en pausa por cesión, en espera durable. |
| Transporte | El snapshot completo cada segundo alcanza. | Con 1.000 ejecuciones de dos pasos y espera son del orden de 7.000 eventos por consulta. Hace falta `since`. |

### D. Animación en vivo contra registro

- **Al mirar el momento se entiende el relevo:** que la urgente entró justo cuando la de fondo guardó su paso. Conviene una transición breve y un botón para congelar la ventana, como en Temporal.
- **Al volver después se entiende la cuenta:** cuánto esperó cada una, qué paso se conservó y cuántas veces ocurrió. Eso vive en la ficha y en la línea de tiempo, que se dibujan desde los eventos y no desde lo que el navegador alcanzó a ver.
- La línea de tiempo debe construirse con los eventos y sus marcas de tiempo, no con muestras de `occupied` tomadas cada segundo. Las muestras nunca ven la preempción.
- Para el jurado: narrar sobre la animación y cerrar sobre la ficha, que queda quieta en pantalla.

### E. Errores comunes

1. **Mostrar solo el estado actual.** Contadores y tablas no muestran un relevo que dura cero milisegundos. Es el estado del panel hoy.
2. **Un solo color para toda espera.** Sin la distinción de Perfetto y KernelShark, la pausa de la víctima parece cola normal.
3. **Esconder la espera dentro del tramo.** Si el tramo empieza en `queued`, la cola parece trabajo. Si empieza en `step_start`, la cola desaparece. Inngest lo resolvió con el tramo compuesto.
4. **Inferir el vínculo causal por cercanía y presentarlo como hecho.** El caso B produce un falso «cedió a».
5. **Llamar «preemptada» a una ejecución sin decir qué conserva.** En Slurm `PREEMPTED` es terminada, Nomad define la preempción como «kill existing allocations» y en Kubernetes la víctima se elimina. Quien venga de ahí leerá «perdió su trabajo». La etiqueta debe decir «en pausa, conserva N pasos».
6. **Leer el número de carril como un recurso real.** Una ejecución que retoma en otro carril no migró a ninguna parte.
7. **Atribuir toda la pausa de la víctima a la urgente.** En el caso C, 302 de 503 ms se deben al orden de la cola.
8. **Presentar la espera sin preempción como medida.** Es un cálculo. `DECISIONES.md` ya pide no inventar la cifra.
9. **Comparar políticas con cargas distintas.** La comparación solo vale con las mismas llegadas y duraciones.
10. **Promedios.** La espera urgente importa en el p95 y en el máximo. Mezclar prioridades en una sola cifra la diluye.
11. **Mostrar una estimación de inicio como promesa.** Kubernetes advierte que el nodo nominado puede no ser el final. La primera de fondo que llegue a un punto seguro puede ser otra.
12. **Flechas siempre visibles y una fila por ejecución a cualquier escala.** A 1.000 ejecuciones es ruido.
13. **Eventos de ancho cero.** `yield` y `step_start` comparten milisegundo. Hay que ordenar por `seq`, no por `time`, y dar a las marcas un tamaño mínimo en píxeles.
14. **Contar toda cesión como preempción.** Las de límite y recuperación no lo son. Afecta a `stats.ts`.
15. **Depender de la animación para explicar.** Lo que no queda en un registro quieto no se puede revisar ni defender ante una pregunta.

## Vacíos

- **No vi ninguna interfaz en ejecución.** Todo sale de documentación y código. Los colores, la disposición exacta y las etiquetas de Perfetto, Nomad, KueueViz, Temporal y Airflow están sin verificar más allá de las citas.
- **Formato de trazas de Chrome.** No pude leer la especificación (documento de Google). Lo dicho sobre flechas de flujo se apoya en la documentación de Perfetto. Los eventos de flujo `s`, `t`, `f` del formato JSON quedan sin verificar.
- **Slurm.** No confirmé si algún comando muestra qué trabajo preemptó a otro. La página de códigos de razón no tiene un código «Preempted». Sin verificar si el registro del controlador lo anota.
- **KueueViz, YuniKorn, Volcano y Run:ai.** No encontré documentación de una vista de preempción. Que Run:ai devuelva la carga preemptada a «Pending» lo vi solo en un resumen de búsqueda, sin la cita textual: sin verificar.
- **Airflow.** No confirmé si el Gantt distingue el tiempo en cola del tiempo de ejecución. La versión estable actual solo describe un «mini Gantt-style timeline» por fila.
- **Trigger.dev, Inngest y Hatchet.** No encontré descripción de sus páginas de colas más allá de conteos de en curso y en cola. La disposición exacta está sin verificar.
- **LiveGantt.** Sus afirmaciones sobre escalabilidad de los Gantt las vi solo en un resumen de búsqueda: sin verificar.
- **La sonda corrió el simulador, no el adaptador de Pi Durable**, y con Node 22.23.5, no con la versión que pide el README. La contigüidad de `yield` y `step_start` depende de que `settle()` y `dispatch()` corran en el mismo turno, cosa que el código muestra para ambos modos, pero no la ejecuté con el adaptador.
- **No probé tres de los cuatro casos ambiguos de la regla de inferencia** (reinicio con urgente en cola, plazo vencido entre cesión e inicio, límite subido en el mismo turno). Están deducidos del código. La sonda y la regla quedaron fuera del repo, en un directorio temporal.
- **No hay evidencia experimental específica sobre visualizar preempción.** Los dos estudios citados tratan de animación de tendencias y de sistemas complejos en general.
- **El cálculo sin preempción para varios cupos no existe sobre datos reales.** El simulador de `feat/estadisticas` usa carga sintética.
