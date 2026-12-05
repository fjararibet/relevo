# Agentes Preemptivos

> **Pausa lo que sea. Corre todo.**
> Un scheduler tipo sistema operativo que hace interrumpibles a los agentes de IA, construido sobre **pi durable**.

Hack Infra Futuro 2026 · **Track 05: Infraestructura y Dev Tools** (*agentes en producción · systems · tooling*)

Este documento describe la idea que muestra el video `idea-infrahack.mp4` (1:20, sin audio, 6 secciones animadas) y la baja a un plan concreto. Está actualizado con los resultados de la investigación; el detalle, las fuentes y lo que quedó sin verificar están en `DECISIONES.md` y, para las tecnologías, en `STACK.md`.

---

## 1. Resumen en una frase

Hoy un agente de IA es un proceso que **ocupa su máquina hasta terminar**. Cuando estorba, porque llegó algo urgente, porque hay que desplegar o porque la máquina se cae, solo hay dos salidas: esperarlo o matarlo. Agentes Preemptivos agrega la tercera: como **pi durable guarda un checkpoint en cada paso**, un scheduler puede **pausar** al agente en su próximo checkpoint, **liberar su slot** y **reanudarlo después en cualquier worker** sin perder trabajo.

La misma pausa sirve para tres cosas:

- **Prioridad:** lo urgente no espera detrás de trabajo largo.
- **Deploy:** se vacía un worker para actualizarlo sin matar a sus agentes.
- **Caídas:** si un worker muere, sus agentes siguen en otro desde el último checkpoint.

**Para quién:** el equipo dev que opera agentes en segundo plano (evals, revisión de PR, migraciones) en sus propias máquinas. Instala y se beneficia el mismo equipo.

---

## 2. Recorrido del video, con lo que cambió tras la investigación

El video sigue sirviendo como pieza de difusión. Las secciones 04 y 06 muestran cosas que ya no son parte del producto; si hay tiempo de reeditarlo, son las que hay que cortar.

### 01 · El problema: los agentes ocupan la máquina hasta terminar

- Una máquina (`máquina-1`) tiene un número fijo de **slots para agentes** (4 en el video), ocupados por trabajo de prioridad media o baja.
- Llega **`incident-fix` (P0)** y queda esperando detrás de agentes que no son urgentes. El "19 min" del video es ilustrativo; el número real se mide en el demo.

> *"Una máquina solo puede correr cierta cantidad de agentes a la vez. Cada agente ocupa su slot hasta terminar, así que lo urgente espera."*

Es el mismo problema que resolvieron los sistemas operativos hace 50 años con la **multitarea preemptiva**.

**Qué cambia:** los trabajos del demo pasan a ser de devs: `nightly-evals`, `pr-review`, `migrate-deps` y `incident-fix`.

### 02 · La clave: pi durable guarda un checkpoint en cada paso

- Un agente es una secuencia `modelo → tool → modelo → tool → … → listo`.
- pi durable guarda cada respuesta del modelo y cada resultado de tool antes de mostrarlos.
- Por eso un agente puede **detenerse entre dos pasos** y **seguir donde quedó desde otro proceso**.

**Qué cambia:** el estado no vive en un "almacenamiento compartido". Cada agente guarda su estado **en su propio archivo SQLite**, que un solo proceso puede escribir a la vez. El scheduler decide qué worker lo abre en cada momento.

### 03 · La idea: agentes preemptivos

1. Llega `incident-fix` (P0). Todos los slots están ocupados.
2. El scheduler elige la víctima de menor prioridad, le pide que se pause en su próximo checkpoint y la mueve a **"pausados"**.
3. **El agente urgente corre de inmediato** en el slot liberado.
4. Cuando hay espacio de nuevo, **el agente pausado continúa. No se pierde trabajo.**

**Qué cambia:** nada. Es el corazón del producto y del demo.

### 04 · Concurrencia: miles de agentes en progreso a la vez

El video muestra una grilla de unos 1.000 agentes que se turnan los slots.

**Qué cambia: sale del producto y del demo.** Rotar trabajo en lote hace que todo termine más tarde, y simular 1.000 agentes baja la nota de Funcionalidad. Lo que sí queda de esta sección es una frase verdadera: **un agente pausado no ocupa ningún slot, solo un archivo en disco.**

### 05 · Balanceo de carga: los agentes se mueven a donde hay espacio

- Tres máquinas con distinta carga. El scheduler envía cada agente a la que tenga espacio.
- Migrar es pausar en una máquina y reanudar en otra.

