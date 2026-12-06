# Decisiones

Actualizado el 6 de diciembre de 2026. Recoge las decisiones del hilo «Ciruela - Core Scheduler» (máquina loica), las validaciones de `validacion/` y lo que sigue vigente de la investigación del 5 de diciembre. Incluye el paso a una prioridad única y a políticas editables (secciones 4, 5 y 7). La investigación previa completa (stack, notas, pivotes, pantallas) se eliminó del árbol, pero sigue en el historial de git.

La definición del MVP está en [`REQUISITOS.md`](../../REQUISITOS.md). La idea y el pitch, en [`IDEA.md`](IDEA.md).

---

## 1. Arquitectura y stack

| Decisión | Razón | Descartado |
|---|---|---|
| **Un solo proceso Node.js (24.12 o posterior) en TypeScript**, con scheduler, Pi Durable, servidor HTTP y panel | Se prueba la prioridad y la cesión de cupos con llamadas directas, sin diseñar un protocolo entre procesos | Go para el scheduler. No acorta la espera de lo urgente, que depende de cuánto tarda el agente en llegar al punto seguro |
| **`@earendil-works/pi-durable` y `pi-ai` fijos en 1.8.0** | La API es experimental: 24 versiones en menos de tres meses. Pi Durable migra el formato del archivo al abrirlo | Rangos de versión |
| **Dos bases SQLite en `DATA_DIR`**. `queue.sqlite` (con `node:sqlite`) guarda orden, prioridades, política, cupos, plazos e historial. `pi.sqlite` guarda conversaciones, resultados, esperas y señales | Hacen falta las dos para recuperar. Pi Durable admite un solo proceso por base, así que es una instancia por directorio | Postgres. Varios workers con disco compartido |
| **`node:http` y panel estático** que consulta `/api/state` cada segundo | Menos piezas | Hono, WebSocket, SSE, React y Docker Compose con Caddy |
| **Escucha en `127.0.0.1:3000`**. `HOST` lo abre a la red, `ACCESS_TOKEN` pide una clave compartida y `PUBLIC_ORIGIN` admite un dominio con https | La API lanza agentes que gastan créditos y gestiona credenciales: sin clave, no debe responder fuera de la máquina. Antes escuchaba en `0.0.0.0` sin autenticación | Cuentas de usuario y permisos por persona: la instalación tiene una sola política y un solo dueño |
| **Sin pruebas automatizadas** (`AGENTS.md`) | Decisión del equipo. La verificación es `npm run check` (`tsc --noEmit`) | Las 42 pruebas que hubo se eliminaron en `067cf6b` |

## 2. Modelo de ejecución

- Una **ejecución** es una conversación de Pi Durable. Un **paso** es una llamada al modelo o una ronda de herramientas, y cada paso necesita su propio permiso.
- Un **punto seguro** se alcanza cuando el progreso está guardado y no queda ninguna operación en curso.
  - Tras una llamada, las herramientas pedidas se estacionan antes de ejecutarse y duermen sobre una señal durable.
  - Tras una ronda, el hook `afterTools` crea una compuerta.
  - El punto seguro y la entrega de permisos van en el mismo commit que el cambio de Pi que los provoca.
- **Preempción cooperativa, solo entre pasos.** Cortar una llamada al modelo a la mitad obliga a reenviarla completa y gastar tokens. Por eso lo urgente espera, como máximo, a que un agente de fondo termine su paso: unos 5 s con 8 cupos en la simulación.
- **Una espera durable libera el cupo.** Al despertar, la ejecución vuelve al final de la cola con su prioridad original. `wake(id, expectedStep)` evita despertarla dos veces.
- **Recuperación.** Al arrancar, el scheduler reconcilia cada autorización pendiente contra Pi antes de admitir otro paso. Solo `recoverStep` puede pedir `retry`, y solo si repetir es seguro.
  - Una herramienta con efectos externos se repite sola únicamente si declara `replay: "safe"`.
  - En cualquier otro caso, Pi le avisa al modelo que quedó interrumpida.
