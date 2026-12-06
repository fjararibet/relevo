# Reglas visuales y de interacción para el panel del scheduler

Fecha de referencia: 5-dic-2026. Complementa a [`panel_en_vivo_frontend.md`](panel_en_vivo_frontend.md), que ya decidió framework, transporte y animación; aquí no se reabre esa decisión.

Nota de método. Se leyeron `README.md`, `docs/scheduler.md`, `public/index.html`, `public/styles.css`, `public/app.js` y, para precisar qué eventos existen, `src/scheduler.ts`. Las páginas web se leyeron con WebFetch, que entrega el texto a través de un modelo pequeño: las citas entre comillas son las que devolvió esa herramienta y pueden venir cortadas. El código fuente de Dagster, Temporal UI y Airflow se bajó tal cual desde `raw.githubusercontent.com`, así que esas citas son literales. Los contrastes del panel actual son cálculo propio con la fórmula de WCAG, no medición con herramienta. Nada se ejecutó ni se modificó en el panel.

---

## Conclusión

1. **El panel actual es correcto pero mudo.** Cumple lo básico de accesibilidad (etiquetas de texto, foco visible, números tabulares, `role="status"`), pero no codifica ningún estado visualmente: en las tablas, «Cedió el cupo» se ve igual que «Inicio de paso». El momento que el producto vende (la cesión del cupo) no se distingue del resto.
2. **Lo que más cuesta al jurado hoy es seguir dos UUID de 36 caracteres en una tabla que se reescribe cada segundo.** El historial no muestra la prioridad de la ejecución. Agregar prioridad e ID corto a cada fila del historial y resaltar `yield` y `resume` cambia más la demo que cualquier otra cosa.
3. **Cada estado necesita tres señales redundantes: color, forma y etiqueta.** Es la regla común de WCAG 1.4.1, Carbon, PatternFly, Atlassian y Dynatrace. No hay consenso entre productos sobre el color de «en curso» (azul en Temporal y Dagster, verde lima en Airflow, amarillo en GitHub), así que se elige azul y se reserva verde para éxito.
4. **La interfaz debe cambiar de forma según la escala, no solo paginar.** Con 2 ejecuciones se muestran objetos (cupos como cajas, cada ejecución con nombre). Con 1.000 se muestran conteos por estado y filtros; la tabla es el último nivel, no el primero.
5. **Para proyector, lo más barato es el zoom del navegador y un tema con contraste alto**; el texto de las tablas hoy mide unos 14 px.

### Entrega 1. Estados y eventos: etiqueta, color, forma

Seis familias de color, en el límite que Carbon recomienda («more than five or six indicators can overwhelm users»). Cada estado tiene forma propia, porque Carbon pide evitar «the same shape with different colors within the same experience». El color nunca va solo: siempre con forma y etiqueta.

Paleta propuesta (contraste calculado contra el fondo indicado; todos superan 4,5:1, por lo que sirven para texto e icono):

| Familia | Tema claro (sobre `#fff`) | Tema oscuro (sobre `#0f1714`) | Significado |
|---|---|---|---|
| Gris | `#5b6660` (5,98:1) | `#a8b3ad` (8,43:1) | Sin actividad: en cola o cancelada |
| Azul | `#0b5cad` (6,67:1) | `#6cb0ff` (8,06:1) | Trabajando, ocupa un cupo |
| Ámbar | `#8a5a00` (5,93:1) | `#f2b84b` (10,18:1) | Transición que conviene mirar: cede, cancela, reintenta |
| Violeta | `#6b3fb5` (6,99:1) | `#b79bff` (7,93:1) | Espera durable, sin cupo |
| Verde | `#1f7a3d` (5,37:1) | `#5fd08a` (9,43:1) | Terminó bien |
| Rojo | `#b3261e` (6,54:1) | `#ff8a80` (7,98:1) | Error |

**Estados** (campo `status` de cada ejecución):

| Estado | Etiqueta | Color | Forma | Ocupa cupo | Justificación |
|---|---|---|---|---|---|
| `queued` | En cola | Gris | Círculo hueco | No | Carbon: gris para «jobs that haven't been started». Dagster pinta `QUEUED` con `accentGray`; Airflow 2 usa `gray`. Airflow traduce `queued` como «En Cola». |
| `running` | En curso · paso N | Azul | Círculo relleno con anillo que gira | Sí | Dagster: `STARTED` azul con `Spinner`. Temporal: `Running` en `bg-blue-100 text-blue-800` con latido. Atlassian: `information` para «in-progress status». Azul deja el verde libre para éxito. |
| `cancelling` | Cancelando | Ámbar | Cuadrado (alto) | Sí, hasta el acuse | Temporal pinta `CancelRequested` en amarillo. El cupo sigue retenido (`docs/scheduler.md:33`), así que debe verse dentro de los cupos ocupados. |
| `waiting` | Esperando señal | Violeta | Dos barras (pausa) | No | «En espera» se confunde con «En cola». Airflow distingue `deferred` (color `mediumpurple`) y lo traduce «Diferido»; Temporal pinta `Signaled` en morado. Dagster comenta que una ejecución suspendida «holds no concurrency or pool slot». |
| `finished` | Completada | Verde | Check | No | «Finalizada» no dice si terminó bien. Temporal usa «Completed» (verde); Airflow traduce `success` como «Exitoso»; Atlassian lista «completed» en `success`. |
| `failed` | Fallida | Rojo | Cruz | No | Rojo en Carbon, Dagster, Temporal y Airflow. Airflow: «Fallido». |
| `cancelled` | Cancelada (plazo vencido) | Gris oscuro | Círculo tachado | No | Dagster usa el icono `run_canceled` en gris. El rojo se reserva para errores. En el código actual toda cancelación nace de un plazo vencido (ver Inferencias), por eso conviene decirlo. |