**Qué cambia:** se mantiene, diciendo la verdad sobre el demo: las tres "máquinas" son contenedores separados en un mismo servidor que comparten disco. La migración entre máquinas físicas está diseñada (copiar el archivo a un object storage) pero no es parte del demo.

### 06 · Precios: paga por velocidad, o paga mucho menos

El video muestra dos tiers, "Rápido" y "Preemptivo", como instancias spot.

**Qué cambia: sale del producto.** Un equipo que instala una librería en sus propias máquinas no le paga tiers a nadie. Queda como una marca por trabajo, `preemptible: true | false`, y como argumento de costo: con agentes interrumpibles, la flota puede correr en capacidad interrumpible, que es mucho más barata.

### Cierre

**Agentes Preemptivos — Pausa lo que sea. Corre todo.**
`preempción por prioridad · deploy sin matar agentes · recuperación tras caídas · balanceo de carga` — *construido sobre pi durable*.

---

## 3. Por qué encaja en el Track 05

El reto: *"Armar un demo hoy toma diez minutos, pero llevar código o agentes a producción duele. Construye herramientas o infra que otro equipo instale el lunes."*

| Eje temático del track | Cómo lo toca Agentes Preemptivos |
|---|---|
| **Bloques que todavía duelen** | Colas, prioridades y preempción de agentes: hoy cada equipo los arma a mano, y las colas durables solo ordenan lo que espera. |
| **Agentes sin romper nada** | La pausa ocurre antes de ejecutar una tool, nunca en medio. Un deploy o una caída no pierden trabajo. |
| **Velocidad, costo y memoria** | Un agente pausado solo ocupa un archivo. La flota puede correr en capacidad interrumpible. |
| **Construir y desplegar rápido** | Un SDK y un CLI: envuelves tu agente pi durable, le pones prioridad y listo. `ap drain` vacía un worker para desplegar. |
| **Qué pasó cuando falló** (extra, fuera del MVP) | El log de checkpoints es una traza paso a paso. |

Es infraestructura pura (*systems*): un scheduler, un protocolo de preempción con leases y un pool de workers.

---

## 4. Diseño técnico

### 4.1 Componentes

```
                ┌──────────────────────────────────┐
  submit(job) → │           Scheduler              │ → panel (SSE)
                │  cola por prioridad + leases     │
                │  estado propio en SQLite         │
                │  decide: admitir / preemptar /   │
                │          reanudar / drenar       │
                └───────┬──────────────┬───────────┘
                        │  WebSocket: asignar, pedir pausa, heartbeat
             ┌──────────▼───┐  ┌───────▼──────┐  ┌──────────────┐
             │  worker-1    │  │  worker-2    │  │  worker-3    │
             │  N slots     │  │  N slots     │  │  N slots     │
             │  pi durable  │  │  pi durable  │  │  pi durable  │
             └──────┬───────┘  └──────┬───────┘  └──────┬───────┘
                    └─────────────────┼─────────────────┘
                          ┌───────────▼────────────┐
                          │   Disco compartido     │
                          │ un SQLite por agente   │
                          │ + su directorio de     │
                          │   trabajo              │
                          └────────────────────────┘
```

- **Scheduler:** fuente de verdad de qué agente está en qué slot. Guarda trabajos, cola, leases y heartbeats en su propio SQLite. Es un solo proceso, así que no necesita bloqueos distribuidos. Delante va Caddy, que pone el HTTPS y expone solo el panel y la API pública.
- **Workers:** procesos con N slots, conectados al scheduler por WebSocket sobre la red interna, sin pasar por Caddy. Cada slot ejecuta un agente con pi durable.
- **Disco compartido:** un archivo SQLite de pi durable por agente, más su directorio de trabajo. pi durable no tiene bloqueo entre procesos, así que solo el worker con el lease vigente abre el archivo, y antes de abrirlo toma un candado.
- **Panel:** estático, servido por el scheduler, con datos reales por SSE. El panel no lee los archivos de los agentes: cada worker le reenvía al scheduler el estado de los suyos, que sale de los documentos `pi.live` y `pi.usage` de pi durable.

**Qué es un slot.** Es una unidad de la capacidad que el worker declara, igual que los requests de CPU y memoria en Kubernetes. Lo ocupa un agente con su proceso, su directorio de trabajo y sus tools en ejecución. En el demo, cada contenedor worker tiene un límite real de memoria y los slots salen de ese límite y de la memoria medida por agente. pi durable no publica esa cifra: hay que medirla.

### 4.2 Ciclo de vida de un agente

