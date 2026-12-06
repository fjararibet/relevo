# Scheduler de agentes

Ejecuta agentes con estado en una sola máquina. El scheduler decide quién recibe el próximo cupo y Pi Durable guarda el progreso entre turnos. Un agente que espera una señal libera su cupo para otros trabajos.

## Primeros pasos

Desde la raíz del repositorio, con Node.js 24.12 o posterior:

```sh
npm ci
npm start
```

Abre `http://127.0.0.1:3000`. En una base nueva hay dos cupos. Para ver una ejecución sin configurar credenciales, envía un lote simulado desde otra terminal:

```sh
curl -sS http://127.0.0.1:3000/api/batches \
  -H 'Content-Type: application/json' \
  -d '{"quantity":1,"priority":"background","steps":2,"stepMs":500}'
```

La respuesta contiene `ids`. Busca el identificador en el panel o consulta `GET /api/state`. El historial registra `step_start` al autorizar cada paso y `finished` al completar el lote.

## Integrar una aplicación

Para trabajo propio, usa `POST /api/runs` con la entrada y la definición completa del agente. El runner de tu aplicación informa cuándo termina. Puedes [conectar un runner](scheduler.md) y consultar los [campos, respuestas y errores HTTP](api.md).

## Ajustar el scheduler

El límite de cupos controla cuántos pasos pueden estar activos a la vez. La prioridad de una ejecución de aplicación decide el orden: 0 es la más urgente. La [guía de políticas](politicas-de-scheduling.md) cubre la rotación, el vencimiento del caché y los objetivos de CPU y memoria.

## Operar el servicio

| Variable | Uso |
| --- | --- |
| `PORT` | Puerto HTTP. Por defecto, 3000. |
| `DATA_DIR` | Directorio de persistencia. Por defecto, `./data`. Usa una instancia por directorio. |
| `RUNNER_MODULE` | Ruta al módulo de ejecución de la aplicación. Exporta un runner por defecto. |

El proceso escucha en `0.0.0.0`. La API incluye operaciones de configuración y credenciales y carece de autenticación de usuarios. Limita el acceso al servicio a tu red de confianza. La documentación estática puede alojarse por separado.

Conserva `queue.sqlite` y `pi.sqlite` para retomar el trabajo tras un reinicio. El servidor reconcilia los pasos interrumpidos antes de conceder nuevos permisos. Las credenciales locales de proveedores se almacenan por separado en `credenciales.json`.
