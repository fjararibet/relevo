# Pantallas — qué vistas debe tener la plataforma

Sábado 5 de diciembre de 2026, noche. Entrega: domingo 1:00 PM.

Síntesis de seis frentes de investigación sobre las pantallas del producto. El detalle y las fuentes están en las notas de [`notas/`](notas/) que se listan al final. Cada dato dice quién lo comprobó: **yo** (lo leí en el código o en la fuente) o **subagente** (lo leyó un subagente; conviene abrir la URL antes de usarlo en una slide). Nadie abrió las interfaces de los productos de referencia: todo sale de documentación, changelogs y código.

Las personas y sus frecuencias de uso son hipótesis del equipo. No hubo entrevistas.

## Resumen

1. **El panel actual es un banco de pruebas, no una consola de operación.** El primer plano lo ocupan el formulario «Nuevo lote» y el límite de cupos. Sirve a quien construye. No responde en cinco segundos la pregunta de quien opera ni la de un jurado: «¿qué está pasando?».
2. **Hoy la preempción no se ve.** La cesión y el arranque de la urgente ocurren en el mismo milisegundo, así que «Ocupados» y «Disponibles» no cambian (subagente, sonda sobre `src/scheduler.ts`). El momento que el producto vende existe solo como dos filas contiguas de una tabla, con dos UUID completos y sin prioridad a la vista.
3. **Falta un dato para contarla bien.** El evento `yield` no guarda por qué se cedió ni a quién, y se emite por tres causas distintas: una urgente en cola, una reducción del límite o la recuperación tras un reinicio (yo, `src/scheduler.ts:370`). La tabla `events` solo tiene `seq`, `id`, `type`, `step` y `time` (yo, línea 94).
4. **Al panel le falta el mínimo que todo orquestador tiene:** el detalle de una ejecución con su línea de tiempo y la lista filtrable por estado (subagente, 27 productos revisados).
5. **La pantalla que nadie más tiene es la cesión con reanudación:** quién cedió, por qué, en qué paso, cuánto esperó la urgente, dónde retomó la víctima y qué trabajo se repitió. Nomad y Kueue enlazan al desplazado con quien lo desplazó, pero allí el desplazado muere (subagente).
6. **La señal principal es la espera de lo urgente, no la ocupación.** El trabajo de fondo puede llenar todos los cupos por diseño, así que el 100 % es el estado normal y no debe pintarse como alarma.
7. **Tres momentos se resuelven mejor fuera del panel:** lanzar la urgente (CLI o API), saber que un trabajo terminó (notificación) y drenar para desplegar (comando que bloquea e informa).

## Mapa de pantallas

```
Inicio ──┬── Ejecuciones ── Detalle de ejecución ──┐
         ├── Cesiones ── Ficha de cesión ──────────┤ (se enlazan entre sí)
         ├── Línea de tiempo
         ├── Despliegue (drenar / reanudar)
         ├── Periodo (estadísticas)
         └── Simulador
Fuera del panel: CLI · API · webhook
Después: Workers · Cuota · Mapa por área (Relevo)
```

Tres niveles, como en los productos de referencia: resumen, lista, detalle. El filtro, la vista y la ejecución seleccionada van en la dirección de la página, para poder compartir un enlace directo a una cesión.

| # | Pantalla | Para qué sirve | Quién la usa | Datos | Prioridad |
|---|---|---|---|---|---|
| 1 | Inicio | Saber qué está pasando sin hacer clic | Todos | Ya existen, salvo la frase de la última cesión | Mañana |
| 2 | Ejecuciones | Encontrar una ejecución y ver su estado y motivo | Quien mantiene la flota; quien lanzó un trabajo | Ya existen; falta `steps` y `deadline` en el snapshot | Mañana, reducida |
| 3 | Detalle de ejecución | Ver qué le pasó a una ejecución, en orden | Guardia, análisis posterior | Se arma con los eventos actuales | Mañana |
| 4 | Cesiones y su ficha | Mostrar cada preempción como un registro que queda | Jurado, guardia, análisis posterior | Falta causa y beneficiaria en `yield` | Mañana: es la diferenciadora |
| 5 | Línea de tiempo | Ver cupos y esperas a lo largo del tiempo | Jurado, análisis posterior | Se arma con los eventos actuales | Mañana, versión del demo |
| 6 | Despliegue | Drenar antes de reiniciar y confirmar que es seguro | Quien despliega | El scheduler ya admite límite 0; la API no | Mañana si se elige el replanteo |
| 7 | Periodo | Decidir si alcanzan los cupos | Quien lidera el equipo | `feat/estadisticas`, con una corrección | Después; mañana solo un número |
| 8 | Simulador | Lanzar lotes de prueba | Quien construye o ensaya | Es el formulario actual | Mañana: solo moverlo |
| 9 | Workers | Ver cupos por máquina y drenar una | Quien opera varias máquinas | No existe: `main` es un proceso | Después |
| 10 | Cuota | Ver el presupuesto del proveedor y quién espera por él | Quien comparte una clave de API | No existe | Descartada por ahora: ver [`PIVOTES.md`](PIVOTES.md) |
| 11 | Mapa por área | Lectura de operaciones y gerencia de Relevo | Operaciones, gerencia | Falta la definición de éxito por flujo | Después |

