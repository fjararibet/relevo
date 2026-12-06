# Producto: scheduler de agentes sobre Pi Durable

Qué es el producto y qué hace hoy. Escrito el 6 de diciembre de 2026 a partir del código de `main` y de las pruebas de ese día. Lo que falta está en [`BACKLOG.md`](BACKLOG.md). Cómo se usa: [`README.md`](../../README.md) y las guías de [`docs/`](../chapters/index.md).

## En una frase

Reparte turnos entre agentes de IA en una sola máquina: lo urgente pasa primero, lo de fondo cede su cupo en un punto seguro y después sigue donde iba, sin perder nada.

## Definiciones

- Una **ejecución** procesa una solicitud de un agente. Es una conversación de Pi Durable.
- Un **paso** es una llamada al modelo o una llamada a una herramienta.
- Un **cupo** permite avanzar a una ejecución. El límite de cupos simultáneos se configura.
- Un **punto seguro** se alcanza cuando Pi Durable guardó el progreso y el paso no tiene operaciones a medias.
- La **prioridad** es un entero de 0 a 100. El menor número es el más urgente. **Urgente** (0) y **de fondo** (100) son etiquetas para las personas.
- La **política de scheduling** decide cómo se reparten los cupos. Es global por instalación.
- La **preempción cooperativa** ocurre cuando una ejecución cede su cupo en un punto seguro para dar paso a otra más urgente.
- Una **espera durable** deja a la ejecución detenida sin ocupar cupo, hasta una señal o una hora.
- **Drenar** es dejar de entregar pasos para poder reiniciar el servicio sin cortar a ningún agente.

## Qué hace hoy

| Capacidad | Detalle |
| --- | --- |
| **Reparto por prioridad** | Cada cupo libre va a la ejecución que elige la política. Por defecto, la de menor número; los empates, por orden de llegada. |
| **Preempción cooperativa** | Si llega algo más urgente y no hay cupos, la primera ejecución menos urgente que alcance un punto seguro cede. Por defecto vuelve a su lugar original en la cola. |
| **Política editable** | Combina cinco decisiones: reparto entre prioridades, desempate, preempción, lugar al que vuelve quien cede y cupos reservados. Hay nueve recetas con nombre. Se cambia desde la interfaz o por HTTP con ejecuciones en curso. |
| **Esperas sin cupo** | Una ejecución que espera una señal o un temporizador libera su cupo. Al despertar vuelve al final de la cola. |
| **Recuperación** | Tras un reinicio, cada ejecución sigue desde su último punto seguro, con su prioridad, su lugar en la cola y su plazo. Si Pi Durable falla al recuperar una, las demás siguen recibiendo cupos y esa se reintenta sola. |
| **Plazo** | Una ejecución puede tener un plazo. Al vencer se cancela y libera el cupo cuando cesa su actividad. |
| **Pausar, cancelar y cambiar la prioridad** | Una persona pausa una ejecución, la cancela o le cambia la prioridad mientras está en cola, en espera o en curso, desde la interfaz o por HTTP. Ninguna de las tres pierde el avance guardado. |
| **Drenar** | Un botón deja de entregar pasos. Las ejecuciones en curso terminan el suyo y quedan en cola. La interfaz avisa cuando es seguro reiniciar. |
| **Conversación** | Se ve lo que el agente dijo y las herramientas que llamó, y se le puede enviar una indicación mientras trabaja. Si falla, se ve el motivo. |
| **Modelos reales** | Un agente puede usar un modelo real con API key o con la sesión de una suscripción. Se conectan desde Ciruela 41 de los 43 proveedores de la biblioteca de Pi. La interfaz ofrece solo los modelos que la cuenta puede usar. Las credenciales quedan en `DATA_DIR`, fuera del repositorio. Un límite de uso del proveedor es una espera, no un fallo. |
| **Herramientas** | Quien instala el scheduler elige qué herramientas quedan disponibles: leer, escribir y editar archivos, ejecutar comandos, y las de cualquier servidor MCP. Cada aplicación nombra las que usa. Cada llamada a una herramienta es un paso y espera su turno, así que un agente con herramientas también cede ante algo más urgente. |
| **Consumo** | Cada ejecución muestra los tokens que gastó y su costo en dólares, al precio del modelo que usó. La flota muestra el total. |
| **Ejecuciones de otra aplicación** | Una aplicación envía por HTTP su agente y una prioridad. Compite por los mismos cupos y bajo la misma política que el resto. |
| **Sesiones externas** | Un agente que corre fuera del servidor, por ejemplo una sesión de Pi en la terminal, pide su turno por HTTP y lo devuelve al terminar. Comparte la cola, los cupos y la política con el resto. Si deja de dar señales, pierde el permiso. Ver [`AGENTES-EXTERNOS.md`](AGENTES-EXTERNOS.md). |
| **Avisos** | El servidor avisa cada cambio a las páginas y a las aplicaciones. Nadie consulta con temporizador. |
| **Historial acotado** | El estado trae lo vigente y lo más reciente; el resto se pagina. Las ejecuciones terminadas se borran a los 30 días, o al plazo que se configure. |
| **Capacidad según la máquina** | Con objetivos de CPU y memoria, el scheduler baja o sube los cupos efectivos según la carga del equipo. |
| **Acceso** | Por defecto escucha solo en la propia máquina. Rechaza solicitudes de hosts y orígenes ajenos y admite una clave compartida. Con herramientas habilitadas no arranca abierto a la red sin clave. |