**Eventos** (campo `type` del historial). Los eventos van en pasado; los estados, en participio. `docs/scheduler.md` no lista `queued` ni `retry`, pero `src/scheduler.ts` los emite (líneas 135 y 355).

| Evento | Etiqueta | Color | Forma | Justificación |
|---|---|---|---|---|
| `queued` | Entró a la cola | Gris | Círculo hueco | Misma familia que el estado al que lleva. |
| `step_start` | Empezó el paso N | Azul | Triángulo «play» | Marca la autorización del paso. Es el evento más frecuente: peso visual bajo. |
| `yield` | Cedió el cupo | Ámbar | Triángulo invertido, fila resaltada | Es el evento que define el producto y debe ser el más visible. Ámbar como «interrumpida, no fallida»: Temporal pinta `Paused` en amarillo; Primer usa `attention` para «active processes such as queued PRs». El triángulo invertido recuerda la señal vial «ceda el paso» (convención, sin fuente). |
| `resume` | Retomó el cupo | Azul | Flecha de retorno | «Reanudada» sirve, pero «retomó el cupo» cierra el par con «cedió el cupo». Fila resaltada, más suave que `yield`. |
| `wait` | Quedó esperando señal | Violeta | Dos barras (pausa) | Igual que el estado `waiting`. |
| `wake` | Recibió la señal | Violeta | Rayo | La ejecución vuelve al final de su cola (`docs/scheduler.md:18`), no a un cupo: conviene decirlo en el título emergente. |
| `cancel_requested` | Plazo vencido, cancelando | Ámbar | Cuadrado (alto) | Solo se emite cuando vence el plazo durante un paso (`src/scheduler.ts:286-288`). «Cancelación solicitada» no dice quién la pidió. |
| `retry` | Reintentará el paso | Ámbar | Flecha circular | Solo ocurre en recuperación; vuelve a la cola. |
| `runtime_error` | Error del runtime (cupo retenido) | Rojo | Triángulo con signo de exclamación | El cupo queda retenido (`docs/scheduler.md:35`): es lo único que exige acción del operador. |
| `recovery_error` | Error al recuperar (cupo retenido) | Rojo | Triángulo con signo de exclamación | Misma forma que el anterior a propósito: misma gravedad y misma acción. |
| `finished` | Completada | Verde | Check | Terminal. |
| `failed` | Falló | Rojo | Cruz | Terminal. |
| `cancelled` | Cancelada (plazo vencido) | Gris oscuro | Círculo tachado | Terminal. |

Prioridad: «Urgente» y «De fondo» ya son buenas etiquetas. Hoy solo las distingue el color de un punto (ver diagnóstico); conviene darles forma distinta (por ejemplo, rombo relleno y círculo hueco) y que la etiqueta acompañe siempre.

### Entrega 5. Arreglos baratos para la demo de mañana

Ordenados por efecto ante el jurado. Todos caben en el HTML, CSS y JS actuales, sin cambiar de stack.

1. **Prioridad e ID corto en cada fila del historial.** Cruzar `event.id` con `state.runs` para mostrar «Urgente» o «De fondo» junto a los primeros 8 caracteres del UUID, con el ID completo en `title`. Dagster hace lo mismo con `shortenId(runId)`. Hoy el guion pide «seguir ambos identificadores» (`README.md:23`) y son UUID completos.
2. **Resaltar `yield` y `resume`.** Fondo tenue de fila, forma y color de la tabla anterior. Opcional: un botón «Solo cesiones» que filtre el historial a `yield`, `resume` y terminales.
3. **Dibujar los cupos como cajas.** Una caja por cupo del límite, rellena si está ocupada, con el ID corto y la prioridad adentro. Con límite 1 (guion del README) se ve literalmente cómo el cupo cambia de dueño. Si `occupied` supera el límite (`docs/scheduler.md:19`), dibujar las cajas sobrantes en ámbar.
4. **Píldora de estado en «Ejecuciones» y en el historial**: forma, color y etiqueta. Unas 30 líneas de CSS y un mapa en `app.js`.
5. **Proyector: probar la página con zoom del navegador a 125–150 %** en la resolución real y bajar el `h1`, que hoy es el elemento más grande de la página. Sin código si el diseño aguanta; el corte a una columna ocurre a 720 px CSS (`styles.css:85`).
6. **Pausa del historial y aviso «N eventos nuevos».** Congelar las filas mientras hay pausa o mientras el usuario está en una página distinta de la primera; al reanudar, saltar al presente.
7. **Botón «Despertar» en cada fila en espera**, en vez de escribir un UUID a mano (`index.html:88-92`), y conteos por estado sobre la tabla que al pulsarlos filtren. Imprescindible para la prueba de 1.000 del README.
8. **Frescura**: junto a «En vivo», mostrar «actualizado hace N s»; al perder conexión, atenuar los datos y cambiar la forma del punto, no solo su color.
9. **Cortar la lista de la cola** a los primeros 10 ID más «y N más». Hoy se crean hasta 1.000 `<li>` cada vez que la cola cambia (`app.js:49-55`).
10. **Si se agrega cualquier animación, envolverla en `@media (prefers-reduced-motion: no-preference)`** y mantenerla bajo 300 ms.

