# Scheduler de Agentes

Un scheduler para agentes de IA sobre [Pi Durable](https://github.com/earendil-works/pi/tree/main/packages/durable). Cuando llega una solicitud urgente y no quedan cupos, una ejecución de fondo cede el suyo en un punto seguro y se reanuda después, sin perder trabajo.

Proyecto para Hack Infra Futuro 2026, Track 05 (Infraestructura y Dev Tools). Entrega: domingo 6 de diciembre a la 1:00 PM.

## Ejecutar

Con Node.js 24.12 o posterior y npm:

```sh
npm ci
npm start
```

Por defecto el servidor escucha en `0.0.0.0:3000`. En la misma máquina, abrir la dirección local que imprime el servidor. Desde otro equipo de la red, abrir `http://<IP-del-servidor>:3000`. Se puede elegir el puerto con `PORT` y el directorio de las bases con `DATA_DIR` (por defecto, `./data`). Ejecutar una sola instancia por directorio. El modelo de prueba corre localmente sin credenciales.

## Agentes con modelos reales

En «Nuevo agente», el botón del modelo abre un selector con búsqueda, como en T3 Code. Arriba aparecen los modelos de los proveedores conectados y, al final, los que faltan conectar: «Conectar» pide una API key (OpenAI, Anthropic, Google, Mistral, OpenRouter) o permite iniciar sesión con la suscripción donde el proveedor lo permite (Sign in with ChatGPT y OpenRouter). Anthropic prohíbe usar Claude Pro/Max fuera de sus productos, así que solo acepta API key. También sirven las variables de entorno de pi-ai, como `OPENAI_API_KEY`. La página recuerda el último modelo elegido y `⌘/Ctrl + Enter` lanza.

Las credenciales quedan en `DATA_DIR/credenciales.json` con permisos 0600. Pi Durable solo guarda el nombre del modelo, así que se pueden cambiar sin afectar las ejecuciones y sobreviven al reinicio. Los pasos son el máximo: el agente termina antes si responde. Su única herramienta es `anotar`, sin efectos externos.

Pi reintenta los errores pasajeros tres veces (2-8 s) conservando el cupo. Si siguen, o si el proveedor informa un límite de uso del plan, la ejecución queda en espera durable con retroceso exponencial (30 s a 15 min), libera su cupo y repite el paso al despertar. «Despertar» en «Ejecuciones» adelanta el reintento.

## Observar la preempción

1. Ajustar el límite a **1**.
2. Lanzar un agente **de fondo**, con **2 pasos** y **5.000 ms por paso**.
3. Durante su primer paso, lanzar un agente **urgente** de **1 paso**.
4. Seguir ambos identificadores en el historial. Al guardar el primer paso, el agente de fondo cede el cupo. El urgente ejecuta su paso y termina. El de fondo recupera el cupo y empieza su segundo paso.

## Probar la recuperación

Elegir 8 cupos y lanzar 1.000 agentes de fondo de dos pasos con espera después del primero. Usar una duración corta para acelerar la carga. Al quedar todos en espera, deben verse ocho cupos disponibles. Reiniciar con el mismo directorio y despertar un identificador desde la página. Los otros 999 deben seguir esperando.

## Verificar

```sh
npm run check
```

Para ensayar un temporizador, indicar el paso de espera y la duración en «Despertar tras (ms)». El scheduler conserva su hora de vencimiento en SQLite. Dejar la duración vacía permite despertar el agente manualmente desde «Ejecuciones».

Los lotes admiten de 1 a 1.000 agentes, de 1 a 100 pasos y hasta 64 cupos. La duración de cada paso se elige entre 1 ms y 60 s. El plazo opcional cuenta desde que se envía el lote e incluye el tiempo en cola.

## Persistencia y puntos seguros

El servidor mantiene dos bases en el mismo directorio. `queue.sqlite` registra el orden FIFO, las prioridades, los cupos, los plazos y el historial. `pi.sqlite` conserva las conversaciones, los resultados, las esperas y las señales de Pi Durable. Para recuperar una instalación se necesitan ambas bases.

Cada paso impar es una llamada al modelo local y cada paso par es una ronda de una herramienta simulada. El runtime comprueba que Pi haya guardado el punto seguro antes de devolver el cupo. Al arrancar, el scheduler reconcilia cada autorización pendiente contra Pi antes de admitir otro paso. Un permiso identificado por ejecución y paso evita duplicaciones. El simulador incluye una herramienta repetible y otra que Pi marca como interrumpida si el proceso cae durante su ejecución.

El panel consulta el historial una vez por segundo. Los identificadores y números de paso permiten comprobar el orden aunque varias acciones ocurran entre dos actualizaciones.

## Documentación

El [sitio estático](docs/site/index.html) se genera desde las guías Markdown de `docs/`. Para publicarlo, sirve el contenido de `docs/site/` en cualquier alojamiento estático. El punto de entrada es `index.html`. Los enlaces relativos permiten usar un subdirectorio y las páginas funcionan sin el proceso del scheduler.

Después de editar las guías, ejecuta `npm ci` y `npm run docs:build`. Incluye el HTML actualizado en el mismo commit. En un servicio de alojamiento con compilación, usa `npm ci && npm run docs:build` como comando y `docs/site` como directorio de publicación.

[Guía de inicio](docs/index.md) · [Referencia HTTP](docs/api.md) · [Políticas de scheduling](docs/politicas-de-scheduling.md)

| Documento | Qué responde |
|---|---|
| [`docs/scheduler.md`](docs/scheduler.md) | API del scheduler, checkpoints y recuperación |
| [`REQUISITOS.md`](REQUISITOS.md) | **Qué construimos.** Tecnologías, definiciones, requisitos y criterios de aceptación del MVP. Es la fuente de verdad |
| [`docs/investigacion/`](docs/investigacion/README.md) | **Por qué y con qué.** Todo lo investigado antes de construir. Solo lectura de fuentes: nada se ejecutó |
| ↳ [`DECISIONES.md`](docs/investigacion/DECISIONES.md) | Qué hace pi durable de verdad, competencia, modelos, impacto con fuentes y respuestas para el jurado |
| ↳ [`STACK.md`](docs/investigacion/STACK.md) | Lenguaje, frameworks y tecnologías por componente, con respaldo y versión; 14 pruebas que correr antes de construir |
| ↳ [`IDEA.md`](docs/investigacion/IDEA.md) | La idea, el diseño técnico, el guion del demo y el pitch |
| ↳ [`HACKATHON.md`](docs/investigacion/HACKATHON.md) | Reglas, rúbrica, premios y herramientas de la hackathon |
| ↳ [`INVESTIGACION.md`](docs/investigacion/INVESTIGACION.md) | El plan de investigación original |
| ↳ [`notas/`](docs/investigacion/notas/) | Notas detalladas con citas: pi durable, scheduler, runtime, panel y despliegue |

## Por dónde empezar

- **Voy a construir:** [`REQUISITOS.md`](REQUISITOS.md), después la sección "Worker" de [`STACK.md`](docs/investigacion/STACK.md) y [`notas/integracion_pi_durable.md`](docs/investigacion/notas/integracion_pi_durable.md), que explican cómo pausar en un punto seguro y qué no está documentado.
- **Voy a preparar el pitch o el demo:** las secciones 7 y 8 de [`IDEA.md`](docs/investigacion/IDEA.md), y en [`DECISIONES.md`](docs/investigacion/DECISIONES.md) las secciones 2 (competencia), 6 (impacto), 7 (encaje como devtool) y las respuestas para el jurado.
- **Necesito las reglas o la rúbrica:** [`HACKATHON.md`](docs/investigacion/HACKATHON.md).

## En ramas, todavía no en `main`

| Documento | Rama |
|---|---|
| `relevo-propuesta-de-producto.md` | `feat/relevo-demo` |

Al fusionar esas ramas, agregar sus documentos a la tabla de arriba y quitar esta sección.

## Dónde va cada documento

- **Raíz:** este README y `REQUISITOS.md`.
- **`docs/`:** documentación del producto.
- **`docs/investigacion/`:** investigación previa, con sus fuentes.
