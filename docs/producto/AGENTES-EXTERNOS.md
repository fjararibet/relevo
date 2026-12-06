# Usar Relevo desde una aplicación de agentes

La aplicación que inicia el trabajo decide dónde pedir el cupo. Un proceso de Python, un CLI y una terminal interactiva pueden compartir la misma cola si sus lanzadores apuntan a la misma instancia de Relevo. Cada agente sigue ejecutándose en el equipo que lo lanzó.

| Qué controla la aplicación | Dónde integrar Relevo | Qué puede ceder |
| --- | --- | --- |
| El bucle del agente | Antes de cada llamada al modelo o paso de trabajo que pueda suspenderse de forma segura | El turno. Al terminar, devuelve el permiso y espera autorización para el siguiente paso. |
| El arranque de un CLI de una sola tarea | En el lanzador, antes de crear el proceso hijo | La invocación completa. Mantiene el permiso hasta que terminan el proceso y el trabajo asociado. |
| Una sesión interactiva | En un hook que pueda esperar **antes** de ejecutar el turno y otro que observe su final | Cada turno. Mientras la persona escribe, la sesión puede quedar en `idle`. |

En un CLI interactivo, envolver la apertura de la terminal reservaría un cupo incluso mientras la persona escribe. En Pi interactivo, la [extensión de Relevo](EXTENSION-PI.md#integración-del-lanzador-pi) pide el cupo al comenzar cada turno. El comando `/relevo` abre su configuración. La integración con otros productos depende de los puntos de control que exponga cada uno.

## Historias y criterios de aceptación

| Como usuario, quiero… | Lo acepto cuando… |
| --- | --- |
| Usar un agente desde mi script mientras otra persona usa un CLI | Con un solo cupo, el segundo lanzador muestra que espera. Su proceso o llamada al modelo empieza después de que el primero devuelve el cupo. Ambos trabajos terminan. |
| Hacer una pausa entre instrucciones sin bloquear a mis compañeros | Al devolver `idle`, otro agente puede trabajar mientras escribo. Mi siguiente instrucción pide un turno nuevo y conserva la sesión. |
| Reservar recursos al entrar a Meet | Al poner los cupos en cero, los agentes admitidos llegan al próximo punto seguro y las solicitudes nuevas quedan en cola. Al restablecer un cupo, el trabajo pendiente continúa. Si uso el objetivo de CPU, Relevo regula la admisión según la carga medida en el equipo del servidor. |
| Lanzar tareas desde distintos equipos con un máximo compartido | Con tres equipos conectados al mismo servicio y un cupo, los tres se registran, esperan su turno y ejecutan el trabajo en su equipo de origen. El historial del servidor muestra que cada concesión termina antes de la siguiente. |
| Cerrar una tarea en cola o recuperarme de una desconexión | Cerrar la sesión en cola retira la solicitud. Si un cliente activo desaparece, otro recibe el cupo tras la caducidad. Al reconectar, una devolución del turno vencido recibe `409` y deja intacta la concesión vigente. |
| Reintentar un registro cuando se pierde la respuesta | Reenviar el mismo registro con la misma `Idempotency-Key` devuelve la misma sesión. El lanzador conserva esa clave durante los reintentos de esa operación. |

## Contrato mínimo del lanzador

1. Registra la sesión con `POST /api/sessions`, un identificador de aplicación en `client` y `turn: true`. Conserva el ID de la sesión y el número solicitado.
2. Mientras siga en `queued`, espera con `GET /api/sessions/:id?wait=30000`. Después de cada respuesta comprueba el estado y el turno. Inicia trabajo únicamente con `running` para la concesión esperada.
3. Durante el trabajo, envía `heartbeat` con ese número al intervalo que indica `heartbeatMs`. Si pierdes la conexión, usa el último `leaseExpiresAt` confirmado para detener el trabajo antes del vencimiento. Si el trabajo no admite interrupción, una partición de red puede producir solapamiento. Ante `cancelling`, detén el trabajo y devuelve el cupo.
4. En el punto seguro, llama a `release` con `continue` si tienes otro paso, `idle` si esperas instrucciones, `done` si terminaste o `failed` si fallaste. Con `continue`, vuelve a comprobar la vista antes de empezar el turno siguiente. Ante un `409`, reconcilia el estado antes de volver a ejecutar.
5. Al cancelar en cola, envía `cancel`. Si el servidor acaba de conceder el turno y responde `409` con `running`, devuelve ese permiso sin iniciar el trabajo.

El [ejemplo con curl](../chapters/api.md#sesiones-externas) muestra las llamadas para un turno corto. Si el servicio usa `ACCESS_TOKEN`, el lanzador envía `Authorization: Bearer <clave>` en cada solicitud.

## Dónde ejecutar el servicio

Para proteger el portátil de una persona durante Meet, ejecuta Relevo en ese portátil y conecta los lanzadores que hacen trabajo allí. Para compartir una cuota entre equipos, apunta todos los lanzadores al mismo servicio accesible por red. En ese caso el límite de turnos es global y las mediciones de CPU y memoria corresponden al host del servicio. Relevo todavía no recoge la presión de recursos individual de cada cliente remoto.

## Validación del 6 de diciembre de 2026

Se usó el servidor del commit `987aee4`, con SQLite temporal, autenticación activa y un cupo. Los lanzadores se ejecutaron fuera del repositorio. Para comprobar el orden de las llamadas al modelo se usó un proveedor local de respuestas fijas.

| Ensayo | Observación |
| --- | --- |
| Dos aplicaciones CLI en el mismo equipo | Con Pi 1.6.0 admitido, Codex CLI 0.171.0 quedó en cola. El lanzador esperó la devolución de Pi antes de crear el proceso de Codex. El proveedor recibió una petición de Pi y después una de Codex. Ambos procesos devolvieron la marca esperada y el servidor terminó con cero cupos ocupados. |
| Un agente desde Python y otro desde Pi | El proceso Python calculó un SHA-256 y envió un latido mientras Pi esperaba. Pi recibió el permiso al terminar Python. Después de devolver `idle`, la misma sesión consiguió el turno 2. El latido del turno 1 recibió `409`. |
| Pausa durante el trabajo | Al poner el límite en cero, el turno activo conservó su cupo. Al devolverlo con `continue`, el turno 2 quedó en cola con cero ocupados. Al restablecer el límite a uno, la misma sesión retomó el trabajo. |
| Cliente perdido y cancelación | Al dejar de enviar latidos, el segundo cliente obtuvo el cupo tras 30,01 s. La devolución tardía del primero recibió `409`. Un registro repetido mantuvo el mismo ID y cerrar otra sesión en cola dejó la cola vacía. |

Los ensayos de CLI validan la integración en el lanzador para invocaciones de una sola tarea. La pausa se comprobó ajustando la admisión. La calidad de una videollamada y la carga individual de portátiles remotos requieren mediciones propias.
