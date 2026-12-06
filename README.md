# Scheduler de Agentes

Un scheduler para agentes de IA sobre [Pi Durable](https://github.com/earendil-works/pi/tree/main/packages/durable). Cuando llega una solicitud urgente y no quedan cupos, una ejecución de fondo cede el suyo en un punto seguro y se reanuda después, sin perder trabajo.

Proyecto para Hack Infra Futuro 2026, Track 05 (Infraestructura y Dev Tools). Entrega: domingo 6 de diciembre a la 1:00 PM.

## Ejecutar

Con Node.js 22.19 o posterior:

```sh
npx relevo-ai
```

Por defecto el servidor escucha en `127.0.0.1:3000`: solo responde en la misma máquina. Abrir la dirección que imprime el servidor: muestra la flota (`/relevo.html`). El panel anterior sigue en `/index.html`. Se puede elegir el puerto con `PORT` y el directorio de las bases con `DATA_DIR` (por defecto, `~/.relevo`). Ejecutar una sola instancia por directorio. El modelo de prueba corre localmente sin credenciales.

Para instalarlo una vez y lanzarlo después con `relevo-ai`, usar `npm install -g relevo-ai`.

### Desde el repositorio

```sh
npm ci
npm start
```

Con Node.js 24.12 o posterior, el servidor corre directo desde `src/` y guarda las bases en `./data`. `npm run build` compila a `dist/` lo que se publica en npm.

### Abrirlo desde otro equipo o detrás de un dominio

| Variable | Efecto |
| --- | --- |
| `HOST` | Interfaz en la que escucha. Con `HOST=0.0.0.0` responde en toda la red: abrir `http://<IP-del-servidor>:3000`. |
| `ACCESS_TOKEN` | Clave compartida, de 16 caracteres o más. Con ella, el panel pide la clave antes de mostrar nada y la API exige `Authorization: Bearer <clave>`. |
| `PUBLIC_ORIGIN` | Origen público cuando hay un proxy o un dominio delante, por ejemplo `https://agentes.ejemplo.cl`. Admite varios, separados por comas. |

```sh
HOST=0.0.0.0 ACCESS_TOKEN="$(openssl rand -hex 24)" npm start
```

Sin `ACCESS_TOKEN`, cualquiera que alcance el puerto puede lanzar agentes, cambiar la política y gestionar las credenciales de los proveedores. Al escuchar en la red sin clave, el servidor lo avisa al arrancar.

## Cupos para aplicaciones externas

La [API de sesiones externas](docs/chapters/api.md#sesiones-externas) permite pedir un turno, esperar en cola y devolver el permiso. Esta versión cambia el esquema de `queue.sqlite`. Para probarla, conserva el directorio de datos anterior e inicia el servicio con un `DATA_DIR` nuevo. El servidor genera las bases al arrancar. Esta versión no migra ejecuciones previas.

Consulta [cómo integrar un lanzador, qué ocurre entre equipos y las historias de usuario](docs/producto/AGENTES-EXTERNOS.md).

## Panel Relevo en Pi

Desde la raíz del proyecto, abre Pi con `pi -e ./extensions/relevo.js` y escribe `/relevo` en su menú de comandos. Para cargarlo en todas las sesiones nuevas, instálalo desde npm con `pi install npm:relevo-pi`; durante el desarrollo puedes instalar el directorio local con `pi install ./extensions`. Inicia el servidor con `npm start`. El panel usa `http://127.0.0.1:3000`; configura `RELEVO_URL` para otra dirección y `RELEVO_TOKEN` si el servicio requiere una clave.

Usa ←→ para ajustar el objetivo de CPU total del equipo entre 1 % y 100 %. Un paso a la derecha de 100 % selecciona «Sin objetivo». Enter guarda el valor y Esc descarta la edición. Con ↑↓ puedes configurar por separado la memoria disponible mínima en MiB y los cupos mínimos y máximos. Cada TUI de Pi con la extensión cargada pide un cupo antes de cada turno. Si está en cola, muestra «Relevo · esperando cupo». Esc cancela la espera. La respuesta y las herramientas siguen en el chat; al terminar el turno, el cupo queda libre. Consulta la [guía para probarlo con dos terminales](docs/producto/EXTENSION-PI.md#probar-con-dos-terminales).

En Pi, `/demo` lanza diez agentes en bucle y configura el scheduler compartido con diez cupos, mínimo cero y sin objetivos de CPU o RAM. Con los diez trabajando, los datos suman 10,78 GiB más la memoria de Pi. Para reducir la carga en vivo, abre `/relevo` y ajusta **Memoria disponible mínima (MiB)**. Si falta memoria, Relevo reduce los cupos. Al terminar su ciclo, cada agente que queda en cola libera sus datos y los vuelve a cargar al recuperar un cupo. Borra el objetivo para volver a la carga inicial. Observa la cola en `/relevo threads` y los ciclos en `/resume`.

`/kill` detiene todos los agentes lanzados por Relevo en el perfil local, incluidos los ajenos a la demo, y mueve sus historiales fuera de `/resume`. Los archivos quedan en `relevo-jobs/archivadas` dentro del directorio del perfil de Pi. Si estás observando un agente en vivo, pulsa Esc para volver al chat antes de ejecutar el comando.

En Pi, `/priority` permite elegir la prioridad del chat actual. También puedes escribir `/priority 10`. El rango va de 0 (más urgente) a 100 (menos urgente) y el valor inicial es 50. La elección se guarda en la conversación. Los servidores actuales actualizan también el turno en cola y los anteriores aplican el cambio desde el próximo turno.

Desde la TUI, `/relevo threads` abre el monitor del scheduler. También puedes elegir **Ver threads** en `/relevo`. La lista se actualiza cada dos segundos. Pulsa Tab para ver quién está en ejecución, esperando cupo, inactivo o pausado. Escribe para buscar dentro del filtro. Selecciona una fila con las flechas. Pulsa Ctrl+O para abrir su conversación en esta TUI o Enter para ver los detalles. Desde la ficha, Enter también abre la sesión si hay historial local. Los hijos de la skill muestran el nombre guardado en Pi cuando está disponible en este equipo.

Usa `/resume` para ver en vivo la respuesta y la actividad de herramientas de un agente en curso. Para enviar una corrección, pulsa Ctrl+S, escribe y confirma con Enter. Dentro de ese editor, Ctrl+C interrumpe el turno y permite continuar en el mismo chat. [Agentes en segundo plano](docs/producto/EXTENSION-PI.md#agentes-en-segundo-plano).

## Agentes con modelos reales

Los proveedores se conectan en Ciruela, en [Configuración → Proveedores](http://127.0.0.1:3000/configuracion.html#proveedores). La lista trae los 41 proveedores de pi-ai que un agente puede usar, con búsqueda por nombre, y muestra cuáles están conectados y cómo. Según el proveedor, la conexión es de una de estas formas:

- **API key.** Un campo y «Guardar». Es la forma de la mayoría: OpenAI, Anthropic, Google, Mistral, Groq, DeepSeek, xAI y los demás.
- **Por preguntas.** Amazon Bedrock, Google Vertex AI, Azure y los dos proveedores de Cloudflare piden más de un dato (por ejemplo, la clave y el ID de la cuenta). «Conectar» los pide de a uno.
- **Inicio de sesión.** Solo donde el proveedor lo destina a herramientas de terceros: Sign in with ChatGPT, que usa la suscripción, y las cuentas de OpenRouter y Radius. La página muestra el enlace de autorización y, si hace falta, la pregunta que hay que responder. Se puede cancelar.

Anthropic prohíbe usar Claude Pro/Max fuera de sus productos, así que solo acepta API key. Lo mismo rige para GitHub Copilot, Kimi, Meta y xAI: su inicio de sesión se hace pasar por el cliente oficial del proveedor y no consta que lo permitan a terceros. La regla está en `src/proveedores.ts`, junto con los dos proveedores de pi-ai que no se ofrecen: `openai-codex`, reemplazado por Sign in with ChatGPT, y `typesafe`, que no tiene modelos de conversación.

También sirven las variables de entorno de pi-ai, como `OPENAI_API_KEY`: el proveedor aparece conectado con las credenciales del servidor.

**Solo se ofrecen los modelos que la cuenta puede usar.** Con una sesión de ChatGPT, OpenAI atiende los modelos del plan y rechaza el resto. El servidor consulta el catálogo de la cuenta donde el proveedor lo informa: OpenAI con sesión (`GET /v1/models`), OpenRouter (`GET /models/user`) y Radius. En los demás lo aprende del primer rechazo: la ejecución falla con el motivo en español, el modelo deja de ofrecerse y lanzar con él devuelve un error. Configuración lista los modelos rechazados y permite volver a ofrecerlos, por ejemplo tras cambiar de plan. Al cambiar la credencial se olvida todo lo aprendido con la anterior.

En `DATA_DIR`, con permisos 0600, quedan `credenciales.json`, `catalogos.json` (el catálogo de cada cuenta) y `modelos-rechazados.json`. Pi Durable solo guarda el nombre del modelo, así que las credenciales se pueden cambiar sin afectar las ejecuciones y sobreviven al reinicio.

Desde Ciruela, «Lanzar ejecución» ofrece esos modelos. En el panel anterior, el botón del modelo de «Nuevo agente» abre un selector con búsqueda y «Conectar proveedor» abre la misma lista de proveedores. La página recuerda el último modelo elegido y `⌘/Ctrl + Enter` lanza. Los pasos son el máximo: el agente termina antes si responde. Su única herramienta es `anotar`, sin efectos externos.

Pi reintenta los errores pasajeros tres veces (2-8 s) conservando el cupo. Si siguen, o si el proveedor informa un límite de uso del plan, la ejecución queda en espera durable con retroceso exponencial (30 s a 15 min), libera su cupo y repite el paso al despertar. «Despertar» en «Ejecuciones» adelanta el reintento.

## Herramientas de los agentes

Sin configurar nada, un agente solo puede dejar avances con `anotar`. Para que lea y escriba archivos, ejecute comandos o use servidores MCP, crea `DATA_DIR/herramientas.json` y reinicia:

```json
{"tools": ["read", "write", "edit", "bash"], "mcpServers": {}}
```

Con `bash`, un agente puede ejecutar cualquier comando con el usuario del servicio. La [guía de herramientas](docs/chapters/herramientas.md) explica cada campo, cómo elegirlas por ejecución y qué límites tienen.

## Observar la preempción

Con la política por defecto:

1. Ajustar el límite a **1**.
2. Lanzar un agente **de fondo**, con **2 pasos** y **5.000 ms por paso**.
3. Durante su primer paso, lanzar un agente **urgente** de **1 paso**.
4. Seguir ambos identificadores en el historial. Al guardar el primer paso, el agente de fondo cede el cupo. El urgente ejecuta su paso y termina. El de fondo recupera el cupo y empieza su segundo paso.

## Cambiar la política

Cada ejecución tiene una prioridad de 0 a 100 y el menor número es el más urgente. El scheduler no conoce otra clase de urgencia: «Urgente» (0) y «De fondo» (100) son atajos del panel. Los lotes de prueba y las ejecuciones de aplicación (`POST /api/runs`) compiten bajo las mismas reglas.

La política de scheduling es global y se cambia en vivo desde el panel o con `POST /api/policy`. Se puede elegir una receta, como «FIFO puro», «Round-robin» o «Reparto ponderado», o editar cada una de sus cinco decisiones: el reparto entre prioridades, el desempate dentro de una prioridad, la preempción, el lugar al que vuelve quien cede y las reservas. Por defecto rige «Preempción, retoma primero»: lo más urgente desplaza en el siguiente punto seguro y la ejecución desplazada vuelve a su lugar original.

El panel también permite fijar objetivos de CPU y memoria para la máquina. El scheduler recorta o devuelve cupos según las mediciones. La [guía de políticas](docs/chapters/politicas-de-scheduling.md) describe cada opción.

## Probar la recuperación

Elegir 8 cupos y lanzar 1.000 agentes de fondo de dos pasos con espera después del primero. Usar una duración corta para acelerar la carga. Al quedar todos en espera, deben verse ocho cupos disponibles. Reiniciar con el mismo directorio y despertar un identificador desde la página. Los otros 999 deben seguir esperando.

## Verificar

```sh
npm run check
```

Para ensayar un temporizador, indicar el paso de espera y la duración en «Despertar tras (ms)». El scheduler conserva su hora de vencimiento en SQLite. Dejar la duración vacía permite despertar el agente manualmente desde «Ejecuciones».

Los lotes admiten de 1 a 1.000 agentes, de 1 a 100 pasos, una prioridad de 0 a 100 y hasta 64 cupos. Un límite de 0 cupos pausa las admisiones. La duración de cada paso se elige entre 1 ms y 60 s. El plazo opcional cuenta desde que se envía el lote e incluye el tiempo en cola.

## Persistencia y puntos seguros

El servidor mantiene dos bases en el mismo directorio. `queue.sqlite` registra el orden de la cola, las prioridades, la política, los cupos, los plazos y el historial. `pi.sqlite` conserva las conversaciones, los resultados, las esperas y las señales de Pi Durable. Para recuperar una instalación se necesitan ambas bases.

Cada paso impar es una llamada al modelo local y cada paso par es una ronda de una herramienta simulada. El runtime comprueba que Pi haya guardado el punto seguro antes de devolver el cupo. Al arrancar, el scheduler reconcilia cada autorización pendiente contra Pi antes de admitir otro paso. Un permiso identificado por ejecución y paso evita duplicaciones. El simulador incluye una herramienta repetible y otra que Pi marca como interrumpida si el proceso cae durante su ejecución.

El panel consulta el historial una vez por segundo. Los identificadores y números de paso permiten comprobar el orden aunque varias acciones ocurran entre dos actualizaciones. La consulta trae solo lo más reciente: los eventos y las ejecuciones terminadas anteriores se cargan con «Cargar anteriores». Las ejecuciones terminadas se borran, con sus eventos, a los 30 días. `RETENTION_DAYS` cambia el plazo y `0` desactiva el borrado.

## Documentación

El [sitio estático](docs/site/index.html) se construye con **mdBook 0.5.2**. Edita los capítulos en `docs/chapters/` y su orden en [SUMMARY.md](docs/chapters/SUMMARY.md).

Desde la raíz del repositorio:

```sh
cargo install mdbook --version 0.5.2 --locked
mdbook build docs
```

Con mdBook instalado, `npm run docs:build` ejecuta la misma compilación. Para editar con recarga automática, usa `mdbook serve docs --hostname 127.0.0.1 --port 8001`. Para publicar, sirve el contenido de `docs/site/` o configura `mdbook build docs` como comando de compilación y `docs/site` como directorio de salida. Incluye el sitio regenerado en el commit de cada cambio a la guía.

[Guía de inicio](docs/chapters/index.md) · [Referencia HTTP](docs/chapters/api.md) · [Herramientas](docs/chapters/herramientas.md) · [Políticas de scheduling](docs/chapters/politicas-de-scheduling.md)

| Documento | Qué responde |
|---|---|
| [`docs/producto/PRODUCTO.md`](docs/producto/PRODUCTO.md) | **Qué es y qué hace hoy.** Definiciones, lo que hace el producto y cómo se comprobó |
| [`docs/`](docs/chapters/index.md) | **Cómo se usa.** Guía de inicio, referencia HTTP, políticas y API del scheduler. Se publica como sitio en `docs/site/` |
| [`docs/producto/IDEA.md`](docs/producto/IDEA.md) | **Qué es y cómo se presenta.** Propuesta, uso desde otra aplicación, demo, pitch y siguientes pasos |
| [`docs/producto/BACKLOG.md`](docs/producto/BACKLOG.md) | **Qué falta.** Lo pendiente, con la decisión tomada sobre cada punto |
| [`validacion/`](validacion/) | Simulador de políticas (`sim.py`) y benchmark de Pi Durable, con sus resultados |

## Monitor local de Ciruela

![Matriz de la flota con ejecuciones activas, en cola y esperando señal](docs/producto/imagenes/flota-ciruela.png)

Para probar la maqueta con cinco tareas iniciales de ejemplo, usa Node.js 24.12 o posterior y ejecuta desde la raíz del repositorio:

```sh
npm ci
HOST=127.0.0.1 PORT=3019 DATA_DIR=./data/flota-ejemplos SAMPLE_FLEET=1 npm start
```

Abre [la flota local](http://127.0.0.1:3019/relevo.html). Selecciona una celda para ver su ficha de uso y su costo, abrir el chat, pausar y reanudar la ejecución, cambiar su prioridad o cancelarla. El botón «Drenar» deja de entregar pasos y avisa cuando es seguro reiniciar. La vista [Configuración](http://127.0.0.1:3019/configuracion.html) edita la política de scheduling y los objetivos de la máquina, conecta los proveedores de modelos y muestra el orden de la cola. Los casos son ficticios y funcionan sin credenciales. Los recursos que muestra la pantalla corresponden al equipo donde corre el servidor.

Con el servidor iniciado, abrir `/relevo.html` en el mismo origen. Ejemplo local: `HOST=127.0.0.1 PORT=3017 npm start` y `http://127.0.0.1:3017/relevo.html`. El monitor no consulta con temporizador: sigue los avisos de `/api/stream`, que traen el estado cuando cambia y el bloque `host` cada dos segundos, incluso con los objetivos de CPU y memoria desactivados. La primera muestra de CPU requiere dos lecturas de los contadores. En Linux se utiliza MemAvailable. En macOS se estiman los bytes disponibles sumando páginas libres y respaldadas por archivos según vm_stat. El panel y el umbral de admisión comparten la lectura. Si no está disponible, se usa la memoria libre de Node. Las ejecuciones y eventos proceden del directorio SQLite del servidor. El botón de lote utiliza el modelo local de prueba y no necesita credenciales.

## Presentar en una máquina, sin credenciales

Desde este checkout, arranca una instancia separada para los ejemplos con un directorio exclusivo:

```sh
PORT=3018 DATA_DIR="$PWD/data/presentacion" npm start
```

Abre http://127.0.0.1:3018/presentar.html. En **Prioridad**, inicia la demostración: una auditoría P90 consulta el primer lote; una consulta P25 lee la factura F-8472, y la auditoría continúa desde el lote siguiente. La demostración supone la política por defecto, en la que lo más urgente desplaza. En **Espera humana**, confirma la revisión una vez que la consulta haya respondido. En **Chat y herramientas**, prepara una ejecución Pi, abre su chat y sigue el recorrido. Los tres casos usan agentes de Pi Durable con el modelo local de prueba, que es determinista, y nueve facturas ficticias. Se lanzan con `POST /api/batches` y el campo `sample`. Cada nueva tanda crea ejecuciones en SQLite; no borra el historial.

### Tres casos para probar en la matriz

En una instancia de ejemplo (`SAMPLE_FLEET=1`), abre `/relevo.html` y selecciona **Matriz**. Los botones aparecen sobre el diagrama del host. Usa una flota de ejemplo con cupos disponibles y sin otros trabajos en curso o en cola.

- **Rotar agentes** lanza al menos seis tareas con P50. Comparten los cupos en turnos de un paso hasta completar cuatro pasos cada una.
- **Trabajo entrante** llena los cupos con migraciones del SDK P90. Mientras trabajan, entra una solicitud simulada de integración continua o de calidad. Su origen y su título aparecen cuando se recibe. Asigna un valor de 0 a 100 para admitirlo. Si eliges un número menor que 90 mientras las migraciones ocupan los cupos, verás el relevo. La matriz muestra qué migración cedió, qué guardó y en qué paso retomó.
- **Preparar reunión** inicia tareas simuladas y muestra los controles del host. Elige el objetivo de CPU y el mínimo de RAM disponible, y pulsa **Aplicar límites**. **Terminar reunión y restaurar recursos** recupera los valores anteriores y deja terminar las tareas pendientes.

Los dos primeros ejemplos restauran la política anterior al acabar, salvo que se haya cambiado entretanto. En el tercero el host mide la presión real del equipo. Los objetivos regulan cuántos pasos admite el scheduler. No imponen cuotas de CPU o memoria al proceso del sistema operativo.

**Reiniciar demo** detiene los trabajos del ejemplo seleccionado, descarta su solicitud pendiente y recupera los límites anteriores si había una reunión en curso. El historial sigue disponible en «Todos los estados».
