# Scheduler de agentes

Ejecuta agentes con estado en una sola máquina. El scheduler decide quién recibe el próximo cupo y Pi Durable guarda el progreso entre turnos. Un agente que espera una señal libera su cupo para otros trabajos.

## Primeros pasos

Con Node.js 22.19 o posterior, inicia el servicio. El ejemplo usa un modelo local que devuelve el texto recibido y funciona sin credenciales.

```sh
npx relevo-ai
```

Las bases quedan en `~/.relevo`. Desde un clon del repositorio y con Node.js 24.12 o posterior, `npm ci` y `npm start` inician el mismo servicio con las bases en `./data`.

Desde otra terminal, envía la entrada y la definición del agente:

```sh
curl -i http://127.0.0.1:3000/api/runs \
  -H 'Content-Type: application/json' \
  -d '{"input":"Hola","agent":{"model":{"provider":"sim","modelId":"echo"},"instructions":"Devuelve la entrada","tools":[],"skills":[]}}'
```

La respuesta `201 Created` incluye un `id`. Para enterarte del resultado sin consultar una y otra vez, deja abierta la ruta de avisos de esa ejecución:

```sh
curl -sN http://127.0.0.1:3000/api/runs/<id>/events
```

Cada cambio llega como un aviso. El último trae `"status":"finished"` y `"output":"Hola"`, y el servidor cierra la conexión. La ruta de la cabecera `Location` devuelve lo mismo con un `GET` simple. El número de turnos que necesite una ejecución se determina sobre la marcha.

## Integrar una aplicación

Tu aplicación envía la definición del agente en cada solicitud. El scheduler concede los turnos y Pi Durable llama al modelo, ejecuta las herramientas y guarda el progreso en el mismo proceso. Consulta la [guía de ejecución](scheduler.md) y la [referencia HTTP](api.md).

## Ajustar el scheduler

El límite de cupos controla cuántas ejecuciones pueden estar activas a la vez. Cada ejecución tiene una prioridad de 0 a 100, donde 0 es la más urgente. El scheduler no conoce otra clase de urgencia.

La política de scheduling decide cómo se reparten los cupos. Es global por instalación y se edita desde el panel o por HTTP. Combina cinco decisiones: el reparto entre prioridades, el desempate dentro de una prioridad, la preempción, el lugar al que vuelve quien cede y las reservas. Por defecto, lo más urgente desplaza en el siguiente punto seguro y la ejecución desplazada vuelve a su lugar original.

```sh
curl -s http://127.0.0.1:3000/api/policy
```

La respuesta incluye la política vigente y las recetas: combinaciones con nombre, como «FIFO puro» o «Round-robin». La [guía de políticas](politicas-de-scheduling.md) describe cada opción y los objetivos de CPU y memoria de la máquina.

## Operar el servicio

| Variable | Uso |
| --- | --- |
| `PORT` | Puerto HTTP. Por defecto, 3000. |
| `DATA_DIR` | Directorio de persistencia. Por defecto, `./data`. Usa una instancia por directorio. |
| `RETENTION_DAYS` | Días que se conservan las ejecuciones terminadas y sus eventos. Por defecto, 30. Con `0` no se borra nada. Ver [Retención](api.md#retención). |

El proceso escucha en `127.0.0.1`: solo responde en la misma máquina. La API permite modificar la configuración del scheduler. Para abrirla a la red o publicarla detrás de un dominio, ver [Acceso](api.md#acceso). La documentación estática puede alojarse por separado.

Conserva `queue.sqlite` y `pi.sqlite` en el mismo directorio de datos para retomar el trabajo tras un reinicio. El scheduler reconcilia las autorizaciones interrumpidas antes de conceder nuevos permisos. Ver [Recuperación](scheduler.md#recuperación).

Para reiniciar sin cortar un paso a medias, activa antes el [drenado](api.md#drenar-antes-de-reiniciar) y espera a que el estado global indique `safeToRestart`.
