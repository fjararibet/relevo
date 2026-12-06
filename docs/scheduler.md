# Scheduler SQLite

El módulo [src/scheduler.ts](../src/scheduler.ts) exporta `Scheduler`. Cada archivo SQLite debe tener un solo scheduler abierto a la vez. Node.js 24.10 ejecuta el módulo y sus pruebas directamente.

```ts
import { Scheduler } from './src/scheduler.ts'

const scheduler = new Scheduler('./scheduler.db', 1)
const [fondo] = scheduler.batch({ quantity: 1, priority: 'background', steps: 2, stepMs: 1000 })
scheduler.batch({ quantity: 1, priority: 'urgent', steps: 1, deadlineMs: 5000 })
// El historial mostrará los pasos fondo/1, urgente/1 y fondo/2.
```

## API para la página local

- `batch({ quantity, priority, steps, deadlineMs?, waitAfterStep?, stepMs?, agent? })` devuelve los ID en orden de entrada. Las prioridades son `urgent` y `background`. La cantidad y los pasos son enteros positivos. El plazo se cuenta en milisegundos desde la admisión del lote, incluye el tiempo en cola y se conserva como fecha absoluta al reiniciar.
- `agent: { provider, modelId, prompt }` ejecuta un agente real con un modelo de pi-ai (requiere runtime externo). En ese caso `steps` es el máximo de pasos: si el modelo responde antes, la ejecución termina. `snapshot().runs[].model` muestra `proveedor/modelo`.
- El simulador tarda `stepMs` por paso (por defecto, 1.000 ms). Con `waitAfterStep: 1`, guarda el primer paso y queda en espera durable. Ambos parámetros corresponden al simulador. Un adaptador externo controla la duración y comunica sus propias esperas.
- `wake(id, expectedStep?)` devuelve `true` al consumir una espera vigente. Una señal o un temporizador durable deben llamar a este método al despertar la ejecución. Con el número de paso, una señal duplicada o tardía solo puede despertar su espera original. La ejecución vuelve al final de su cola. Si esperaba después del último paso, termina al despertar.
- `setLimit(n)` guarda el nuevo límite. Cero pausa las admisiones. Al reducirlo, los pasos activos conservan sus cupos hasta llegar al punto seguro. Por eso `occupied` puede superar temporalmente el nuevo límite y `available` vale cero.
- `snapshot()` devuelve `limit`, `occupied`, `available`, `queue`, `events` y `runs`. Las dos listas de `queue` están en orden FIFO. Los estados son `queued`, `running`, `cancelling`, `waiting`, `finished`, `failed` y `cancelled`. En los estados activos, `step` identifica el paso autorizado, numerado desde 1. En los demás, indica el último paso confirmado, o cero antes del primero.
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

## Pruebas

Desde la raíz del repositorio se ejecutan con `node --test test/scheduler.test.ts`. Incluyen preempción, cambios de límite, plazos, recuperación después de matar el proceso y despertar una de 1.000 ejecuciones en espera durable.