---

## Hallazgos con fuente

### Entrega 2. Reglas aplicables, ordenadas por impacto

**R1. Todo estado se comunica con color, forma o icono, y etiqueta de texto.**
- WCAG 1.4.1 (nivel A): «Color is not used as the only visual means of conveying information, indicating an action, prompting a response, or distinguishing a visual element». La guía añade: «Use information in addition to color, such as shape or text, to convey meaning». https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
- Carbon: «Relying solely on color to convey status is insufficient, especially for users with color vision deficiencies» y «it's important that they are paired with a status label». La misma página da dos mínimos distintos: «at least three of these elements must be present» en la guía visual y «at least two of the following elements: color, shape, or symbol» en accesibilidad. https://carbondesignsystem.com/patterns/status-indicator-pattern/
- PatternFly: «Status and severity are most effectively communicated through a combination of text, color, and an icon»; los iconos de estado «should not be used without a text label and/or additional context». https://www.patternfly.org/patterns/status-and-severity/
- Atlassian: «Don't use color alone to signify an important attribute. Instead, use clear labels and, if relevant, a supporting icon». https://atlassian.design/components/lozenge/usage
- Dynatrace: «never use color alone to convey information»; asigna formas por nivel (círculo, triángulo, rombo). https://developer.dynatrace.com/design/status-and-health

**R2. Un estado, un color y una forma en todo el panel; pocas familias.**
- Carbon: «having more than five or six indicators can overwhelm users»; «consider avoiding the use of the same shape with different colors within the same experience»; «Using shapes incorrectly can disturb learned recognition patterns». Misma URL de Carbon.
- PatternFly: «Status colors and status icons should not be swapped or rearranged». Misma URL de PatternFly.
- Polaris: «Use consistent tones for the same status across your app». https://shopify.dev/docs/api/app-home/polaris-web-components/feedback-and-status-indicators/badge

**R3. No mover el contenido que el usuario está leyendo o por pulsar.**
- web.dev: «Avoid inserting new content without a user interaction»; «Dynamically injected content closer to the top of the viewport usually causes greater layout shifts». Como alternativa: «Seamlessly load the content offscreen and overlay a notice to the user that it's available». Reservar espacio: «reserve sufficient space in the viewport for it in advance». https://web.dev/articles/optimize-cls
- MDN: el anclaje de desplazamiento del navegador «adjusts scroll position to minimize content shifts» y está activo por defecto; ayuda en contenedores con scroll, no en una tabla paginada que se reescribe. https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/overflow-anchor

**R4. El flujo en vivo se puede pausar, y al reanudar salta al presente.**
- WCAG 2.2.2 (nivel A): para información que se actualiza sola, empieza automáticamente y se presenta junto a otro contenido, «there is a mechanism for the user to pause, stop, or hide it or to control the frequency of the update». Para datos en tiempo real: «Pausing and jumping to current display (when pause is released) is better for information that is real-time». No obliga a conservar lo ocurrido durante la pausa. https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html
- Grafana Explore: «Click Pause to pause live tailing and explore previous logs without interruptions. or simply scroll through the logs view». Es decir, desplazarse ya pausa. https://grafana.com/docs/grafana/latest/explore/logs-integration/

**R5. Contraste: 4,5:1 para texto; 3:1 para texto grande, iconos de estado y bordes de controles.**
- WCAG 1.4.3 (AA): «contrast ratio of at least 4.5:1»; texto grande («at least 18 point or 14 point bold») 3:1. https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
- WCAG 1.4.11 (AA): 3:1 para componentes de interfaz y objetos gráficos. Ejemplo de la guía: «Status icons on an application's dashboard (without associated text) have a 3:1 minimum contrast ratio». https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
- Primer: en temas de alto contraste, «the goal is to hit a minimum of 7:1 for most text and interactive elements». https://primer.style/product/getting-started/foundations/color-usage/

**R6. Jerarquía: de lo general a lo específico; lo negativo primero; no sobrecomunicar.**
- Grafana: «A dashboard should tell a story or answer a question»; «Dashboards should reduce cognitive load, not add to it»; «Try to create a logical progression of data, such as large to small or general to specific». https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/best-practices/
- Dynatrace: «Always prioritize negative over positive statuses to convey crucial information first»; «over-communicating statuses can overwhelm users»; el estado de una sección va «at the very top above other content in that section». URL de Dynatrace.
- Carbon: «Avoid using status indicators when no user action is required… Instead, use plain text». URL de Carbon.

