# Idea: scheduler de agentes sobre Pi Durable

Hack Infra Futuro 2026 · **Track 05: Infraestructura y Dev Tools**. Entrega: domingo 6 de diciembre a la 1:00 PM.

Actualizado el 6 de diciembre de 2026 con lo construido y decidido en el hilo «Ciruela - Core Scheduler» (máquina loica), incluidas la prioridad única y las políticas editables. Qué hace hoy el producto: [`PRODUCTO.md`](PRODUCTO.md). Qué falta: [`BACKLOG.md`](BACKLOG.md). El documento anterior de decisiones, con las cifras y la competencia, se recupera del historial de git: `git show 4c9a8ea:docs/producto/DECISIONES.md`. Cómo se usa: [`README.md`](../../README.md) y las guías de [`docs/`](../chapters/index.md).

---

## 1. En una frase

Pi Durable guarda el progreso de cada agente. **Nuestro scheduler decide entre agentes:** quién recibe el próximo cupo, quién cede el suyo y en qué orden vuelven. Cuando llega algo urgente y no quedan cupos, una ejecución de fondo cede el suyo al terminar el paso en curso y sigue después en el paso siguiente, sin perder trabajo. La política que lo decide se edita en vivo.

## 2. El problema

- Una máquina, o una cuenta de API, solo aguanta cierta cantidad de agentes activos a la vez. Cada agente ocupa su cupo hasta terminar, así que lo urgente espera detrás del trabajo de fondo.
- Las colas durables (Temporal, Inngest, Hatchet, DBOS) ordenan lo que espera. No sacan a un agente que ya corre para darle su lugar a otro.
- Pi Durable ya permite detener un agente en un punto seguro y retomarlo después, pero no decide entre agentes ni tiene drenado (issue 12512 de pi, abierto).

## 3. Qué hace lo construido

Un solo proceso Node.js en TypeScript, con el scheduler y Pi Durable 1.8.0 juntos. Todo el estado vive en SQLite local.

| Capacidad | Cómo funciona |
|---|---|
| **Cupos** | Un límite global de ejecuciones activas (0–64), ajustable en vivo desde el panel o la API. Cero pausa las admisiones. |
| **Prioridad** | Un número de 0 a 100 y nada más. **El menor pasa primero**, 50 por defecto y empates en orden de llegada. «Urgente» (0) y «de fondo» (100) son etiquetas para personas. Los lotes de prueba y las ejecuciones de aplicación compiten bajo las mismas reglas. |
| **Preempción cooperativa** | El scheduler solo decide en puntos seguros, entre pasos. Ahí el progreso está guardado y no queda nada en curso. La ejecución menos urgente cede el cupo antes de su paso siguiente, nunca a mitad de una llamada al modelo. Por defecto vuelve a su lugar original en la cola. |
| **Esperas durables** | Un agente que espera una señal o un temporizador no ocupa cupo. Con 1.000 esperas, los 8 cupos quedaron libres. |
| **Recuperación** | Tras un reinicio se recupera el último punto seguro, la prioridad, el orden de cola y el plazo. Solo se repite una operación interrumpida si es seguro repetirla. |
| **Políticas** | Una política global, editable en vivo. Combina cinco decisiones: reparto entre prioridades (estricto, ignorado o ponderado por tramos, con envejecimiento opcional), criterios de desempate, preempción (rotación y tope de desplazamientos), lugar al que vuelve quien cede y cupos reservados. Nueve recetas dan nombre a las combinaciones habituales. |
| **Orden por caché** | Con el criterio `cache`, entre ejecuciones con la misma prioridad pasa primero la que va a perder antes la caché de prompts del proveedor. |
| **Capacidad adaptativa** | Objetivos de CPU y de memoria disponible para toda la máquina, con un solo control. Recorta cupos en proporción al exceso, los devuelve de a uno y respeta un mínimo configurable. Al recortar, conservan su cupo las ejecuciones más urgentes. |
| **Modelos reales** | API key o sesión de suscripción, donde el proveedor lo permite. Un límite de uso del proveedor es una espera durable, no un fallo. |
| **Panel** | Cupos, una cola única en el orden de la política, historial en vivo de quién empieza, cede, se reanuda o termina, selector de receta con editor de las cinco decisiones, objetivos de la máquina y una comparación de políticas con la misma carga. |

## 4. Cómo lo usa otra aplicación