## Cada pantalla

### 1. Inicio

Una sola pantalla, resumen primero. Contesta estas preguntas de arriba hacia abajo:

1. ¿El sistema está vivo y lo que veo es reciente? Conexión y «actualizado hace N s».
2. ¿Hay algo urgente esperando, y cuánto lleva? Es el número principal. Si es cero, decirlo: «Ninguna urgente en espera».
3. ¿Quién ocupa cada cupo? Una caja por cupo con la ejecución, su prioridad y su paso, y la marca «cede al guardar este paso» cuando hay una urgente esperando.
4. ¿Qué espera, por prioridad, y cuántas duermen sin ocupar cupo? Conteos primero, lista después.
5. ¿Algo falló, venció su plazo o lleva mucho cancelando? Solo esto se resalta.
6. ¿Qué fue lo último importante? Una frase: «fondo a1b2 cedió su cupo al guardar el paso 1; urgente c3d4 arrancó tras 4,2 s; fondo a1b2 retomó en el paso 2».
7. ¿Cuánto esperan las urgentes? Mediana y máximo de la sesión.

Un parámetro en la dirección oculta los formularios y agranda el resumen. Sirve para el proyector y para el jurado, sin construir una pantalla de demo aparte.

### 2. Ejecuciones

Tabla con conteos por estado arriba, que al pulsarlos filtran. Columnas: identificador corto, prioridad, estado con motivo, paso «k de n», tiempo en el estado actual y plazo.

- **El motivo es lo más barato y lo más útil.** Hoy una ejecución que cedió queda en `queued`, igual que una que nunca empezó. Con el último evento de cada una se separan «En cola», «Cedió el cupo, en cola» y «Despertada, en cola», sin tocar el servidor. La idea viene de Restate 1.7, que muestra por invocación qué la bloquea y cuánto lleva esperando (subagente).
- Botón «Despertar» en cada fila en espera. Hoy hay que pegar un UUID a mano, y la prueba de 1.000 ejecuciones lo sufre.
- Motivos derivables del snapshot actual: espera un punto seguro, urgentes primero, N delante en su cola, cedió el cupo, límite reducido, admisiones en pausa.

### 3. Detalle de ejecución

Panel lateral o página propia. Cabecera con estado, motivo, prioridad, paso y dos duraciones: total y con cupo. Debajo, un carril con sus tramos en orden: en cola, paso con cupo, pausa tras ceder, espera durable. Cada punto seguro va como una marca al final del paso. Cada cesión enlaza a la otra ejecución.

Tokens y costo quedan fuera mientras el modelo sea simulado. En su lugar: llamadas al modelo, rondas de herramienta y tiempo con cupo.

### 4. Cesiones y su ficha

Un registro permanente por cada cesión causada por una urgente. Se abre desde la víctima, desde la beneficiaria y desde la línea de tiempo.

```
Cesión · 12:03:07
fondo a1b2 cedió su cupo al guardar el paso 1 de 3.
Lo tomó urgente c3d4, que llevaba 202 ms en cola.

Urgente    esperó 202 ms. Sin preempción habría esperado cerca de 805 ms (calculado).
De fondo   en pausa 202 ms: 201 ms por la urgente, 1 ms en cola.
           Retomó en el paso 2. Pasos repetidos: 0.
```