**R7. A escala, primero el agregado; el grupo toma el color de mayor atención.**
- Carbon: «When multiple statuses are consolidated, use the highest-attention color to represent the group». URL de Carbon.
- PatternFly: con varios iconos, «include a count for each icon» y ordenar «from most severe to least severe» (lo dice para severidad). URL de PatternFly.
- Temporal UI: su componente de estado acepta `count` y `newCount` y muestra el conteo dentro de la píldora (`{count.toLocaleString()}`), con el incremento aparte (`+{newCount}`). https://raw.githubusercontent.com/temporalio/ui/v2.27.5/src/lib/components/workflow-status.svelte
- Airflow: la vista de grilla es «the primary interface for inspecting Dag runs and task states»; «Each row represents a task, and each column represents a Dag run»; se pasa el cursor por una celda para ver detalle. https://airflow.apache.org/docs/apache-airflow/stable/ui.html
- Grafana: «A status history visualization displays data in a way that shows periodic states over time», con cada estado en un color. https://grafana.com/docs/grafana/latest/visualizations/panels-visualizations/visualizations/status-history/

**R8. Filtros, búsqueda y estado de la vista en la URL.**
- Temporal Web UI: filtra por Status, Workflow ID, Workflow Type, hora de inicio y fin; cada vista guardada tiene «Share» para copiar su URL; al compartir, el tiempo relativo se guarda como absoluto. https://docs.temporal.io/web-ui
- Grafana: al compartir, «Lock time range: Change the current relative time range to an absolute time range. This option is enabled by default». https://grafana.com/docs/grafana/latest/visualizations/dashboards/share-dashboards-panels/
- Airflow: en la grilla se filtran tareas por nombre o ID parcial y se elige el rango de ejecuciones («last 25 runs»). URL de Airflow.

**R9. Para buscar algo concreto, paginar; virtualizar solo si se mide un problema.**
- NN/g desaconseja el scroll infinito cuando el usuario quiere «Find something specific»: «in an infinite list of items, it is hard to remember the location of any specific item and return to it». https://www.nngroup.com/articles/infinite-scrolling-tips/
- web.dev: «List virtualization, or "windowing", is the concept of only rendering what is visible to the user»; recomienda medir primero y usarla en listas «that are affecting performance». https://web.dev/articles/virtualize-long-lists-react-window
- web.dev: Lighthouse advierte sobre 800 nodos y considera excesivo un DOM que «exceeds 1,400 nodes». https://web.dev/articles/dom-size-and-interactivity
- TanStack Virtual es «a headless UI utility for virtualizing long lists of elements». https://tanstack.com/virtual/latest/docs/introduction

**R10. Decir siempre si los datos están frescos y si hay conexión.**
- NN/g: «systems should always keep users informed about what is going on, through appropriate feedback within reasonable time»; «A lack of information often equates to a lack of control». https://www.nngroup.com/articles/visibility-system-status/
- NN/g: «1.0 second is about the limit for the user's flow of thought to stay uninterrupted». Un sondeo de 1 s está en ese límite: el usuario nota la demora entre pulsar «Lanzar» y ver el cambio. https://www.nngroup.com/articles/response-times-3-important-limits/
- Grafana: no refrescar más seguido de lo que cambian los datos. URL de buenas prácticas de Grafana.

**R11. Animación: corta, solo para cambios de estado, y desactivable.**
- NN/g: «the duration of most animations should be in the range of 100–500 ms»; «the more frequent the animation, the more subtle and shorter you'll want it to be»; «At 500ms, animations start to feel like a real drag»; preferir `ease-out`. https://www.nngroup.com/articles/animation-duration/
- Carbon: 70 y 110 ms para microinteracciones, 150 ms para «short distance movements», 240 ms para «system communication, toast», 400 ms para «important system notifications». Movimiento productivo: «subtle and out of the way»; el expresivo se reserva «for occasional, important moments». https://carbondesignsystem.com/elements/motion/overview/
- WCAG 2.2.2: lo que se mueve o parpadea, empieza solo, dura más de cinco segundos y va junto a otro contenido necesita un mecanismo para pausarlo, salvo que sea esencial. Un pulso infinito en cada fila «en curso» cae en esta regla. URL de 2.2.2.
- WCAG 2.3.3 (AAA): «Motion animation triggered by interaction can be disabled». Los cambios de color u opacidad que no alteran tamaño, forma o posición no cuentan como animación de movimiento. https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html
- MDN: `prefers-reduced-motion` indica que el usuario prefiere una interfaz que «removes, reduces, or replaces motion-based animations». https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion
- Práctica de otros: Dagster usa `Spinner` para `STARTED` y `CANCELING` y un punto con `pulse` para estados en cola o en progreso; Temporal anima un latido de 2 s en bucle (`heartRateIn 2s linear infinite`) solo en `Running`. https://raw.githubusercontent.com/dagster-io/dagster/master/js_modules/ui-core/src/runs/RunStatusDots.tsx y https://raw.githubusercontent.com/temporalio/ui/v2.27.5/src/lib/components/heart-beat-indicator.svelte