- **Límites del proveedor.** Pi reintenta tres veces los errores pasajeros (2–8 s) sin soltar el cupo. Si siguen, o si el proveedor informa un límite de uso, el resultado es `limited`:
  - el paso no cuenta;
  - se libera el cupo;
  - la ejecución espera con retroceso exponencial de 30 s a 15 min antes de repetir el paso.

## 3. API para aplicaciones

- **La aplicación es dueña del agente; el scheduler, de la ejecución.** `agent` es un objeto con modelo, instrucciones, herramientas y skills, y viaja en cada envío. Se descartaron los agentes registrados por nombre y los presets.
- **`steps` no forma parte de la API.** Quien llama no sabe cuántos pasos dará un agente. Pi Durable ejecuta el agente hasta que termina y guarda el progreso en cada punto seguro.
- **Esquema plano y sin `schemaVersion`** («this will never reach production»). `agent` se mantiene agrupado porque responde a «cómo», mientras `input` responde a «qué».
- **`POST /api/runs`**:
  - Devuelve `201` con `{id}` y `Location`.
  - Con `Idempotency-Key`, la misma clave devuelve el mismo ID aun tras reiniciar. La misma clave con otro cuerpo da `409`.
  - El cuerpo admite hasta 1 MiB.
- **Pi Durable es el único motor de ejecución.** El servicio lo inicia en el mismo proceso y recibe las definiciones de agente por HTTP.

## 4. Prioridad

- **Número de 0 a 100, el menor pasa primero, 50 por defecto.** Sigue la convención de `nice` y de las colas de mínimos. Al principio se propuso que el mayor ganara, y se invirtió.
- **El scheduler solo conoce ese número.** «Urgente» y «de fondo» dejaron de ser clases del scheduler. Son etiquetas para personas: 0 y 100 en el panel y en `POST /api/batches`. Con dos modelos de prioridad hacían falta reglas especiales: un empate entre un lote y una ejecución de aplicación lo ganaba el lote, y el modo ponderado y la reserva solo regían las colas de los lotes.
- **Lotes y ejecuciones de aplicación compiten bajo las mismas reglas.** Comparten la cola, los cupos y la política. Las bases anteriores migran al abrirse: `urgent` pasa a 0 y `background` a 100.
- **Escala lineal por defecto.** Con la política por defecto, un número menor siempre pasa antes y la API es predecible. Los empates se resuelven por orden de llegada. Los pesos existen, pero como una opción de la política (sección 5) y no como parte de la prioridad.
- **Riesgo: starvation.** Con la política por defecto, un flujo continuo de prioridad alta puede dejar sin avanzar al resto. La política ofrece mitigaciones opcionales (sección 12).

## 5. Políticas de scheduling

- **La política es editable y global por instalación.** Se cambia en vivo desde el panel o con `POST /api/policy`, se guarda en SQLite y rige desde la siguiente concesión. Hay una sola cola y un solo límite de cupos, así que hay una sola política.
- **Cinco decisiones independientes**, en lugar de un modo con parámetros sueltos. Cualquier combinación válida es una política.

| Decisión | Campos | Opciones |
|---|---|---|
| 1. Entre prioridades | `priority`, `bands`, `agingSeconds` | Estricta, ignorar la prioridad o ponderada por tramos. Envejecimiento opcional |
| 2. Dentro de la misma prioridad | `order` | Lista ordenable de criterios: llegada, vencimiento, caché y menos pasos hechos (least attained service) |
| 3. Preempción | `preempt`, `quantum`, `maxPreemptions` | Activada o no, rotación cada `quantum` pasos y tope de desplazamientos por ejecución |
| 4. Al ceder | `resume` | La ejecución vuelve a su lugar original o al final de la cola |
| 5. Reservas | `reservations` | `slots` cupos solo para la prioridad `maxPriority` o menor |

