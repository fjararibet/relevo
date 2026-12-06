# Relevo

Tienes varios agentes trabajando en tu computador y empieza una videollamada. Los agentes todavía tienen tareas pendientes, pero ahora tú necesitas CPU y memoria para entrar a la reunión.

**Con Relevo puedes bajar el ritmo de los agentes mientras usas el equipo.** Fijas un objetivo de CPU y un mínimo de memoria disponible. Si la máquina está bajo presión, Relevo admite menos pasos a medida que los agentes guardan su avance. Al terminar la reunión, restauras los límites y los agentes continúan el trabajo pendiente. [Hack Infra Futuro 2026 · Track 05, Infraestructura y Dev Tools](https://hackinfrafuturo.cl/welcome#28)

[Probar la demo](#probar-la-demo) · [Ver los resultados](#resultados) · [Integrar una aplicación](#integrar-una-aplicación)

![Monitor Ciruela de Relevo. La matriz muestra qué ejecuciones ocupan un cupo, cuáles están en cola y cuáles esperan una señal.](docs/producto/imagenes/flota-ciruela.png)

## Probar la demo

Con Node.js 22.19 o posterior:

```sh
npx relevo-ai
```

Por defecto el servidor escucha en `127.0.0.1:3000`: solo responde en la misma máquina. Abrir la dirección que imprime el servidor: muestra la flota (`/relevo.html`). El panel anterior sigue en `/index.html`. Se puede elegir el puerto con `PORT` y el directorio de las bases con `DATA_DIR` (por defecto, `~/.relevo`). Ejecutar una sola instancia por directorio. El modelo de prueba corre localmente sin credenciales.

Para instalarlo una vez y lanzarlo después con `relevo-ai`, usar `npm install -g relevo-ai`.

### Desde el repositorio


Desde la raíz del repositorio, inicia la flota de ejemplo con su propio directorio de datos.

```sh
npm ci
SAMPLE_FLEET=1 PORT=3018 DATA_DIR=./data/demo-reunion npm start
```

Con Node.js 24.12 o posterior, este comando ejecuta el servidor desde `src/` y guarda las bases de la demo en `./data/demo-reunion`. `npm run build` compila a `dist/` lo que se publica en npm.

1. Abre el [monitor Ciruela](http://127.0.0.1:3018/relevo.html), selecciona **Matriz** y pulsa **Preparar reunión** cuando la cola esté libre. Verás las tareas de ejemplo junto a las lecturas de CPU y memoria de tu computador.
2. Fija un objetivo de CPU por debajo del uso que observas y suelta el control para aplicar el cambio. Sigue los **cupos efectivos** junto a los **cupos en uso**. Si la presión se mantiene, Relevo reduce cuántos pasos pueden empezar mientras los que estaban en curso llegan a un punto seguro.
3. Pulsa **Terminar reunión y restaurar recursos**. La matriz recupera los límites anteriores y puedes seguir las tareas pendientes hasta que terminen.

Las tareas de esta demo son simuladas. Las lecturas de CPU y memoria vienen del equipo donde corre el servidor. Lo que puedes comprobar en la matriz es cómo cambia la concurrencia de los agentes. Para presentar el caso, abre el [pitch](pitch/index.html) en un navegador desde tu copia local.

## Resultados

Además del control de recursos del equipo, medimos la espera de los trabajos urgentes y el costo de retomar el trabajo desplazado.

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

Con la extensión del repositorio, el comando `/demo` de Pi lanza diez agentes que compiten por CPU y RAM con una carga local reproducible. La tanda parte con diez cupos y sin objetivos de CPU ni RAM. Abre `/relevo` para ajustar la memoria disponible mínima mientras corre. Abre `/resume` para observar los ciclos y usa `/kill` para detener los agentes. [Operar la demo de Pi](docs/operacion.md#panel-relevo-en-pi)

## Documentación

- **Operar y configurar** — acceso desde otro equipo, credenciales, herramientas, recuperación y escenarios de la matriz. [Manual de operación](docs/operacion.md)
- **Entender el alcance** — funciones implementadas, decisiones de diseño y trabajo pendiente. [Estado del producto](docs/producto/PRODUCTO.md) · [Backlog](docs/producto/BACKLOG.md)
- **Desarrollar** — `npm run check` comprueba los tipos del servidor y del cliente. La documentación de uso se mantiene en mdBook. [Guía de desarrollo y uso](docs/chapters/index.md)