**R12. Lectores de pantalla: anunciar resúmenes, no cada evento.**
- WCAG 4.1.3 (AA): los mensajes de estado deben poder anunciarse «without receiving focus». La guía advierte que las regiones vivas pueden volver la aplicación demasiado «chatty». https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html
- MDN: «Normally, only `aria-live="polite"` is used. Any region which receives updates that are important for the user to receive, but not so rapid as to be annoying». `assertive` «should only be used sparingly». La región debe existir en el HTML inicial, vacía, antes de actualizarla. https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Guides/Live_regions

**R13. Hora absoluta en el registro; hora relativa para la frescura.**
- Temporal Web UI deja elegir entre UTC, Local y Relative para las horas de inicio y fin. URL de Temporal Web UI.
- El elemento `<relative-time>` de GitHub «auto-updates in the user's browser», usa texto relativo hasta un mes y después la fecha, y pone la fecha completa en `title`. Advierte que el formato compacto confunde a lectores de pantalla: VoiceOver lee `1m` como «1 meter». https://raw.githubusercontent.com/github/relative-time-element/main/README.md

**R14. Números tabulares; identificadores cortos y monoespaciados.**
- MDN: `tabular-nums` activa cifras «all of the same size, allowing them to be easily aligned like in tables». https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/font-variant-numeric
- Dagster abrevia el ID en la píldora de estado con `shortenId(runId)` en fuente mono. https://raw.githubusercontent.com/dagster-io/dagster/master/js_modules/ui-core/src/runs/RunStatusTag.tsx

**R15. Etiquetas de una o dos palabras, solo la inicial en mayúscula, pasado para lo ya ocurrido.**
- Polaris: «Keep labels to 1-2 words»; «Always use past tense for status labels». URL de Polaris.
- Atlassian: «Only capitalize the first letter of the label and any proper nouns»; «Don't use long labels in lozenge». URL de Atlassian.

**R16. Proyector: legible desde el fondo, tema según la luz de la sala.**
- W3C WAI: «Make text and important visuals big enough to be read even from the back of the room»; «Some suggest when presenting in a light room, to display dark text on a light background. And when presenting in a darkened room, to display light text on a dark background»; «Simple fonts with consistent thickness are often easier to read from a distance». https://www.w3.org/WAI/teach-advocate/accessible-presentations/

**R17. Modo oscuro: declararlo y evitar el blanco puro.**
- web.dev: en tema oscuro, usar un blanco algo más oscuro «to prevent glowing and bleeding against the surrounding dark content»; `color-scheme` «tells the browser which color themes my app supports». https://web.dev/articles/prefers-color-scheme

**R18. Celular: una columna, tablas con su primera columna visible, objetivos táctiles de 24 px o más.**
- WCAG 1.4.10 (AA): sin scroll en dos dimensiones a 320 px CSS, con excepción para tablas de datos. https://www.w3.org/WAI/WCAG22/Understanding/reflow.html
- WCAG 2.5.8 (AA): «The size of the target for pointer inputs is at least 24 by 24 CSS pixels». https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
- NN/g: en tablas móviles la primera columna «should be locked in place»; «only 2 columns may fit legibly on a narrow mobile screen» con contenido largo; rotar el teléfono es último recurso. https://www.nngroup.com/articles/mobile-tables/

### Cómo codifican el estado otros productos

| Producto | En cola | En curso | Cancelando | En espera o pausa | Éxito | Fallo | Cancelada | Fuente |
|---|---|---|---|---|---|---|---|---|
| Dagster (código) | Gris, punto con pulso | Azul, `Spinner` | Azul, `Spinner` | `SUSPENDED`: azul, punto con pulso | Verde, icono `run_success` | Rojo, icono `run_failed` | Icono `run_canceled` gris (la constante de color dice rojo) | `RunStatusTag.tsx` y `RunStatusDots.tsx`, URL arriba |
| Temporal UI (código, etiqueta v2.27.5) | No existe | Azul con latido | `CancelRequested` (evento): amarillo | `Paused`: amarillo; `Signaled`: morado | `Completed`: verde | `Failed` y `Terminated`: rojo; `TimedOut`: naranja | `Canceled`: amarillo | `workflow-status.svelte`, URL arriba |
| Airflow 2 (código) | `gray` | `lime` | No existe | `deferred`: `mediumpurple` | `green` | `red` | No existe; `skipped`: `hotpink` | https://raw.githubusercontent.com/apache/airflow/v2-10-stable/airflow/settings.py |
| GitHub (Primer) | `attention` (amarillo) | `attention` (amarillo) | — | — | `success` | `danger` | — | Primer, «Color roles»: `attention` para «active processes such as queued PRs and tests in progress» |

Agrupaciones de estados que usan:
- Temporal separa abiertos (`Running`, `Paused`) de cerrados (`Cancelled`, `Completed`, `Continued-As-New`, `Failed`, `Terminated`, `Timed Out`). https://docs.temporal.io/workflow-execution
- Dagster define conjuntos en código: `queuedStatuses`, `inProgressStatuses`, `activeStatuses` («In-progress runs that have a run worker»), `doneStatuses`. https://raw.githubusercontent.com/dagster-io/dagster/master/js_modules/ui-core/src/runs/RunStatuses.tsx
- GitHub Actions admite filtrar por 14 valores entre estado y conclusión (`queued`, `in_progress`, `waiting`, `success`, `failure`, `cancelled`, `timed_out`…). https://docs.github.com/en/rest/actions/workflow-runs