**La aplicación es dueña del agente y el scheduler es dueño de la ejecución.**

1. La aplicación envía `POST /api/runs` con `input`, `agent` (modelo, instrucciones, herramientas y skills, en cada solicitud), `priority` (de 0 a 100) y, si quiere, `deadlineAt`. Con `Idempotency-Key`, la misma solicitud da el mismo ID incluso tras un reinicio.
2. El scheduler la encola y, cuando le toca, autoriza a Pi Durable a ejecutar el agente en el mismo proceso.
3. Pi Durable guarda el progreso. El scheduler registra el resultado, libera el cupo durante una espera o elige quién continúa.
4. La aplicación consulta `GET /api/runs/:id` y despierta una espera con `POST /api/wake`.
5. Quien opera la instalación consulta y cambia la política con `GET` y `POST /api/policy`.

El scheduler no registra agentes ni conoce cuántos pasos dará uno. El contrato completo está en [`Referencia HTTP`](../chapters/api.md).

## 5. Para quién

**Lo decidido:** quien corre agentes de Pi Durable en sus propias máquinas y necesita que lo interactivo no espere detrás del fondo.

**Propuesta de la investigación de demanda, sin decidir.** Investigación del 5 de diciembre, recuperable en el historial de git como `PIVOTES.md`.

- **La duda.** «Quien necesita miles de agentes compra más hardware.» Es correcta donde el recurso se compra. La mediana es de 5 agentes por equipo y la memoria nunca fue el cuello de botella: un agente pausado ocupa unos 23 KiB de disco.
- **Dónde no se compra el recurso.**
  - En un **deploy**: la ventana de gracia es de 15 a 30 s y un paso dura minutos.
  - En una **GPU local**: unos pocos slots compartidos entre el chat y los agentes.
- **Frase propuesta.** «La capa de operación de Pi Durable: despliega sin matar agentes, y cuando tus agentes comparten una sola GPU, lo interactivo pasa primero y lo de fondo sigue después.»
- **Falta para la escena de deploy.** El drenado (límite 0, «Drenar / Reanudar») no está construido.

## 6. Demo en vivo (unos 3 minutos)

1. **Preempción con un cupo.** Se lanza un agente de fondo de 2 pasos de 5.000 ms y, durante el primero, uno urgente de 1 paso. El historial muestra que el de fondo cede al guardar su primer paso. El urgente corre y termina, y el de fondo sigue en su segundo paso.
2. **Las esperas no ocupan nada.** Con 8 cupos se lanzan 1.000 agentes que esperan después del primer paso y quedan los 8 cupos libres. Se reinicia el proceso y se despierta uno solo. Los otros 999 siguen esperando.
3. **Comparar políticas.** Se elige una receta en el panel y, con el botón de comparación, la misma carga corre con cada política: 6 agentes de fondo de 4 pasos y 4 urgentes que llegan a los 200 ms. El panel muestra la espera urgente p95, la espera máxima del fondo y los pasos de fondo completados.
4. **Agente real**, si hay credenciales: el mismo relevo con un modelo de verdad.

Los pasos exactos están en el [`README.md`](../../README.md). Para desarrollar sin gastar, el modelo de prueba corre sin credenciales.

## 7. Pitch

**30 segundos:**

> Un agente de IA ocupa su cupo hasta terminar, así que lo urgente espera detrás del trabajo de fondo. Las colas durables deciden quién espera; nosotros decidimos quién cede. Sobre Pi Durable, el agente de fondo cede su cupo al terminar el paso en curso, el urgente pasa y el de fondo sigue en el paso siguiente sin perder nada. En nuestra simulación con 8 cupos, la espera p95 de lo urgente bajó de 178 s a 6 s y el fondo siguió produciendo lo mismo.

**Frente a la rúbrica:**

| Peso | Criterio | Argumento |
|---|---|---|
| 35 % | Impacto | Lo urgente deja de esperar detrás del fondo sin reservar capacidad ociosa. Espera p95 de 178 s a 6 s en simulación, con 53,4 a 53,3 tareas de fondo por hora. |
| 25 % | Creatividad | La multitarea preemptiva de un sistema operativo, aplicada a agentes. No encontramos ningún producto que decida solo a quién pausar. También ordena por vencimiento de la caché de prompts. |
| 25 % | Funcionalidad | Demo de punta a punta: relevo, 1.000 esperas sin cupo, recuperación tras reinicio, políticas en vivo y modelos reales. |
| 15 % | Complejidad técnica | Puntos seguros en el mismo commit que Pi Durable, permisos idempotentes por paso, reconciliación al reiniciar y cupos que siguen la CPU y la memoria de la máquina. |

