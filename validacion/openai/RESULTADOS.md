# Preempción cooperativa con GPT-6.2 Astra

## Resumen de resultados

- **Política recomendada.** Con ocho cupos y 60 urgentes por hora, pausar al terminar un paso y retomar primero el fondo pendiente redujo la espera p95 de las urgentes de 178,10 a 6,12 s. La producción de fondo pasó de 53,4 a 53,3 tareas/h. Se mantiene la recomendación de operar sin cupos reservados.
- **Costo frente a Anthropic.** Al priorizar la retoma por caché, ambos proveedores dieron 5,59 s de espera p95 y 53,2 tareas de fondo/h bajo las mismas latencias simuladas. El costo por tarea de fondo terminada pasó de USD 0,7480 con Opus a USD 1,6034 con Astra. El sobrecosto por caché cayó de 0,037 % a 0 %.
- **Keep-alive.** Con la cobertura de 30 minutos de Astra, los pings dejaron igual el sobrecosto en 15 de 16 escenarios. Solo lo redujeron con cuatro cupos y carga alta, de 0,294 % a 0,193 %. Conviene dejarlos desactivados por defecto.
- **Medición local y alcance.** En Pi Durable 1.8.0, con modelo simulado, 1.000 agentes y diez rondas previas, pausar tomó 0,79 ms y retomar 1,47 ms en p95. El gasto de API fue USD 0. Al faltar una clave de API, la latencia real de Astra, los tokens cacheados tras la pausa y la continuidad de la conversación quedaron pendientes de medición. El simulador conserva la mediana supuesta de 10 s por llamada.

## Tarifas y retención verificadas el 5 de diciembre de 2026

USD por millón de tokens, API Standard, contexto corto. Las columnas de escritura indican el precio total de un token escrito. Cada token de entrada se factura una sola vez.

| Modelo | Entrada ordinaria | Lectura | Escritura corta | Escritura extendida | Salida |
|---|---:|---:|---:|---:|---:|
| Opus 5.5, supuestos de la referencia | 4 | 0,20 | 5 (5 min) | — | 20 |
| GPT-6.2 Astra | 8 | 0,40 | 10 (30 min) | 20 (12 h) | 40 |