Vocabulario en español de un producto comparable. Airflow incluye traducción oficial: `queued` «En Cola», `running` «En Ejecución», `success` «Exitoso», `failed` «Fallido», `deferred` «Diferido», `awaiting_input` «Esperando Entrada», `up_for_retry` «Por Reintentar», `skipped` «Omitido». https://raw.githubusercontent.com/apache/airflow/main/airflow-core/src/airflow/ui/public/i18n/locales/es/common.json

### Entrega 3. Diagnóstico del panel actual

**Cumple**

| Qué | Dónde | Regla |
|---|---|---|
| Ningún dato depende solo del color: prioridad, conexión y estados llevan texto | `index.html:15`, `index.html:64`, `index.html:68`, `app.js:69-70` | R1 |
| Conexión con `role="status"` presente en el HTML inicial; mensajes de formulario con `role="status"` | `index.html:15`, `:34`, `:57`, `:91` | R12 |
| La tabla del historial no es región viva: no satura al lector de pantalla | `index.html:81-82` | R12 |
| Números tabulares en métricas, celdas y cola; ID en monoespaciada | `styles.css:35`, `:78`, `:80` | R14 |
| Solo vuelve a pintar si los datos cambiaron | `app.js:34-39`, `:65` | R3 (parcial) |
| Paginación de 25 filas: el DOM de las tablas se mantiene chico con 1.000 ejecuciones | `app.js:4`, `:64` | R9 |
| Contraste de texto: base 13,1:1; texto secundario `#55665e` 6,1:1 sobre blanco y 5,6:1 sobre el encabezado de tabla; bloque de capacidad 9–12:1 | `styles.css:4-7`, `:31-37`, `:77` | R5 |
| Foco visible de 3 px (3,5:1 sobre blanco, 3,4:1 sobre verde) | `styles.css:46` | R5 |
| Sin animaciones: nada que reducir | todo `styles.css` | R11 |
| Una columna bajo 720 px, tablas con scroll horizontal propio, botones de 40 px de alto | `styles.css:85-94`, `:74`, `:43` | R18 |
| Etiquetas en español para todos los eventos y estados | `app.js:11-22` | R15 |
| Hora absoluta con segundos | `app.js:7-9` | R13 |

**No cumple**

| Problema | Dónde | Regla |
|---|---|---|
| Los estados y eventos son texto plano: ni color ni forma. `yield` no se distingue de `step_start` al ojear | `app.js:69-72` | R1, R6 |
| El historial no muestra la prioridad de la ejecución; el ID es un UUID completo | `app.js:69`, `index.html:81` | R14 |
| Los puntos «Urgente» (`#bc603b`) y «De fondo» (`#638263`) tienen la misma forma y un contraste entre sí de 1,01:1: en escala de grises o con daltonismo rojo-verde son idénticos. Pasa 1.4.1 solo porque hay texto al lado | `styles.css:21-24`, `index.html:64`, `:68` | R1, R2 |
| Lo mismo con conexión: «en línea» (`#408052`) y «sin conexión» (`#bc603b`) difieren 1,10:1 | `styles.css:22-23` | R1 |
| El borde de los campos (`#abb9af` sobre blanco) da 2,04:1; el mínimo es 3:1. `#7d8c83` daría 3,5:1 | `styles.css:41` | R5 |
| El punto neutro de conexión (`#949e97`) da 2,70:1 | `styles.css:21` | R5 |
| Cada segundo se reemplazan todas las filas; en la primera página los eventos nuevos empujan hacia abajo lo que se está leyendo, y en las demás páginas el contenido también se corre. No hay pausa ni aviso de eventos nuevos | `app.js:75`, `:87`, `:132` | R3, R4 |
| No hay frescura: «En vivo» no dice cuándo llegó el último dato. Al caer la conexión los datos viejos quedan sin marca, y la espera puede llegar a 10 s | `app.js:110-116`, `:101` | R10 |
| El título `h1` (hasta 58 px) es más grande que las cifras de capacidad (38 px). La capacidad no muestra el límite junto a «Ocupados» y «Disponibles»: hay que leerlo en el campo de texto | `styles.css:27`, `:35`, `index.html:24-31` | R6 |
| Historial y ejecuciones no se ven a la vez | `index.html:75-77`, `app.js:179-185` | R6 |
| «Ejecuciones» no tiene conteos por estado, filtro, búsqueda ni orden; con 1.000 son 40 páginas en orden de creación | `app.js:58-84`, `index.html:94` | R7, R8 |
| Para despertar una ejecución hay que copiar y pegar su UUID | `index.html:88-92` | R8 |
| La cola crea un `<li>` por ejecución en una caja de 9 rem: hasta 1.000 nodos, sobre el aviso de Lighthouse | `app.js:49-55`, `styles.css:67` | R9 |
| La página, la pestaña y la pausa viven en memoria: no hay enlace compartible | `app.js:5`, `:179-192` | R8 |
| Solo tema claro | `styles.css:2` | R16, R17 |
| Tipografía chica para proyector: tablas 14 px, encabezados 12,6 px, conexión 13,6 px (con raíz de 16 px) | `styles.css:75`, `:77`, `:20` | R16 |
| «En cola» y «En espera» suenan igual para quien no conoce el producto; «Finalizada» no dice si salió bien; «Cancelación solicitada» no dice por qué | `app.js:12-20` | R15 |
| La fuente «Instrument Sans» se declara pero no se carga: se ve la del sistema | `styles.css:3`, `index.html:8` | — |
| `snapshot()` devuelve todos los eventos y todas las ejecuciones en cada consulta, sin tope | `src/scheduler.ts:178-179` | R9 (afecta la frescura a escala) |