- **Política por defecto: «Preempción, retoma primero».** `{priority: "strict", bands: [], agingSeconds: 0, order: ["arrival"], preempt: true, quantum: 0, maxPreemptions: 0, resume: "original", reservations: []}`. La ejecución desplazada vuelve a su lugar original; antes volvía al final de su cola. Es la recomendación de la simulación (sección 9): pausar al terminar un paso, retomar primero el fondo pendiente y no reservar cupos.
- **Dos vueltas a la cola no siguen `resume`.** Una rotación siempre va al final: si conservara su lugar, no rotaría. Al despertar de una espera, la ejecución vuelve al final.
- **Recetas con nombre.** `recipes` en `src/policy.ts` define nueve combinaciones: `resume-first`, `resume-last`, `no-preemption`, `fifo`, `weighted`, `round-robin`, `deadline`, `cache` y `short-first`. Las cuatro primeras equivalen a políticas comparadas en `validacion/sim.py`. «Reserva 1 cupo» del simulador se arma con `no-preemption` más una reserva.
- **El reparto ponderado va por tramos.** Cada tramo de prioridades recibe una cantidad de turnos por ciclo. Un turno es un paso, no tiempo. El cursor del ciclo se guarda en SQLite. Reemplaza a los pesos fijos de las dos clases.
- **Las reservas llevan un corte numérico.** «N cupos solo para la prioridad X o menor» reemplaza a los cupos solo para urgentes. Varias reservas se evalúan por separado.
- **Alcance.** Toda la política rige por igual a los lotes y a las ejecuciones de aplicación.
- **Sin código propio del usuario, por ahora.** Una política es una combinación validada de las cinco decisiones, no un programa. Un criterio nuevo exige tocar `Criterion` en `src/policy.ts` y `rankKey` y `queueOrder` en `src/scheduler.ts`.
- **El formato anterior se convierte al abrir la base.** Los pesos pasan a dos tramos con el corte en 49 y `reserved` pasa a una reserva con ese mismo corte.

## 6. Caché de prompts

- **El servicio estima el vencimiento** con la duración de caché del catálogo de Pi y el instante de la última llamada con uso de caché. La estimación persiste en SQLite.
- **La prioridad numérica sigue mandando.** Un vencimiento ya pasado o desconocido se ordena como cola normal.
- **Sin pings de keep-alive.** En la simulación empataron en 15 de 16 escenarios. Solo ayudaron con 4 cupos y carga alta: el sobrecosto bajó de 0,294 % a 0,193 %, con unas 0,1 tareas de fondo por hora.
- **Riesgo:** bajo carga sostenida, el orden por caché puede retrasar trabajos fríos de igual prioridad.

## 7. Capacidad por CPU y memoria

- **Objetivos para toda la máquina, desactivados por defecto.** Se configuran con `POST /api/resources {maxSlots, targetCpuPercent, minAvailableMemoryMiB, minSlots}`. Las estimaciones por agente se dejaron para cuando las mediciones muestren que hacen falta.
- **Un solo control para CPU y memoria.** Antes cada recurso tenía su regla: la CPU quitaba un cupo por muestra y la memoria pausaba todas las concesiones. Ahora ambos fijan el mismo límite efectivo. Si se exceden los dos, manda el más excedido.
- **Baja rápido.** Al pasarse de un objetivo, recorta en proporción al exceso: el límite baja a la parte de las ejecuciones activas que cabe en el objetivo, y al menos un cupo.
- **Espera el efecto.** Un recorte no detiene los pasos en curso, así que su efecto llega cuando terminan. Hasta entonces no recorta otra vez por el mismo exceso.
- **Sube lento.** Devuelve un cupo por muestra, cada 2 s, solo con trabajo en cola y con holgura: CPU bajo el 95 % del objetivo y memoria un 10 % sobre el mínimo.
- **`minSlots`, 0 por defecto.** Son cupos que nunca se recortan. Con 0, la presión puede pausar todas las admisiones.
- **Al recortar, conservan su cupo las más urgentes.** Cuando sobran ejecuciones activas no entra nadie de la cola, y en cada punto seguro continúan las de menor número.
- **`limitedBy` reemplaza a `memoryPaused`** en `GET /api/state`. Indica qué recurso provocó el recorte vigente: `cpu`, `memory` o `null`.
- **Medición.** La CPU se mide cada 2 s y se suaviza con la lectura anterior. Linux usa `MemAvailable`; macOS, la memoria libre que estima el sistema.
- **Son objetivos de admisión, no topes duros.** Un paso activo puede consumir más entre dos muestras.