Interfaces:

- **Ciruela** (`/ciruela.html`): la vista «Flota», con las ejecuciones en vivo y sus controles, y la vista «Configuración», con la política, los proveedores y las herramientas.
- **Panel anterior** (`/`): lanzar lotes, historial y un escenario de prueba.
- **Salas de demo** (`/presentar.html`, `/presentar-pi.html`).
- **Panel en Pi** (`extensions/relevo.js`): ajusta los cupos y los objetivos de la máquina desde la terminal de Pi.

## Qué está comprobado

El repositorio no lleva pruebas automáticas, por regla del equipo. Todo se comprobó a mano contra un servidor en marcha.

| Qué | Cómo |
| --- | --- |
| Reparto, preempción, recetas, esperas, plazos, pausa manual y recuperación tras matar el proceso | Con agentes simulados, sin credenciales. |
| Cancelar, cambiar la prioridad, drenar, historial paginado, retención y fallos de Pi Durable al recuperar | Con agentes simulados y con fallos inyectados en Pi Durable. |
| Acceso: hosts y orígenes ajenos, clave por cabecera y por inicio de sesión | Con solicitudes directas al servidor. |
| Agentes con modelo real: herramientas, preempción, pausa, indicaciones, límite de uso, clave rechazada y consumo | Contra un proveedor falso local que imita la API de OpenAI. |
| Herramientas: archivos, comandos, servidor MCP, varias llamadas en una ronda, herramienta no concedida, plazo y caída a mitad de un comando | Contra el proveedor falso. El entorno de los comandos no trae las claves del servicio. |
| Agente real con una cuenta | Con una sesión de ChatGPT y `gpt-6-luna`: un agente usó archivos, comandos y un servidor MCP y terminó su tarea; con un cupo, el de fondo cedió al urgente y retomó; al matar el servidor a mitad de una ejecución y reiniciar, terminó sin repetir pasos y sin volver a iniciar sesión. La interfaz ofreció los 8 modelos que esa cuenta puede usar. |
| Sesiones externas junto con los controles | Con solicitudes directas: una sesión toma el cupo, cambia de prioridad, cede por el drenado, se cancela por ID y avisa el turno a quien lo espera. |
| Avisos | En un navegador sin ventana: las cinco páginas reciben los cambios por una sola conexión y no hacen consultas periódicas. |

Sin comprobar: la espera por límite de uso con un proveedor real, el inicio de sesión de los proveedores distintos de OpenAI, la retención con su plazo de 30 días, otros navegadores, lectores de pantalla y la lectura de memoria en macOS.

## Límites

- **Un proceso en una máquina.** Pi Durable admite un solo proceso por base.
- **Las herramientas no están aisladas.** Corren en la máquina del scheduler con el usuario del servicio. Cada ejecución parte en su propia carpeta, pero esa carpeta no es una jaula: un comando puede leer el resto del disco, incluido `DATA_DIR` con las credenciales. Hay que habilitarlas solo para agentes de confianza. Ver [`BACKLOG.md`](BACKLOG.md#pendiente).
- **El costo es una referencia.** Sale del precio de lista del modelo. Con una suscripción es una equivalencia, no un cobro.
- **Las conversaciones no se borran.** La retención borra las ejecuciones terminadas, sus eventos y su carpeta de trabajo, y deja de mostrar su conversación. Pero la conversación sigue guardada: Pi Durable no ofrece cómo borrarla.
- **Sin migraciones.** Al cambiar el esquema de la base se regenera, y se pierde el historial anterior.
- **Pi Durable 1.8.0 exacta.** La biblioteca cambia seguido.
