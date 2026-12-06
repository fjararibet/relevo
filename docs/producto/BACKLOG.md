# Backlog de producto

Lo que le falta al producto, con la decisión tomada sobre cada punto. Revisado el 6 de diciembre de 2026. Lo que el producto ya hace está en [`PRODUCTO.md`](PRODUCTO.md).

## Pendiente

Lo que apareció al construir lo decidido. Ninguno tiene decisión todavía.

| Qué | Por qué |
| --- | --- |
| **Aislar las herramientas.** | `bash`, `write` y `edit` corren en la máquina del scheduler con el usuario del servicio. La carpeta de cada ejecución no es una jaula: un comando puede leer `DATA_DIR`, donde están las credenciales. Hoy la única defensa es habilitarlas solo para agentes de confianza. Aislarlas pide un contenedor o un usuario sin permisos por ejecución. |
| **Borrar las conversaciones antiguas.** | La retención borra las ejecuciones terminadas, sus eventos y su carpeta de trabajo, y deja de mostrar su conversación. Pero la conversación sigue en `pi.sqlite`, que crece sin tope. Pi Durable 1.8.0 no ofrece cómo borrarla. |
| **Confirmar qué proveedores admiten suscripción.** | La interfaz ofrece iniciar sesión con la cuenta solo en OpenAI, OpenRouter y Radius. En Anthropic, GitHub Copilot, Kimi, Meta y xAI pide API key: Anthropic lo prohíbe de forma expresa en herramientas de terceros y de los otros cuatro no consta que lo permitan. Conviene que el equipo confirme esos cuatro. |
| **Probar la espera por límite de uso con un proveedor real.** | Funciona contra el proveedor falso. Con uno real no se puede provocar a voluntad. |

## Por decidir

| Qué | Estado |
| --- | --- |
| **Señales por ejecución**, más allá de `POST /api/wake`. | Sin decidir. |

## Hecho

Las diez decisiones del 6 de diciembre de 2026 están construidas. El detalle de cómo se probó cada una está en [`PRODUCTO.md`](PRODUCTO.md#qué-está-comprobado).

| # | Qué | Cómo quedó |
| --- | --- | --- |
| 1 | **Agentes con acceso a todas las herramientas.** | El agente corre dentro del servidor, y el servidor le abre las herramientas que habilitó quien instala: las de Pi Durable (`read`, `write`, `edit`, `bash`) y las de cualquier servidor MCP. Cada aplicación nombra las que usa en `agent.tools`. Cada llamada espera su turno. Guía: [`herramientas.md`](../chapters/herramientas.md). |
| 2 | **Cancelar una ejecución** por ID. | `POST /api/runs/:id/cancel` y botón en Ciruela, con confirmación. En curso, el cupo se libera cuando cesa el paso. |
| 3 | **Cambiar la prioridad de una ejecución en curso.** | `POST /api/runs/:id/priority` y campo en Ciruela. En cola compite desde ya; en curso rige desde su siguiente punto seguro. |
| 4 | **Acotar el historial.** | El estado trae las ejecuciones vivas, las 200 terminadas más recientes y los 500 eventos más recientes. El resto se pagina. Las terminadas se borran a los 30 días (`RETENTION_DAYS`). |
| 5 | **Un error al recuperar no congela las admisiones.** | La ejecución que Pi Durable no confirma conserva su cupo y se reintenta sola, con espera creciente. Las demás siguen recibiendo cupos. |
| 6 | **Avisar en vez de consultar.** | El servidor avisa por Server-Sent Events: el estado global, cada ejecución de una aplicación y el avance de la conexión con un proveedor. Las cinco páginas dejaron de consultar con temporizador. |
| 7 | **Conectar proveedores desde Ciruela, con todos los que admite Pi.** | Configuración → Proveedores ofrece 41 de los 43 de la biblioteca: API key, conexión por preguntas o inicio de sesión con la cuenta. Quedan fuera `openai-codex`, que la biblioteca da por reemplazado, y `typesafe`, que solo tiene modelos clasificadores. |
| 8 | **Ofrecer solo los modelos que la cuenta puede usar.** | Se consulta el catálogo de la cuenta y se recuerdan los modelos que el proveedor rechazó. Un modelo fuera del alcance se rechaza al enviar, no en el primer paso. |
| 9 | **Ver el consumo por ejecución, en dinero.** | Cada ejecución guarda tokens y costo en dólares en cada punto seguro. Ciruela lo muestra por ejecución y en total, y las aplicaciones lo reciben en `usage`. |
| 10 | **Botón «Drenar»** y aviso «seguro para reiniciar». | Botón en Ciruela y `POST /api/drain`. El drenado sobrevive al reinicio y se quita con «Reanudar la entrega de pasos». |

Antes de eso:

| Qué | Resultado |
| --- | --- |
| **Probar con una cuenta y un modelo de verdad.** | Hecho el 6 de diciembre con una sesión de ChatGPT y `gpt-6-luna`. |
| **Retirar `REQUISITOS.md` y `DECISIONES.md`.** | Estaban desactualizados. Los reemplazan [`PRODUCTO.md`](PRODUCTO.md) y este backlog. Las respuestas para el jurado pasaron a [`IDEA.md`](IDEA.md#11-respuestas-para-el-jurado). |

El otro camino, en el que el agente corre fuera del servidor y solo pide el turno, también existe: son las sesiones externas de [`AGENTES-EXTERNOS.md`](AGENTES-EXTERNOS.md) y [`API-CUPOS.md`](API-CUPOS.md). No reemplaza al punto 1: ahí las herramientas son del agente y el scheduler no las ve.

## Decidido: no se hace

| Qué | Decisión |
| --- | --- |
| Proteger al trabajo de fondo de no avanzar nunca. | Queda como está. Quien usa el producto decide sus prioridades, y la política ya ofrece envejecimiento y reparto si los quiere. |
| Poner un tope a la cola. | Se acepta sin límite. Encolar es la gracia del producto. |
| Límites por recurso, por ejemplo una sola ejecución con la GPU. | Se descarta. No hay agentes que compitan por algo que solo uno pueda usar a la vez, aparte de CPU y memoria. |
