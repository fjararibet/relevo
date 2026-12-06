# Scheduler de agentes sobre Pi Durable

El MVP debe atender solicitudes urgentes en una sola máquina y aprovechar la capacidad libre para trabajo menos urgente.

## Tecnologías del MVP

- **TypeScript sobre Node.js** para un único proceso. El scheduler decide qué ejecución obtiene un cupo. Una extensión de **Pi Durable** aplica esa decisión en los puntos seguros y reanuda la ejecución mediante señales. [Hooks de Pi Durable](https://github.com/earendil-works/pi/blob/main/packages/durable/README.md#hooks)
- **SQLite** conserva la cola, las prioridades, la política, los plazos y los checkpoints. Al reiniciar, el scheduler reconcilia los cupos con el estado durable antes de autorizar el siguiente paso.

## Definiciones

- Una **ejecución** procesa una solicitud de un agente. Cada **paso** es una llamada al modelo o una ronda de herramientas.
- Un **cupo** permite avanzar a una ejecución. El límite de cupos simultáneos es configurable.
- Un **punto seguro** se alcanza cuando Pi Durable ha guardado el progreso y todas las operaciones del paso han terminado o están en espera durable.
- La **prioridad** de una ejecución es un entero de 0 a 100. El menor número es el más urgente. El scheduler no conoce otra clase de urgencia: **urgente** (0) y **de fondo** (100) son etiquetas para las personas.
- La **política de scheduling** decide cómo se reparten los cupos entre las ejecuciones listas. Es global por instalación.
- La **preempción cooperativa** ocurre cuando una ejecución cede su cupo en un punto seguro para dar paso a otra más urgente.

## Requisitos

1. Admitir una prioridad numérica de 0 a 100 por ejecución, donde el menor número es el más urgente. Las etiquetas **urgente** y **de fondo** equivalen a 0 y a 100. Asignar cada cupo libre según la política. Por defecto lo recibe la ejecución lista de menor número y los empates se resuelven por orden de entrada a la cola.
2. El trabajo menos urgente puede ocupar todos los cupos. Si llega una ejecución más urgente y todos están ocupados, la primera ejecución menos urgente que alcance un punto seguro debe ceder antes de iniciar otro paso. La política decide a qué lugar de la cola vuelve. Por defecto vuelve a su lugar original, delante de las ejecuciones de su misma prioridad que llegaron después.
3. Liberar el cupo cuando la ejecución quede bloqueada en una espera durable y ya no tenga operaciones en curso. Cuando una señal o un temporizador la deje lista, encolarla al final de la cola con su prioridad original.
4. Tras un reinicio, recuperar el último punto seguro, la prioridad, el orden de cola y el plazo si existe. Reintentar una operación externa interrumpida solo si es seguro repetirla.
5. Permitir un plazo por ejecución. Al vencer, solicitar la cancelación del paso activo, impedir nuevos pasos y liberar el cupo cuando cese la actividad.
6. Ofrecer una página web local para ajustar el límite de cupos y lanzar lotes de agentes de prueba mientras otros siguen en curso. Para cada lote se podrán elegir cantidad, prioridad, plazo y número de pasos.
7. Mostrar en la página los cupos ocupados y disponibles, la cola en el orden que fija la política, con la prioridad de cada ejecución, y un historial en vivo que identifique qué ejecución inicia cada paso, cede un cupo, se reanuda o termina.
8. Cada lote puede usar un modelo real autenticado con API key o con sesión de suscripción, si el proveedor lo permite. Las credenciales quedan fuera del repositorio y del estado durable. Un límite de uso del proveedor es una espera durable, no un fallo.
9. Otra aplicación puede enviar ejecuciones por HTTP con su propio agente y una prioridad de 0 a 100, con 50 por defecto. Las ejecuciones compiten por los mismos cupos y bajo la misma política que los lotes de prueba, sin reglas especiales entre ambos. En cada punto seguro, el runner de la aplicación informa si la ejecución sigue, espera, terminó o falló. El scheduler no gestiona agentes ni conoce cuántos pasos tendrá cada ejecución.
10. La política de scheduling se puede cambiar desde la página y por HTTP mientras hay ejecuciones en curso, sin código propio del usuario. Combina cinco decisiones independientes: el reparto entre prioridades, el desempate dentro de una prioridad, la preempción, el lugar al que vuelve quien cede y los cupos reservados. Las recetas dan nombre a las combinaciones habituales. La política por defecto es «Preempción, retoma primero».

## Aceptación

- Desde la página, con la política por defecto, configurar un cupo, lanzar un agente de fondo de dos pasos y lanzar uno urgente durante el primer paso. El historial debe mostrar que el urgente obtiene el cupo antes del segundo paso de fondo y que, al terminar, el de fondo se reanuda en ese segundo paso.
- Con 1.000 ejecuciones en espera durable, todos los cupos deben quedar disponibles. Tras reiniciar y despertar una ejecución, solo esa debe volver a competir por un cupo.
- Con API key y con sesión de ChatGPT, un agente real termina tras reiniciar el servidor a mitad de ejecución, sin volver a iniciar sesión.
