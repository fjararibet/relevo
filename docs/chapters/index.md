# Scheduler de agentes

Ejecuta agentes con estado en una sola máquina. El scheduler decide quién recibe el próximo cupo y Pi Durable guarda el progreso entre turnos. Un agente que espera una señal libera su cupo para otros trabajos.

## Primeros pasos

Con Node.js 24.12 o posterior, inicia el servicio. El ejemplo usa un modelo local que devuelve el texto recibido y funciona sin credenciales.

```sh
npm ci
npm start
```

Desde otra terminal, envía la entrada y la definición del agente:

```sh
curl -i http://127.0.0.1:3000/api/runs \
  -H 'Content-Type: application/json' \
  -d '{"input":"Hola","agent":{"model":{"provider":"sim","modelId":"echo"},"instructions":"Devuelve la entrada","tools":[],"skills":[]}}'
```

La respuesta `201 Created` incluye un `id`. Consulta la ruta de la cabecera `Location` con `GET`. Cuando termine la ejecución, verás `"status":"finished"` y `"output":"Hola"`. El número de turnos que necesite una ejecución se determina sobre la marcha.

## Integrar una aplicación

Tu aplicación envía la definición del agente en cada solicitud. El scheduler concede los turnos y Pi Durable llama al modelo, ejecuta las herramientas y guarda el progreso en el mismo proceso. Consulta la [guía de ejecución](scheduler.md) y la [referencia HTTP](api.md).

## Ajustar el scheduler

El límite de cupos controla cuántas ejecuciones pueden estar activas a la vez. La prioridad de una ejecución de aplicación decide el orden: 0 es la más urgente. La [guía de políticas](politicas-de-scheduling.md) cubre la rotación, el vencimiento del caché y los objetivos de CPU y memoria.

## Operar el servicio

| Variable | Uso |
| --- | --- |
| `PORT` | Puerto HTTP. Por defecto, 3000. |
| `DATA_DIR` | Directorio de persistencia. Por defecto, `./data`. Usa una instancia por directorio. |

El proceso escucha en `0.0.0.0`. La API permite modificar la configuración del scheduler y carece de autenticación de usuarios. Limita el acceso al servicio a tu red de confianza. La documentación estática puede alojarse por separado.

Conserva `queue.sqlite` y `pi.sqlite` en el mismo directorio de datos para retomar el trabajo tras un reinicio. El scheduler reconcilia las autorizaciones interrumpidas antes de conceder nuevos permisos.
