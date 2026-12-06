# Scheduler SQLite

El módulo [src/scheduler.ts](https://github.com/fjararibet/redesigned-waffle/blob/main/src/scheduler.ts) exporta `Scheduler`. Cada archivo SQLite debe tener un solo scheduler abierto a la vez. Node.js 24.12 o posterior ejecuta el módulo directamente.

Para configurar la política y los objetivos de CPU y memoria, ver [Políticas de scheduling](politicas-de-scheduling.md).

## Envío de una ejecución

`POST /api/runs` acepta `application/json`. La aplicación envía `input` y su definición completa de `agent` en cada solicitud. El scheduler conserva ambos como JSON. El servicio valida la definición y usa las credenciales del proveedor configuradas en la máquina.

```json
{
  "input": "Revisa el ticket 8472.",
  "agent": {
    "model": { "provider": "sim", "modelId": "echo" },
    "instructions": "Cita la evidencia del ticket.",
    "tools": [],
    "skills": []
  },
  "priority": 75
}
```

- La respuesta `201` contiene `{"id":"…"}` y una cabecera `Location` con la URL de consulta. `GET /api/runs/:id` devuelve el estado y la prioridad. Al finalizar incluye `output` o, en caso de fallo, `error`.
- La prioridad es un entero de 0 (más urgente) a 100 (menos urgente), con 50 por defecto. Es lo único que el scheduler conoce de la urgencia de una ejecución. La [política](politicas-de-scheduling.md) decide cómo se usa. Con la política por defecto, en cada punto seguro recibe el cupo la ejecución elegible con el número más bajo y los empates se resuelven por orden de llegada. Las ejecuciones de aplicación y los lotes de prueba compiten bajo las mismas reglas.
- `deadlineAt` es un instante opcional con zona horaria, por ejemplo `2026-12-07T18:00:00Z`. Incluye la espera en cola. Al vencer durante un paso, se solicita su cancelación y se mantiene el cupo hasta el acuse.
- Una ejecución no terminada se puede [cancelar o cambiar de prioridad](api.md#cancelar-y-cambiar-la-prioridad) por su ID.
- `Idempotency-Key` es opcional. Repetir la solicitud con la misma clave devuelve el ID original, incluso tras reiniciar. Cambiar la solicitud con esa clave devuelve `409`.

## Ejecución con Pi Durable

Al iniciar el servicio con `npm run server:dev`, el scheduler abre `queue.sqlite` y Pi Durable abre `pi.sqlite` en `DATA_DIR`. Al conceder el primer cupo, el servicio crea una conversación con el modelo, las instrucciones y las herramientas de la solicitud. Pi conserva su progreso entre turnos. La última respuesta del asistente se devuelve en `output`.

- **Modelo.** `agent.model` identifica un proveedor y un modelo del catálogo instalado. Para probar el flujo localmente, usa `{"provider":"sim","modelId":"echo"}`. Este modelo devuelve el texto de entrada. Los proveedores reales se conectan en Configuración, en Ciruela, o con las variables de entorno de pi-ai. Si la cuenta conectada no puede usar el modelo, la ejecución falla en su primer paso y `error` lo dice. Ver [Proveedores de modelos](api.md#proveedores-de-modelos).
- **Herramientas.** `agent.tools` selecciona herramientas instaladas en el servicio. Siempre está `anotar`, que registra un avance en la conversación. Las demás las habilita quien instala: ver [Herramientas de los agentes](herramientas.md). Usa `[]` para no ofrecer ninguna.
- **Habilidades.** Cada elemento de `agent.skills` tiene la forma `{"instructions":"…"}`. Pi recibe estas instrucciones después de `agent.instructions`, en el orden indicado.

## Espera, política, capacidad y recuperación

- `wake(id, expectedStep?)` vuelve a encolar una ejecución en espera, al final de la cola. Pi Durable indica el turno esperado para que una señal duplicada o tardía solo despierte la espera original.
- `hold(id, pause)` pausa o reanuda una ejecución a mano. Pausada, termina su paso en curso, cede el cupo y no vuelve a competir hasta que se reanude. Devuelve `false` si la ejecución ya terminó.
- `cancel(id)` cancela una ejecución a pedido de una persona. En cola, en espera o en pausa termina de inmediato. En curso, pide cortar el paso y conserva el cupo hasta que cese la actividad, por el mismo camino que un plazo vencido. Devuelve el estado en que queda la ejecución, o `undefined` si el ID no existe. Los eventos `cancel_requested` y `cancelled` traen `detail.reason`: `"manual"` o `"deadline"`.
- `setPriority(id, priority)` cambia la prioridad de una ejecución no terminada y deja el evento `priority_changed` con la anterior y la nueva. En cola compite desde ya con la prioridad nueva. En curso, la preempción de su siguiente punto seguro se evalúa con ella. Devuelve `{ previous, priority }`, `'ended'` si ya terminó o `undefined` si el ID no existe.
- `setDrain(on)` activa o quita el [drenado](api.md#drenar-antes-de-reiniciar): mientras rige, no se entrega ningún paso y el límite de cupos no cambia. Persiste en SQLite.
- `setPolicy(policy)` valida y reemplaza la política. Acepta el mismo objeto que `POST /api/policy` y lanza `RangeError` si no es válido. Rige desde la siguiente concesión. `getPolicy()` devuelve una copia de la política vigente.
- [src/policy.ts](https://github.com/fjararibet/redesigned-waffle/blob/main/src/policy.ts) exporta el tipo `SchedulingPolicy`, las recetas (`recipes`), la política por defecto (`defaultPolicy`) y el validador `parsePolicy`.
- `setLimit(n)` guarda el techo de cupos. Cero pausa las admisiones. Los turnos activos conservan su cupo hasta el siguiente punto seguro. Si sobran, conservan su cupo las ejecuciones más urgentes.
- `setResourceTargets({ maxSlots?, targetCpuPercent?, minAvailableMemoryMiB?, minSlots? })` reemplaza los objetivos de CPU y memoria de la máquina.
- `snapshot()` devuelve el mismo objeto que [`GET /api/state`](api.md#estado-global), sin `host`: `policy`, `limit`, `occupied`, `available`, `draining`, `safeToRestart`, `unconfirmed`, `queue`, `resources`, `cost`, `events`, `runs` e `history`. `queue` es una lista de `{ id, priority }` ordenada según la política. Cada elemento de `runs` incluye `kind`: `"batch"` o `"application"`. `resources.limitedBy` indica el recurso que recorta los cupos, o `null`.
- `snapshot()` tiene tamaño acotado: trae todas las ejecuciones no terminadas, las 200 terminadas más recientes y los 500 eventos más recientes. `finishedRuns({ before?, limit })` y `eventsBefore({ before?, limit, run? })` paginan el resto, igual que [`GET /api/history/…`](api.md#historial).
- Cada evento contiene `seq`, `id`, `type`, `step`, `time` (milisegundos Unix) y `detail`. Por ejemplo, `yield` registra una cesión y `resume` la readmisión de la ejecución.
- `resources()` devuelve solo el bloque `resources`, sin recorrer ejecuciones ni eventos. Sirve para refrescar seguido las lecturas de la máquina.
- En cada punto seguro, el scheduler guarda el [consumo](api.md#consumo) acumulado que informa Pi Durable. Aparece en `runs[].usage` y en `getRun(id).usage`.
- El cuarto argumento del constructor es opcional. `retentionMs` borra las ejecuciones terminadas y sus eventos pasado ese plazo; sin él, o con 0, no se borra nada. El servicio lo toma de [`RETENTION_DAYS`](api.md#retención). `onChange` se llama cada vez que cambia algo de lo que entrega `snapshot()`. Puede llamarse dentro de una transacción abierta, así que quien escucha debe leer el estado después. El servicio lo usa para [avisar los cambios](api.md#avisos-en-vez-de-consultas) ([src/avisos.ts](https://github.com/fjararibet/redesigned-waffle/blob/main/src/avisos.ts)).
- `close()` cierra SQLite y solicita la cancelación de la actividad local.

Cuando cambie el esquema, inicia el servicio con un directorio de datos nuevo, por ejemplo `DATA_DIR=./data-nueva npm run server:dev`. El servicio crea las dos bases SQLite. Para retomar esas ejecuciones tras un reinicio, usa el mismo directorio. Si `queue.sqlite` tiene un esquema anterior, el servicio no arranca y lo indica.

## Recuperación

Un cupo solo se libera cuando Pi Durable confirma qué pasó con el paso que lo ocupaba. Esa regla rige tras un reinicio y también cuando Pi falla a mitad de un paso.

Al reabrir la base, cada ejecución que tenía un cupo conserva su estado (`running` o `cancelling`) y sigue contando como ocupada. El scheduler le pregunta a Pi por su paso y, mientras no sepa el estado de todas, no entrega ningún paso nuevo: la primera decisión tras el reinicio se toma con todos los cupos reconciliados. Una ejecución queda reconciliada de una de tres formas:

| Qué responde Pi | Qué hace el scheduler |
| --- | --- |
| El paso nunca empezó | La ejecución vuelve a su lugar original en la cola y el paso se repite. |
| El paso ya terminó | Registra el resultado. Si hay otro paso, la ejecución vuelve a la cola según `resume`. |
| El paso sigue en curso | La ejecución conserva su cupo y deja de retener a las demás. Al terminar el paso, sigue el caso anterior. |

Si la consulta falla, la ejecución también deja de retener a las demás, pero conserva su cupo: sigue en `running` o `cancelling` hasta que Pi confirme su estado. El scheduler reintenta solo, con una espera que parte en 1 segundo, se duplica en cada fallo seguido y llega como máximo a 60 segundos. Cada fallo deja un evento `recovery_error` con el intento, la espera y el mensaje.

Lo mismo ocurre si Pi falla al dar un paso fuera de la recuperación: queda un evento `runtime_error`, la ejecución conserva su cupo y el scheduler reconcilia el paso con los mismos reintentos. Así no repite un paso que Pi sí alcanzó a autorizar. La espera vuelve a 1 segundo cuando Pi confirma un paso.

Mientras dura, la ejecución aparece en `unconfirmed` del [estado global](api.md#estado-global). Se puede cancelar: queda en `cancelling`, el reintento se adelanta y el cupo se libera cuando Pi confirma la cancelación. Repetir la cancelación vuelve a adelantarlo.
