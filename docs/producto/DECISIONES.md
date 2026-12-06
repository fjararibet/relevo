# Decisiones

Actualizado el 6 de diciembre de 2026. Recoge las decisiones del hilo «Ciruela - Core Scheduler» (máquina loica), las validaciones de `validacion/` y lo que sigue vigente de la investigación del 5 de diciembre. La investigación previa completa (stack, notas, pivotes, pantallas) se eliminó del árbol, pero sigue en el historial de git.

La definición del MVP está en [`REQUISITOS.md`](../../REQUISITOS.md). La idea y el pitch, en [`IDEA.md`](IDEA.md).

---

## 1. Arquitectura y stack

| Decisión | Razón | Descartado |
|---|---|---|
| **Un solo proceso Node.js (24.12 o posterior) en TypeScript**, con scheduler, Pi Durable, servidor HTTP y panel | Se prueba la prioridad y la cesión de cupos con llamadas directas, sin diseñar un protocolo entre procesos | Go para el scheduler. No acorta la espera de lo urgente, que depende de cuánto tarda el agente en llegar al punto seguro |
| **`@earendil-works/pi-durable` y `pi-ai` fijos en 1.8.0** | La API es experimental: 24 versiones en menos de tres meses. Pi Durable migra el formato del archivo al abrirlo | Rangos de versión |
| **Dos bases SQLite en `DATA_DIR`**. `queue.sqlite` (con `node:sqlite`) guarda orden, prioridades, cupos, plazos e historial. `pi.sqlite` guarda conversaciones, resultados, esperas y señales | Hacen falta las dos para recuperar. Pi Durable admite un solo proceso por base, así que es una instancia por directorio | Postgres. Varios workers con disco compartido |
| **`node:http` y panel estático** que consulta `/api/state` cada segundo | Menos piezas | Hono, WebSocket, SSE, React y Docker Compose con Caddy |
| **Escucha en `0.0.0.0:3000`** | Para abrir el panel desde otro equipo de la red | La API no tiene autenticación: usarla solo en una red de confianza |
| **Sin pruebas automatizadas** (`AGENTS.md`) | Decisión del equipo. La verificación es `npm run check` (`tsc --noEmit`) | Las 42 pruebas que hubo se eliminaron en `067cf6b` |

## 2. Modelo de ejecución

- Una **ejecución** es una conversación de Pi Durable. Un **paso** es una llamada al modelo o una ronda de herramientas, y cada paso necesita su propio permiso.
- Un **punto seguro** se alcanza cuando el progreso está guardado y no queda ninguna operación en curso.
  - Tras una llamada, las herramientas pedidas se estacionan antes de ejecutarse y duermen sobre una señal durable.
  - Tras una ronda, el hook `afterTools` crea una compuerta.
  - El punto seguro y la entrega de permisos van en el mismo commit que el cambio de Pi que los provoca.
- **Preempción cooperativa, solo entre pasos.** Cortar una llamada al modelo a la mitad obliga a reenviarla completa y gastar tokens. Por eso lo urgente espera, como máximo, a que un agente de fondo termine su paso: unos 5 s con 8 cupos en la simulación.
- **Una espera durable libera el cupo.** Al despertar, la ejecución vuelve a la cola con su prioridad original. `wake(id, expectedStep)` evita despertarla dos veces.
- **Recuperación.** Al arrancar, el scheduler reconcilia cada autorización pendiente contra Pi antes de admitir otro paso. Solo `recoverStep` puede pedir `retry`, y solo si repetir es seguro.
  - Una herramienta con efectos externos se repite sola únicamente si declara `replay: "safe"`.
  - En cualquier otro caso, Pi le avisa al modelo que quedó interrumpida.
- **Límites del proveedor.** Pi reintenta tres veces los errores pasajeros (2–8 s) sin soltar el cupo. Si siguen, o si el proveedor informa un límite de uso, el resultado es `limited`:
  - el paso no cuenta;
  - se libera el cupo;
  - la ejecución espera con retroceso exponencial de 30 s a 15 min antes de repetir el paso.

## 3. API para aplicaciones

- **La aplicación es dueña del agente; el scheduler, de la ejecución.** `agent` es un objeto opaco con modelo, instrucciones, herramientas y skills, y viaja en cada envío. Se descartaron los agentes registrados por nombre y los presets.
- **`steps` no forma parte de la API.** Quien llama no sabe cuántos pasos dará un agente. El runner informa en cada punto seguro `ready`, `waiting`, `completed(output)` o `failed(error)`, y `steps` queda solo para el simulador.
- **Esquema plano y sin `schemaVersion`** («this will never reach production»). `agent` se mantiene agrupado porque responde a «cómo», mientras `input` responde a «qué».
- **`POST /api/runs`**:
  - Devuelve `201` con `{id}` y `Location`.
  - Con `Idempotency-Key`, la misma clave devuelve el mismo ID aun tras reiniciar. La misma clave con otro cuerpo da `409`.
  - El cuerpo admite hasta 1 MiB.