## 8. Modelos y credenciales

- Cada lote puede usar un modelo real (`proveedor/modelo`) con API key o con sesión de suscripción donde el proveedor lo permite: Sign in with ChatGPT y OpenRouter.
- Anthropic solo acepta API key, porque prohíbe usar Claude Pro o Max fuera de sus productos.
- Las credenciales quedan en `DATA_DIR/credenciales.json` con permisos 0600, nunca en el repositorio ni en las bases durables. Pi Durable guarda solo el nombre del modelo.
- El agente de un lote real solo tiene la herramienta `anotar`, sin efectos externos. `steps` actúa como máximo de pasos.

## 9. Validaciones

**Capacidad de Pi Durable.** Mac de 16 GiB, modelo simulado. Cada agente lee y calcula el hash de un archivo de 256 KiB.

- **12.928 agentes con una herramienta abierta a la vez.** 3,76 GiB residentes. El watchdog cortó a los 13,4 s por falta de memoria.
- **16.064 agentes pausados a la vez.** 504 MiB residentes. Se cortó por tiempo a los 80 s, con memoria de sobra.

**Costo de pausar en Pi Durable 1.8.0** ([`validacion/pi-durable/`](../../validacion/pi-durable/RESULTADOS.md)). 1.000 agentes con 10 rondas previas:

- Pausar toma 0,79 ms en p95 y retomar, 1,47 ms.
- Cada agente pausado ocupa unos 23 KB de disco.
- Pausar no afecta la espera de lo urgente. El costo real son tokens.

**Simulación de políticas** ([`validacion/sim.py`](../../validacion/sim.py), [`validacion/openai/`](../../validacion/openai/RESULTADOS.md)). Eventos discretos sin llamadas reales:

- **Supuestos:** dos horas de carga, latencia lognormal con mediana de 10 s y un prefijo compartido de 15k tokens.
- **Resultado principal:** con 8 cupos y 60 urgentes por hora, preemptar por paso y retomar primero el fondo bajó la espera p95 de las urgentes de **178,10 s a 6,12 s**. El fondo pasó de 53,4 a 53,3 tareas por hora.
- **Con orden por caché:** 5,59 s y 53,2 tareas por hora.
- **Costo por tarea de fondo:** USD 0,75 con Opus 5.5 y USD 1,60 con GPT-6.2 Astra. El sobrecosto por caché perdida bajó de 0,037 % a 0.

**Sin medir:** la latencia real de un proveedor, los tokens cacheados tras una pausa de 1, 6 o 12 minutos, y el comportamiento contra un modelo local. No había clave de API.

## 10. Competencia

| Producto | ¿Saca a un agente en curso por prioridad? |
|---|---|
| Temporal, Inngest, Hatchet, DBOS | No. Ordenan la cola: «Lower priority Tasks remain in the backlog until all higher priority Tasks have dispatched» (Temporal) |
| Trigger.dev | No. Un run libera su lugar solo cuando él mismo decide esperar |
| LangGraph | No. Su prioridad de runs admite que «a run that already has a slot keeps it». Desde noviembre de 2026 drena y reanuda en los deploys |
| LiteLLM, vLLM | Priorizan llamadas al modelo, no agentes |
| Kubernetes, Kueue, Nomad | Sí, pero matan al desalojado sin checkpoint del agente |
| Lambda, Cloudflare Workflows, Restate | Tienen pausa manual, pero no deciden a quién pausar |

**Frase:** «Las colas durables deciden quién espera. Nosotros decidimos quién cede.» Se dice «no encontramos ningún producto que decida solo a quién pausar», no «nadie lo hace».

## 11. Público: pendiente de decidir

La investigación de demanda del 5 de diciembre propone cambiar de comprador, no de producto:

