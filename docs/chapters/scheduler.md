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
- `Idempotency-Key` es opcional. Repetir la solicitud con la misma clave devuelve el ID original, incluso tras reiniciar. Cambiar la solicitud con esa clave devuelve `409`.

## Ejecución con Pi Durable

Al iniciar el servicio con `npm start`, el scheduler abre `queue.sqlite` y Pi Durable abre `pi.sqlite` en `DATA_DIR`. Al conceder el primer cupo, el servicio crea una conversación con el modelo, las instrucciones y las herramientas de la solicitud. Pi conserva su progreso entre turnos. La última respuesta del asistente se devuelve en `output`.

- **Modelo.** `agent.model` identifica un proveedor y un modelo del catálogo instalado. Para probar el flujo localmente, usa `{"provider":"sim","modelId":"echo"}`. Este modelo devuelve el texto de entrada. Los proveedores reales se conectan en Configuración, en Ciruela, o con las variables de entorno de pi-ai. Si la cuenta conectada no puede usar el modelo, la ejecución falla en su primer paso y `error` lo dice. Ver [Proveedores de modelos](api.md#proveedores-de-modelos).
- **Herramientas.** `agent.tools` selecciona herramientas instaladas en el servicio. Siempre está `anotar`, que registra un avance en la conversación. Las demás las habilita quien instala: ver [Herramientas de los agentes](herramientas.md). Usa `[]` para no ofrecer ninguna.
- **Habilidades.** Cada elemento de `agent.skills` tiene la forma `{"instructions":"…"}`. Pi recibe estas instrucciones después de `agent.instructions`, en el orden indicado.

## Espera, política, capacidad y recuperación

- `wake(id, expectedStep?)` vuelve a encolar una ejecución en espera, al final de la cola. Pi Durable indica el turno esperado para que una señal duplicada o tardía solo despierte la espera original.
- `hold(id, pause)` pausa o reanuda una ejecución a mano. Pausada, termina su paso en curso, cede el cupo y no vuelve a competir hasta que se reanude. Devuelve `false` si la ejecución ya terminó.
- `setPolicy(policy)` valida y reemplaza la política. Acepta el mismo objeto que `POST /api/policy` y lanza `RangeError` si no es válido. Rige desde la siguiente concesión. `getPolicy()` devuelve una copia de la política vigente.
- [src/policy.ts](https://github.com/fjararibet/redesigned-waffle/blob/main/src/policy.ts) exporta el tipo `SchedulingPolicy`, las recetas (`recipes`), la política por defecto (`defaultPolicy`) y el validador `parsePolicy`.
- `setLimit(n)` guarda el techo de cupos. Cero pausa las admisiones. Los turnos activos conservan su cupo hasta el siguiente punto seguro. Si sobran, conservan su cupo las ejecuciones más urgentes.
- `setResourceTargets({ maxSlots?, targetCpuPercent?, minAvailableMemoryMiB?, minSlots? })` reemplaza los objetivos de CPU y memoria de la máquina.
- `snapshot()` devuelve el mismo objeto que [`GET /api/state`](api.md#estado-global): `policy`, `limit`, `occupied`, `available`, `queue`, `resources`, `events` y `runs`. `queue` es una lista de `{ id, priority }` ordenada según la política. Cada elemento de `runs` incluye `kind`: `"batch"` o `"application"`. `resources.limitedBy` indica el recurso que recorta los cupos, o `null`.
- Cada evento contiene `seq`, `id`, `type`, `step` y `time` (milisegundos Unix). Por ejemplo, `yield` registra una cesión y `resume` la readmisión de la ejecución.
- `close()` cierra SQLite y solicita la cancelación de la actividad local. Al reabrir la base, el scheduler consulta a Pi Durable para reconciliar los turnos pendientes antes de admitir trabajo nuevo.

Cuando cambie el esquema, inicia el servicio con un directorio de datos nuevo, por ejemplo `DATA_DIR=./data-nueva npm start`. El servicio crea las dos bases SQLite. Para retomar esas ejecuciones tras un reinicio, usa el mismo directorio.
