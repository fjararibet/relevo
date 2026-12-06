# Relevo

Una auditoría está procesando nueve facturas cuando alguien necesita la respuesta sobre una sola. Si ambos agentes comparten el último cupo de la máquina, ¿debe esa persona esperar a que termine toda la auditoría?

**Relevo deja pasar al agente urgente en cuanto el de fondo guarda su paso actual.** La persona recibe la respuesta y la auditoría continúa desde el lote siguiente. Un equipo puede aplicar la misma cola a sus agentes de Pi, a un script o a un comando de terminal. Proyecto del [Track 05 · Infraestructura y Dev Tools de Hack Infra Futuro 2026](https://hackinfrafuturo.cl/welcome#28).

[Probar la demo](#probar-la-demo) · [Ver los resultados](#resultados) · [Integrar una aplicación](#integrar-una-aplicación)

![Monitor Ciruela de Relevo. La matriz muestra qué ejecuciones ocupan un cupo, cuáles están en cola y cuáles esperan una señal.](docs/producto/imagenes/flota-ciruela.png)

## Probar la demo

Necesitas **Node.js 24.12 o posterior** y npm. La demo usa un modelo local determinista y nueve facturas ficticias. Funciona sin claves de proveedores. Desde la raíz del repositorio, inicia una instancia con su propio directorio de datos para que la demo tenga la cola libre.

```sh
npm ci
PORT=3018 DATA_DIR=./data/presentacion npm start
```

1. Abre la [sala de demo local](http://127.0.0.1:3018/presentar.html). En **Prioridad**, pulsa **Iniciar demostración**. La sala asigna un solo cupo y lanza una auditoría de fondo (P90) seguida de una consulta urgente (P25). Un número menor indica mayor prioridad.
2. Sigue la línea de tiempo. La auditoría guarda un paso y cede el cupo. La consulta responde sobre la factura **F-8472**. La auditoría recupera el cupo y termina las nueve facturas. Los eventos y las respuestas provienen de las ejecuciones que acabas de lanzar.
3. Para ver qué ocurre cuando el agente necesita a una persona, elige **Espera humana** e inicia otra demostración. La revisión deja libre el cupo y la consulta termina mientras la revisión sigue pendiente. Pulsa **Confirmar revisión y reanudar** para completarla.

La demo supone la política inicial de Relevo. Desde la misma instancia puedes inspeccionar las ejecuciones en el [monitor Ciruela](http://127.0.0.1:3018/ciruela.html). Para presentar el proyecto, abre el [pitch del repositorio](pitch/index.html) en un navegador desde tu copia local.

## Resultados

| Pregunta | Condiciones | Resultado |
| --- | --- | --- |
| ¿Cuánto espera una solicitud urgente? | Simulación con ocho cupos y 60 urgencias por hora. Se compara ordenar por prioridad con permitir además la cesión al terminar cada paso. | La espera hasta el primer paso bajó de **178,10 s a 6,12 s en el percentil 95**. El trabajo de fondo pasó de 53,4 a 53,3 tareas terminadas por hora. |
| ¿Cuánto cuesta guardar y retomar un agente? | Benchmark local de Pi Durable 1.8.0 con SQLite, modelo simulado y 1.000 agentes con diez rondas de historial. | En el percentil 95, guardar la pausa tomó **2,1 ms** y retomar la herramienta tomó **4,1 ms**. |

La primera medición estima el efecto de la política bajo la carga simulada. La segunda mide el tiempo del runtime en una máquina, sin latencia de red ni generación de tokens. [Simulación y políticas comparadas](validacion/openai/RESULTADOS.md) · [Benchmark local y método](validacion/pi-durable/RESULTADOS.md) · [Mediciones en CSV](validacion/pi-durable/resultados.csv)

## Cómo funciona

- **Relevo decide quién recibe el siguiente cupo.** El scheduler en TypeScript mantiene prioridades, permisos, plazos e historial en `queue.sqlite`. La política inicial deja retomar al agente desplazado antes de admitir trabajo nuevo de la misma prioridad. [Scheduler](src/scheduler.ts) · [Políticas disponibles](docs/chapters/politicas-de-scheduling.md)
- **Pi Durable conserva el avance.** Relevo espera a que termine una llamada al modelo o una herramienta y Pi guarde el punto seguro en `pi.sqlite`. Un paso largo determina cuánto puede esperar la urgencia. Tras un reinicio, el servidor reconcilia los permisos con el estado guardado antes de entregar otro paso. [Integración con Pi Durable](src/durable.ts)
- **Ciruela permite operar la máquina.** El monitor muestra la cola, el historial y los recursos del equipo. Puedes ajustar prioridad, drenar la cola antes de reiniciar o fijar objetivos de CPU y memoria. Esos objetivos regulan cuántos pasos se admiten. Cada instancia opera en una máquina con un proceso por directorio de datos. [Guía de operación](docs/operacion.md)

## Integrar una aplicación

Con el servidor de la demo en marcha, ejecuta en otra terminal:

```sh
RELEVO_URL=http://127.0.0.1:3018 npx relevo-ai run --client ejemplo --label "Trabajo local" -- sleep 5
```

El cliente pide un turno, espera el permiso, ejecuta el comando y devuelve el cupo al terminar. Para cooperar entre pasos, una aplicación puede dividir su trabajo en turnos con `withTurn`. Si usas Pi, instala la extensión con `pi install npm:relevo-pi`, configura `RELEVO_URL` en esa terminal y abre `/relevo` dentro del chat. Cada turno pide su propio cupo. [SDK y CLI](packages/client/README.md) · [Referencia HTTP](docs/chapters/api.md) · [Extensión para Pi](docs/producto/EXTENSION-PI.md)

Con la extensión del repositorio, el comando `/demo` de Pi lanza diez agentes que compiten por CPU y RAM con una carga local reproducible. Abre `/relevo threads` para seguir qué agentes esperan y cuáles están trabajando. [Operar la demo de Pi](docs/operacion.md#panel-relevo-en-pi)

## Documentación

- **Operar y configurar** — acceso desde otro equipo, credenciales, herramientas, recuperación y escenarios de la matriz. [Manual de operación](docs/operacion.md)
- **Entender el alcance** — funciones implementadas, decisiones de diseño y trabajo pendiente. [Estado del producto](docs/producto/PRODUCTO.md) · [Backlog](docs/producto/BACKLOG.md)
- **Desarrollar** — `npm run check` comprueba los tipos del servidor y del cliente. La documentación de uso se mantiene en mdBook. [Guía de desarrollo y uso](docs/chapters/index.md)
