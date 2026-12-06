# Producto: scheduler de agentes sobre Pi Durable

Qué es el producto y qué hace hoy. Escrito el 6 de diciembre de 2026 a partir del código de `main` y de las pruebas de ese día. Lo que falta está en [`BACKLOG.md`](BACKLOG.md). Cómo se usa: [`README.md`](../../README.md) y las guías de [`docs/`](../chapters/index.md).

## En una frase

Reparte turnos entre agentes de IA en una sola máquina: lo urgente pasa primero, lo de fondo cede su cupo en un punto seguro y después sigue donde iba, sin perder nada.

## Definiciones

- Una **ejecución** procesa una solicitud de un agente. Es una conversación de Pi Durable.
- Un **paso** es una llamada al modelo o una ronda de herramientas.
- Un **cupo** permite avanzar a una ejecución. El límite de cupos simultáneos se configura.
- Un **punto seguro** se alcanza cuando Pi Durable guardó el progreso y el paso no tiene operaciones a medias.
- La **prioridad** es un entero de 0 a 100. El menor número es el más urgente. **Urgente** (0) y **de fondo** (100) son etiquetas para las personas.
- La **política de scheduling** decide cómo se reparten los cupos. Es global por instalación.
- La **preempción cooperativa** ocurre cuando una ejecución cede su cupo en un punto seguro para dar paso a otra más urgente.
- Una **espera durable** deja a la ejecución detenida sin ocupar cupo, hasta una señal o una hora.

## Qué hace hoy

| Capacidad | Detalle |
| --- | --- |
| **Reparto por prioridad** | Cada cupo libre va a la ejecución que elige la política. Por defecto, la de menor número; los empates, por orden de llegada. |
| **Preempción cooperativa** | Si llega algo más urgente y no hay cupos, la primera ejecución menos urgente que alcance un punto seguro cede. Por defecto vuelve a su lugar original en la cola. |
| **Política editable** | Combina cinco decisiones: reparto entre prioridades, desempate, preempción, lugar al que vuelve quien cede y cupos reservados. Hay nueve recetas con nombre. Se cambia desde la interfaz o por HTTP con ejecuciones en curso. |
| **Esperas sin cupo** | Una ejecución que espera una señal o un temporizador libera su cupo. Al despertar vuelve al final de la cola. |
| **Recuperación** | Tras un reinicio, cada ejecución sigue desde su último punto seguro, con su prioridad, su lugar en la cola y su plazo. |
| **Plazo** | Una ejecución puede tener un plazo. Al vencer se cancela y libera el cupo cuando cesa su actividad. |
| **Pausa manual** | Una persona pausa una ejecución: termina el paso en curso, cede el cupo y no compite hasta que la reanudan. |
| **Conversación** | Se ve lo que el agente dijo y las herramientas que llamó, y se le puede enviar una indicación mientras trabaja. Si falla, se ve el motivo. |
| **Modelos reales** | Un agente puede usar un modelo real con API key o con la sesión de una suscripción. Las credenciales quedan en `DATA_DIR`, fuera del repositorio. Un límite de uso del proveedor es una espera, no un fallo. |
| **Ejecuciones de otra aplicación** | Una aplicación envía por HTTP su agente y una prioridad. Compite por los mismos cupos y bajo la misma política que el resto. |
| **Capacidad según la máquina** | Con objetivos de CPU y memoria, el scheduler baja o sube los cupos efectivos según la carga del equipo. |
| **Acceso** | Por defecto escucha solo en la propia máquina. Rechaza solicitudes de hosts y orígenes ajenos y admite una clave compartida. |

Interfaces:

- **Ciruela** (`/ciruela.html`): la vista «Flota», con las ejecuciones en vivo, y la vista «Configuración», con la política.
- **Panel anterior** (`/`): lanzar lotes, historial y conexión de proveedores.
- **Salas de demo** (`/presentar.html`, `/presentar-pi.html`).

## Qué está comprobado

El repositorio no lleva pruebas automáticas, por regla del equipo. Todo se comprobó a mano contra un servidor en marcha.

| Qué | Cómo |
| --- | --- |
| Reparto, preempción, recetas, esperas, plazos, pausa manual y recuperación tras matar el proceso | Con agentes simulados, sin credenciales. |
| Acceso: hosts y orígenes ajenos, clave por cabecera y por inicio de sesión | Con solicitudes directas al servidor. |
| Agentes con modelo real: herramientas, preempción, pausa, indicaciones, límite de uso y clave rechazada | Contra un proveedor falso local que imita la API de OpenAI. |
| Agente real con una cuenta | Con una sesión de ChatGPT y `gpt-6-luna`: un agente usó su herramienta y terminó; con un cupo, el de fondo cedió al urgente y retomó; al matar el servidor a mitad de una ejecución y reiniciar, terminó sin repetir pasos y sin volver a iniciar sesión. |

Sin comprobar: la espera por límite de uso con un proveedor real, otros navegadores, lectores de pantalla y la lectura de memoria en macOS.

## Límites

- **Un proceso en una máquina.** Pi Durable admite un solo proceso por base.
- **Los agentes corren dentro del servidor** y solo disponen de la herramienta `anotar`. Ver [`BACKLOG.md`](BACKLOG.md#herramientas).
- **Sin migraciones.** Al cambiar el esquema de la base se regenera, y se pierde el historial anterior.
- **Pi Durable 1.8.0 exacta.** La biblioteca cambia seguido.
