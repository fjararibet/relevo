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
| `GET /api/runs/:id` | Devuelve `id`, `status` y `priority` de una ejecución de aplicación. `finished` incluye `output` JSON y `failed` incluye `error`. Si el ID no identifica una ejecución de aplicación, devuelve 404. |
| `GET /api/state` | [Estado global](#estado-global) del scheduler. |
| `GET /api/tools` | [Herramientas disponibles](herramientas.md#elegirlas-en-cada-ejecución) para los agentes y estado de los servidores MCP. |
| `POST /api/wake` | Recibe `{"id":"…"}`. Devuelve `{"ok":true}` si consume o entrega la señal. Si la ejecución no puede despertarse, devuelve 409. |
| `POST /api/runs/:id/pause` | Pausa manual, con cuerpo `{}`. La ejecución termina su paso en curso, cede el cupo en el punto seguro y no vuelve a competir. Devuelve 409 si ya terminó. |
| `POST /api/runs/:id/resume` | Retira la pausa manual, con cuerpo `{}`. La ejecución vuelve al final de la cola. |
| `GET /api/runs/:id/chat` | Conversación de Pi Durable: `items` con mensajes, llamadas a herramientas y resultados, `pending` con las indicaciones en cola, `phase`, `model` y `writable`. Si la ejecución falló, `detail` trae el motivo. Si el proveedor pidió esperar, `limit` trae `until` en milisegundos Unix y `detail`. En los demás casos ambos son `null`. Devuelve 404 si la ejecución aún no tiene conversación. |
| `POST /api/runs/:id/chat` | Envía una indicación al agente: `{"text":"…","key":"…"}`. `key` identifica el envío, de 8 a 80 letras, dígitos o guiones, para poder repetirlo sin duplicar. Devuelve `202`, o 409 si la ejecución no admite indicaciones. |

Los estados son `queued`, `running`, `waiting`, `cancelling`, `finished`, `cancelled` y `failed`. Una ejecución en espera no ocupa cupo. Al despertar vuelve al final de la cola. Al vencer un plazo durante un paso activo, se retiene el cupo hasta que cese la actividad.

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
- `runs[].kind` es `"application"` para las ejecuciones de `POST /api/runs` y `"batch"` para los lotes de prueba.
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

## Proveedores de modelos

Las credenciales de los proveedores se gestionan desde Configuración, en Ciruela. Estas son las rutas que usa esa página. Ninguna devuelve un secreto.

| Método y ruta | Cuerpo o respuesta |
| --- | --- |
| `GET /api/credentials` | `{"proveedores":[…],"login":…}`: el estado de cada proveedor y la conexión en curso, si hay una. |
| `POST /api/credentials/key` | `{"provider":"openai","key":"…"}`. Guarda una API key. Solo para proveedores con `conexion: "clave"`. |
| `POST /api/credentials/login` | `{"provider":"openai","type":"oauth"}` inicia sesión con la cuenta. `{"provider":"azure","type":"api_key"}` inicia una conexión por preguntas. Responde enseguida. Admite una conexión a la vez. |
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

El cuerpo tiene la forma `{"error":"mensaje"}`. Los códigos son 400 para datos inválidos, 401 si falta la clave de acceso, 403 para un origen de navegador o un `Host` rechazado, 404 para rutas o ejecuciones desconocidas, 409 para conflictos de idempotencia o de despertar, 413 para tamaño excesivo, 415 para otro tipo de contenido y 500 para errores internos.