```
queued ──asignar──▶ running ──pedir pausa──▶ pausing ──gate + close──▶ paused
   ▲                   │                        │                        │
   │                   ├──▶ done / failed       └─ timeout ─▶ close forzado
   │                   │
   │                   └── sin heartbeat ──▶ queued (época + 1)
   └──────────────── hay slot libre: reanudar en cualquier worker ◀──────┘
```

`queued` y `paused` compiten en la misma cola. La única diferencia es que el pausado ya tiene trabajo guardado.

### 4.3 Preempción cooperativa en checkpoints

pi durable no tiene `pause()`. La pausa se arma con piezas que ya trae:

1. **Pedir la pausa.** El scheduler le avisa al worker, que marca al agente.
2. **Detenerse en un límite seguro.** Un hook `beforeTool` revisa la marca. Si está puesta, estaciona la llamada antes de ejecutarla. La respuesta del modelo ya está guardada y ninguna tool queda a medias. El hook solo se evalúa cuando el modelo pide una tool.
3. **Liberar.** El worker espera a que `harness.wake()` indique que ya no queda nada corriendo y confirma con `inspect()` que el agente quedó estacionado y no terminado. Recién entonces cierra el harness, suelta el candado, confirma al scheduler y entrega el lease.
4. **Reanudar.** Otro worker abre el mismo archivo y llama a `resume()`. Reabrir despierta la llamada estacionada.

- **Latencia de preempción:** lo que falte de la generación en curso, más las tools de esa ronda que ya pasaron su gate (corren en paralelo por defecto). Mientras el modelo genera no hay punto de pausa. Si esa respuesta resulta ser la final, el agente termina en vez de pausarse, y el slot se libera igual.
- **Pausa forzada:** si no llega en un plazo, el worker cierra el harness igual. pi durable trata el cierre como una pausa y no como una caída: la llamada al modelo que estaba en vuelo se reenvía. Si en ese momento corre una tool que no es `replay: "safe"` (como el `bash` integrado), la tool se corta y no se repite; al reabrir, el modelo recibe un error `interrupted` y decide qué hacer.
- **Elección de víctima:** el agente interrumpible de menor prioridad.

### 4.4 Política de scheduling

1. **Prioridad con envejecimiento.** Un slot libre va al trabajo de mayor prioridad efectiva (P0 es la más urgente). La prioridad efectiva mejora con el tiempo de espera, para que un P5 no espere para siempre.
2. **Preempción solo hacia arriba.** Si no hay slot y llega algo de prioridad estrictamente mayor que el agente interrumpible de menor prioridad, ese agente se pausa. La comparación usa la prioridad base, no la envejecida: esperar mucho adelanta en la cola, pero no da derecho a expulsar a otro. Nunca se preempta a uno de igual o mayor prioridad, y un agente recién reanudado no se vuelve a pausar hasta completar al menos una ronda.
3. **Colocación y recuperación.** Al reanudar se elige el worker con más slots libres. Si un worker deja de dar heartbeat, sus agentes vuelven a la cola. Drenar un worker es pausar todos sus agentes y dejar de asignarle.

**Propiedad de un agente.** El scheduler entrega un lease por agente con un número de época. En la pausa normal espera a que el worker confirme que cerró antes de reasignar. Tras una caída, el lease vence por falta de heartbeat y la época sube. Además del lease, el candado de archivo es obligatorio: el worker lo toma antes de abrir el archivo del agente y el sistema operativo lo suelta si el proceso muere. Es consultivo, es decir, solo protege de quien también lo pide.

### 4.5 Experiencia de desarrollador (lo que otro equipo instala el lunes)

```ts
import { submit } from "agentes-preemptivos"; // nombre provisional

await submit({
  agent: "nightly-evals",    // nombre de un agente instalado en los workers
  input: { suite: "regression" },
  priority: 4,               // P0..P5
  preemptible: true,         // false: nunca se interrumpe
});
```

```bash
ap worker --store ./agents                    # levantar un worker; los slots salen de su límite de memoria
ap submit incident-fix --priority 0 --no-preempt
ap ps                                         # running / paused / queued
ap pause pr-review && ap resume pr-review
ap drain worker-1                             # vaciar un worker para desplegar
```

El agente se identifica por nombre y no se pasa como objeto. Cualquier worker puede tener que reanudarlo, así que su código (extensiones y tools) tiene que estar instalado igual en todos. Es una inferencia a partir de la regla de pi durable de reinstalar las mismas extensiones tras un reinicio.

El nombre del paquete en npm está sin verificar. Es preferible publicarlo con scope (`@equipo/...`), que no depende de que el nombre esté libre.

**¿Y si mi agente no usa pi durable?** El scheduler habla con una interfaz de tres métodos, y pi durable es el primer adaptador:

```ts
interface Runner {
  start(job: Job): Promise<void>;
  requestPause(jobId: string): Promise<void>; // se detiene en su próximo checkpoint
  resume(jobId: string): Promise<void>;       // en cualquier worker
}
```

El siguiente adaptador natural es LangGraph, que ya permite detener un grafo entre nodos y reanudarlo desde otro proceso. No es parte del MVP.

---

## 5. Riesgos y preguntas honestas

- **Nada de esto se ha ejecutado todavía.** El diseño sale de leer la documentación de pi durable 1.8.0. Lo primero al construir son las catorce pruebas de `STACK.md`.
- **Versión de pi durable.** La API es experimental y cambia sin aviso: 24 versiones en menos de tres meses. Hay que fijar la versión exacta 1.8.0, y todos los workers tienen que correr esa misma versión con las mismas extensiones: pi durable migra el formato del archivo al abrirlo, así que un archivo tocado por una versión más nueva no vuelve atrás. El hook que usamos para pausar existe desde hace dos semanas; si falla, se usa solo la pausa forzada con tools declaradas seguras de repetir. Las tools integradas no lo están: habría que envolverlas o reemplazarlas por tools propias.
- **Efectos secundarios de las tools.** La pausa normal ocurre antes de una tool, nunca en medio. Si un worker muere en medio de una tool, o la pausa forzada la corta, pi durable solo la repite si está marcada `replay: "safe"`; de las demás le avisa al modelo que quedaron interrumpidas.
- **Disco local.** El directorio de trabajo del agente tiene que estar en el disco compartido. Entre máquinas físicas distintas habría que copiarlo junto con el archivo de estado; eso no está en el demo.
- **Doble dueño.** pi durable no rechaza escrituras de un worker que perdió su lease, y el fallo conocido no es un error limpio: el archivo queda dañado (issue 10811 de pi: un documento ilegible y un proceso que agotó la memoria). El lease más el candado de archivo, que es obligatorio, lo cubren en un mismo servidor. Queda un riesgo residual, porque un lease puede vencer con el worker todavía vivo y pi durable no comprueba la época. Entre máquinas haría falta más.
- **Costo de reanudar.** El agente ya envía su contexto completo en cada paso, así que pausar no agrega un envío. El costo extra real es perder la caché de prompts del proveedor si la pausa es larga, y repetir una llamada si la pausa fue forzada.
- **Evidencia del dolor.** "Lo urgente espera detrás de un lote" solo aparece en blogs de terceros. Lo mejor documentado es que un deploy cancela los runs en curso. Hay que conseguir una cita real en la hackathon.

---

## 6. Plan de construcción

### Paso cero
Las catorce pruebas de `STACK.md`, en dos tandas que corren en paralelo. La tanda A define si la pausa es cooperativa o forzada y se hace con el proveedor `faux`, sin gastar. La tanda B valida el entorno: Mistral, la VM, el servidor y la memoria por agente. Las pruebas 1 y 2 definen la arquitectura; el scheduler no se empieza hasta tenerlas.

### MVP (imprescindible para la demo)
1. Worker con pi durable: correr un agente, pausarlo antes de una tool, cerrarlo y reanudarlo desde otro proceso.
2. Scheduler con cola por prioridad, slots por worker, leases con época y preempción de la víctima de menor prioridad.
3. Tres workers como contenedores en un mismo servidor, compartiendo disco: reanudación en **otro** worker.
4. Drenar un worker (`ap drain`) y recuperación cuando un worker deja de dar heartbeat.
5. Panel en vivo: slots por worker, cola, pausados y la espera del trabajo urgente con y sin preempción.
6. Agentes de ejemplo reales y cortos, con trabajos de devs (evals, revisión de PR, hotfix), usando Mistral (`mistral-small-latest`). Velum queda como alternativa si confirman una API compatible con OpenAI. Además, un modo `faux` (el proveedor falso de pi-ai, con respuestas guionadas) para desarrollar sin gastar y para hacer el demo sin red.

### Extras
- Segundo tope por API key, además del tope por worker.
- Migración entre máquinas físicas copiando el archivo a un object storage.
- `ap trace <job>`: replay paso a paso desde los checkpoints.

### Fuera de alcance
- Tiers de precio, time-slicing y la demo de 1.000 agentes.
- Modo gateway y adaptadores para otros frameworks.
- Multi-tenant, auth, billing real y autoscaling de máquinas.

---

## 7. Guion de la demo en vivo (≈3 min, para la mesa de jueces)