- **El comprador** es quien hospeda Pi Durable en sus propios procesos.
- **El primer caso** es desplegar sin matar agentes.
- **El público de la preempción** es la inferencia local con pocas GPU.
- **Lo que no se promete:** la cuota de los planes de suscripción, porque Claude Code ya pausa y retoma al agotarla.

El resumen está en [`IDEA.md`, sección 5](IDEA.md#5-para-quién). La evidencia es poca: unas ocho señales para inferencia local y ninguna petición pública de preempción entre agentes.

## 12. Riesgos y pendientes

- **Starvation.** Con la política por defecto, lo de menor prioridad puede no avanzar nunca. Hay mitigaciones opcionales, todas desactivadas por defecto:
  - el envejecimiento (`agingSeconds`) mejora la prioridad de lo que espera en cola;
  - el reparto ponderado asegura turnos a cada tramo de prioridades;
  - `priority: "ignore"` con rotación reparte los pasos sin mirar la prioridad;
  - el tope de desplazamientos (`maxPreemptions`) limita cuántas veces cede quien ya recibió un cupo. No ayuda a quien todavía no recibe ninguno.
- **Bloqueo por `recovery_error`.** Un error de transporte en la recuperación deja registrado `recovery_error`, conserva el cupo y suspende las admisiones hasta cerrar y reabrir el scheduler.
- **Tamaño del estado.** `/api/state` pesa 279 KB con 1.000 ejecuciones en cola y 2,8 MB con 10.000. Faltan eventos incrementales.
- **Sin cancelación por ID.** Tampoco hay señales por ejecución (`/api/runs/:id/signals`); solo existe `POST /api/wake`.
- **Pi Durable cambia cada semana.** Todo corresponde a la 1.8.0 exacta.

Propuestas sin implementar, en el orden que se recomendó:

1. Límites por recurso.
2. Un máximo de adelantamientos por caché. `maxPreemptions` limita los desplazamientos de quien tiene un cupo, no los adelantamientos en la cola.
3. Cambiar la prioridad en curso.
4. Ejecución diferida (`notBefore`).
5. Drenado para desplegar.
6. Colas acotadas con `429`.
7. Reparto por tenant.
8. Autenticación por token.
9. Políticas con código propio del usuario.

## Respuestas para el jurado

1. **«¿Por qué no corren todos a la vez?»** Cada agente activo ocupa memoria, CPU y parte del límite de la API. Uno en espera solo ocupa unos KB en SQLite: con 16 GiB sostuvimos 16.064 pausados y 12.928 activos.
2. **«¿Esto no lo hace Temporal o LangGraph?»** Ordenan la cola. Ninguno saca a un agente que ya tiene cupo para dárselo a otro.
3. **«¿Qué pasa si se pausa mandando un correo?»** La cesión ocurre en un punto seguro, nunca durante una herramienta. Si el proceso muere a mitad de una, Pi solo la repite si está marcada como segura. Si no, le avisa al modelo que quedó interrumpida.
4. **«¿Cuánto cuesta retomar?»** 1,47 ms en p95. En tokens, solo se pierde la caché si la pausa es larga, y por eso ordenamos por vencimiento de caché.
5. **«¿Cuánto espera lo urgente?»** Lo que le falta al paso en curso. En la simulación, la p95 bajó de 178 s a 6 s.
6. **«¿Quién lo usa el lunes?»** Quien corre agentes de Pi Durable en sus propias máquinas. Envía cada ejecución con `POST /api/runs` y una prioridad.

## Fuentes

- **Pi Durable 1.8.0:** https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md · issues https://github.com/earendil-works/pi/issues/12512 y https://github.com/earendil-works/pi/issues/10811
- **Temporal:** https://docs.temporal.io/develop/task-queue-priority-fairness
- **Trigger.dev:** https://trigger.dev/docs/queue-concurrency
- **LangGraph:** https://docs.langchain.com/langsmith/run-priority
- **LiteLLM:** https://docs.litellm.ai/docs/scheduler
- **Kueue:** https://kueue.sigs.k8s.io/docs/concepts/workload/
- **Precios y caché de OpenAI:** https://developers.openai.com/api/docs/guides/prompt-caching
