# Scheduler de agentes sobre Pi Durable

El MVP debe atender solicitudes urgentes en una sola máquina y aprovechar la capacidad libre para trabajo de fondo.

## Definiciones

- Una **ejecución** procesa una solicitud de un agente. Cada **paso** es una llamada al modelo o una ronda de herramientas.
- Un **cupo** permite avanzar a una ejecución. El límite de cupos simultáneos es configurable.
- Un **punto seguro** se alcanza cuando Pi Durable ha guardado el progreso y todas las operaciones del paso han terminado o están en espera durable.
- La **preempción cooperativa** ocurre cuando una ejecución de fondo cede su cupo en un punto seguro para dar paso a una urgente.

## Requisitos

1. Admitir dos prioridades, **urgente** y **de fondo**. Asignar cada cupo libre a la ejecución lista de mayor prioridad. Resolver empates por orden de entrada a la cola.
2. El trabajo de fondo puede ocupar todos los cupos. Si llega una urgente y todos están ocupados, la primera ejecución de fondo que alcance un punto seguro debe ceder antes de iniciar otro paso y volver al final de su cola.
3. Liberar el cupo cuando la ejecución quede bloqueada en una espera durable y ya no tenga operaciones en curso. Cuando una señal o un temporizador la deje lista, encolarla con su prioridad original.
4. Tras un reinicio, recuperar el último punto seguro, la prioridad, el orden de cola y el plazo si existe. Reintentar una operación externa interrumpida solo si es seguro repetirla.
5. Permitir un plazo por ejecución. Al vencer, solicitar la cancelación del paso activo, impedir nuevos pasos y liberar el cupo cuando cese la actividad.

## Aceptación

- Con un cupo y una ejecución de fondo en curso, una urgente que llega a mitad de un paso debe empezar antes del siguiente paso de fondo. Al terminar la urgente, la de fondo debe continuar desde su punto seguro.
- Con 1.000 ejecuciones en espera durable, todos los cupos deben quedar disponibles. Tras reiniciar y despertar una ejecución, solo esa debe volver a competir por un cupo.
