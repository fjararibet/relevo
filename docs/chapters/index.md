# Scheduler de agentes

Ejecuta agentes con estado en una sola máquina. El scheduler decide quién recibe el próximo cupo y el runner guarda el progreso entre turnos. Un agente que espera una señal libera su cupo para otros trabajos.

## Primeros pasos

Guarda el [runner de ejemplo](scheduler.md#runner-de-la-aplicación) como `mi-runner.ts` en la raíz del repositorio. Este ejemplo devuelve la entrada y funciona sin credenciales. Con Node.js 24.12 o posterior, inicia el servicio:

```sh
npm ci
RUNNER_MODULE=./mi-runner.ts npm start
```

Desde otra terminal, envía la entrada y la definición del agente:

```sh
curl -i http://127.0.0.1:3000/api/runs \
  -H 'Content-Type: application/json' \
  -d '{"input":"Hola","agent":{"model":"eco-local","instructions":"Devuelve la entrada","tools":[],"skills":[]}}'
```

La respuesta `201 Created` incluye un `id`. Consulta la ruta de la cabecera `Location` con `GET`. Cuando el runner informe que terminó, verás `"status":"finished"` y `"output":"Hola"`. El número de turnos que necesite una ejecución se determina sobre la marcha.

## Integrar una aplicación

Tu aplicación define el agente y ejecuta cada turno hasta un punto seguro. El scheduler conserva la solicitud, concede los turnos y registra el resultado. Consulta el [contrato del runner](scheduler.md) y la [referencia HTTP](api.md).

## Ajustar el scheduler

El límite de cupos controla cuántos pasos pueden estar activos a la vez. Cada ejecución tiene una prioridad de 0 a 100, donde 0 es la más urgente. El scheduler no conoce otra clase de urgencia.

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
| `RUNNER_MODULE` | Ruta al módulo de ejecución de la aplicación. Exporta un runner por defecto. |

El proceso escucha en `0.0.0.0`. La API permite modificar la configuración del scheduler y carece de autenticación de usuarios. Limita el acceso al servicio a tu red de confianza. La documentación estática puede alojarse por separado.

Conserva `queue.sqlite` y el almacenamiento durable del runner para retomar el trabajo tras un reinicio. El scheduler reconcilia las autorizaciones interrumpidas antes de conceder nuevos permisos.
