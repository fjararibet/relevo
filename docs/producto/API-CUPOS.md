# Plan: API de cupos para lanzadores externos

**Estado:** implementado. Contrato vigente en la [referencia HTTP](../chapters/api.md#sesiones-externas). Rama base: `docs/extension-pi-modo-llamada`.

## Objetivo

Cualquier aplicación que lance agentes, como Pi, Claude Code, Codex, T3 o un script, debe poder pedir un cupo a Relevo antes de cada turno y devolverlo al terminar. Esos turnos comparten con las ejecuciones del servidor la cuenta de cupos, la política, los objetivos de CPU y memoria, las pausas manuales y el panel.

Antes de esta implementación solo ocupaban cupo los agentes que el servidor ejecuta en Pi Durable (`POST /api/runs`, `POST /api/batches`). Una app externa solo podía leer y cambiar la configuración.

**Fuera de alcance:** limitar procesos ya iniciados (cgroups, señales), detener un turno a la mitad, el cliente JS, el comando de terminal y el adaptador de Pi. Esos tres últimos son las fases siguientes y consumen esta API.

## Correcciones acordadas en la implementación

- El número de turno identifica una concesión. Caducar o retirar una solicitud lo invalida; solo una devolución aceptada puede reconocerse como repetida. Un latido antiguo recibe 409 antes de poder renovar el permiso vigente.
- Retirar una solicitud y cerrar una sesión tienen cuerpos distintos. Si el cliente cancela justo cuando se admite su turno, recibe el estado activo y debe devolverlo.
- El contador de pasos consecutivos se persiste para mantener el quantum tras un reinicio. El cierre por plazo mantiene ocupado el cupo hasta la devolución o la caducidad del permiso, incluso en estado `cancelling`.
- Las claves de registro son independientes de las de ejecuciones de aplicación. Las esperas largas se liberan al cerrar la conexión y mantienen el latido mientras el cliente sigue esperando.
- Ante una partición de red, el servidor solo controla la admisión. El lanzador debe respetar la fecha de vencimiento para evitar solapar trabajo con una nueva concesión.

## Modelo

Una **sesión externa** es una fila de `runs` con un tipo nuevo, `external`. Cada **turno** es un paso: el turno `n` corresponde a `checkpoint + 1 = n`. Así se reutilizan sin cambios la cola, `choose`, la preempción en puntos seguros, el reparto ponderado, las reservas, el envejecimiento, los plazos y `hold`.

| Estado de la fila | Significado para la app | Ocupa cupo |
| --- | --- | --- |
| `waiting` (sin `wakeAt`) | Sesión inactiva entre turnos. | No |
| `queued` | Pidió turno y espera. | No |
| `running` | Tiene el cupo del turno `checkpoint + 1`. | Sí |
| `cancelling` | Venció el plazo durante el turno. La app debe terminar y devolver el cupo. | Sí |
| `finished` / `cancelled` | Sesión cerrada. | No |

El servidor **nunca ejecuta** un turno externo. Cuando el scheduler lo admite, solo lo marca `running` y espera la devolución o el vencimiento del latido. La devolución es el punto seguro del turno.

## Rutas HTTP

Todas usan JSON y el mismo control de acceso que el resto de `/api/` (`Authorization: Bearer` cuando hay `ACCESS_TOKEN`). Las apps sin navegador no envían `Origin`, y `knownOrigin` ya las acepta. Cuerpo máximo: 64 KiB.

### `POST /api/sessions`: registrar una sesión

La cabecera `Idempotency-Key` es opcional y se reutiliza la columna `requestKey`: la misma clave con el mismo cuerpo devuelve la misma sesión, y con otro cuerpo devuelve 409.

```json
{ "client": "pi", "label": "relevo · ~/proyectos/api", "priority": 50, "deadlineAt": null, "turn": true }
```

| Campo | Contrato |
| --- | --- |
| `client` | Obligatorio. 1 a 40 caracteres `[a-z0-9._-]`. Identifica a la app y se muestra como `model` en el estado. |
| `label` | Opcional. Hasta 120 caracteres. Se muestra como `title`. |
| `priority` | Entero de 0 a 100, 50 por defecto. |
| `deadlineAt` | Opcional, con el mismo formato que en `/api/runs`. Al vencer, cierra la sesión. |
| `turn` | Opcional, `false` por defecto. Con `true`, la sesión nace en `queued` y pide su primer turno, para no gastar un viaje de ida y vuelta. |

Respuesta `201` con [la vista de la sesión](#vista-de-la-sesión) y `Location: /api/sessions/<id>`.

### `GET /api/sessions/:id?wait=<ms>`: consultar o esperar

Devuelve la vista. Con `wait` (de 0 a 30000), si la sesión está `queued`, la respuesta espera hasta que cambie de estado o se cumpla el tiempo. Es el mecanismo para esperar la concesión sin sondear cada segundo. Se implementa con un `Map<id, Set<resolve>>` que se dispara después de cada `commit` que cambia la fila. Se deben cerrar las esperas pendientes en `stop()` de `server.ts`, antes de `closeAllConnections`. Un `GET` de un id que no es externo devuelve 404.

Cada consulta cuenta como latido.

### `POST /api/sessions/:id/turn`: pedir turno

```json
{ "turn": 4 }
```

`turn` debe ser `checkpoint + 1`. La operación es idempotente:

- `waiting` y turno correcto: vuelve a la cola, al final, con el evento `wake`. Se respeta `manualHold`: queda en cola, pero no compite.
- `queued`, `running` o `cancelling` con el mismo turno: no cambia nada.
- Un turno distinto de `checkpoint + 1` devuelve 409 con la vista, para que el cliente se resincronice.
- Una sesión terminada devuelve 409.

Respuesta `200` con la vista.

### `POST /api/sessions/:id/release`: devolver el cupo

```json
{ "turn": 4, "next": "continue" }
```

| `next` | Uso | Efecto en el scheduler |
| --- | --- | --- |
| `"continue"` | El agente sigue trabajando, por ejemplo con otra llamada al modelo dentro del mismo prompt. | `settle` con `ready`: `choose(run)` decide si conserva el cupo para el turno `n + 1` o lo cede según la preempción, la rotación, el recorte de recursos o la pausa manual. |
| `"idle"` | Terminó lo que tenía y espera a la persona. | `settle` con `waiting`: queda `waiting` y libera el cupo. |
| `"done"` | Cierra la sesión. | `settle` con `completed`: queda `finished`. |
| `"failed"` | El turno falló y la app abandona la sesión. Acepta `error` (texto, hasta 2000 caracteres). | `settle` con `failed`. |

Reglas:

- Solo se acepta con `running` o `cancelling` y `turn === checkpoint + 1`. Repetir la última devolución confirmada (`turn === checkpoint === lastRelease`) responde `200` con la vista actual y no hace nada más. Cualquier otro turno devuelve 409.
- La respuesta dice qué hacer: `running` con `turn: n + 1` significa seguir sin esperar, y `queued` significa esperar con `GET …?wait=`.
- Con `cancelling`, `settle` cierra la sesión como `cancelled` sin importar `next`.

### `POST /api/sessions/:id/cancel`: retirar la solicitud o cerrar

Con `{"turn":n}` retira la solicitud numerada en cola, invalida ese turno y vuelve a `waiting`. Repetir la retirada no cierra la sesión. Con `{}` cierra una sesión en cola o inactiva como `cancelled`. Con `running`, devuelve 409, porque hay que devolver el cupo con `release`. Repetir la operación sobre una sesión cerrada devuelve `200`.

### Vista de la sesión

```json
{
  "id": "6f1e…", "client": "pi", "label": "…", "priority": 50,
  "status": "running", "turn": 4, "manualHold": false,
  "position": null, "leaseExpiresAt": 1765012345678, "heartbeatMs": 10000
}
```

- `turn` es `checkpoint + 1`: el turno que se tiene o se pide.
- `position` es el índice en `snapshot().queue` si la sesión está `queued`, y `null` en los demás casos. Sirve para mostrar «esperando, 3.º en cola».
- `heartbeatMs` indica cada cuánto debe latir el cliente.

### `POST /api/sessions/:id/heartbeat`

Cuerpo `{ "turn": n }` y respuesta con la vista. Con `cancelling` en la respuesta, la app debe terminar el turno. Las apps que ya hacen `GET` largos no lo necesitan.

## Vencimiento y recuperación

Esta es la parte delicada. Se usan constantes en `scheduler.ts`: `heartbeatMs = 10_000` y `leaseTtlMs = 30_000`.

- Las lecturas y las operaciones vigentes renuevan `lastSeen` (milisegundos). Una petición de otro turno no renueva el permiso.
- **`running` sin latido durante `leaseTtlMs`:** evento `lease_expired`, invalidación del turno y transición a `waiting`, que libera el cupo. No se cancela la sesión: la app puede volver, pedir turno y seguir. Supuesto aceptado: si la app sigue viva pero sin red, su trabajo continúa sin cupo durante un tiempo. Hay que documentarlo.
- **`queued` sin latido durante `leaseTtlMs`:** invalida el número de turno y vuelve a `waiting` con el evento `request_expired`. Así una terminal cerrada mientras espera no se lleva un cupo cuando le toque.
- **`waiting` sin latido durante 10 minutos:** pasa a `cancelled`. Así no se acumulan sesiones muertas.
- El temporizador de plazos despierta al scheduler en el siguiente vencimiento, incluso con el control de recursos desactivado. Debe ejecutar un solo `dispatch()` al final y solo si hubo cambios.
- **Reinicio del servidor:** el constructor relanza en `recovering` las filas activas. Las de tipo `external` **no deben entrar en `recovering`**, porque bloquearían `dispatch` hasta que vuelvan, y **no deben llamar a `launch`**. Se conservan como `running` con `lastSeen = Date.now()`: la app tiene `leaseTtlMs` para volver a latir. Si no lo hace, vence.
- `end(run, 'cancelled')` llama a `runtime.cancelParked`. Hay que omitirlo para `external`.

## Cambios por archivo

1. **`src/runs.ts`.** Agregar `'external'` a los tipos donde corresponda y un `parseSessionRequest(input)` con las validaciones de arriba. Debe lanzar `InvalidSubmission`, que `http.ts` ya convierte en 400.
2. **`src/stored-run.ts`.** Discriminar por una columna `kind` explícita en lugar de `submission === null`. `work` pasa a tener la variante `{ kind: 'external', client, label }`. `turnRequest` nunca debe recibir una fila `external`: hay que lanzar un error si ocurre.
3. **`src/scheduler.ts`.**
   - Esquema de `runs`: columnas para el tipo, cliente, etiqueta, último latido, registro original, contador de rotación y últimos turnos devuelto y retirado. Índice `CREATE INDEX leases ON runs(lastSeen) WHERE kind = 'external'`. **Sin migraciones:** al cambiar el esquema hay que regenerar la base, según `AGENTS.md`. Hay que avisarlo en el commit y en el README.
   - `batch` y `submit` escriben `kind`.
   - En `launch` o en `dispatch`, para `external`, no se ejecuta nada: `start` ya dejó `running`. Tampoco se crea un `AbortController`, porque el plazo se comunica con `cancelling`.
   - `openSession`, `sessionCommand` y `pollSession` son la interfaz pública. La devolución traduce `next` a un `Outcome` y reutiliza `settle`.
   - Las esperas por sesión se notifican al terminar la operación síncrona que registra los eventos. El cierre HTTP las retira.
   - `snapshot().runs[].kind` admite `'external'`. `model` es `client` y `title` es `label`.
   - Eventos nuevos en `EventType`: `lease_expired` y `request_expired`.
4. **`src/http.ts`.** Agregar a `Controls` los métodos anteriores y las cinco rutas. El `GET` largo debe respetar el cierre de la respuesta HTTP para soltar la espera. Las rutas de `pause` y `resume` ya funcionan con el id de una sesión.
5. **`src/server.ts`.** Conectar `Controls` y cerrar las esperas largas en `stop()`.
6. **`public/`.** El monitor y Ciruela muestran `kind: 'external'` con el nombre del cliente. Revisar que el chat oculte el botón: `GET /api/runs/:id/chat` devuelve 404 para estas sesiones, y eso ya se maneja.
7. **Documentación.**
   - Nueva sección «Sesiones externas» en `docs/chapters/api.md` con las rutas, la vista, el ciclo de vida y un ejemplo con `curl`.
   - Regenerar `docs/site` con `mdbook build docs`.
   - En el README, una línea que enlace a esa sección.
   - En `EXTENSION-PI.md`, reemplazar «Validación pendiente de los turnos de Pi» por una referencia a esta API.

## Ejemplo de uso para un lanzador cualquiera

```sh
S=$(curl -s localhost:3000/api/sessions -H 'Content-Type: application/json' \
  -d '{"client":"script","label":"demo","turn":true}' | jq -r .id)
curl -s "localhost:3000/api/sessions/$S?wait=30000"            # espera hasta "status":"running"
# … hacer el turno 1 …
curl -s localhost:3000/api/sessions/$S/release -H 'Content-Type: application/json' -d '{"turn":1,"next":"idle"}'
curl -s localhost:3000/api/sessions/$S/turn    -H 'Content-Type: application/json' -d '{"turn":2}'
```

## Verificación

`AGENTS.md` prohíbe agregar pruebas al repositorio. Hay que verificar con `npm run check` y a mano con `curl`, contra un servidor con `DATA_DIR` desechable. Los guiones auxiliares van al directorio temporal del agente, no al repositorio.

1. Con `limit 1`, abrir dos sesiones con `turn:true`. La primera queda `running` y la segunda `queued` con `position 0`. Devolver la primera con `idle`: la segunda pasa a `running` y su `GET ?wait` responde de inmediato.
2. **Idempotencia.** Repetir `release` del mismo turno no concede dos turnos. Repetir `turn` no duplica la fila en la cola. Repetir la misma `Idempotency-Key` devuelve la misma sesión.
3. **Preempción.** Con `limit 1`, una sesión de prioridad 100 `running` y una de prioridad 0 en cola: `release` con `continue` de la primera responde `queued`, y la urgente obtiene el cupo. Con la receta FIFO, la primera responde `running` con `turn` siguiente.
4. **Convivencia con lotes.** Con `limit 2`, un lote de Pi Durable y una sesión externa se reparten los cupos, y `occupied` cuenta ambos.
5. **Vencimiento.** Una sesión `running` sin latidos libera el cupo en unos 30 s, con el evento `lease_expired`. Una `queued` vuelve a `waiting`.
6. **Reinicio.** Con una sesión `running`, reiniciar el servidor: los lotes se recuperan igual que antes y la sesión sigue `running`. Si nadie late, vence. Si la app late, continúa y puede devolver el cupo.
7. **Pausa y plazo.** `POST /api/runs/:id/pause` sobre una sesión `running`: su `release` con `continue` responde `queued` y no vuelve a competir hasta `resume`. Con un plazo vencido durante el turno, el latido responde `cancelling`, y `release` cierra la sesión como `cancelled`.
8. **Objetivo de CPU.** Con carga, el recorte de cupos afecta a las sesiones externas igual que a los lotes.

## Decisiones abiertas

Están marcadas para no bloquear la implementación. Se toma la opción indicada salvo que el equipo diga otra cosa.

- **Un cupo por turno, no por herramienta.** Se mantiene la decisión de `EXTENSION-PI.md`.
- **Un turno vencido libera el cupo sin matar la sesión** (ver Vencimiento).
- **Prioridad fija por sesión.** Por ahora no se puede cambiar en cada turno.
- **Sin SSE.** El `GET` largo basta para una o pocas decenas de clientes locales.
