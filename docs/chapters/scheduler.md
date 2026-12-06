# Scheduler SQLite

El módulo [src/scheduler.ts](https://github.com/fjararibet/redesigned-waffle/blob/main/src/scheduler.ts) exporta `Scheduler`. Cada archivo SQLite debe tener un solo scheduler abierto a la vez. Node.js 24.12 o posterior ejecuta el módulo directamente.

```ts
import { Scheduler } from './src/scheduler.ts'

const scheduler = new Scheduler('./scheduler.db', 1)
const [fondo] = scheduler.batch({ quantity: 1, priority: 'background', steps: 2, stepMs: 1000 })
scheduler.batch({ quantity: 1, priority: 'urgent', steps: 1, deadlineMs: 5000 })
// El historial mostrará los pasos fondo/1, urgente/1 y fondo/2.
```

Para configurar rotación, pesos, reserva y orden por vencimiento, ver [Políticas de scheduling](politicas-de-scheduling.md).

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
- La prioridad es un entero de 0 (más urgente) a 100 (menos urgente), con 50 por defecto. En cada punto seguro se autoriza la ejecución de aplicación elegible con el número más bajo. Esta regla también se aplica a las ejecuciones ya en cola, que conservan su número original. FIFO resuelve empates por defecto. Los lotes del simulador comparten el límite global y conservan sus políticas de reparto y reserva. Su candidato urgente compite como 0 y el de fondo como 100, con preferencia para el simulador en caso de empate entre ambos tipos de trabajo.
- `deadlineAt` es un instante opcional con zona horaria, por ejemplo `2026-12-07T18:00:00Z`. Incluye la espera en cola. Al vencer durante un paso, se solicita su cancelación y se mantiene el cupo hasta el acuse.
- `Idempotency-Key` es opcional. Repetir la solicitud con la misma clave devuelve el ID original, incluso tras reiniciar. Cambiar la solicitud con esa clave devuelve `409`.

### Runner de la aplicación

Para ejecutar los trabajos, inicia el servidor con `RUNNER_MODULE=./mi-runner.ts npm start`. El módulo exporta por defecto un objeto que implementa [RunRunner](https://github.com/fjararibet/redesigned-waffle/blob/main/src/runs.ts). Sin un runner, el servicio acepta trabajos y los mantiene en cola hasta que se inicie con uno o venza el plazo.

`run(grant)` recibe la definición original, la entrada, la prioridad, el plazo si existe, y `{ id, step, signal }`. El runner ejecuta hasta el próximo punto seguro y guarda su progreso antes de devolver uno de estos resultados:

| Resultado | Acción |
| --- | --- |
| `{ state: "ready" }` | Evaluar quién recibe el siguiente turno. |
| `{ state: "waiting" }` | Liberar el cupo hasta que la aplicación llame a `scheduler.wake(id, step)` o envíe `POST /api/wake` con `{"id":"…"}`. |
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

Para embeberlo en TypeScript, usa `new Scheduler(dbPath, cupos, undefined, runner)`, luego `scheduler.submit(request, idempotencyKey?)` y `scheduler.getRun(id)`.

## API para la página local

- `batch({ quantity, priority, steps, deadlineMs?, waitAfterStep?, stepMs?, agent? })` devuelve los ID en orden de entrada. Las prioridades son `urgent` y `background`. La cantidad y los pasos son enteros positivos. El plazo se cuenta en milisegundos desde la admisión del lote, incluye el tiempo en cola y se conserva como fecha absoluta al reiniciar.
- `agent: { provider, modelId, prompt }` ejecuta un agente real con un modelo de pi-ai (requiere runtime externo). En ese caso `steps` es el máximo de pasos: si el modelo responde antes, la ejecución termina. `snapshot().runs[].model` muestra `proveedor/modelo`.
- El simulador tarda `stepMs` por paso (por defecto, 1.000 ms). Con `waitAfterStep: 1`, guarda el primer paso y queda en espera durable. Ambos parámetros corresponden al simulador. Un adaptador externo controla la duración y comunica sus propias esperas.
- `wake(id, expectedStep?)` devuelve `true` al consumir una espera vigente. Una señal o un temporizador durable deben llamar a este método al despertar la ejecución. Con el número de paso, una señal duplicada o tardía solo puede despertar su espera original. La ejecución vuelve al final de su cola. Si esperaba después del último paso, termina al despertar.
- `setLimit(n)` guarda el nuevo límite. Cero pausa las admisiones. Al reducirlo, los pasos activos conservan sus cupos hasta llegar al punto seguro. Por eso `occupied` puede superar temporalmente el nuevo límite y `available` vale cero.
- `snapshot()` devuelve `limit`, `occupied`, `available`, `queue`, `events`, `runs`, `policy` y `resources`. La cola incluye `urgent`, `background` y, cuando hay solicitudes de aplicación en cola, `application`. Los estados son `queued`, `running`, `cancelling`, `waiting`, `finished`, `failed` y `cancelled`. En los estados activos, `step` identifica el paso autorizado, numerado desde 1. En los demás, indica el último paso confirmado, o cero antes del primero.
- Cada evento contiene `seq`, `id`, `type`, `step` y `time` (milisegundos Unix). La página puede consultar el snapshot y mostrar los eventos cuyo `seq` supere el último mostrado. `step_start` registra la autorización, `yield` la cesión y `resume` la readmisión para el siguiente paso. `wait`, `wake`, `limit` (límite de uso del proveedor), `cancel_requested` y los eventos terminales registran los demás cambios de actividad.
- `close()` cierra SQLite y aborta las señales locales. Deja las autorizaciones pendientes registradas para reconciliarlas al reabrir. `initialLimit` inicializa una base nueva. Las reaperturas recuperan su límite guardado.

## Callbacks del runtime

Para conectar Pi Durable, se pasa un tercer argumento al constructor que implementa `SchedulerRuntime`. Sus métodos reciben `{ id, priority, step, steps, deadline, agent, signal }`. La pareja `(id, step)` identifica la misma operación a través de reinicios. `deadline` es una fecha absoluta en milisegundos Unix o `null`.

| Callback | Obligación del adaptador |
| --- | --- |
| `runStep(context)` | Ejecutar solo el paso autorizado. Vincular `signal` a la cancelación de la operación real. Resolver la promesa cuando el runtime haya guardado el progreso y toda actividad del paso haya cesado o esté en espera durable. |
| `recoverStep(context)` | Consultar el estado durable de esa autorización. Si la operación sigue activa, observarla hasta que alcance un punto seguro y atender la cancelación, incluso si la señal llega ya abortada. Resolver con el resultado observado. |

Ambos callbacks devuelven `'completed'` para confirmar un paso, `'waiting'` para confirmar el paso y liberar el cupo hasta una señal, `'finished'` cuando el agente respondió antes de su último paso, `'limited'` ante un límite de uso del proveedor (el paso no cuenta, el cupo se libera y la ejecución espera un `wake(id, checkpoint)` para repetirlo), o `'failed'` para terminar con fallo después de que la actividad haya cesado. Al vencer un plazo, el scheduler solicita la cancelación mediante `AbortSignal`. Mantiene el cupo hasta recibir el acuse del adaptador. Si el paso cesó sin checkpoint, el adaptador devuelve `'failed'` y el scheduler registra `cancelled`.

Solo `recoverStep` puede devolver `'retry'`. Debe hacerlo únicamente cuando el intento anterior haya cesado y el runtime pueda demostrar que es seguro repetir la operación. El scheduler conserva el checkpoint anterior y vuelve a encolar el mismo paso. Las admisiones quedan suspendidas durante la reconciliación de todas las autorizaciones interrumpidas. Un error de transporte que impida conocer el resultado debe rechazar la promesa. El historial registra `runtime_error` o `recovery_error` y conserva el cupo. Al restablecer el acceso al runtime, cerrar y reabrir el scheduler permite volver a consultar el estado.

El adaptador debe conservar sus señales y temporizadores pendientes en almacenamiento durable. Si una señal llega antes de que el scheduler registre la espera, puede entregarla de nuevo con `wake(id, step)` después del checkpoint. Las bases creadas con un adaptador externo requieren un adaptador externo al reabrirse.