1. **Problema (20 s):** la flota nocturna ocupa todos los slots. Se manda `incident-fix` P0 en modo "sin preempción" y queda esperando.
2. **Preempción (40 s):** se activa el scheduler. La víctima se pausa en su checkpoint y el incidente arranca. El panel muestra la espera medida en ambos modos.
3. **Nada se pierde (30 s):** el incidente termina y la víctima se reanuda desde el paso exacto donde quedó, **en otro worker**.
4. **Deploy (30 s):** `ap drain worker-1`. Sus agentes se pausan, pasan a los otros workers, y el worker se reinicia con una versión nueva de nuestro código. La versión de pi durable y las extensiones no cambian.
5. **Caída (20 s):** `kill -9` a un worker. Sus agentes reaparecen en otro tras unos segundos: lo que tarda en vencer el lease más el reintento de pi durable. Esa espera se narra.
6. **Cierre (20 s):** "Las colas durables deciden quién espera. Nosotros decidimos quién se pausa." Y el comando para instalarlo.

Frase honesta si preguntan por las máquinas: "Los tres workers son contenedores separados en un mismo servidor que comparten disco. La migración entre máquinas físicas está diseñada, pero no es parte del demo."

Para que las escenas 4 y 5 se vean como se cuentan:

- **Deploy:** definir `stop_grace_period` mayor que el plazo de la pausa forzada. Docker manda SIGKILL 10 s después del SIGTERM por defecto, y un drenaje lento se vería como una caída.
- **Caída:** el worker que se mata no puede tener reinicio automático, o revive antes de que el panel muestre la migración. La espera visible es el vencimiento del lease más el backoff de `settings.retry`, que parte en 2.000 ms.

Respaldos por si falla la red: el mismo compose en la laptop con el modo `faux`, y un video grabado del demo.

---

## 8. Pitch frente a la rúbrica

| Peso | Criterio | Argumento |
|---|---|---|
| **35%** | Impacto | Un agente largo hoy solo se puede esperar o matar. La documentación oficial de LangChain reconoce que desplegar una versión nueva cancela los runs en curso. Con preempción, el equipo de guardia no espera detrás de su flota nocturna y un deploy no pierde trabajo. El número se mide en el demo. |
| **25%** | Creatividad | Traslada la multitarea preemptiva de los sistemas operativos a agentes de IA. Temporal, Inngest, Hatchet y DBOS ordenan lo que está en cola; no encontramos a nadie que pause un agente en curso para darle su lugar a otro. En el repo de pi hay un issue abierto que pide justamente poder drenar al apagar (12512): es evidencia de demanda, no un respaldo oficial. |
| **25%** | Funcionalidad | Demo de punta a punta con agentes reales: preempción, reanudación en otro worker, drenaje para desplegar y recuperación tras matar un worker. |
| **15%** | Complejidad técnica | Scheduler con leases y épocas para que dos workers nunca corran el mismo agente, preempción cooperativa con cierre forzado de respaldo, colocación y recuperación sobre ejecución durable. |

**Pitch de 30 segundos:**
> "Un agente de IA largo ocupa su máquina hasta terminar. Si estorba, porque llegó un incidente, porque hay que desplegar o porque la máquina se cae, hoy solo puedes esperarlo o matarlo. Nosotros construimos la tercera opción: como pi durable guarda un checkpoint en cada paso, nuestro scheduler pausa al agente en segundos, le da su lugar al urgente y lo reanuda después en otro worker sin perder nada. Las colas durables deciden quién espera; nosotros decidimos quién se pausa. Se instala en una tarde. Pausa lo que sea. Corre todo."

**Quién lo instala y quién se beneficia:**
> "Lo instala en una tarde quien mantiene los agentes del equipo. Desde ese día, quien está de guardia no espera detrás de la flota nocturna, y un deploy no le mata el trabajo a nadie."

Las respuestas de una frase a las seis preguntas probables del jurado están en `DECISIONES.md`.

---

## 9. Requisitos de entrega (no olvidar)

- [ ] Elegir el **Track 05** en hackinfrafuturo.cl/tracks (un clic lo bloquea para todo el equipo). No hay un plan B que encaje bien.
- [ ] Proyecto **publicado online** antes del **domingo 6/12 a la 1:00 PM**.
- [ ] **Evidencia pública** en alguna red social.
- [ ] Demo en vivo funcionando de punta a punta para la Fase 1 (mesas).
- [ ] Revisar en la plataforma, que está detrás de un login de Discord: dónde se entrega, si exigen repo o URL desplegada, y si hay reglas sobre material hecho antes del evento.
- [ ] Reclamar los USD 40 de Mistral y activar el pago por uso; sin eso la API no responde.
