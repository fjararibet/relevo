# Políticas de scheduling

La política decide cómo se reparten los cupos entre las ejecuciones listas. Es global por instalación y se puede cambiar en cualquier momento, desde el panel o por HTTP. Rige por igual a las ejecuciones de aplicación (`POST /api/runs`) y a los lotes de prueba.

El scheduler solo conoce la prioridad numérica de cada ejecución: un entero de 0 a 100, donde el menor número es el más urgente. «Urgente» (0) y «de fondo» (100) son etiquetas para personas.

La política se aplica al conceder el primer paso de una ejecución y cada vez que una ejecución llega a un punto seguro. Un paso en curso conserva su cupo hasta terminar o entrar en espera durable.

## Las cinco decisiones

Una política combina cinco decisiones independientes. No admite código propio.

| Decisión | Campos | Qué resuelve |
| --- | --- | --- |
| [1. Entre prioridades](#1-entre-prioridades) | `priority`, `bands`, `agingSeconds` | Quién gana el cupo cuando compiten prioridades distintas. |
| [2. Dentro de la misma prioridad](#2-dentro-de-la-misma-prioridad) | `order` | Criterios de desempate, en orden. |
| [3. Preempción](#3-preempción) | `preempt`, `quantum`, `maxPreemptions` | Cuándo cede la ejecución que ya tiene un cupo. |
| [4. Al ceder](#4-al-ceder) | `resume` | A qué lugar de la cola vuelve. |
| [5. Reservas](#5-reservas) | `reservations` | Cupos que solo pueden usar las prioridades más urgentes. |

## Configuración

`GET /api/policy` devuelve la política vigente y las recetas. `POST /api/policy` la reemplaza. El núcleo expone `scheduler.getPolicy()` y `scheduler.setPolicy(policy)`. `GET /api/state` también la incluye en el campo `policy`. El panel permite elegir una receta y editar cada decisión.

Esta es la política por defecto:

```json
{
  "priority": "strict",
  "bands": [],
  "agingSeconds": 0,
  "order": ["arrival"],
  "preempt": true,
  "quantum": 0,
  "maxPreemptions": 0,
  "resume": "original",
  "reservations": []
}
```

| Campo | Valores | Por defecto |
| --- | --- | --- |
| `priority` | `"strict"`, `"ignore"` o `"weighted"`. | `"strict"` |
| `bands` | Hasta 10 tramos `{ "upTo", "turns" }`. `upTo` de 0 a 100, en orden creciente y con el último en 100. `turns` de 1 a 1.000. `weighted` exige al menos dos tramos. | `[]` |
| `agingSeconds` | De 0 a 86.400. Cero desactiva el envejecimiento. | `0` |
| `order` | Lista sin repetir de `"arrival"`, `"deadline"`, `"cache"` y `"leastSteps"`. | `["arrival"]` |
| `preempt` | `true` o `false`. | `true` |
| `quantum` | De 0 a 100 pasos. Cero desactiva la rotación. | `0` |
| `maxPreemptions` | De 0 a 1.000. Cero es sin tope. | `0` |
| `resume` | `"original"` o `"tail"`. | `"original"` |
| `reservations` | Hasta 10 reservas `{ "slots", "maxPriority" }`. `slots` de 1 a 64 y `maxPriority` de 0 a 99, sin repetir el corte. | `[]` |

Un campo omitido toma su valor por defecto, no el vigente. Por eso `{}` restablece la política por defecto. Un campo desconocido o un valor fuera de rango devuelve 400 y la política no cambia.

```sh
curl -s http://127.0.0.1:3000/api/policy \
  -H 'Content-Type: application/json' \
  -d '{"resume":"tail","maxPreemptions":3,"reservations":[{"slots":1,"maxPriority":49}]}'
```

La política nueva rige desde la siguiente concesión. Los pasos en curso conservan su cupo. La política se guarda en SQLite y sobrevive al reinicio.

## Recetas

Una receta es una combinación con nombre. `GET /api/policy` devuelve cada una con `id`, `name`, `description` y su `policy` completa. Para aplicarla, envía esa `policy` a `POST /api/policy`. Después puedes cambiar cualquier campo.

| `id` | Nombre | Diferencia con la política por defecto |
| --- | --- | --- |
| `resume-first` | Preempción, retoma primero | Ninguna. Es la política por defecto. |
| `resume-last` | Preempción, cola al final | `resume: "tail"`. |
| `no-preemption` | Prioridad sin preempción | `preempt: false`. |
| `fifo` | FIFO puro | `priority: "ignore"` y `preempt: false`. |
| `weighted` | Reparto ponderado | `priority: "weighted"`, con 4 turnos para el tramo 0–49 y 1 para el tramo 50–100. |
| `round-robin` | Round-robin | `priority: "ignore"` y `quantum: 1`. |
| `deadline` | Por vencimiento | `order: ["deadline", "arrival"]`. |
| `cache` | Por caché | `order: ["cache", "arrival"]`. |
| `short-first` | Tareas cortas primero | `order: ["leastSteps", "arrival"]`. |

Las cuatro primeras equivalen a políticas que compara el simulador `validacion/sim.py`.

## 1. Entre prioridades

| `priority` | Quién recibe el cupo |
| --- | --- |
| `strict` | La ejecución lista con el número más bajo. |
| `ignore` | La prioridad no ordena la cola ni desplaza a nadie. Solo cuentan los criterios de `order`. |
| `weighted` | Cada tramo de prioridades recibe una cantidad de turnos por ciclo. |

### Reparto ponderado

`bands` divide la escala en tramos contiguos. Cada tramo empieza donde termina el anterior y llega hasta `upTo` inclusive. El primero empieza en 0 y el último llega a 100. `turns` es la cantidad de pasos que recibe el tramo en cada ciclo. Con `[{ "upTo": 49, "turns": 4 }, { "upTo": 100, "turns": 1 }]`, las prioridades 0–49 reciben cuatro pasos por cada paso de las prioridades 50–100.

- **Un turno es un paso.** Los turnos miden concesiones. La fracción de tiempo depende de la duración de cada paso.
- **Un cursor recorre el ciclo.** Primero los turnos del primer tramo, después los del segundo, y así hasta volver a empezar. Recibe el cupo el tramo al que corresponde el turno actual.
- **Cada tramo propone una candidata.** Es la primera ejecución en cola dentro del tramo, elegida como en `strict`: menor número y después `order`. En un punto seguro, el tramo de la ejecución que tiene el cupo propone a quien gane la [preempción](#3-preempción) entre ella y la primera en cola de ese tramo.
- **Un tramo sin candidata se salta.** El cursor pasa al inicio del siguiente tramo que tenga una.
- **Con un solo tramo candidato no se gasta turno.** Ese tramo recibe el cupo y el ciclo conserva su posición.
- **Con dos o más, cada concesión gasta un turno.** También la que deja continuar a la ejecución que ya tenía el cupo. Con varios cupos, las concesiones se cuentan en su orden global.
- **Ceder el turno a otro tramo es un desplazamiento.** Si el turno corresponde a otro tramo, la ejecución cede en su punto seguro y suma un desplazamiento.
- **Sin preempción, el reparto solo rige los cupos libres.** Con `preempt: false`, o cuando la ejecución agotó `maxPreemptions`, conserva su cupo y no gasta turnos.

SQLite guarda el cursor junto con la concesión. Cambiar `priority` o `bands` inicia un ciclo nuevo. Cambiar cualquier otro campo conserva la posición.

Ejemplo con un cupo, la receta `weighted` recién aplicada y todas las ejecuciones en cola antes de la primera concesión: seis ejecuciones de prioridad 0 con un paso (U1 a U6) y una de prioridad 100 con tres pasos (F): el orden de los pasos es U1, U2, U3, U4, F, U5, U6, F, F.

### Envejecimiento

Con `agingSeconds` mayor que cero, una ejecución en cola compite como si su prioridad mejorara un punto por cada `agingSeconds` segundos completos de espera, hasta llegar a 0. Dos ejecuciones con los mismos puntos siguen desempatando por `order` y por llegada.

- El tiempo se cuenta desde la última entrada en la cola: al llegar, al despertar o al ceder. Al recibir un cupo, la ejecución vuelve a competir con su número propio.
- Solo cambia el orden de la cola. El número guardado, el tramo del reparto ponderado y el corte de las reservas usan siempre la prioridad propia.
- Con `priority: "ignore"` no tiene efecto.
- Nunca desplaza a una ejecución que ya tiene un cupo: la preempción compara las prioridades propias. La ejecución envejecida pasa antes cuando un cupo queda libre.

Bajo `strict`, el envejecimiento permite que una prioridad baja reciba un cupo libre aunque sigan llegando ejecuciones más urgentes.

## 2. Dentro de la misma prioridad

`order` es una lista de criterios. Se comparan en orden: el siguiente solo decide si el anterior empata.

| Criterio | Pasa primero |
| --- | --- |
| `arrival` | La que entró antes en la cola. |
| `deadline` | La de plazo más próximo. Las ejecuciones sin plazo van al final. |
| `cache` | La que pierde antes su caché de prompts. Sin estimación, o con una ya vencida, va al final. Ver [Reanudar antes de perder el caché](#reanudar-antes-de-perder-el-caché). |
| `leastSteps` | La que lleva menos pasos hechos (*least attained service*). |

- El orden de llegada es siempre el último desempate, esté o no en la lista. Los criterios escritos después de `arrival` no se evalúan. `[]` equivale a `["arrival"]`.
- Los criterios anteriores a `arrival` también deciden la preempción. Una ejecución en cola con mejor valor desplaza a la que tiene el cupo en su siguiente punto seguro. El orden de llegada nunca desplaza: solo ordena la cola.
- Con `leastSteps`, la ejecución con cupo suma un paso al terminarlo. Si otra de igual prioridad lleva menos, la desplaza. Si empatan, continúa la que tiene el cupo.
- Con `priority: "ignore"`, estos criterios ordenan toda la cola.
- La cancelación al vencer un plazo no depende de `order`. Sigue vigente también durante la espera en cola.

## 3. Preempción

Con `preempt: true`, cada vez que una ejecución llega a un punto seguro se compara con la primera de la cola. En reparto ponderado, con la primera de su tramo.

| Resultado de la comparación | Qué ocurre |
| --- | --- |
| La de la cola es mejor: menor prioridad propia, sin contar el envejecimiento, o mejor valor en un criterio de `order` | La ejecución cede. Cuenta como desplazamiento. |
| Empatan en todo salvo el orden de llegada | La ejecución continúa, salvo que le toque [rotar](#rotación). |
| La de la cola es peor | La ejecución continúa. |

Con varios cupos, cada ejecución se evalúa en su propio punto seguro. Cede la primera que pierde la comparación, aunque otra menos urgente siga en curso.

Con `preempt: false`, una ejecución conserva su cupo hasta terminar o entrar en espera. Tampoco rota: `quantum` queda sin efecto. La prioridad y `order` siguen ordenando la cola.

Una [pausa manual](api.md#consultar-y-despertar) tampoco pasa por la política: la ejecución cede en su punto seguro, no cuenta como desplazamiento y queda fuera de la cola hasta que se reanude.

La prioridad de una ejecución se puede [cambiar](api.md#cancelar-y-cambiar-la-prioridad) mientras no haya terminado. La comparación usa siempre la prioridad vigente: una ejecución en cola recién promovida desplaza en el siguiente punto seguro de la que tiene el cupo, y una ejecución en curso a la que se le baja la prioridad cede en su siguiente punto seguro si en la cola hay otra mejor.

Durante un [drenado](api.md#drenar-antes-de-reiniciar) no se entrega ningún paso: cada ejecución en curso cede al terminar el suyo, sin comparación y sin contar como desplazamiento.

Dos cesiones no dependen de `preempt`. Una ejecución cede en su punto seguro si [sobran ejecuciones activas](#cuando-sobran-ejecuciones-activas) y no está entre las más urgentes, o si una [reserva](#5-reservas) ya no le permite ocupar su cupo.

### Rotación

`quantum` limita cuántos pasos seguidos recibe una ejecución cuando la primera de la cola es igual de elegible: misma prioridad y mismos valores en los criterios de `order`. Con `priority: "ignore"`, todas las prioridades cuentan como iguales.

- Al alcanzar el límite, la ejecución pasa al final de la cola, sea cual sea `resume`.
- Rotar no cuenta como desplazamiento. Una ejecución que agotó `maxPreemptions` sigue rotando.
- Si no hay otra igual de elegible, la ejecución continúa.
- Una readmisión desde la cola empieza la cuenta de nuevo.

Con un cupo, tres ejecuciones listas de igual prioridad y `quantum: 1`, el orden es A1, B1, C1, A2, B2, C2. Con `quantum: 2` y dos ejecuciones de tres pasos, el orden es A1, A2, B1, B2, A3, B3.

### Tope de desplazamientos

`maxPreemptions` es la cantidad de veces que una ejecución puede ser desplazada. Al alcanzarla conserva su cupo hasta terminar o entrar en espera, aunque llegue algo más urgente. El contador es propio de cada ejecución, se guarda en SQLite y no se reinicia.

| Cuenta como desplazamiento | No cuenta |
| --- | --- |
| Ceder ante una ejecución en cola de menor prioridad. | Rotar por `quantum`. |
| Ceder ante una ejecución en cola con mejor valor en un criterio de `order`. | Ceder por un recorte de cupos o por una reserva. |
| Ceder el turno a otro tramo en reparto ponderado. | Entrar en espera o repetir un paso tras un reinicio. |
| | Ceder por un drenado. |

Ejemplo con un cupo y `maxPreemptions: 1`: una ejecución de prioridad 100 con tres pasos cede ante la primera de prioridad 0 que llega. Cuando llega una segunda, conserva el cupo hasta terminar y la segunda espera.

## 4. Al ceder

`resume` decide a qué lugar vuelve la ejecución desplazada. El lugar es el orden de llegada: la prioridad y los criterios de `order` siguen pesando antes.

| `resume` | Lugar al que vuelve |
| --- | --- |
| `original` | El que tenía antes de recibir el cupo. Queda delante de las ejecuciones de su misma prioridad que llegaron después. |
| `tail` | El final de la cola. Queda detrás de las ejecuciones de su misma prioridad que ya esperaban. |

No todas las vueltas a la cola siguen `resume`:

| Motivo | Lugar al que vuelve |
| --- | --- |
| Desplazada por otra ejecución | Según `resume`. |
| Cede por un recorte de cupos o por una reserva | Según `resume`. |
| Cede tras reconciliar un paso interrumpido por un reinicio o por un error de Pi Durable | Según `resume`. |
| Cede por un drenado | Siempre su lugar original. |
| Rota por `quantum` | Siempre al final. |
| Despierta de una espera | Siempre al final. |
| Se reanuda tras una pausa manual | Siempre al final. |
| Repite un paso interrumpido por un reinicio o por un error de Pi Durable | Siempre su lugar original. |

Ejemplo con un cupo: A y B tienen prioridad 100 y A corre el primero de sus dos pasos. Llega U con prioridad 0. Con `original`, el orden es A1, U1, A2, B1. Con `tail`, es A1, U1, B1, A2.

## 5. Reservas

Cada reserva `{ "slots", "maxPriority" }` aparta `slots` cupos para las ejecuciones de prioridad `maxPriority` o menor. La regla exacta: una ejecución de prioridad mayor que `maxPriority` no recibe un cupo si las activas por encima de ese corte ya ocupan el límite efectivo menos `slots`.

- Con 8 cupos y `{ "slots": 1, "maxPriority": 49 }` corren a la vez hasta 7 ejecuciones de prioridad 50 a 100. Las de 0 a 49 pueden ocupar cualquiera de los 8.
- Un cupo reservado queda libre si en la cola solo hay prioridades por encima del corte. `available` lo cuenta como disponible.
- Varias reservas se evalúan por separado y no se suman. Con 4 cupos, `{ "slots": 2, "maxPriority": 49 }` y `{ "slots": 1, "maxPriority": 9 }`, corren hasta 2 ejecuciones de prioridad 50 a 100 y hasta 3 de prioridad 10 a 100. Siempre queda un cupo para las de 0 a 9.
- El cálculo usa el límite efectivo. Si los [objetivos de la máquina](#objetivos-de-cpu-y-memoria-de-la-máquina) recortan cupos, se achica primero la parte compartida.
- Si una reserva aparta tantos cupos como el límite efectivo, o más, las prioridades por encima de su corte esperan en cola hasta que haya capacidad compartida.
- Las reservas también se revisan en cada punto seguro. Al agregar una reserva o bajar el límite, una ejecución por encima del corte que ya no cabe cede al terminar su paso. No cuenta como desplazamiento.
- Las reservas usan siempre la prioridad propia. No las alteran el envejecimiento ni `priority: "ignore"`.

## Reanudar antes de perder el caché

Con el criterio `cache` en `order`, entre ejecuciones de aplicación listas de igual prioridad pasa primero aquella cuyo prefijo reutilizable vence antes. Cuando la última respuesta del modelo registra tokens de lectura o escritura en caché y el catálogo de Pi conoce su duración, el servicio estima el vencimiento desde el inicio de esa llamada. Guarda la estimación con el punto seguro. Reanudar una herramienta o reiniciar el proceso conserva el instante original.

Los vencimientos pasados y las estimaciones ausentes tienen el mismo trato. Los empates siguen el siguiente criterio de `order` y la rotación configurada. Una espera durable solo compite al despertar. Este criterio puede retrasar trabajos fríos de igual prioridad bajo carga sostenida. El scheduler no envía pings de keep-alive.

## Objetivos de CPU y memoria de la máquina

`POST /api/resources` y `scheduler.setResourceTargets(config)` reemplazan los objetivos globales. Ejemplo:

```json
{ "maxSlots": 8, "targetCpuPercent": 70, "minAvailableMemoryMiB": 2048, "minSlots": 1 }
```

| Campo | Valores | Efecto |
| --- | --- | --- |
| `maxSlots` | De 0 a 64. | Techo de cupos, el mismo de `POST /api/limit`. Omitirlo conserva el actual. |
| `targetCpuPercent` | De 1 a 100. | Uso de CPU de toda la máquina que no se quiere superar. Omitirlo desactiva el objetivo. |
| `minAvailableMemoryMiB` | Entero positivo. | Memoria disponible mínima. Omitirlo desactiva el objetivo. |
| `minSlots` | De 0 a 64. Por defecto, 0. | Cupos que nunca se recortan. Solo rige con algún objetivo activo y nunca supera el techo. |

Enviar `{}` desactiva ambos objetivos. SQLite conserva la configuración al reiniciar. Por defecto rige solo el techo de cupos.

CPU y memoria comparten un solo control. Mantiene un límite efectivo entre `minSlots` y el techo con estas reglas:

1. **Empieza abajo.** Al activar o cambiar los objetivos, y al reabrir la base, el límite efectivo parte en el mayor de tres valores: un cupo, los cupos ya ocupados y `minSlots`. Si la memoria ya está bajo el mínimo, recorta de inmediato.
2. **Mide cada dos segundos.** La CPU es el uso agregado de todos los núcleos, promediado con el valor anterior. La memoria es `MemAvailable` en Linux y la estimación de memoria libre del sistema en otras plataformas.
3. **Recorta en proporción al exceso.** Al superar un objetivo, el límite baja a la parte de las ejecuciones activas que cabe en él: `activas × objetivo ÷ uso` para la CPU y `activas × disponible ÷ mínimo` para la memoria, redondeado hacia abajo. Siempre baja al menos un cupo. Si se exceden ambos, manda el más excedido. Con 8 ejecuciones activas, CPU al 100 % y objetivo de 70, el límite baja a 5. Con una sola activa, cualquier exceso lo lleva a cero o a `minSlots`.
4. **Espera el efecto.** Un recorte no detiene los pasos en curso. Mientras haya más ejecuciones activas que el límite ya fijado, no vuelve a recortar.
5. **Sube de a un cupo.** Sin exceso, con trabajo en cola y con holgura en ambos recursos, devuelve un cupo por muestra hasta el techo. Hay holgura con la CPU por debajo del 95 % del objetivo y con memoria disponible un 10 % por encima del mínimo. Desde cero basta con que la CPU vuelva al objetivo.
6. **Respeta `minSlots`.** El límite efectivo nunca baja de ese valor y la recuperación parte desde él. Con el valor por defecto, 0, la presión puede pausar todas las admisiones.

Son objetivos de admisión: un paso activo puede consumir más CPU o memoria entre dos muestras.

### Cuando sobran ejecuciones activas

Tras un recorte, o al bajar el techo, puede haber más ejecuciones activas que cupos. Mientras sobren, no entra nadie de la cola. En cada punto seguro conservan su cupo las más urgentes: la ejecución continúa si está entre las de menor número que caben en el límite efectivo. Las demás ceden y vuelven a la cola según `resume`. Los empates se resuelven por identificador, de forma estable. Con `priority: "ignore"`, el identificador decide todo el orden.

Esta regla no depende de `preempt` y no cuenta como desplazamiento.

### Estado

`GET /api/state` incluye `resources` con los objetivos configurados y estos campos:

| Campo | Contenido |
| --- | --- |
| `maxSlots` | Techo configurado. |
| `effectiveLimit` | Límite vigente tras aplicar los objetivos. |
| `cpuPercent` | CPU suavizada. `null` sin objetivo de CPU o antes de la primera muestra. |
| `availableMemoryMiB` | Memoria disponible. `null` sin objetivo de memoria. |
| `limitedBy` | `"cpu"` o `"memory"`: el recurso que provocó el recorte vigente. `null` si no hay recorte. Se mantiene hasta que el límite vuelve al techo. |

Mientras el límite sube desde su valor inicial, `effectiveLimit` puede ser menor que `maxSlots` con `limitedBy` en `null`. La política de scheduling decide qué ejecuciones reciben los cupos efectivos.