Astra descuenta el 95 % en las lecturas. La escritura cuesta 1,25× la entrada con la retención predeterminada y 2,5× con la extendida. Todas las solicitudes simuladas quedan por debajo del umbral de 272k tokens que activa la tarifa de contexto largo. [Ficha de GPT-6.2 Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra) · [Precios de la API](https://developers.openai.com/api/docs/pricing)

Astra requiere un prefijo idéntico de al menos 1.024 tokens visibles. En modo implícito puede reutilizar el límite de un mensaje elegible, por ejemplo el último resultado de herramienta. Responses permite elegir `prompt_cache_options.ttl` de `30m` o `12h`. El mínimo protege la elegibilidad para la tarifa de lectura. La máquina que atiende la petición y la coincidencia del prefijo condicionan la reutilización física y su latencia. Una lectura normal renueva al menos 30 minutos y conserva cualquier vencimiento posterior ya contratado. En los modelos anteriores compatibles, `in_memory` suele durar 5–10 minutos de inactividad, hasta una hora, y la retención extendida `24h` suele durar unos 30 minutos, hasta 24 horas. [Guía de prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)

## Diseño del barrido

Cada JSON contiene 112 combinaciones de política, cupos y carga, ocho variantes de reserva y quince de núcleos. Se conserva la carga original de dos horas y se emparejan las semillas (0–4, o 0–2 para núcleos). La latencia de llamada conserva la distribución lognormal de mediana **10 s** y sigma 0,6. No hubo llamadas reales ni gasto de API. El proveedor de Pi 1.8.0 distingue la clave de API de la sesión OAuth de suscripción de ChatGPT. Solo se encontró esta última. Quedan sin medición la latencia real con 20–30k tokens, los tokens cacheados tras 1/6/12 minutos y la continuidad de la conversación con Astra.

Se supone un prefijo compartido de 15k tokens ya caliente, con instrucciones en un mensaje inicial de desarrollador y herramientas estables. La entrada privada acaba en un mensaje elegible. En Astra se reutiliza hasta la entrada de la llamada anterior. Los 600 tokens de salida entran en el historial de la siguiente llamada. La referencia Anthropic cuenta esa salida como ya cacheada. La simulación idealiza el keep-alive como una lectura del prefijo sin salida, latencia ni contención adicional (la API admite precalentamiento). El intervalo equivale al 90 % del TTL simulado. [Guía de precalentamiento](https://developers.openai.com/api/docs/guides/prompt-caching#prewarm-the-cache)

El caso principal usa 30 minutos. Los plazos de 5 y 10 minutos son pruebas de estrés con pérdida anticipada hipotética. El de 60 modela persistencia más larga a la misma tarifa de escritura. Ninguno de esos tres valores es un TTL seleccionable de Astra. Se pueden reproducir desde la raíz con el siguiente comando.

```sh
for ttl in 5 10 30 60; do
  python3 validacion/sim.py --proveedor openai --ttl-min "$ttl"
done
```

## Ocho cupos, ocho núcleos y 60 urgentes por hora

Cada celda muestra **Opus (5 min) / Astra (30 min)**. La espera se mide hasta el primer paso. FIFO dejó a todas las urgentes en cola durante el horizonte. El costo por tarea es la media de las tareas de fondo terminadas. El sobrecosto divide las reescrituras imputadas a pausas y los pings por el gasto de todas las tareas, incluidas las inconclusas.

| Política | Espera p95 (s) | Fondo/h | Sobrecosto (%) | USD/tarea de fondo |
|---|---:|---:|---:|---:|
| FIFO | — / — | 64,7 / 64,7 | 0,000 / 0,000 | 0,7525 / 1,6140 |
| Prioridad sin preempción | 178,10 / 178,10 | 53,4 / 53,4 | 0,000 / 0,000 | 0,7473 / 1,6028 |
| Reserva 1 cupo | 111,15 / 111,15 | 52,0 / 52,0 | 0,000 / 0,000 | 0,7479 / 1,6041 |
| Preempción por paso (cola al final) | 5,79 / 5,79 | 33,5 / 33,5 | 0,000 / 0,000 | 0,6808 / 1,4592 |
| Preempción por paso (retoma primero) | 6,12 / 6,12 | 53,3 / 53,3 | 0,000 / 0,000 | 0,7466 / 1,6013 |
| Preempción + retoma por caché | 5,59 / 5,59 | 53,2 / 53,2 | 0,037 / 0,000 | 0,7480 / 1,6034 |
| Preempción + caché + keep-alive | 5,59 / 5,59 | 53,2 / 53,2 | 1,174 / 0,000 | 0,7593 / 1,6034 |

## Sensibilidad de Astra

Las primeras cuatro métricas corresponden a ocho cupos y carga media, con retoma por caché. La última columna cuenta en cuántas de las 16 combinaciones de cupos y carga el keep-alive reduce, empata o aumenta el porcentaje de sobrecosto frente a la misma política sin pings.

| TTL simulado (min) | Sobrecosto sin pings (%) | Con pings (%) | USD/tarea sin pings | Con pings | Reduce / empata / aumenta |
|---:|---:|---:|---:|---:|---:|
| 5 | 0,0343 | 0,0343 | 1,6041 | 1,6041 | 4 / 8 / 4 |
| 10 | 0,0000 | 0,0000 | 1,6034 | 1,6034 | 1 / 14 / 1 |
| 30 | 0,0000 | 0,0000 | 1,6034 | 1,6034 | 1 / 15 / 0 |
| 60 | 0,0000 | 0,0000 | 1,6034 | 1,6034 | 0 / 15 / 1 |

## Decisión para el scheduler

- Mantener la preempción al borde del paso, sin reserva por defecto, y retomar el fondo pausado antes de admitir trabajo nuevo. Con Astra, retomar primero baja la espera de 178,10 a 6,12 s frente a prioridad simple y conserva 53,3 de las 53,4 tareas de fondo/h. Enviar al final deja 112,4 agentes varados en promedio frente a 0,6 al retomar primero. Su costo por tarea terminada excluye el trabajo inconcluso.
- La retoma por caché sigue siendo opcional. Con ocho cupos pasa de 6,12 a 5,59 s frente a retomar primero, con prácticamente la misma producción. Los tiempos iguales entre proveedores en la tabla provienen de las mismas duraciones simuladas. El precio más alto y el límite de prefijo de Astra elevan el costo por tarea aun cuando el sobrecosto por pérdida de caché desaparece.
- Mantener el keep-alive desactivado por defecto. Cambia el motivo: en el caso principal empata en 15 de 16 escenarios. Solo reduce el sobrecosto con cuatro cupos y carga alta, de 0,294 % a 0,193 %. Allí el fondo apenas completa 0,1 tareas/h y la espera urgente ronda 870 s. No hay evidencia para activarlo globalmente.
- La comparación de pings incluye una corrección de contabilidad. El simulador histórico puede seguir cobrando lecturas a agentes ya terminados si su último paso fue una herramienta retomada. Astra invalida esos eventos y solo refresca prefijos aún vivos. Parte de la diferencia frente al 1,174 % histórico proviene de esta corrección. La ejecución predeterminada de Anthropic reprodujo el archivo original byte por byte.
- Para dimensionar cupos conviene medir la contención de herramientas. En el barrido de ocho núcleos con Astra, 16, 32 y 64 cupos completaron respectivamente 115,3, 150,0 y 146,0 tareas de fondo/h. El máximo observado aquí fue a cuatro cupos por núcleo. Es un resultado de esta carga simulada.

## Pausa y retoma en Pi Durable 1.8.0

Mismo `bench.mjs`, modelo faux y parámetros del CSV original, Node 22.23.5 con `--expose-gc` en macOS 26.7.3 arm64. Cada fila usa un proceso y una base SQLite temporal independiente. Se eliminaron las bases al terminar. Un ensayo por combinación permite comparar órdenes de magnitud, sin aislar la causa de las diferencias entre ejecuciones.

| Rondas | Bytes/resultado | Agentes | Pausa p95 anterior / local (ms) | Retoma p95 anterior / local (ms) |
|---:|---:|---:|---:|---:|
| 0 | 4096 | 100 | 1,12 / 0,48 | 2,12 / 0,71 |
| 10 | 4096 | 100 | 1,27 / 0,62 | 2,24 / 0,77 |
| 40 | 4096 | 100 | 1,34 / 0,51 | 2,29 / 1,03 |
| 10 | 32768 | 100 | 1,38 / 0,66 | 2,05 / 0,9 |
| 40 | 32768 | 100 | 1,15 / 0,54 | 2,67 / 1,12 |
| 0 | 4096 | 1000 | 1,62 / 0,6 | 3,65 / 1,47 |
| 10 | 4096 | 1000 | 2,06 / 0,79 | 4,11 / 1,47 |

Los 1.000 agentes con diez rondas ocuparon 22,92 KiB por agente en ambos ensayos. La reapertura pasó de 58 a 6,35 ms. Cada agente retomó su herramienta y terminó su envío con el modelo faux. Las medidas completas están en [bench.csv](bench.csv) y la [referencia original](../pi-durable/resultados.csv).