---

## Inferencias

Todo lo de esta sección es razonamiento propio a partir de los hallazgos; no está en una fuente.

### Entrega 4. Qué cambia en la interfaz según la escala

| | 2 ejecuciones (demo de preempción) | 50 ejecuciones | 1.000 ejecuciones (prueba de recuperación) |
|---|---|---|---|
| Pregunta del usuario | ¿Quién tiene el cupo ahora y qué acaba de pasar? | ¿Cuántas hay en cada estado y cuál está trabada? | ¿Está sano el sistema? ¿Dónde está la que busco? |
| Capacidad | Cajas, una por cupo, con el ID corto y la prioridad adentro | Cajas (hasta 64 caben) con el ID al pasar el cursor | Cifra «8 de 8» y barra; las cajas siguen sirviendo porque el límite máximo es 64 |
| Cola | Lista completa | Primeros 10 y «y N más» | Solo conteo por prioridad y los primeros 5 |
| Ejecuciones | Dos carriles, uno por ejecución, con sus pasos como segmentos | Tabla con píldora de estado; conteos por estado que filtran | Barra apilada de conteos por estado; grilla de celdas (una por ejecución); tabla paginada con filtro por estado y búsqueda por prefijo de ID |
| Historial | Completo; cada evento es parte de la historia | Filtrable por ejecución y por tipo | Por defecto solo cesiones, errores y terminales; el resto bajo filtro; pausa obligatoria |
| Animación | Útil: mover la tarjeta del cupo a la cola explica la preempción | Solo en cupos y en la fila que cambia | Ninguna por fila; a lo más, un cambio de color en la celda |
| Lector de pantalla | Se puede anunciar cada cesión | Resumen cada varios segundos | Solo el resumen: «8 ocupados, 992 esperando señal» |
| URL | No hace falta | `?estado=waiting` | `?estado=waiting&q=3f2a&pagina=3`, para compartir exactamente lo que se ve |

Detalles:

- **La grilla de 1.000 celdas cabe en poco espacio**: 40 × 25 celdas de 10 px con 2 px de separación ocupan unos 480 × 300 px. Las celdas sí dependen solo del color, así que la grilla no puede ser la única vía: necesita leyenda, los conteos al lado y título emergente por celda. Sigue la lógica de la grilla de Airflow y del «status history» de Grafana (R7).
- **Paginación antes que virtualización.** La tabla ya pagina de a 25 y la tarea a escala es encontrar una ejecución concreta, justo el caso en que NN/g prefiere paginar (R9). Virtualizar solo valdría la pena si se quisiera una tabla continua de 1.000 filas, y antes habría que medir.
- **El color del agregado es el del peor estado** (regla de Carbon, R7): si hay un `runtime_error`, el encabezado de «Ejecuciones» va en rojo aunque 999 estén bien.
- **Las ejecuciones terminadas bien pesan poco**: gris o verde tenue. Carbon pide no usar indicadores cuando no hay acción que tomar; en un panel de monitoreo el estado es el contenido, pero «Completada» repetida 900 veces no debe competir con un error.
- **El tamaño del snapshot crece sin tope.** Estimación propia, no medida: cada evento en JSON pesa unos 95 bytes y cada ejecución unos 85. La prueba de 1.000 del README produce al menos 3.000 eventos, o sea unos 370 KB por consulta, cada segundo. Afecta la promesa de «En vivo» y conviene medirlo antes de la demo.

### Otras inferencias