- **El runner se carga con `RUNNER_MODULE`** y expone `run`, `recover` y, opcionalmente, `cancelParked`. Sin runner, las ejecuciones esperan en cola hasta que haya uno o venza su plazo.

## 4. Prioridad

- **Número de 0 a 100, el menor pasa primero, 50 por defecto.** Sigue la convención de `nice` y de las colas de mínimos. Al principio se propuso que el mayor ganara, y se invirtió.
- **Escala lineal, sin clases ni pesos.** Con pesos, un número menor podría pasar antes en algunos turnos y la API sería menos predecible. Los empates se resuelven por orden de llegada.
- **Riesgo aceptado:** un flujo continuo de prioridad alta puede dejar sin avanzar al resto.
- **Convivencia con los lotes de prueba.** Los lotes del panel usan `urgent` y `background`, que compiten como 0 y 100 dentro del mismo límite global. Si hay empate, gana el lote. Una prioridad nueva surte efecto en el siguiente punto seguro.

## 5. Políticas de scheduling

| Política | Efecto |
|---|---|
| `quantum` | Pasos seguidos antes de rotar dentro de la misma clase. 0 la desactiva |
| `mode: "weighted"` | `urgentWeight` pasos urgentes por cada `backgroundWeight` de fondo. Un turno es un paso, no tiempo. El cursor del ciclo se guarda en SQLite |
| `reserved` | Cupos solo para urgentes |
| `order: "deadline"` | Dentro de la clase pasa primero el plazo más próximo |
| `order: "cache"` | Dentro de la misma prioridad pasa primero la ejecución cuya caché de prompts vence antes |

- **Valores por defecto:** `{mode: "strict", quantum: 0, urgentWeight: 4, backgroundWeight: 1, reserved: 0, order: "fifo"}`.
- **Alcance.** El modo ponderado y la reserva solo rigen las colas de los lotes, no las ejecuciones de aplicación.
- **Algoritmos nuevos.** Para agregar uno hay que tocar `Scheduler.choose()`.
- **Recomendación de la simulación:** pausar al terminar un paso, retomar primero el fondo pendiente y no reservar cupos. Ver la sección 9.

## 6. Caché de prompts

- **El runner puede devolver `cacheExpiresAt`** en `ready` o `waiting`. El valor se guarda y sobrevive al reinicio.
- **La prioridad numérica sigue mandando.** Un vencimiento ya pasado o desconocido se ordena como cola normal.
- **Sin pings de keep-alive.** En la simulación empataron en 15 de 16 escenarios. Solo ayudaron con 4 cupos y carga alta: el sobrecosto bajó de 0,294 % a 0,193 %, con unas 0,1 tareas de fondo por hora.
- **Riesgo:** bajo carga sostenida, el orden por caché puede retrasar trabajos fríos de igual prioridad.

## 7. Capacidad por CPU y memoria

- **Objetivos para toda la máquina, desactivados por defecto.** Se configuran con `POST /api/resources {maxSlots, targetCpuPercent, minAvailableMemoryMiB}`. Las estimaciones por agente se dejaron para cuando las mediciones muestren que hacen falta.
- **CPU.** Se mide cada 2 s, suavizada con la lectura anterior.
  - Por encima del objetivo se quita un cupo por muestra.
  - Por debajo del 95 % del objetivo, si hay trabajo en cola, se devuelve uno.
- **Memoria.** Bajo el mínimo se pausan las concesiones nuevas, y se reanudan con un 10 % de margen.
  - Linux usa `MemAvailable`; macOS, la memoria libre que estima el sistema.
  - Es un objetivo de admisión, no un tope duro.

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

- **Starvation.** Con prioridad estricta, lo de menor prioridad puede no avanzar nunca.
- **Bloqueo por `recovery_error`.** Un error de transporte en la recuperación deja registrado `recovery_error`, conserva el cupo y suspende las admisiones hasta cerrar y reabrir el scheduler.
- **Alcance de las políticas.** El modo ponderado y la reserva no se aplican a las ejecuciones de aplicación.
- **Tamaño del estado.** `/api/state` pesa 238 KB con 1.000 ejecuciones en cola y 2,4 MB con 10.000. Faltan eventos incrementales.
- **Sin cancelación por ID.** Tampoco hay señales por ejecución (`/api/runs/:id/signals`); solo existe `POST /api/wake`.
- **Pi Durable cambia cada semana.** Todo corresponde a la 1.8.0 exacta.

Propuestas sin implementar, en el orden que se recomendó:

1. Límites por recurso.
2. Un máximo de adelantamientos por caché.
3. Cambiar la prioridad en curso.
4. Ejecución diferida (`notBefore`).
5. Drenado para desplegar.
6. Colas acotadas con `429`.
7. Reparto por tenant.
8. Autenticación por token.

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
