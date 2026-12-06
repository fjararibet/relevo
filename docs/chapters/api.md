# Referencia HTTP

Los ejemplos usan el servicio local en `http://127.0.0.1:3000`. Cada POST recibe un objeto JSON con `Content-Type: application/json`. Las respuestas de la API son JSON.

## Crear una ejecución

`POST /api/runs` guarda la solicitud antes de devolver su identificador. Admite un cuerpo de hasta 1 MiB. Los demás POST admiten hasta 64 KiB.

| Campo | Tipo | Contrato |
| --- | --- | --- |
| `input` | JSON | Obligatorio. Una cadena se envía como texto y debe contener algún carácter distinto de espacios. Los demás valores se serializan como JSON. |
| `agent` | objeto JSON | Obligatorio. Incluye `model` con `provider` y `modelId`, `instructions` como texto, `tools` como lista de nombres de las [herramientas disponibles](herramientas.md) y `skills` como lista de objetos con `instructions`. Las dos listas pueden quedar vacías. |
| `priority` | entero | De 0 a 100. Por defecto 50. El menor número es el más urgente. La [política](politicas-de-scheduling.md) decide cómo se usa. |
| `deadlineAt` | cadena | Opcional. Fecha y hora con segundos y zona horaria. Incluye el tiempo en cola. |

```sh
curl -i http://127.0.0.1:3000/api/runs \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: revision-8472' \
  -d '{"input":"Revisa el ticket 8472","agent":{"model":{"provider":"sim","modelId":"echo"},"instructions":"Cita la evidencia","tools":[],"skills":[]},"priority":25}'
```

La respuesta es `201 Created`, con cuerpo `{"id":"…"}` y cabecera `Location: /api/runs/<id>`. Si se repite la misma solicitud con la misma clave, se devuelve el ID original, incluso después de reiniciar. Reutilizarla con otra solicitud devuelve 409. El servicio concede el turno y comienza la ejecución en Pi Durable cuando hay un cupo.

## Consultar y despertar

