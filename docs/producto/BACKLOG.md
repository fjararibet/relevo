# Backlog de producto

Lo que le falta al producto, con la decisión tomada sobre cada punto. Revisado el 6 de diciembre de 2026 sobre el código de `main`. Lo que el producto ya hace está en [`PRODUCTO.md`](PRODUCTO.md).

## Por hacer

| # | Qué | Por qué | Decisión |
| --- | --- | --- | --- |
| 1 | **Que los agentes tengan acceso a todas las herramientas.** | El servidor solo ofrece `anotar` y rechaza cualquier otra (`src/runs.ts`). Un agente así no puede hacer casi nada, y el producto pierde la gracia. | Se hace: ver [Herramientas](#herramientas). |
| 2 | **Cancelar una ejecución** por ID, desde la interfaz y por HTTP. | Hoy solo cancela el vencimiento de un plazo. Una ejecución pausada queda para siempre y un agente que se equivoca o gasta de más no se puede parar. | Se hace. |
| 3 | **Cambiar la prioridad de una ejecución en curso.** | La prioridad se fija al enviar. Si algo se vuelve urgente, no hay cómo adelantarlo sin perder su avance. | Se hace. |
| 4 | **Acotar el historial.** | Nada borra ejecuciones ni eventos antiguos y `/api/state` los devuelve todos en cada consulta. Mientras más se usa, más lento se pone. | Se arregla. |
| 5 | **Un error al recuperar no debe congelar las admisiones.** | Si la recuperación de una ejecución falla, queda «en recuperación» para siempre y el scheduler no entrega ningún cupo nuevo hasta reiniciar (`src/scheduler.ts`, `recovering`). | Se revisa y se arregla. |
| 6 | **Avisar en vez de consultar.** El servidor avisa cuando algo cambia o cuando una ejecución termina. | Hoy la aplicación pregunta una y otra vez por `GET /api/runs/:id`, y las páginas consultan con temporizador. Es una mala práctica: gasta de más y llega tarde. | Se hace, y se corrigen las prácticas similares. |
| 7 | **Conectar proveedores desde Ciruela, con todos los que admite Pi.** | La clave y el inicio de sesión solo existen en el panel anterior, y solo para 5 proveedores. La biblioteca de Pi trae 43. Mientras la conexión viva en el panel anterior, ese panel no se puede retirar. | Se hace, con todos los proveedores de Pi. |
| 8 | **Ofrecer solo los modelos que la cuenta puede usar.** | Con sesión de ChatGPT el panel ofrece 42 modelos de OpenAI y el proveedor rechaza la mayoría (`model_not_in_accessible_catalog`). De ocho probados funcionaron dos: `gpt-6-luna` y `gpt-6.2-sol`. La ejecución falla en el primer paso. | Se arregla. |
| 9 | **Ver el consumo por ejecución, en dinero.** | Sin esto, quien elige una política no sabe cuánto le cuesta. La biblioteca de Pi calcula el costo de cada respuesta con el precio del modelo usado (`calculateCost`), así que un modelo caro y uno barato se comparan bien. Con una suscripción ese costo es una equivalencia, no un cobro. | Se hace. |
| 10 | **Botón «Drenar»** y aviso «seguro para reiniciar». | Para reiniciar o actualizar sin cortar a un agente a mitad de un paso. Hoy se hace a mano: límite en 0 y esperar a que los cupos ocupados lleguen a 0. | Se hace. |

Lugares que hoy consultan con temporizador y entran en el punto 6:

- `ciruela.html`: el estado cada 1,2 s y el chat abierto cada 1,2 s.
- `configuracion.html`: el estado, a intervalos.
- `presentar.html`, cada 0,5 s, y `presentar-pi.html`, cada 1 s.
- Cualquier aplicación que espere el resultado de `POST /api/runs`.

Los puntos que cambien el esquema de la base obligan a regenerarla: el equipo decidió no escribir migraciones por ahora (`AGENTS.md`).

### Herramientas

**Decidido: el agente corre dentro de nuestro servidor**, como hoy con `POST /api/runs`, y el servidor le abre las herramientas. Pi Durable ya las trae: `read`, `write`, `edit` y `bash`, además de las de servidores MCP y las propias. Hoy cada herramienta se envuelve a mano para que espere su turno (`gatedTool` en `src/durable.ts`) y por eso solo existen dos; Pi ofrece un punto de control genérico, `beforeTool`, que permite controlar el turno de cualquiera sin conocerla.

- Quien instala el scheduler elige qué herramientas y qué servidores MCP quedan disponibles, y cada aplicación nombra las que quiere usar.
- `bash` y `write` actúan sobre la máquina del servidor, así que cada ejecución trabaja en una carpeta propia.

La alternativa de [`EXTENSION-PI.md`](EXTENSION-PI.md), en la que el agente corre en su propio Pi y solo pide el turno, es una propuesta aparte y no reemplaza a este punto.

## Hecho

| Qué | Resultado |
| --- | --- |
| **Probar con una cuenta y un modelo de verdad.** | Hecho el 6 de diciembre con una sesión de ChatGPT y `gpt-6-luna`. El detalle está en [`PRODUCTO.md`](PRODUCTO.md#qué-está-comprobado). Queda sin probar con un proveedor real la espera por límite de uso, porque no se puede provocar a voluntad. |
| **Retirar `REQUISITOS.md` y `DECISIONES.md`.** | Estaban desactualizados. Los reemplazan [`PRODUCTO.md`](PRODUCTO.md) y este backlog. Las respuestas para el jurado pasaron a [`IDEA.md`](IDEA.md#11-respuestas-para-el-jurado). |

## Decidido: no se hace

| Qué | Decisión |
| --- | --- |
| Proteger al trabajo de fondo de no avanzar nunca. | Queda como está. Quien usa el producto decide sus prioridades, y la política ya ofrece envejecimiento y reparto si los quiere. |
| Poner un tope a la cola. | Se acepta sin límite. Encolar es la gracia del producto. |
| Límites por recurso, por ejemplo una sola ejecución con la GPU. | Se descarta. No hay agentes que compitan por algo que solo uno pueda usar a la vez, aparte de CPU y memoria. |

## Por decidir

| Qué | Estado |
| --- | --- |
| **Señales por ejecución**, más allá de `POST /api/wake`. | Sin decidir. |
