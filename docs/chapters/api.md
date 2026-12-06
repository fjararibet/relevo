# Referencia HTTP

Los ejemplos usan el servicio local en `http://127.0.0.1:3000`. Cada POST recibe un objeto JSON con `Content-Type: application/json`. Las respuestas de la API son JSON.

## Crear una ejecución

`POST /api/runs` guarda la solicitud antes de devolver su identificador. Admite un cuerpo de hasta 1 MiB. Los demás POST admiten hasta 64 KiB.

| Campo | Tipo | Contrato |
| --- | --- | --- |
| `input` | JSON | Obligatorio. Una cadena se envía como texto y debe contener algún carácter distinto de espacios. Los demás valores se serializan como JSON. |
| `agent` | objeto JSON | Obligatorio. Incluye `model` con `provider` y `modelId`, `instructions` como texto, `tools` como lista de nombres y `skills` como lista de objetos con `instructions`. Las dos listas pueden quedar vacías. |
| `priority` | entero | De 0 a 100. Por defecto 50. Se concede el turno al menor valor elegible. |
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
| `GET /api/state` | Snapshot global con `runs`, `queue`, `events`, `limit`, `occupied`, `available`, `policy` y `resources`. El historial completo se ordena por `seq`. |
| `POST /api/wake` | Recibe `{"id":"…"}`. Devuelve `{"ok":true}` si consume o entrega la señal. Si la ejecución no puede despertarse, devuelve 409. |

Los estados son `queued`, `running`, `waiting`, `cancelling`, `finished`, `cancelled` y `failed`. Una ejecución en espera no ocupa cupo. Al vencer un plazo durante un paso activo, se retiene el cupo hasta que cese la actividad.

## Configurar capacidad y política

| Ruta POST | Cuerpo |
| --- | --- |
| `/api/limit` | `{"limit":8}`, entero de 1 a 64. |
| `/api/resources` | Campos opcionales: `maxSlots` de 0 a 64, `targetCpuPercent` entero de 1 a 100 y `minAvailableMemoryMiB` entero positivo. Cero cupos pausa las admisiones. Omitir un objetivo de recursos lo desactiva. Omitir el techo conserva su valor. |
| `/api/policy` | Política completa: `mode`, `order`, `quantum`, `reserved`, `urgentWeight` y `backgroundWeight`. |

Las tres rutas devuelven `200` con `{"ok":true}`. La configuración persiste en SQLite. Consulta los valores y ejemplos en [Políticas de scheduling](politicas-de-scheduling.md).

## Errores

El cuerpo tiene la forma `{"error":"mensaje"}`. Los códigos son 400 para datos inválidos, 403 para un origen de navegador rechazado, 404 para rutas o ejecuciones desconocidas, 409 para conflictos de idempotencia o de despertar, 413 para tamaño excesivo, 415 para otro tipo de contenido y 500 para errores internos.