| Método y ruta | Respuesta o acción |
| --- | --- |
| `GET /api/runs/:id` | Devuelve `id`, `status` y `priority` de una ejecución de aplicación. `finished` incluye `output` JSON y `failed` incluye `error`. Con un modelo real incluye `usage`, su [consumo](#consumo) acumulado. Si el ID no identifica una ejecución de aplicación, devuelve 404. |
| `GET /api/runs/:id/events` | [Avisa](#avisos-en-vez-de-consultas) cada cambio de esa ejecución, hasta que termina. |
| `GET /api/state` | [Estado global](#estado-global) del scheduler. |
| `GET /api/stream` | [Avisa](#avisos-en-vez-de-consultas) cada cambio del estado global. |
| `GET /api/tools` | [Herramientas disponibles](herramientas.md#elegirlas-en-cada-ejecución) para los agentes y estado de los servidores MCP. |
| `POST /api/wake` | Recibe `{"id":"…"}`. Devuelve `{"ok":true}` si consume o entrega la señal. Si la ejecución no puede despertarse, devuelve 409. |
| `POST /api/runs/:id/pause` | Pausa manual, con cuerpo `{}`. La ejecución termina su paso en curso, cede el cupo en el punto seguro y no vuelve a competir. Devuelve 409 si ya terminó. |
| `POST /api/runs/:id/resume` | Retira la pausa manual, con cuerpo `{}`. La ejecución vuelve al final de la cola. |
| `POST /api/runs/:id/cancel` | [Cancela](#cancelar-y-cambiar-la-prioridad) la ejecución, con cuerpo `{}`. |
| `POST /api/runs/:id/priority` | [Cambia la prioridad](#cancelar-y-cambiar-la-prioridad) de una ejecución no terminada: `{"priority":10}`. |
| `GET /api/runs/:id/chat` | Conversación de Pi Durable: `items` con mensajes, llamadas a herramientas y resultados, `pending` con las indicaciones en cola, `phase`, `model` y `writable`. Si la ejecución falló, `detail` trae el motivo. Si el proveedor pidió esperar, `limit` trae `until` en milisegundos Unix y `detail`. En los demás casos ambos son `null`. Devuelve 404 si la ejecución aún no tiene conversación. |
| `POST /api/runs/:id/chat` | Envía una indicación al agente: `{"text":"…","key":"…"}`. `key` identifica el envío, de 8 a 80 letras, dígitos o guiones, para poder repetirlo sin duplicar. Devuelve `202`, o 409 si la ejecución no admite indicaciones. |

Los estados son `queued`, `running`, `waiting`, `cancelling`, `finished`, `cancelled` y `failed`. Una ejecución en espera no ocupa cupo. Al despertar vuelve al final de la cola. Al vencer un plazo o al cancelar durante un paso activo, se retiene el cupo hasta que cese la actividad.

## Avisos en vez de consultas

El servidor avisa cuando algo cambia, por [Server-Sent Events](https://developer.mozilla.org/es/docs/Web/API/Server-sent_events). No hace falta consultar con temporizador. Cada aviso trae el registro completo, así que perder uno no deja al cliente con datos a medias.

| Ruta | Evento | Contenido |
| --- | --- | --- |
| `GET /api/runs/:id/events` | `run` | Lo mismo que `GET /api/runs/:id`. Llega al conectar y con cada cambio: estado, prioridad o consumo. El servidor cierra la conexión cuando la ejecución termina. Devuelve 404 si el ID no identifica una ejecución de aplicación. |
| `GET /api/stream` | `state` | Lo mismo que `GET /api/state`. Llega al conectar y con cada cambio. Los cambios seguidos se juntan: sale como mucho un aviso cada 250 ms. |
| `GET /api/stream` | `host` | `{"host":{…},"resources":{…}}`, cada 2 segundos: las lecturas de la máquina, que cambian aunque ninguna ejecución cambie. Reemplazan a los campos del mismo nombre del último `state`. |
| `GET /api/credentials/login/events` | `login` | Lo mismo que `GET /api/credentials/login`, con cada avance de la conexión con un proveedor. El servidor cierra cuando la conexión termina. |

Para esperar el resultado de una ejecución desde una aplicación:

```sh
curl -sN http://127.0.0.1:3000/api/runs/<id>/events
```

```text
event: run
data: {"id":"7a21…","priority":25,"status":"queued"}

event: run
data: {"id":"7a21…","priority":25,"usage":{"input":200,"output":40,"cacheRead":0,"cacheWrite":0,"cost":0.0027},"status":"running"}

event: run
data: {"id":"7a21…","priority":25,"usage":{…},"status":"finished","output":"Hola"}
```

En un navegador, `new EventSource('/api/stream')` y un `addEventListener('state', …)` bastan: el navegador reconecta solo. Cuando el servidor cierra una conexión porque el registro terminó, cierra también el `EventSource` para que no reconecte. Las páginas del propio servicio usan [`public/estado.js`](https://github.com/fjararibet/redesigned-waffle/blob/main/public/estado.js).

Un navegador mantiene pocas conexiones abiertas con un mismo servidor: seis con HTTP/1.1, entre todas las pestañas. Por eso las páginas del servicio cierran su conexión de avisos cuando la pestaña queda oculta y la reabren al volver. Una página propia debería hacer lo mismo.

Estas rutas pasan por el mismo [control de acceso](#acceso) que el resto. Si alguna ejecución de la que esperas avisos puede haber terminado antes de conectar, no pasa nada: el primer aviso trae el registro vigente.

### Consumo

`usage` acumula lo que la ejecución ha gastado en el modelo, incluidos los intentos fallidos. Se actualiza en cada punto seguro.

| Campo | Contenido |
| --- | --- |
| `input`, `output` | Tokens de entrada y de salida. |
| `cacheRead`, `cacheWrite` | Tokens leídos de la caché del proveedor y escritos en ella. |
| `cost` | Dólares. Es el costo que informa el proveedor o, si no lo informa, el precio de lista del modelo usado. Con una suscripción es una equivalencia, no un cobro. |

Los agentes simulados no tienen consumo: el campo no aparece en `GET /api/runs/:id` y vale `null` en el estado global.

## Cancelar y cambiar la prioridad

Las dos rutas valen para los lotes de prueba y para las ejecuciones de aplicación. Un ID desconocido devuelve 404 y una ejecución que ya terminó (`finished` o `failed`) devuelve 409. Un campo desconocido devuelve 400.

### Cancelar

`POST /api/runs/:id/cancel` recibe `{}` y responde con el estado en que queda la ejecución:

```json
{ "ok": true, "status": "cancelled" }
```

| Estado al cancelar | Qué ocurre | `status` |
| --- | --- | --- |
| En cola, en espera durable o en pausa manual | Termina de inmediato. Pi Durable aborta la conversación, si ya existía. | `cancelled` |
| En curso (`running`) | Se pide cortar el paso activo. Conserva el cupo hasta que cese la actividad y entonces pasa a `cancelled`. Es el mismo camino que al vencer un plazo. | `cancelling` |
| Ya se estaba cancelando o ya se canceló | No cambia nada. Repetir la solicitud no falla. | `cancelling` o `cancelled` |

El historial distingue quién canceló. Los eventos `cancel_requested` y `cancelled` traen `detail.reason`: `"manual"` si lo pidió una persona o el cliente de una sesión externa, `"deadline"` si venció el plazo y `"lease"` si una [sesión externa](#sesiones-externas) dejó de dar señales. El mismo valor queda en `runs[].cancelReason`.

```sh
curl -s -X POST http://127.0.0.1:3000/api/runs/$ID/cancel \
  -H 'Content-Type: application/json' -d '{}'
```

### Cambiar la prioridad

`POST /api/runs/:id/priority` recibe `{"priority": n}`, con `n` entero de 0 a 100, y responde con la prioridad anterior y la nueva:

```json
{ "ok": true, "previous": 70, "priority": 10 }
```

- Una ejecución en cola compite desde ese momento con la prioridad nueva. Conserva su orden de llegada y el tiempo que lleva esperando.
- Una ejecución en curso termina su paso. En su siguiente punto seguro, la [preempción](politicas-de-scheduling.md#3-preempción) se evalúa con la prioridad nueva.
- Una ejecución recién promovida desplaza a otra igual que si hubiera llegado con esa prioridad: en el siguiente punto seguro de la que tiene el cupo.
- Una ejecución en espera usa la prioridad nueva al despertar.

Si la prioridad cambia, queda el evento `priority_changed` con `detail`: `{"from":70,"to":10}`. Enviar la prioridad que ya tenía no deja evento. `GET /api/runs/:id` devuelve la prioridad vigente. La solicitud original conserva la suya, así que repetirla con la misma `Idempotency-Key` sigue devolviendo el mismo ID.

## Sesiones externas

Una aplicación puede usar el scheduler para coordinar sus propios turnos. Cada sesión comparte la cola, los cupos, la política y la pausa manual con Pi Durable. Las llamadas usan el mismo acceso HTTP del servidor. Si hay una clave configurada, envía `Authorization: Bearer <clave>`.

| Operación | Cuerpo o parámetros | Resultado |
| --- | --- | --- |
| `POST /api/sessions` | `client` obligatorio (1–40 letras minúsculas, dígitos, punto, guion o guion bajo). Opcionales: `label` hasta 120 caracteres, `priority` 0–100 (50 por defecto), `deadlineAt` con zona horaria y `turn` booleano. | 201 y cabecera Location. Con `turn: true` pide el primer turno. La misma Idempotency-Key con el mismo registro normalizado recupera la sesión. Con otros datos devuelve 409. |
| `GET /api/sessions/:id?wait=30000` | Espera opcional de 0–30000 ms. | Devuelve la vista. Si está en cola, espera un cambio o el timeout. Mantiene el latido mientras la conexión espera. |
| `POST /api/sessions/:id/turn` | `{"turn":1}` | Solicita el turno indicado. Repetirlo recupera el estado. |
| `POST /api/sessions/:id/heartbeat` | `{"turn":1}` | Renueva una sesión vigente. Un número desactualizado devuelve 409 con la vista. |
| `POST /api/sessions/:id/release` | `{"turn":1,"next":"idle"}` | Devuelve el permiso. `idle` deja la sesión en espera, `continue` compite por el siguiente turno, `done` termina y `failed` registra un fallo con `error` opcional de hasta 2000 caracteres. Repetir la última devolución confirmada devuelve la vista actual. |
| `POST /api/sessions/:id/cancel` | `{"turn":1}` para retirar esa solicitud en cola, o `{}` para cerrar una sesión en cola o inactiva. | Una retirada invalida el número de turno y deja la sesión en espera. Si la concesión ganó la carrera, devuelve 409 con la vista: el cliente devuelve el permiso con `release`. Cerrar una sesión ya terminada es idempotente. |

La vista incluye `id`, `client`, `label`, `priority`, `status`, `manualHold`, `turn`, `position`, `leaseExpiresAt` y `heartbeatMs`. La posición empieza en cero y vale null fuera de la cola elegible. El vencimiento se expresa en milisegundos Unix. En una sesión terminada vale null. Un ID desconocido o de otro tipo devuelve 404.

Trabaja solo tras recibir `running` para el turno solicitado. Mientras trabajas, envía un latido cada 10 segundos. Si el servidor devuelve `cancelling`, termina el trabajo y devuelve el cupo. A los 30 segundos sin latido caduca el permiso o la solicitud en cola y se invalida ese turno. Diez minutos de inactividad cierran la sesión. Al reiniciar, el servidor conserva las concesiones activas y da 30 segundos para reconectar. Si se pierde la conexión, el permiso no garantiza exclusión pasada su fecha de vencimiento: el proceso externo debe dejar de trabajar y resincronizarse antes de continuar.

Ejemplo para un turno corto en un servidor local sin autenticación:

```sh
base=http://127.0.0.1:3000/api/sessions
session=$(curl -fsS "$base" -H 'Content-Type: application/json' -d '{"client":"script","turn":true}')
id=$(echo "$session" | jq -r .id)
while [ "$(echo "$session" | jq -r .status)" = queued ]; do
  session=$(curl -fsS "$base/$id?wait=30000") || exit 1
done
if [ "$(echo "$session" | jq -r '.status == "running" and .turn == 1')" = true ]; then
  echo "Ejecutando el primer turno"
  curl -fsS "$base/$id/release" -H 'Content-Type: application/json' -d '{"turn":1,"next":"done"}'
fi
```

### Cliente npm para sesiones externas

Con Node.js 20 o posterior, instala `relevo-ai` con `npm install relevo-ai`.
El cliente usa `RELEVO_URL` (por defecto `http://127.0.0.1:3000`) y envía
`RELEVO_TOKEN` como credencial Bearer cuando está configurada.

```sh
npx relevo-ai run --client script --label "Procesar lote" -- node lote.js
```

Desde JavaScript, abre una sesión con `await openSession({client: 'script'})`.
Llama a `await withTurn(session, fn)` por cada unidad de trabajo. El ayudante
espera en la cola y mantiene el latido hasta que termina `fn(signal)`.
El trabajo debe atender la señal para detenerse si pierde el permiso.
Cierra la sesión con `await cancel(session)` en un bloque `finally`.

Para controlar el protocolo directamente, `waitTurn(session)` solicita el turno
y espera con GET largo. Mientras se ejecuta el trabajo, llama a
`heartbeat(session)` cada `heartbeatMs` y comprueba que el permiso sigue vigente.
`release(session, next)` devuelve el cupo y actualiza `session.view`.

## Estado global

`GET /api/state` devuelve un snapshot con estos campos:

| Campo | Contenido |
| --- | --- |
| `policy` | Política vigente, con el mismo formato que `GET /api/policy`. |
| `limit` | Techo de cupos configurado. |
| `occupied` | Ejecuciones activas: `running` o `cancelling`. Puede superar el límite mientras terminan los pasos en curso. |
| `available` | Cupos libres bajo el límite efectivo. Incluye los reservados. No descuenta el drenado. |
| `draining` | `true` mientras rige el [drenado](#drenar-antes-de-reiniciar). |
| `safeToRestart` | `true` si drena y ningún cupo está ocupado: reiniciar no corta ningún paso. |
| `unconfirmed` | Ejecuciones que conservan su cupo porque Pi Durable aún no confirma su paso. Cada elemento tiene `id`, `attempts` y `retryAt`, la hora del próximo reintento en milisegundos Unix. Ver [Recuperación](scheduler.md#recuperación). |
| `queue` | Lista de `{ "id", "priority" }` con las ejecuciones en cola, ordenadas según la política. |
| `resources` | Objetivos de la máquina, `maxSlots`, `effectiveLimit`, `cpuPercent`, `availableMemoryMiB` y `limitedBy`. Ver [objetivos de CPU y memoria](politicas-de-scheduling.md#estado). |
| `cost` | Dólares gastados en modelos por todas las ejecuciones que el historial conserva, también las que `runs` no trae. Ver [Consumo](#consumo). |
| `events` | Los 500 eventos más recientes, ordenados por `seq`. Cada evento tiene `seq`, `id`, `type`, `step`, `time` en milisegundos Unix y `detail`. |
| `runs` | Todas las ejecuciones no terminadas y las 200 terminadas más recientes, ordenadas por `seq`. Cada una tiene `seq`, `id`, `status`, `priority`, `step`, `kind`, `model`, `title`, `manualHold`, `cancelReason`, `endedAt` y `usage`, su [consumo](#consumo) o `null`. |
| `history` | Lo que quedó fuera: `runs.omitted` y `events.omitted` cuentan las ejecuciones terminadas y los eventos que no vienen en esta respuesta. `runs.before` y `events.before` son los cursores para pedirlos al [historial](#historial). Valen `null` si no quedó nada fuera. |
| `host` | Lecturas de la máquina, aunque no haya objetivos: `cpuPercent`, `availableMemoryMiB`, `totalMemoryMiB`, `memorySource`, el consumo del propio proceso (`processCpuPercent`, `processRssMiB`) y el resto por diferencia (`otherCpuPercent`, `otherMemoryMiB`). |

- `queue` es una sola lista para todas las prioridades. Se ordena por prioridad, contando el envejecimiento, por los criterios de `order` y por llegada. `priority` muestra siempre el número propio de la ejecución. La lista no anticipa los turnos del reparto ponderado ni el efecto de las reservas.
- `runs[].kind` es `"application"` para las ejecuciones de `POST /api/runs`, `"batch"` para los lotes de prueba y `"external"` para las sesiones de lanzadores. En estas últimas, `model` identifica al cliente y `title` contiene su etiqueta.
- `runs[].step` es el paso en curso si la ejecución está activa. En los demás estados es el último paso guardado.
- `runs[].model` es `proveedor/modelo` en las ejecuciones de aplicación y en los lotes con un modelo real. En los lotes simulados es `null`.
- `runs[].title` es un texto corto para mostrar: el `title` o `name` de la entrada, la entrada si es texto, o la instrucción del agente. Puede ser `null`.
- `runs[].manualHold` es 1 mientras rige una pausa manual. Una ejecución pausada no aparece en `queue`.
- `runs[].seq` es el número de creación de la ejecución. Crece con cada una y no se reutiliza.
- `runs[].endedAt` es la hora en que terminó, en milisegundos Unix, o `null` si no ha terminado.
- `runs[].cancelReason` es `"manual"`, `"deadline"` o `"lease"` desde que se pide cancelar. En los demás casos es `null`.
- `events[].detail` es `null` salvo en estos eventos:

| Evento | `detail` |
| --- | --- |
| `cancel_requested`, `cancelled` | `{"reason":"manual"}`, `{"reason":"deadline"}` o `{"reason":"lease"}`. |
| `priority_changed` | `{"from":70,"to":10}`. |
| `yield` | `{"reason":"drain"}` si cedió por el drenado. Sin `detail` en las demás cesiones. |
| `runtime_error`, `recovery_error` | `{"attempt":2,"retryInMs":2000,"error":"…"}`: el número de fallos seguidos, la espera hasta el próximo reintento y el mensaje. |

El tamaño de la respuesta no crece con el historial. Sí crece con las ejecuciones no terminadas, que vienen todas en `runs` y en `queue`.

Ejemplo con un cupo, un lote de prioridad 100 en curso y una ejecución de aplicación en cola. Se omiten `policy` y `events`:

```json
{
  "limit": 1,
  "occupied": 1,
  "available": 0,
  "draining": false,
  "safeToRestart": false,
  "unconfirmed": [],
  "queue": [{ "id": "8f0c…", "priority": 25 }],
  "resources": {
    "maxSlots": 1,
    "effectiveLimit": 1,
    "cpuPercent": null,
    "availableMemoryMiB": null,
    "limitedBy": null
  },
  "runs": [
    { "seq": 41, "id": "2b7e…", "status": "running", "priority": 100, "step": 1, "kind": "batch", "model": null,
      "title": null, "manualHold": 0, "cancelReason": null, "endedAt": null },
    { "seq": 42, "id": "8f0c…", "status": "queued", "priority": 25, "step": 0, "kind": "application", "model": "sim/echo",
      "title": "Revisa el ticket 8472", "manualHold": 0, "cancelReason": null, "endedAt": null }
  ],
  "history": {
    "runs": { "omitted": 2840, "before": 11587 },
    "events": { "omitted": 11620, "before": 11621 }
  }
}
```

## Historial

`GET /api/state` trae solo lo más reciente. El resto se pide por páginas, hacia atrás:

| Método y ruta | Respuesta |
| --- | --- |
| `GET /api/history/runs` | `{"runs":[…],"next":…}`: ejecuciones terminadas, de la más reciente a la más antigua, con los mismos campos que `runs` en el estado global. |
| `GET /api/history/events` | `{"events":[…],"next":…}`: los eventos inmediatamente anteriores al cursor, ordenados por `seq` como en el estado global. |

| Parámetro | Contrato |
| --- | --- |
| `limit` | Tamaño de la página, de 1 a 1000. Por defecto 100. |
| `before` | Cursor. Sin él, la página empieza por lo más reciente. Para continuar donde termina el estado global, usa `history.runs.before` o `history.events.before`. Para seguir hacia atrás, usa el `next` de la página anterior. |
| `run` | Solo en eventos: limita la página a los de esa ejecución. |

`next` es `null` cuando no queda nada más antiguo. Los cursores son estables: cada uno identifica un punto fijo del historial, así que la actividad nueva no repite ni salta elementos al paginar. Un cursor de ejecuciones no sirve para eventos ni al revés. Un parámetro desconocido, repetido o fuera de rango devuelve 400.

```sh
# Los 100 eventos anteriores a los que trae /api/state
curl -s "http://127.0.0.1:3000/api/history/events?before=11621"

# Todo el historial de una ejecución, hasta 1000 eventos
curl -s "http://127.0.0.1:3000/api/history/events?run=$ID&limit=1000"
```

```json
{
  "events": [
    { "seq": 11619, "id": "2b7e…", "type": "step_start", "step": 2, "time": 1796550000000, "detail": null },
    { "seq": 11620, "id": "2b7e…", "type": "finished", "step": 2, "time": 1796550000450, "detail": null }
  ],
  "next": 11519
}
```

### Retención

Las ejecuciones terminadas se borran, con sus eventos, 30 días después de terminar. `RETENTION_DAYS` cambia el plazo. Admite decimales y `0` desactiva el borrado.

```sh
RETENTION_DAYS=7 npm run server:dev
```

- Nunca se borra nada de una ejecución no terminada, por antigua que sea.
- Tras el borrado, `GET /api/runs/:id` devuelve 404 y su `Idempotency-Key` queda libre: repetir la solicitud crea una ejecución nueva.
- El borrado corre al iniciar y luego cada hora, o con más frecuencia si el plazo es corto.
- `queue.sqlite` deja de crecer, pero el archivo no se achica: SQLite reutiliza el espacio liberado.
- Se borra también su [carpeta de trabajo](herramientas.md#dónde-trabajan), con los archivos que el agente haya dejado.
- `GET /api/runs/:id/chat` devuelve 404. La conversación sigue guardada en `pi.sqlite`, que no deja de crecer: la versión 1.8.0 de Pi Durable no ofrece cómo eliminar una conversación.

## Configurar capacidad y política

| Método y ruta | Cuerpo o respuesta |
| --- | --- |
| `POST /api/limit` | `{"limit":8}`, entero de 0 a 64. Cero pausa las admisiones. |
| `POST /api/drain` | `{"on":true}` activa el [drenado](#drenar-antes-de-reiniciar) y `{"on":false}` lo quita. |
| `POST /api/resources` | Campos opcionales: `maxSlots` y `minSlots` de 0 a 64, `targetCpuPercent` entero de 1 a 100 y `minAvailableMemoryMiB` entero positivo. Omitir un objetivo lo desactiva. Omitir `maxSlots` conserva el techo. |
| `GET /api/policy` | Devuelve `{"policy":{…},"recipes":[…]}`: la política vigente y las recetas, cada una con `id`, `name`, `description` y `policy`. |
| `POST /api/policy` | Política nueva. Los campos omitidos toman su valor por defecto, así que `{}` restablece la política por defecto. |

Las rutas POST devuelven `200` con `{"ok":true}`. Un campo desconocido o fuera de rango devuelve 400 y no cambia nada. La configuración persiste en SQLite. Consulta los campos y ejemplos en [Políticas de scheduling](politicas-de-scheduling.md).

```sh
curl -s http://127.0.0.1:3000/api/policy

curl -s http://127.0.0.1:3000/api/policy \
  -H 'Content-Type: application/json' \
  -d '{"priority":"weighted","bands":[{"upTo":49,"turns":4},{"upTo":100,"turns":1}],"agingSeconds":60}'

curl -s http://127.0.0.1:3000/api/resources \
  -H 'Content-Type: application/json' \
  -d '{"maxSlots":8,"targetCpuPercent":70,"minSlots":1}'
```

## Drenar antes de reiniciar

`POST /api/drain` con `{"on":true}` detiene la entrega de pasos sin tocar el límite de cupos. Sirve para reiniciar o actualizar el servicio sin cortar a un agente a mitad de un paso.

- Las ejecuciones en curso terminan su paso, guardan el punto seguro y vuelven a la cola. Conservan su lugar: al quitar el drenado retoman antes que las de su misma prioridad que llegaron después. Su evento `yield` trae `detail.reason: "drain"`.
- Ninguna ejecución recibe un paso nuevo, tampoco las urgentes ni las que despiertan de una espera. Se pueden seguir enviando, cancelando y pausando ejecuciones, y cambiar su prioridad.
- El drenado se guarda en SQLite. Sigue activo después de reiniciar y solo se quita con `{"on":false}`.

La respuesta trae el estado tras el cambio:

```json
{ "ok": true, "draining": true, "occupied": 2, "safeToRestart": false }
```

`safeToRestart` pasa a `true` cuando el último paso en curso termina. Consulta `draining` y `safeToRestart` en `GET /api/state` antes de reiniciar:

```sh
curl -s http://127.0.0.1:3000/api/drain -H 'Content-Type: application/json' -d '{"on":true}'
curl -s http://127.0.0.1:3000/api/state    # esperar "safeToRestart": true
# reiniciar el servicio
curl -s http://127.0.0.1:3000/api/drain -H 'Content-Type: application/json' -d '{"on":false}'
```

Una ejecución en `unconfirmed` ocupa un cupo, así que `safeToRestart` sigue en `false` mientras Pi Durable no confirme su paso.

## Proveedores de modelos

Las credenciales de los proveedores se gestionan desde Configuración, en Ciruela. Estas son las rutas que usa esa página. Ninguna devuelve un secreto.

| Método y ruta | Cuerpo o respuesta |
| --- | --- |
| `GET /api/credentials` | `{"proveedores":[…],"login":…}`: el estado de cada proveedor y la conexión en curso, si hay una. |
| `POST /api/credentials/key` | `{"provider":"openai","key":"…"}`. Guarda una API key. Solo para proveedores con `conexion: "clave"`. |
| `POST /api/credentials/login` | `{"provider":"openai","type":"oauth"}` inicia sesión con la cuenta. `{"provider":"azure","type":"api_key"}` inicia una conexión por preguntas. Responde enseguida. Admite una conexión a la vez. |
| `GET /api/credentials/login/events` | [Avisa](#avisos-en-vez-de-consultas) cada avance de la conexión en curso. |
| `GET /api/credentials/login` | Avance de la conexión: `proveedor`, `tipo`, `estado` (`en_curso`, `listo` o `error`), `eventos`, `pregunta` y `error`. `null` si no hubo ninguna. |
| `POST /api/credentials/answer` | `{"value":"…"}`. Responde la `pregunta` pendiente. En una pregunta de opciones, `value` es el `id` de la opción. |
| `POST /api/credentials/cancel` | `{}`. Cancela la conexión en curso. |
| `POST /api/credentials/logout` | `{"provider":"openai"}`. Borra la credencial guardada. |
| `POST /api/credentials/forget` | `{"provider":"openai"}`. Vuelve a ofrecer los modelos que el proveedor había rechazado. |

Cada elemento de `proveedores` tiene estos campos:

| Campo | Contenido |
| --- | --- |
| `id`, `nombre` | Identificador de pi-ai y nombre para mostrar. |
| `credencial` | `api_key`, `oauth`, `env` si las credenciales vienen del servidor (por ejemplo, una variable de entorno) o `null`. |
| `origen` | Con `env`, de dónde salen: el nombre de la variable o del mecanismo. |
| `incompleta` | Hay una credencial guardada, pero le faltan datos o archivos en el servidor. |
| `conexion` | `clave` si basta una API key. `asistente` si la conexión pide varios datos por preguntas. |
| `suscripcion` | `permitida` si se ofrece iniciar sesión con la cuenta, `prohibida` si el proveedor no lo admite en herramientas de terceros y `no_aplica` si no tiene inicio de sesión. |
| `esSuscripcion` | La sesión usa una suscripción de pago. |
| `modelos` | Lista de `{ "id", "nombre" }` con los modelos que la cuenta puede usar. Vacía sin credencial. |
| `rechazados` | Identificadores de los modelos que el proveedor rechazó con esta credencial. No aparecen en `modelos`. |

Los eventos de una conexión tienen `type`: `auth_url` con `url`, `device_code` con `userCode` y `verificationUri`, e `info` o `progress` con `message`. Una `pregunta` tiene `tipo` (`text`, `secret`, `select` o `manual_code`), `mensaje` y, según el caso, `ejemplo` u `opciones`.

Cambiar la credencial de un proveedor borra su lista de `rechazados` y vuelve a consultar el catálogo de la cuenta.

## Acceso

Por defecto el servicio escucha en `127.0.0.1` y no pide clave. Tres variables de entorno lo cambian:

| Variable | Efecto |
| --- | --- |
| `HOST` | Interfaz en la que escucha. `0.0.0.0` lo abre a toda la red. |
| `ACCESS_TOKEN` | Clave compartida, de 16 caracteres o más. Toda solicitud debe traerla. |
| `PUBLIC_ORIGIN` | Orígenes públicos del panel cuando hay un proxy o un dominio delante, separados por comas. Por ejemplo, `https://agentes.ejemplo.cl`. |

Con `ACCESS_TOKEN`, una aplicación envía `Authorization: Bearer <clave>`. El navegador recibe una página que pide la clave y la envía a `POST /api/login` con `{"token":"…"}`. La respuesta deja una cookie de sesión de 30 días. Sin clave válida, la API devuelve 401.

```sh
curl -s http://127.0.0.1:3000/api/state -H "Authorization: Bearer $ACCESS_TOKEN"
```

Dos comprobaciones rigen siempre:

- Una solicitud `POST` con cabecera `Origin` debe venir del propio servicio, por http o https, o de un origen de `PUBLIC_ORIGIN`. Si no, devuelve 403.
- Al escuchar en `127.0.0.1`, la cabecera `Host` debe nombrar esta máquina o un origen de `PUBLIC_ORIGIN`. Si no, devuelve 403. Así una página externa no puede alcanzar un servicio local.

El servicio no termina TLS: el https lo pone el proxy. La clave es una sola para toda la instalación.

## Errores

El cuerpo tiene la forma `{"error":"mensaje"}`. Los códigos son 400 para datos inválidos, 401 si falta la clave de acceso, 403 para un origen de navegador o un `Host` rechazado, 404 para rutas o ejecuciones desconocidas, 409 para conflictos de idempotencia o de despertar y para acciones sobre una ejecución que ya terminó, 413 para tamaño excesivo, 415 para otro tipo de contenido y 500 para errores internos.
