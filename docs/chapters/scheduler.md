# Scheduler SQLite

El módulo [src/scheduler.ts](https://github.com/fjararibet/redesigned-waffle/blob/main/src/scheduler.ts) exporta `Scheduler`. Cada archivo SQLite debe tener un solo scheduler abierto a la vez. Node.js 24.12 o posterior ejecuta el módulo directamente.

Para configurar la política y los objetivos de CPU y memoria, ver [Políticas de scheduling](politicas-de-scheduling.md).

## Envío de una ejecución

`POST /api/runs` acepta `application/json`. La aplicación envía `input` y su definición completa de `agent` en cada solicitud. El scheduler conserva ambos como JSON. La aplicación valida su contenido, resuelve modelos, herramientas y habilidades, y administra las credenciales.

```json
{
  "input": "Revisa el ticket 8472.",
  "agent": {
    "model": { "provider": "internal", "modelId": "support" },
    "instructions": "Cita la evidencia del ticket.",
    "tools": ["tickets.read"],
    "skills": []
  },
  "priority": 75
}
```

- La respuesta `201` contiene `{"id":"…"}` y una cabecera `Location` con la URL de consulta. `GET /api/runs/:id` devuelve el estado y la prioridad. Al finalizar incluye `output` o, en caso de fallo, `error`.
- La prioridad es un entero de 0 (más urgente) a 100 (menos urgente), con 50 por defecto. Es lo único que el scheduler conoce de la urgencia de una ejecución. La [política](politicas-de-scheduling.md) decide cómo se usa. Con la política por defecto, en cada punto seguro recibe el cupo la ejecución elegible con el número más bajo y los empates se resuelven por orden de llegada. Las ejecuciones de aplicación y los lotes de prueba compiten bajo las mismas reglas.
- `deadlineAt` es un instante opcional con zona horaria, por ejemplo `2026-12-07T18:00:00Z`. Incluye la espera en cola. Al vencer durante un paso, se solicita su cancelación y se mantiene el cupo hasta el acuse.
- `Idempotency-Key` es opcional. Repetir la solicitud con la misma clave devuelve el ID original, incluso tras reiniciar. Cambiar la solicitud con esa clave devuelve `409`.

### Runner de la aplicación

Para ejecutar los trabajos, inicia el servidor con `RUNNER_MODULE=./mi-runner.ts npm start`. El módulo exporta por defecto un objeto que implementa [RunRunner](https://github.com/fjararibet/redesigned-waffle/blob/main/src/runs.ts). Sin un runner, el servicio acepta trabajos y los mantiene en cola hasta que se inicie con uno o venza el plazo.

`run(grant)` recibe la definición original, la entrada, la prioridad, el plazo si existe, y `{ id, step, signal }`. El scheduler asigna `step` como número de turno para identificarlo al recuperar la ejecución. El runner ejecuta hasta el próximo punto seguro y guarda su progreso antes de devolver uno de estos resultados:

| Resultado | Acción |
| --- | --- |
| `{ state: "ready" }` | Evaluar quién recibe el siguiente turno, según la política. |
| `{ state: "waiting" }` | Liberar el cupo hasta que la aplicación llame a `scheduler.wake(id, step)` o envíe `POST /api/wake` con `{"id":"…"}`. Al despertar, la ejecución vuelve al final de la cola. |
| `{ state: "completed", output }` | Guardar el resultado JSON y finalizar. |
| `{ state: "failed", error }` | Guardar el mensaje de error y finalizar. |

`recover(grant)` recibe el mismo ID y número de turno tras una interrupción. Debe consultar el estado durable y devolver el resultado o indicar `"retry"` si es seguro repetir el turno. Un error de transporte deja pendiente la autorización hasta la reconciliación. Si la aplicación estaciona actividad externa, puede implementar `cancelParked(id)` para cerrarla al vencer el plazo.

Este runner mínimo devuelve la entrada como resultado. Como su única operación es una lectura de la solicitud, es seguro repetirla al recuperar el proceso. Guarda el ejemplo en `mi-runner.ts` en la raíz del repositorio.

```ts
import type { RunRunner } from './src/runs.ts'

export default {
  async run({ input }) {
    return { state: 'completed', output: input }
  },
  async recover() {
    return 'retry'
  },
} satisfies RunRunner
```

Con `RUNNER_MODULE=./mi-runner.ts npm start`, el ejemplo de [creación de una ejecución](api.md) devuelve un ID. Consulta la ruta indicada en `Location` para leer el resultado.

## API embebida

Para embeberlo en TypeScript, usa `new Scheduler(dbPath, cupos, undefined, runner)`. El segundo argumento inicializa el techo de cupos de una base nueva. Las reaperturas recuperan el techo y la política guardados.

```ts
import { Scheduler } from './src/scheduler.ts'
import { recipes } from './src/policy.ts'

const scheduler = new Scheduler('queue.sqlite', 2)

// Los campos omitidos toman su valor por defecto.
scheduler.setPolicy({ resume: 'tail', quantum: 2 })
console.log(scheduler.getPolicy())

// También se puede partir de una receta.
scheduler.setPolicy(recipes.find(recipe => recipe.id === 'round-robin')!.policy)

const ids = scheduler.batch({ quantity: 3, priority: 100, steps: 2, stepMs: 200 })
const { queue, runs } = scheduler.snapshot()
console.log(ids, queue, runs)

scheduler.close()
```

### Ejecuciones

- `submit(request, idempotencyKey?)` encola una ejecución de aplicación y devuelve su ID. `getRun(id)` devuelve su estado, prioridad y resultado.
- `batch({ quantity, priority, steps, stepMs?, deadlineMs?, waitAfterStep?, waitMs? })` encola ejecuciones de prueba y devuelve sus ID en orden de entrada. `priority` es un entero de 0 a 100. Las etiquetas `"urgent"` y `"background"` solo existen en `POST /api/batches`. Sin runtime externo, cada paso tarda `stepMs` (por defecto, 1.000 ms).
- `wake(id, expectedStep?)` vuelve a encolar una ejecución en espera, al final de la cola. Devuelve `true` si la despertó. El runner puede indicar el turno esperado para que una señal duplicada o tardía solo despierte la espera original.

### Política y capacidad

- `setPolicy(policy)` valida y reemplaza la política. Acepta el mismo objeto que `POST /api/policy` y lanza `RangeError` si no es válido. Rige desde la siguiente concesión.
- `getPolicy()` devuelve una copia de la política vigente.
- [src/policy.ts](https://github.com/fjararibet/redesigned-waffle/blob/main/src/policy.ts) exporta el tipo `SchedulingPolicy`, las recetas (`recipes`), la política por defecto (`defaultPolicy`) y el validador `parsePolicy`.
- `setLimit(n)` guarda el techo de cupos. Cero pausa las admisiones. Los turnos activos conservan su cupo hasta el siguiente punto seguro. Si sobran, conservan su cupo las ejecuciones más urgentes.
- `setResourceTargets({ maxSlots?, targetCpuPercent?, minAvailableMemoryMiB?, minSlots? })` reemplaza los objetivos de CPU y memoria de la máquina.

### Estado, historial y cierre

- `snapshot()` devuelve el mismo objeto que [`GET /api/state`](api.md#estado-global): `policy`, `limit`, `occupied`, `available`, `queue`, `resources`, `events` y `runs`. `queue` es una lista de `{ id, priority }` ordenada según la política. Cada elemento de `runs` incluye `kind`: `"batch"` o `"application"`. `resources.limitedBy` indica el recurso que recorta los cupos, o `null`.
- Cada evento contiene `seq`, `id`, `type`, `step` y `time` (milisegundos Unix). Por ejemplo, `yield` registra una cesión y `resume` la readmisión de la ejecución.
- `close()` cierra SQLite y solicita la cancelación de la actividad local. Al reabrir la base, el scheduler llama a `recover` para reconciliar los turnos pendientes antes de admitir trabajo nuevo.