- **Orden de jerarquía propuesto**, de más grande a más chico: (1) cupos ocupados sobre el límite; (2) la cesión en curso o la última ocurrida; (3) largo de las colas por prioridad; (4) conteos por estado; (5) historial; (6) tabla de ejecuciones; (7) formularios. El título «Panel de agentes» puede bajar a tamaño de encabezado corriente. Se apoya en la regla «general to specific» de Grafana.
- **Los formularios ocupan hoy media pantalla sobre el historial.** Para la demo conviene que historial y cupos queden sobre el pliegue y que «Nuevo lote» vaya a un costado o colapsado.
- **Dónde ayuda la animación**: en el cambio de dueño de un cupo, que es un evento raro e importante (el «movimiento expresivo para momentos ocasionales» de Carbon). Dónde estorba: en cada `step_start` y en cualquier cosa que ocurra en cientos de filas a la vez. Duración sugerida: 200–300 ms para el traslado de la tarjeta y 150 ms para cambios de color. Si los cambios llegan más rápido que la animación, se debe cortar y saltar al estado final.
- **El pulso continuo de «en curso»** conviene limitarlo a los cupos, que son pocos, y apagarlo con `prefers-reduced-motion`; el anillo giratorio se reemplaza entonces por la forma estática más la etiqueta.
- **Hora**: en el historial, absoluta con segundos, porque es un registro y las horas se comparan entre filas; una hora relativa que cambia cada segundo en 25 filas agrega movimiento sin información. Relativa solo para «actualizado hace N s». Si los pasos duran menos de un segundo, agregar milésimas o confiar en la columna «Secuencia».
- **Proyector**: no se encontró una cifra de tamaño mínimo en fuente primaria. Criterio práctico: subir el zoom hasta que la fila del historial se lea a la distancia de la última silla, y comprobar que a ese zoom el diseño no cae a una columna. Tema claro si la sala está iluminada y oscuro si está a oscuras (sugerencia de W3C WAI). En una mesa con portátil, el tema claro actual sirve.
- **Proyectores lavan el color**: dos colores de igual luminosidad se confunden. Por eso el contraste de 1,01:1 entre los puntos de prioridad importa aunque haya texto, y por eso la forma distinta por estado.
- **Tema oscuro**: fondo `#0f1714` y texto `#e8efe9` dan 15,6:1 (cálculo propio); la paleta de la Entrega 1 ya tiene variante oscura validada. Requiere pasar los colores fijos de `styles.css` a variables; no es arreglo de una hora.
- **Celular**: tiene sentido mirar, no operar. Sirven en pantalla chica: conexión, cupos ocupados sobre el límite, largo de las colas, conteos por estado y los últimos eventos como lista de una línea (forma, etiqueta, ID corto, hora). No tienen sentido: la grilla de 1.000, la tabla completa y el formulario de lote con opciones de prueba. En el historial, dejar tres columnas: evento, ejecución y hora.
- **`cancelled` hoy significa «plazo vencido»**: en `src/scheduler.ts` todas las llamadas a `end(run, 'cancelled')` pasan por `expired(run)` o por el vencimiento (`:156`, `:268`, `:281-291`, `:351`) y `src/http.ts` no expone un endpoint de cancelación. Si se agrega cancelación manual, la etiqueta debe volver a «Cancelada» a secas.
- **«Esperando señal»** cubre también la espera con temporizador, porque el snapshot no informa `wakeAt`. Si se expone, la etiqueta puede ser «Espera hasta 14:32:05».
- **Lector de pantalla**: una sola región `role="status"` con un resumen que cambie como mucho cada 5–10 s, más un anuncio por cada `yield` cuando hay pocas ejecuciones. El historial queda como tabla navegable, sin `aria-live`.

---

## Vacíos

- **GitHub Actions**: no se pudo leer en fuente primaria qué icono y color usa cada estado de un job; la documentación solo dice que «un icono a la izquierda del nombre del job indica el estado». Lo que se afirma de GitHub viene de los roles de color de Primer. Sin verificar.
- **Carbon**: las tablas «Icon indicator statuses» y «Shape indicator statuses» no llegaron en la lectura; no se confirmó qué forma asigna Carbon a cada estado.
- **Temporal UI**: el archivo `workflow-status.svelte` existe en la etiqueta v2.27.5 pero no en la ruta equivalente de `main` (404). Los colores citados pueden haber cambiado.
- **Airflow 3**: los colores citados son de Airflow 2 (`settings.py`); no se verificó la paleta de la interfaz nueva. Tampoco se confirmó si su página de inicio desglosa conteos por estado.
- **Dagster**: la página de documentación de estados de ejecución devolvió 404; lo citado viene solo del código.
- **Material Design (tema oscuro)** y **Apple HIG**: páginas no legibles con la herramienta. La recomendación de evitar negro puro queda sin fuente.
- **Tamaño de letra para proyector**: sin cifra en fuente primaria.
- **Datadog Live Tail**: la página no describe la pausa; la evidencia de «pausar al desplazarse» viene solo de Grafana.
- **Primer `RelativeTime`**: la guía de cuándo usar hora relativa o absoluta no se pudo leer; se citó el README del elemento.
- **Simulación de daltonismo** de la paleta propuesta: no se hizo. La paleta se validó solo por contraste contra el fondo; la distinción entre estados descansa en la forma y la etiqueta.
- **Nada se probó en el panel**: ni el zoom a 150 %, ni la lectura con lector de pantalla, ni el peso real del snapshot con 1.000 ejecuciones. Son las tres comprobaciones que conviene hacer antes de la demo.
- **Snapshot sin total de pasos**: `runs` no trae `steps`, así que la interfaz no puede mostrar «paso 2 de 5» sin un cambio en el servidor.
- **Límite cero**: `docs/scheduler.md:19` dice que cero pausa las admisiones, pero el campo del panel exige mínimo 1 (`index.html:31`). No se revisó si el servidor acepta cero.
