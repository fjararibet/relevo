# Referencia HTTP

Los ejemplos usan el servicio local en `http://127.0.0.1:3000`. Cada POST recibe un objeto JSON con `Content-Type: application/json`. Las respuestas de la API son JSON.

## Crear una ejecución

`POST /api/runs` guarda la solicitud antes de devolver su identificador. Admite un cuerpo de hasta 1 MiB. Los demás POST admiten hasta 64 KiB.

| Campo | Tipo | Contrato |
| --- | --- | --- |
| `input` | JSON | Obligatorio. Una cadena se envía como texto y debe contener algún carácter distinto de espacios. Los demás valores se serializan como JSON. |
| `agent` | objeto JSON | Obligatorio. Incluye `model` con `provider` y `modelId`, `instructions` como texto, `tools` como lista de nombres y `skills` como lista de objetos con `instructions`. Las dos listas pueden quedar vacías. |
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
| `GET /api/runs/:id` | Devuelve `id`, `status` y `priority` de una ejecución de aplicación. `finished` incluye `output` JSON y `failed` incluye `error`. Si el ID no identifica una ejecución de aplicación, devuelve 404. |
| `GET /api/state` | [Estado global](#estado-global) del scheduler. |
| `POST /api/wake` | Recibe `{"id":"…"}`. Devuelve `{"ok":true}` si consume o entrega la señal. Si la ejecución no puede despertarse, devuelve 409. |
| `POST /api/runs/:id/pause` | Pausa manual, con cuerpo `{}`. La ejecución termina su paso en curso, cede el cupo en el punto seguro y no vuelve a competir. Devuelve 409 si ya terminó. |
| `POST /api/runs/:id/resume` | Retira la pausa manual, con cuerpo `{}`. La ejecución vuelve al final de la cola. |
| `GET /api/runs/:id/chat` | Conversación de Pi Durable: `items` con mensajes, llamadas a herramientas y resultados, `pending` con las indicaciones en cola, `phase`, `model` y `writable`. Si la ejecución falló, `detail` trae el motivo. Si el proveedor pidió esperar, `limit` trae `until` en milisegundos Unix y `detail`. En los demás casos ambos son `null`. Devuelve 404 si la ejecución aún no tiene conversación. |
| `POST /api/runs/:id/chat` | Envía una indicación al agente: `{"text":"…","key":"…"}`. `key` identifica el envío, de 8 a 80 letras, dígitos o guiones, para poder repetirlo sin duplicar. Devuelve `202`, o 409 si la ejecución no admite indicaciones. |

Los estados son `queued`, `running`, `waiting`, `cancelling`, `finished`, `cancelled` y `failed`. Una ejecución en espera no ocupa cupo. Al despertar vuelve al final de la cola. Al vencer un plazo durante un paso activo, se retiene el cupo hasta que cese la actividad.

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

## Estado global

`GET /api/state` devuelve un snapshot con estos campos:

| Campo | Contenido |
| --- | --- |
| `policy` | Política vigente, con el mismo formato que `GET /api/policy`. |
| `limit` | Techo de cupos configurado. |
| `occupied` | Ejecuciones activas: `running` o `cancelling`. Puede superar el límite mientras terminan los pasos en curso. |
| `available` | Cupos libres bajo el límite efectivo. Incluye los reservados. |
| `queue` | Lista de `{ "id", "priority" }` con las ejecuciones en cola, ordenadas según la política. |
| `resources` | Objetivos de la máquina, `maxSlots`, `effectiveLimit`, `cpuPercent`, `availableMemoryMiB` y `limitedBy`. Ver [objetivos de CPU y memoria](politicas-de-scheduling.md#estado). |
| `events` | Historial completo, ordenado por `seq`. Cada evento tiene `seq`, `id`, `type`, `step` y `time` en milisegundos Unix. |
| `runs` | Todas las ejecuciones, con `id`, `status`, `priority`, `step`, `kind`, `model`, `title` y `manualHold`. |
| `host` | Lecturas de la máquina, aunque no haya objetivos: `cpuPercent`, `availableMemoryMiB`, `totalMemoryMiB`, `memorySource`, el consumo del propio proceso (`processCpuPercent`, `processRssMiB`) y el resto por diferencia (`otherCpuPercent`, `otherMemoryMiB`). |

- `queue` es una sola lista para todas las prioridades. Se ordena por prioridad, contando el envejecimiento, por los criterios de `order` y por llegada. `priority` muestra siempre el número propio de la ejecución. La lista no anticipa los turnos del reparto ponderado ni el efecto de las reservas.
- `runs[].kind` es `"application"` para las ejecuciones de `POST /api/runs`, `"batch"` para los lotes de prueba y `"external"` para las sesiones de lanzadores. En estas últimas, `model` identifica al cliente y `title` contiene su etiqueta.
- `runs[].step` es el paso en curso si la ejecución está activa. En los demás estados es el último paso guardado.
- `runs[].model` es `proveedor/modelo` en las ejecuciones de aplicación y en los lotes con un modelo real. En los lotes simulados es `null`.
- `runs[].title` es un texto corto para mostrar: el `title` o `name` de la entrada, la entrada si es texto, o la instrucción del agente. Puede ser `null`.
- `runs[].manualHold` es 1 mientras rige una pausa manual. Una ejecución pausada no aparece en `queue`.

Ejemplo con un cupo, un lote de prioridad 100 en curso y una ejecución de aplicación en cola. Se omiten `policy` y `events`:

```json
{
  "limit": 1,
  "occupied": 1,
  "available": 0,
  "queue": [{ "id": "8f0c…", "priority": 25 }],
  "resources": {
    "maxSlots": 1,
    "effectiveLimit": 1,
    "cpuPercent": null,
    "availableMemoryMiB": null,
    "limitedBy": null
  },
  "runs": [
    { "id": "2b7e…", "status": "running", "priority": 100, "step": 1, "kind": "batch", "model": null },
    { "id": "8f0c…", "status": "queued", "priority": 25, "step": 0, "kind": "application", "model": null }
  ]
}
```

## Configurar capacidad y política

| Método y ruta | Cuerpo o respuesta |
| --- | --- |
| `POST /api/limit` | `{"limit":8}`, entero de 0 a 64. Cero pausa las admisiones. |
| `POST /api/resources` | Campos opcionales: `maxSlots` y `minSlots` de 0 a 64, `targetCpuPercent` entero de 1 a 100 y `minAvailableMemoryMiB` entero positivo. Omitir un objetivo lo desactiva. Omitir `maxSlots` conserva el techo. |
| `GET /api/policy` | Devuelve `{"policy":{…},"recipes":[…]}`: la política vigente y las recetas, cada una con `id`, `name`, `description` y `policy`. |
| `POST /api/policy` | Política nueva. Los campos omitidos toman su valor por defecto, así que `{}` restablece la política por defecto. |

Las tres rutas POST devuelven `200` con `{"ok":true}`. Un campo desconocido o fuera de rango devuelve 400 y no cambia nada. La configuración persiste en SQLite. Consulta los campos y ejemplos en [Políticas de scheduling](politicas-de-scheduling.md).

```sh
curl -s http://127.0.0.1:3000/api/policy

curl -s http://127.0.0.1:3000/api/policy \
  -H 'Content-Type: application/json' \
  -d '{"priority":"weighted","bands":[{"upTo":49,"turns":4},{"upTo":100,"turns":1}],"agingSeconds":60}'

curl -s http://127.0.0.1:3000/api/resources \
  -H 'Content-Type: application/json' \
  -d '{"maxSlots":8,"targetCpuPercent":70,"minSlots":1}'
```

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

El cuerpo tiene la forma `{"error":"mensaje"}`. Los códigos son 400 para datos inválidos, 401 si falta la clave de acceso, 403 para un origen de navegador o un `Host` rechazado, 404 para rutas o ejecuciones desconocidas, 409 para conflictos de idempotencia o de despertar, 413 para tamaño excesivo, 415 para otro tipo de contenido y 500 para errores internos.