- La pausa de la víctima va desglosada. Con dos cupos y otro agente de fondo en cola, una víctima estuvo 503 ms en pausa: 201 por la urgente y 302 porque el agente nuevo pasó antes (subagente, sonda).
- La espera «sin preempción» es un cálculo y hay que rotularlo así. Es exacto con un cupo; con varios no existe sobre datos reales.
- La etiqueta dice qué se conserva: «en pausa, conserva N pasos». En Slurm, Nomad y Kubernetes «preemptada» significa terminada, y quien venga de ahí leerá «perdió su trabajo».

### 5. Línea de tiempo

Para el demo, **una fila por ejecución** y no un carril por cupo: con un solo cupo, el carril mezcla a los dos agentes y esconde la espera.

```
           0      102        304       505/506        807       1109 ms
fondo      [== paso 1 ========]◆/////////[== paso 2 ====]◆[== paso 3 ==]✓
                               │ cedió
urgente           ░░ 202 ms ░░░▼[= paso 1 =]✓
```

- La pausa tras ceder se dibuja distinta de la cola normal. Perfetto separa «Runnable» de «Runnable (Preempted)» (subagente). Si las dos esperas se ven igual, la preempción parece una cola más.
- Se construye con los eventos y su `seq`, no con muestras de `occupied` cada segundo. Las muestras nunca ven la cesión.
- A escala de 64 cupos y 1.000 ejecuciones cambia de forma: carriles finos coloreados por prioridad, contadores en el tiempo y flechas solo al seleccionar.

### 6. Despliegue

Un botón «Drenar» que deja de admitir pasos nuevos, un indicador «0 activos, seguro para reiniciar» y un botón «Reanudar». El scheduler ya acepta límite 0 (yo, `src/scheduler.ts:146`), pero la API exige mínimo 1 (yo, `src/http.ts:80`). El ciclo drenar, matar, reiniciar y reanudar no está ensayado desde la API.

Conviene modelarlo como un indicador aparte y no como límite 0, para que «Reanudar» restituya el límite anterior. En producción esto es además un comando que bloquea e informa, como `kubectl drain`.

### 7. Periodo

Espera de las urgentes (mediana y p95), cuántas cesiones hubo y cuánto retrasaron al trabajo de fondo. Es analítica: puede ser un reporte. La rama `feat/estadisticas` ya la calcula, pero cuenta todo `yield` como preempción, incluidos los de límite y recuperación (subagente).

### 8. Simulador

El formulario «Nuevo lote» actual, fuera del primer plano. Para quien abre la página por primera vez conviene un solo botón, «Ver una preempción», con parámetros fijos: el recorrido del README pide tres formularios y acertar el momento.

## Acciones

Hay dos familias y se protegen al revés (subagente, con criterios de Carbon, Nielsen Norman Group y clig.dev):

- **No pierden trabajo:** pausar, reanudar, despertar, bajar el límite, drenar. Un clic, vista previa del efecto y deshacer. Sin diálogo.
- **Pierden trabajo:** cancelar, forzar la pausa, acortar un plazo. Confirmación que diga la consecuencia concreta.

Las acciones de operador deben quedar en el historial. Hoy un cambio de límite no deja rastro (yo: `setLimit` no emite evento).

Quedan solo en CLI o API: drenar un worker, pausa forzada, operaciones en lote, cambiar prioridad o plazo. La tabla completa está en [`notas/pantallas_acciones_estados.md`](notas/pantallas_acciones_estados.md).

## Datos que faltan en el servidor

En orden de valor:

1. **Causa y beneficiaria en `yield`.** Al decidir la cesión ya se consulta si hay una urgente en cola; guardar su identificador y la causa (`urgent`, `limit`, `recovery`). Así lo hacen Kueue, Nomad y Kubernetes: registran el vínculo al decidir, no lo infieren después. Sin esto, el panel puede inferirlo llevando la cuenta de quién tiene cupo; esa regla acertó en los cuatro casos probados y alcanza para el demo, pero la regla ingenua «el siguiente `step_start` es la beneficiaria» falla al bajar el límite.
2. **`steps`, `deadline` y `wakeAt` en el snapshot.** Son columnas que ya existen. Habilitan «paso k de n», la cuenta regresiva del plazo y el cálculo sin preempción.
3. **Un evento al cambiar el límite** y otro al arrancar el proceso, para dibujar un drenado y una caída.
4. **`since=<seq>` en `/api/state`.** Hoy cada consulta por segundo devuelve todos los eventos y todas las ejecuciones (yo, `src/scheduler.ts:178`). Solo importa a escala.

## Publicar

Dos problemas antes de poner el panel en internet:

- **Detrás de HTTPS, todos los formularios dan 403.** El servidor compara `Origin` con `'http://' + Host` (yo, `src/http.ts:77`). Un subagente lo reprodujo en local sobre la capa HTTP; falta probarlo detrás de un proxy real.
- **No hay autenticación ni tope.** Cualquiera puede lanzar 1.000 agentes o cambiar el límite. El modo de solo lectura tiene que estar en el servidor: ocultar un botón no bloquea la ruta.

Recomendación: instancia pública dedicada, escrituras rechazadas salvo con un token de operador, y como única escritura abierta el botón «Ver una preempción».

## Reglas visuales

- **Cada estado lleva color, forma y etiqueta.** Hoy ninguna fila codifica su estado, y los puntos de «Urgente» y «De fondo» difieren 1,01:1 entre sí (subagente, cálculo propio). La tabla de los 7 estados y 13 eventos, con paleta clara y oscura, está en [`notas/pantallas_visual_interaccion.md`](notas/pantallas_visual_interaccion.md).
- **Azul para «en curso», verde solo para éxito, ámbar para ceder.** La cesión es una transición que conviene mirar, no un error.
- **Tres etiquetas a cambiar:** «En espera» por «Esperando señal», «Finalizada» por «Completada», «Cancelación solicitada» por «Plazo vencido, cancelando».
- **Lo que se lee no se mueve.** Hoy las filas se reescriben cada segundo. Hace falta pausar el historial y un aviso de eventos nuevos.
- **La animación narra y la ficha explica.** La animación es la forma menos eficaz para analizar (subagente, Robertson y otros, 2008). Lo que no queda en un registro quieto no se puede defender ante una pregunta.
- **Proyector:** las tablas miden unos 14 px. Probar zoom a 125–150 % en la pantalla real.

## Recorte para mañana

En orden. Los cuatro primeros no tocan el servidor.

1. Prioridad e identificador corto en cada fila del historial, con `yield` y `resume` resaltados.
2. Cupos dibujados como cajas con la ejecución adentro.
3. Frase de la última cesión y espera de la urgente arriba; el formulario de lotes baja a «Simulador».
4. Línea de tiempo de una fila por ejecución, para el escenario del demo.
5. Causa y beneficiaria en `yield`, más `steps` en el snapshot, y con eso la ficha de cesión.
6. Límite 0 en la API, botón «Drenar / Reanudar» e indicador «seguro para reiniciar», si se adopta el replanteo de [`PIVOTES.md`](PIVOTES.md).
7. Arreglo del `Origin` y solo lectura en el servidor, si la entrega exige URL pública.

## Qué no construir ahora

SQL en el panel, alertas, auditoría, permisos, tableros personalizados, paleta de comandos, vista de workers y la lectura de gerencia de Relevo. Aparecen en productos maduros y no aportan a la rúbrica en un día.

## Cautelas

- La mayoría de las citas externas pasaron por un lector automático que resume. Hay que abrir la URL antes de repetirlas en público.
- La cobertura es débil en DBOS, Hatchet, Prefect, KueueViz, Headlamp, Lens y Open OnDemand.
- No se encontró ningún estudio de usuarios de paneles de schedulers de agentes. Lo más cercano es una encuesta de Airflow de 2022.
- Las sondas de los subagentes corrieron el simulador con Node 22, no el adaptador de Pi Durable con la versión que pide el README.

## Notas detalladas

| Nota | Qué responde |
|---|---|
| [`pantallas_referencias.md`](notas/pantallas_referencias.md) | Matriz pantalla × producto de 27 productos; diez ideas para copiar |
| [`pantallas_personas_momentos.md`](notas/pantallas_personas_momentos.md) | Persona × momento × pregunta; qué va fuera del panel; 14 principios con fuente |
| [`pantallas_visualizar_preempcion.md`](notas/pantallas_visualizar_preempcion.md) | Catálogo de patrones visuales; las cinco vistas y sus datos; errores comunes |
| [`pantallas_ejecuciones.md`](notas/pantallas_ejecuciones.md) | Anatomía de la lista y del detalle en los productos de referencia |
| [`pantallas_acciones_estados.md`](notas/pantallas_acciones_estados.md) | Catálogo de acciones, estados a diseñar, modo público, escenario guiado |
| [`pantallas_visual_interaccion.md`](notas/pantallas_visual_interaccion.md) | Estados y eventos con etiqueta, color y forma; diagnóstico del panel actual |