Las respuestas para el jurado están [al final](#11-respuestas-para-el-jurado).

## 8. Qué cambió respecto a la idea original

La idea del video y del primer plan era más amplia. Lo que sale y por qué:

| Idea original | Hoy | Por qué |
|---|---|---|
| Varios workers, leases con época, candado por agente, migrar entre máquinas | **Un proceso en una máquina** | Pi Durable admite un solo proceso por base. Para la hackatón se probó la prioridad y la cesión de cupos con llamadas directas, sin diseñar un protocolo entre procesos. |
| Scheduler en Go y Pi Durable en Node.js | **Todo en TypeScript** | Go no acorta la espera de lo urgente, que depende de cuánto tarda el agente en llegar al punto seguro. |
| Prioridades P0–P5 con envejecimiento | **Número de 0 a 100**, el menor primero y lineal | Es predecible y sigue la convención de `nice`. El envejecimiento volvió como opción de la política, desactivada por defecto. |
| Dos clases, urgente y de fondo, con reglas propias para los lotes | **El scheduler solo conoce el número.** Urgente y de fondo son etiquetas para personas | Los lotes y las ejecuciones de aplicación compiten bajo las mismas reglas, sin casos especiales. |
| Una política con pocos parámetros; la ejecución desplazada vuelve al final de su cola | **Política editable de cinco decisiones, con recetas.** Por defecto, la desplazada vuelve a su lugar original | La simulación recomendó retomar primero el fondo pendiente. Las demás combinaciones quedan a un cambio de configuración. |
| Agentes registrados por nombre en los workers | **La aplicación envía el agente completo en cada ejecución** | El scheduler no gestiona agentes. |
| CLI `ap`, `ap drain`, Docker Compose, Caddy, Hono, React, WebSocket | **`node:http`, panel estático y API HTTP** | Menos piezas. El drenado sigue pendiente. |
| Mistral como modelo principal | **Cualquier proveedor de pi-ai con credenciales**, y modelo local de prueba | El modelo se elige al lanzar cada lote. |
| Tiers de precio y grilla de 1.000 agentes | **Fuera** | No tienen comprador. Las 1.000 esperas quedan como diez segundos de demo. |

## 9. Siguiente

Lo pendiente y la decisión tomada sobre cada punto están en [`BACKLOG.md`](BACKLOG.md). La propuesta de extensión para sesiones de Pi está en [`EXTENSION-PI.md`](EXTENSION-PI.md).

## 10. Entrega

- [ ] Track 05 bloqueado en hackinfrafuturo.cl/tracks.
- [ ] Proyecto publicado online antes del domingo a la 1:00 PM. `docs/site/` se puede servir como sitio estático.
- [ ] Evidencia pública en una red social.
- [ ] Demo de punta a punta ensayada en la máquina de la mesa.

## 11. Respuestas para el jurado

1. **«¿Por qué no corren todos a la vez?»** Cada agente activo ocupa memoria, CPU y parte del límite de la API. Uno en espera solo ocupa unos KB en SQLite: con 16 GiB sostuvimos 16.064 pausados y 12.928 activos.
2. **«¿Esto no lo hace Temporal o LangGraph?»** Ordenan la cola. Ninguno saca a un agente que ya tiene cupo para dárselo a otro.
3. **«¿Qué pasa si se pausa mandando un correo?»** La cesión ocurre en un punto seguro, nunca durante una herramienta. Si el proceso muere a mitad de una, Pi solo la repite si está marcada como segura. Si no, le avisa al modelo que quedó interrumpida.
4. **«¿Cuánto cuesta retomar?»** 1,47 ms en p95. En tokens, solo se pierde la caché si la pausa es larga, y por eso ordenamos por vencimiento de caché.
5. **«¿Cuánto espera lo urgente?»** Lo que le falta al paso en curso. En la simulación, la p95 bajó de 178 s a 6 s.
6. **«¿Quién lo usa el lunes?»** Quien corre agentes de Pi Durable en sus propias máquinas. Envía cada ejecución con `POST /api/runs` y una prioridad.
