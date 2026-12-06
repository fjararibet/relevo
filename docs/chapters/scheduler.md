# Scheduler SQLite

El módulo [src/scheduler.ts](https://github.com/fjararibet/redesigned-waffle/blob/main/src/scheduler.ts) exporta `Scheduler`. Cada archivo SQLite debe tener un solo scheduler abierto a la vez. Node.js 24.12 o posterior ejecuta el módulo directamente.

Para configurar rotación, capacidad y orden por vencimiento, ver [Políticas de scheduling](politicas-de-scheduling.md).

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
- La prioridad es un entero de 0 (más urgente) a 100 (menos urgente), con 50 por defecto. En cada punto seguro se autoriza la ejecución de aplicación elegible con el número más bajo. Esta regla también se aplica a las ejecuciones ya en cola, que conservan su número original. FIFO resuelve empates por defecto.
- `deadlineAt` es un instante opcional con zona horaria, por ejemplo `2026-12-07T18:00:00Z`. Incluye la espera en cola. Al vencer durante un paso, se solicita su cancelación y se mantiene el cupo hasta el acuse.
- `Idempotency-Key` es opcional. Repetir la solicitud con la misma clave devuelve el ID original, incluso tras reiniciar. Cambiar la solicitud con esa clave devuelve `409`.

## Ejecución con Pi Durable

Al iniciar el servicio con `npm start`, el scheduler abre `queue.sqlite` y Pi Durable abre `pi.sqlite` en `DATA_DIR`. Al conceder el primer cupo, el servicio crea una conversación con el modelo, las instrucciones y las herramientas de la solicitud. Pi conserva su progreso entre turnos. La última respuesta del asistente se devuelve en `output`.

- **Modelo.** `agent.model` identifica un proveedor y un modelo del catálogo instalado. Para probar el flujo localmente, usa `{"provider":"sim","modelId":"echo"}`. Este modelo devuelve el texto de entrada.
- **Herramientas.** `agent.tools` selecciona herramientas instaladas en el servicio. La herramienta disponible es `anotar`, que registra un avance en la conversación. Usa `[]` para una ejecución sin herramientas.
- **Habilidades.** Cada elemento de `agent.skills` tiene la forma `{"instructions":"…"}`. Pi recibe estas instrucciones después de `agent.instructions`, en el orden indicado.

## Espera, capacidad y recuperación

- `wake(id, expectedStep?)` vuelve a encolar una ejecución en espera. Pi Durable indica el turno esperado para que una señal duplicada o tardía solo despierte la espera original.
- `setLimit(n)` guarda el techo de cupos. Cero pausa las admisiones. Los turnos activos conservan su cupo hasta el siguiente punto seguro.
- `snapshot()` incluye el límite configurado, los cupos ocupados y disponibles, la cola, las ejecuciones, el historial y la configuración de política y recursos.
- Cada evento contiene `seq`, `id`, `type`, `step` y `time` (milisegundos Unix). Por ejemplo, `yield` registra una cesión y `resume` la readmisión de la ejecución.
- `close()` cierra SQLite y solicita la cancelación de la actividad local. Al reabrir la base, el scheduler consulta a Pi Durable para reconciliar los turnos pendientes antes de admitir trabajo nuevo.

Si actualizas una instalación que ejecutaba agentes mediante un módulo externo, termina primero sus ejecuciones activas y en espera con la versión anterior. El servicio comprueba esta condición al abrir la cola para evitar repetir actividad externa.
