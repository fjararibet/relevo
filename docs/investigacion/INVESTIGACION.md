# Plan de investigación — Agentes Preemptivos

Basado en `IDEA.md` y `HACKATHON.md`. Objetivo: en pocas horas, saber **si la idea se puede construir en 24 h, si ya existe, y qué contar en el pitch** antes de escribir código en serio.

> Contexto de tiempo: la hackathon es **5–6 dic**, entrega **domingo 1:00 PM**. Esto no es investigación académica: cada bloque tiene un tiempo máximo y una **decisión** que debe salir de él. Si un bloque no da respuesta en su tiempo, se toma la opción por defecto indicada y se sigue.

---

## 0. Instrucciones para el gestor (Fable)

Este documento es tu encargo. Léelo junto con `IDEA.md` y `HACKATHON.md`.

**Tu rol:** organizar y dirigir la investigación, no hacerla toda tú. Primero mejora este plan si ves huecos, después reparte los bloques según la sección 9, revisa lo que vuelve y toma las decisiones.

**Lo que más importa (en este orden):**
1. **Bloque 1 (pi durable):** si no funciona como asume `IDEA.md`, todo cambia. Va primero.
2. **Bloque 6c (encaje con devs):** el track es de devtools. Tiene que quedar claro quién lo instala el lunes y cuánto le cuesta adoptarlo. Si dudas del enfoque de la idea, este es el lugar para cuestionarlo.
3. **Bloque 6 (impacto):** pesa 35 % de la nota.

**Reglas:**
- Cada bloque termina en una **decisión escrita**, no en un resumen de lo que se encontró.
- Ningún número va al pitch sin fuente. Si no hay fuente, se marca "sin verificar".
- Respeta los tiempos máximos; si un bloque se pasa, toma la opción por defecto y sigue.
- Si algo de `IDEA.md` está mal planteado, dilo y propone el cambio. No lo defiendas por defecto.
- Los bloques 1, 3, 5 y 6c pueden ir en paralelo; el 8 va al final porque usa todo lo anterior.

**Entregable final:** `DECISIONES.md` con lo que pide la sección "Entregable de la investigación", más una lista de cambios recomendados a `IDEA.md`.

---

## Orden y prioridad

| # | Bloque | Por qué importa | Tiempo máx. | Bloqueante |
|---|---|---|---|---|
| 1 | **pi durable** (la base de todo) | Si no permite pausar/reanudar entre pasos, la idea cambia | 1,5 h | **Sí** |
| 2 | Competencia y prior art | Creatividad = 25 %. Hay que saber qué decir cuando un juez diga "eso ya lo hace Temporal" | 1 h | No |
| 3 | Modelos e inferencia (Velum, Mistral) | Los agentes del demo necesitan un modelo rápido y gratis | 30 min | Sí, para el demo |
| 4 | Diseño del scheduler (systems) | Complejidad técnica = 15 %, y evita errores de diseño caros | 45 min | No |
| 5 | Stack de implementación | Elegir almacenamiento, transporte y dashboard sin dudar después | 30 min | Sí |
| 6 | Impacto y casos de uso reales | Impacto = 35 % de la nota, lo más pesado | 1 h | No |
| 6b | Otros temas (qué es un slot, costo de retomar, etc.) | Las preguntas difíciles del jurado | 45 min | No |
| 6c | **Encaje con devs** (quién lo instala, cuánto cuesta adoptarlo) | El track es de devtools; si no encaja, se pierde en todos los criterios | 1 h | **Sí** |
| 7 | Entrega y difusión | Requisito: online + evidencia pública | 15 min | Sí, al final |
| 8 | Cómo llegar a 10/10 por criterio | Juntar todo en argumentos para el pitch | 30 min | No |
| 9 | Qué modelo usar en cada bloque | Gastar el modelo potente solo donde importa | — | — |

Bloques 1, 3 y 5 se pueden repartir en paralelo entre integrantes; 2 y 6 los puede hacer quien vaya a dar el pitch.

---

## 1. pi durable — la pieza crítica

Todo `IDEA.md` asume que pi durable guarda un checkpoint por paso y que se puede reanudar en otra máquina. **Hay que comprobarlo, no suponerlo.**

Preguntas:
1. **¿Qué es exactamente y dónde está?** Repo, paquete npm/pip, licencia, versión, si es estable o experimental.
2. **¿Qué se persiste en cada paso?** ¿Mensajes completos del modelo, resultados de tools, estado interno del agente? ¿En qué formato?
3. **¿Dónde se persiste?** ¿Qué backends soporta (Postgres, SQLite, Redis, archivos)? ¿Se puede compartir entre procesos/máquinas?
4. **¿Cómo se reanuda?** ¿Hay una API tipo `resume(runId)`? ¿Funciona desde **otro proceso** distinto al que empezó?
5. **¿Hay un punto de enganche entre pasos?** Hook, callback, middleware o loop propio donde revisar `pause_requested`. Si no existe, ¿podemos envolver el loop nosotros?
6. **¿Se puede abortar una llamada al modelo en vuelo?** (AbortController / cancelación) — define la latencia de preempción.
7. **Garantías de las tools:** si se cae entre ejecutar la tool y persistir el resultado, ¿se repite la tool? ¿Hay idempotency keys? (riesgo nº 1 de `IDEA.md` §5).
8. **Qué NO sobrevive:** archivos locales, conexiones abiertas, variables en memoria fuera del log.

**Experimento mínimo (spike, hacerlo sí o sí):**
- Agente de 5 pasos (modelo → tool → modelo → tool → listo) con almacenamiento compartido.
- Matarlo (`kill -9`) después del paso 2.
- Reanudarlo desde **otro proceso** y confirmar que sigue en el paso 3 sin repetir los anteriores.
- Medir: tamaño del checkpoint, tiempo de reanudar.

**Decisión que sale de aquí:**
- ✅ Funciona como dice `IDEA.md` → seguir el plan.
- ⚠️ Persiste pero no tiene hook entre pasos → escribir un *runner* propio que llame al agente paso a paso.
- ❌ No sirve / no existe como se pensaba → **plan B**: implementar nuestro propio log de pasos (tabla `steps` en Postgres/SQLite con mensajes + resultados de tools). Es más trabajo pero la idea sigue intacta. Decidirlo **antes de 1,5 h**.

---

## 2. Competencia y prior art

Objetivo: una tabla de 1 línea por proyecto con "qué hace / qué NO hace que nosotros sí". Ese "no hace" es el argumento de creatividad.

**Ejecución durable / workflows (lo más cercano):**
- Temporal, Restate, Inngest, DBOS, Trigger.dev, Hatchet, Vercel Workflow, Cloudflare Workflows / Durable Objects.
- Pregunta clave para cada uno: ¿tienen **prioridades con preempción** de un run en curso, o solo colas con concurrencia? ¿Tienen tiers de precio por interrumpibilidad?

**Frameworks de agentes con checkpoints:**
- LangGraph (checkpointers + interrupt), OpenAI Agents SDK, Mastra, Letta, Claude Agent SDK / Managed Agents.
- ¿Su "pausa" es para humano-en-el-loop o para scheduling? (Casi seguro lo primero: eso es diferenciador.)

**Schedulers de cómputo (la analogía del pitch):**
- Kubernetes PriorityClass + preemption, Slurm, Ray, Borg (paper), instancias spot/preemptibles de AWS/GCP.
- Sirven para citar: "esto lo resolvió el mundo de sistemas; nadie lo aplicó a agentes".

**Inferencia con preempción (ojo, puede ser la objeción del jurado):**
- vLLM / SGLang preemptan **requests** a nivel de KV-cache. Diferencia: ellos preemptan una llamada al modelo; nosotros preemptamos **un agente completo** (con tools, minutos u horas de trabajo).

**Referentes del track:** mirar kapso.com y usecroma.com para entender qué tipo de "pieza instalable" premian.

**Decisión:** ¿alguien ya hace exactamente esto? Si sí → ajustar el ángulo (p. ej. foco en tiers de precio o en migración entre máquinas). Si no → frase para el pitch: *"Temporal/Inngest hacen que tu agente no se pierda; nosotros hacemos que lo urgente no espere."*

---

## 3. Modelos e inferencia para el demo

- **Velum Labs:** ¿qué modelos open-source ofrece? ¿API compatible con OpenAI? ¿soporta tool calling? ¿latencia por llamada? Reclamarlo temprano.
- **Mistral:** reclamar los USD 40 (primeros 150 equipos) como respaldo.
- **Firecrawl:** confirmar endpoints para el agente `scrape-pricing` (5.000 créditos alcanzan de sobra, pero no para 1.000 agentes reales).
- **Rate limits:** ¿cuántas llamadas concurrentes aguanta Velum? Define cuántos slots "reales" puede tener el demo.

**Decisión:** modelo principal + modelo de respaldo. Para la demo de "1.000 agentes" usar **agentes simulados** (pasos con `sleep` + un poco de LLM real) y decirlo honestamente — `IDEA.md` §5 ya lo advierte.

---

## 4. Diseño del scheduler (lectura corta, no paper completo)

Temas a repasar 10 min cada uno, solo lo necesario para decidir:
- **Preempción cooperativa vs forzada:** latencia de preempción = duración de un paso. ¿Cuánto dura un paso típico con el modelo elegido? Medirlo en el spike del bloque 1.
- **Aging contra inanición:** fórmula simple (prioridad efectiva = prioridad − espera/k).
- **Time-slicing con quantum de K pasos:** ¿cuánto cuesta re-enviar el contexto al reanudar? Revisar si Velum/Mistral tienen caché de prompts.
- **Detección de worker caído:** heartbeat + lease con expiración (patrón estándar; ver cómo lo hace Temporal o `SELECT … FOR UPDATE SKIP LOCKED` en Postgres).
- **Consistencia de estado:** quién es dueño de un job en cada momento (lease/fencing token) para que dos workers nunca corran el mismo agente.

**Decisión:** escribir en media página la máquina de estados final (`queued → running → pausing → paused → …`) y las 3 reglas de política. Nada más.

---

## 5. Stack de implementación

Elegir rápido, priorizando lo que el equipo ya conoce y lo que pi durable soporte:

| Pieza | Opciones a evaluar | Criterio |
|---|---|---|
| Almacenamiento compartido | Postgres (Supabase/Neon) · SQLite · Redis | Lo que soporte pi durable; Postgres da `SKIP LOCKED` y LISTEN/NOTIFY gratis |
| Señal scheduler → worker | Polling de tabla · LISTEN/NOTIFY · Redis pub/sub · HTTP | Lo más simple que funcione |
| Dashboard en vivo | Next.js + SSE/WebSocket | Tiene que verse como el video |
| Deploy "online" | Vercel (dashboard) + Fly/Railway/VPS (workers) | Los workers son procesos largos: **no** sirven funciones serverless cortas |
| CLI `ap` | Node (commander) | Mismo lenguaje que pi durable |

**Decisión:** stack cerrado y repo creado. Confirmar que se puede correr 3 workers en procesos separados (o 3 contenedores) contra el mismo almacenamiento.

---

## 6. Impacto y casos de uso (35 % de la nota)

### 6.1 La tesis de impacto

> **"Mucha gente necesita correr miles de agentes y tiene poca capacidad para hacerlo."**

La capacidad es poca cuando hay una sola GPU, un límite de llamadas a la API, un presupuesto fijo o un servidor que comparte todo un laboratorio. Hoy esa gente tiene dos opciones: esperar en fila o pagar por más capacidad. Agentes Preemptivos agrega una tercera: **correr todo en la capacidad que ya tienen, sin que lo urgente espere**.

Esta tesis es más fuerte que "empresas con agentes en producción". Las empresas grandes compran más GPU. El que más gana es el que **no puede** comprarla.

**Ojo:** el impacto se cuenta en dos capas (ver 6c). **Quien lo instala es un dev**; quien se beneficia es el lab, la startup o el equipo. Los segmentos de abajo son la capa de beneficio. Siempre hay que nombrar también al dev que lo instala.

### 6.2 Segmentos candidatos (investigar y elegir 1 principal + 1 secundario)

| Segmento | Por qué encaja | Riesgo para el pitch | Qué investigar |
|---|---|---|---|
| **Laboratorios y centros de investigación (universidades, LatAm)** ⭐ | Un servidor o GPU para todo el lab; miles de tareas en lote (revisión de literatura, anotar datos, evals, extraer datos de papers). Lo urgente (un deadline, la demo para un fondo) espera detrás del lote de otro alumno. | Poco, es creíble y cercano a los jueces (la hackathon es en la UDD). | ¿Cuántas GPU tiene un lab típico en Chile? ¿Existe cómputo compartido (p. ej. NLHPC de la U. de Chile) y cómo asignan turnos? ¿Qué agentes corren hoy los investigadores? Cómo reparte Slurm por *fairshare*. |
| **Bioinformática / genómica** | Muchos análisis en lote, largos y paralelos; ya usan schedulers (Slurm, Nextflow). Hay agentes de LLM que anotan variantes o resumen literatura por gen. | **Alto si se dice "clínico"**: los pipelines de ADN casi no son agentes de LLM, y lo clínico trae regulación y privacidad. Un juez experto lo nota. | ¿Qué partes de un flujo genómico ya usan LLM (anotación de variantes, búsqueda de literatura por gen, informes)? Usarlo como **ejemplo** de investigación, no como mercado clínico. |
| **Hospitales / salud (versión segura)** | Analogía perfecta de prioridad: un caso clínico urgente (P0) pasa delante del lote de investigación (P5) en el mismo servidor. | Mismo riesgo de regulación; no prometer diagnóstico. | Solo como **historia** de prioridades, no como producto. |
| **Startups y ONG pequeñas** | Pagan la API por uso y chocan con límites de llamadas por minuto. El tier barato = correr de noche y en ratos libres. | Menos emotivo, pero es quien "lo instala el lunes". | Límites reales por nivel de cuenta (OpenAI, Anthropic, Mistral); descuento de las APIs de lote (~50 %). |
| **Inferencia local (una GPU, modelo open-source)** | Conecta con el eje del track "inferencia local" y con Velum. Una GPU solo atiende N agentes a la vez: es literalmente el "slot" del video. | Ninguno, y es fácil de demostrar. | Cuántos agentes en paralelo aguanta una GPU con vLLM/Ollama antes de degradarse. |

**Mi recomendación:** el segmento principal son los **laboratorios y centros de investigación con poca capacidad**, y la genómica va como ejemplo concreto de investigación. Es la intuición correcta, pero conviene decir "investigación" y no "clínico". Lo clínico abre preguntas de regulación que no se pueden contestar en 3 minutos. La historia del hospital sirve solo como analogía de prioridades.

### 6.3 Datos para respaldar el pitch (buscar con fuente)
- Descuento de instancias spot/preemptibles (AWS dice "hasta 90 %"): es la analogía del precio.
- Descuento de las APIs de lote de OpenAI y Anthropic (~50 %): prueba de que **ya existe demanda** por "barato pero lento".
- Límites de llamadas por minuto de los niveles de entrada de los proveedores: el "slot" de quien tiene poco presupuesto.
- Costo de una GPU (H100/A100 por hora) frente al presupuesto de un fondo de investigación en Chile (ANID/Fondecyt).
- Uso promedio de GPU en clusters académicos (hay estudios que muestran mucho tiempo ocioso): capacidad libre que el tier preemptivo podría aprovechar.

### 6.4 Validación en la misma hackathon (30 min, mucho valor)
- Preguntar a 3–5 personas (mentores, jueces si se puede, estudiantes de la UDD): *"¿alguna vez una tarea urgente tuvo que esperar a que terminara un lote?"*
- Anotar las respuestas textuales. **Una cita real** ("en mi lab hay una GPU para 12 personas") vale más que cualquier estadística.

**Decisión:** segmento principal, 1 frase de dolor, 1 número con fuente y 1 cita real.

---

## 6b. Otros temas que vale la pena investigar

Estas preguntas no estaban en `IDEA.md` y pueden aparecer en la mesa de jueces:

1. **¿Qué es realmente un "slot"?** ⚠️ *Es la pregunta más peligrosa.* Un agente casi no usa CPU porque pasa la mayor parte del tiempo esperando al modelo. Un juez puede preguntar: "¿por qué no corren los 1.000 a la vez?". La respuesta tiene que ser concreta: el recurso escaso es **la GPU / KV-cache** (inferencia local), **los tokens por minuto** (API), **los sandboxes caros** (navegadores, contenedores de código) o **el presupuesto**. Investigar cuál es para el segmento elegido y que el demo lo muestre.
2. **Costo de retomar:** al retomar, el agente vuelve a mandar todo el contexto al modelo. Investigar el *prompt caching* (OpenAI, Anthropic, vLLM *prefix caching*) para mostrar que pausar es barato. Medirlo en el spike.
3. **Reproducibilidad científica:** el registro de pasos permite repetir exactamente lo que hizo un agente. Para investigadores esto es oro (auditoría, papers). Investigar cómo se habla de reproducibilidad en experimentos con LLM.
4. **Reparto justo entre usuarios (*fair share*):** en un lab, cada alumno quiere su turno. Slurm ya lo resuelve con *fairshare*; vale la pena copiar el concepto (es complejidad técnica fácil de explicar).
5. **Agendar por precio o energía:** correr el tier barato cuando la electricidad o la GPU están más baratas o menos usadas (de noche). Es un extra para el pitch, no para el MVP.
6. **Métricas para mostrar en pantalla:** tiempo de espera del P0 con y sin preempción, uso de los slots (%), costo de pausar/retomar en ms y tokens, trabajo perdido (debería ser 0). **Números en vivo** suben Funcionalidad y Complejidad al mismo tiempo.
7. **Efectos secundarios peligrosos:** si un agente se pausa mientras manda un correo o hace un cobro, al retomar no debe repetirlo. Investigar *idempotency keys* (Stripe es el ejemplo clásico) y cómo lo resuelven Temporal y Restate.

---

## 6c. Encaje con devs — ¿esto es un devtool o no? (prioridad alta)

**El problema:** el track pide *"herramientas o infra que otro equipo instale el lunes"*, y los referentes (kapso.com, usecroma.com) son APIs para devs. Si el pitch habla solo de investigadores y laboratorios, un juez puede pensar que es un producto para científicos y no un devtool. El riesgo es real y hay que resolverlo antes de construir.

**La salida (hipótesis a validar): separar quién lo instala de quién se beneficia.**

| Capa | Quién es | Qué le importa |
|---|---|---|
| **Quien lo instala (el usuario del devtool)** | El dev que mantiene agentes: ingeniero de ML, *research software engineer* de un lab, equipo de plataforma, dev de startup | Cuántas líneas cambia, si funciona con su framework, si lo puede depurar, si se cae |
| **Quien se beneficia (el impacto)** | El lab con una GPU, la startup con límite de llamadas, el equipo que corre evals de noche | Que lo urgente no espere y que el lote salga barato |

El pitch se cuenta **a través del dev**: *"El dev del lab lo instala en 5 minutos; desde ese día, las 12 personas del lab comparten la GPU sin pelear."*

### Preguntas a investigar

1. **¿Hay un caso 100 % dev?** Candidatos:
   - **Agentes de código en paralelo:** un dev o un equipo corre muchos agentes de código (refactors, migraciones, tests, revisiones de PR) en la misma máquina o con la misma API key. Llega un *hotfix* urgente y espera detrás de un refactor nocturno. Es el mismo problema del video, pero el usuario y el beneficiado son devs.
   - **Evals y CI:** miles de evals de un agente corren en CI y bloquean el deploy urgente.
   - **Rate limiting compartido:** varios servicios de una empresa usan la misma cuota del proveedor de LLM y no hay prioridades. (Toca el eje "bloques que todavía duelen: rate limiting".)
   → Elegir uno como **historia dev principal** y dejar a los investigadores como **historia de impacto**.

2. **¿Cuánto cuesta adoptarlo?** Hoy la idea solo funciona con agentes escritos en pi durable. Eso limita mucho a quién lo puede instalar el lunes. Investigar:
   - ¿Cuánta gente usa pi durable? ¿Es fácil migrar un agente existente?
   - ¿Se puede hacer un adaptador para los frameworks más usados (Vercel AI SDK, OpenAI Agents SDK, LangGraph, Claude Agent SDK)? ¿Cuál es el más fácil?
   - **Idea alternativa: un gateway de modelos.** Un proxy compatible con la API de OpenAI por donde pasan todas las llamadas al modelo. El proxy decide quién llama ahora y quién espera, según prioridad. Funciona **con cualquier agente sin cambiar código** (solo cambias la URL base). Limitación: el agente pausado sigue vivo en memoria y no se puede mover de máquina. Podrían ser dos modos: **gateway** (cero cambios, prioriza el acceso al modelo) y **durable** (pi durable, pausa completa y migración). Investigar si es viable en 24 h y si aporta o desenfoca.

3. **Experiencia de desarrollador (DX):** comparar con productos que los devs aman (Inngest, Trigger.dev, Upstash, Kapso):
   - Tiempo desde `npm install` hasta el primer agente con prioridad: meta < 5 min.
   - ¿Qué ve el dev cuando algo falla? (`ap ps`, `ap trace`, panel).
   - Documentación: un README con el snippet de 5 líneas es parte del entregable.

4. **¿Qué premian los jueces de este track?** Revisar quiénes son, qué hacen Kapso y Croma, y qué ganó en hackathons de infra parecidas. Si premian "API limpia que se instala", el pitch tiene que abrir con el snippet y no con la animación.

**Decisión que sale de aquí:**
- Historia dev principal (una de las tres de arriba).
- Modo de adopción del MVP: solo pi durable, adaptador, o gateway + durable.
- Frase del pitch que una ambas capas.

---

## 7. Entrega y difusión

- Confirmar en hackinfrafuturo.cl qué cuenta como "publicado online" (¿repo público? ¿URL desplegada? ¿ambos?).
- Elegir red social para la evidencia pública y quién la publica.
- **Plan B de track** (ya que elegirlo es irreversible): ¿a qué otro track encaja la idea si el 05 se llena?
- ElevenLabs tiene premio aparte: ¿vale la pena narrar el video/demo con voz de ElevenLabs para optar? (costo bajo, premio extra).

---

## 8. Cómo llegar a 10/10 en cada criterio

Para cada criterio: qué tiene que ver el juez, qué hay que investigar para respaldarlo y qué lo baja.

### Impacto — 35 %
| | |
|---|---|
| **Un 10 se ve así** | Un usuario concreto ("un lab con una GPU para 12 personas"), un dolor medible ("el urgente espera 19 min") y una mejora medida en el demo ("ahora espera 2 s, y el lote cuesta 70 % menos"). Además, que se note que **otro equipo lo instala el lunes**. |
| **Evidencia** | Cita real de la hackathon (6.4) + 1 dato con fuente (6.3) + el número antes/después que muestra el panel. |
| **Investigar** | Bloque 6 completo. Cuántos labs/centros hay en Chile con poca capacidad (orden de magnitud). |
| **Lo baja** | Hablar de "empresas" en general. Prometer cosas clínicas. Decir "miles de agentes corriendo" (son miles **en progreso**, la mayoría pausados). Que no quede claro **quién lo instala**: en este track, eso se lee como "no es un devtool". |

### Creatividad — 25 %
| | |
|---|---|
| **Un 10 se ve así** | El juez piensa "¿cómo no existía esto?". La idea viene de los sistemas operativos (multitarea, instancias spot, migración de procesos) aplicada por primera vez a agentes, y el equipo puede decir **en una frase** por qué Temporal, Inngest y LangGraph no lo hacen. |
| **Evidencia** | Tabla de competencia (bloque 2) con la columna "preempta un agente en curso por prioridad: sí/no". |
| **Investigar** | Bloque 2. Confirmar que nadie ofrece un tier de precio por interrupción para agentes. |
| **Lo baja** | Que un juez nombre un producto que ya lo hace y el equipo no lo conozca. |

### Funcionalidad — 25 %
| | |
|---|---|
| **Un 10 se ve así** | Demo en vivo **sin cortes**: llega el P0, se pausa la víctima, el urgente parte al instante, la víctima sigue en **otra máquina** desde el paso exacto, y `kill -9` a un worker no pierde nada. Todo con agentes reales (modelo de verdad + Firecrawl) y desplegado online. |
| **Evidencia** | Panel con datos reales + mostrar los checkpoints en la base de datos + un video grabado como respaldo por si falla la red. |
| **Investigar** | Bloques 1, 3 y 5. Latencia y estabilidad del modelo elegido (que no se caiga en plena demo). |
| **Lo baja** | Un demo simulado sin decirlo. Depender del wifi de la UDD sin respaldo. |

### Complejidad técnica — 15 %
| | |
|---|---|
| **Un 10 se ve así** | Un sistema distribuido de verdad: varios procesos, estado compartido, preempción cooperativa, *leases* para que dos workers nunca corran el mismo agente, tolerancia a fallos, aging y fair share. Y el equipo explica los trade-offs sin que se lo pidan (latencia de preempción, costo de retomar, efectos secundarios). |
| **Evidencia** | Diagrama de arquitectura + máquina de estados + métricas en vivo (6b.6). |
| **Investigar** | Bloque 4 y temas 6b.1, 6b.2 y 6b.7. |
| **Lo baja** | Que se vea como un panel bonito encima de un `setTimeout`. |

### Preguntas que probablemente hagan los jueces (preparar respuesta de 1 frase)
1. "¿Por qué no corren todos a la vez si los agentes casi no usan CPU?" → 6b.1
2. "¿Esto no lo hace Temporal / LangGraph?" → bloque 2
3. "¿Qué pasa si se pausa mientras manda un correo?" → 6b.7
4. "¿Cuánto cuesta retomar?" → 6b.2
5. "¿Quién lo usaría el lunes?" → bloques 6 y 6c
6. "¿Y si mi agente no está hecho con pi durable?" → 6c.2

---

## 9. Qué modelo de IA usar para cada parte de la investigación

**Fable 5.2 es el gestor.** Recibe este documento, reparte los bloques, revisa lo que vuelve y toma las decisiones. Además hace él mismo los bloques donde una mala decisión cuesta horas. Los demás modelos hacen el trabajo de volumen.

Regla: **Fable decide, Sonnet busca y resume, Haiku consulta datos puntuales.**

| Bloque | Tipo de trabajo | Modelo sugerido | Por qué |
|---|---|---|---|
| Orquestación y síntesis | Repartir bloques, cruzar resultados, escribir `DECISIONES.md` | **Fable 5.2** | Es el gestor; ve todo el panorama |
| 1. pi durable | Leer código, escribir y depurar el spike | **Fable 5.2** | Bloqueante y técnico; un error aquí cuesta horas |
| 2. Competencia | Muchas búsquedas web + comparar | **Sonnet 5.5** (búsqueda profunda) → Fable revisa la tabla | Mucho volumen; la frase diferenciadora la decide Fable |
| 3. Modelos/inferencia | Revisar docs y precios | **Haiku 5.5** | Es buscar datos puntuales |
| 4. Diseño del scheduler | Concurrencia, fallos, casos borde | **Fable 5.2** | Es donde más se gana en complejidad técnica |
| 5. Stack | Comparar opciones conocidas | **Sonnet 5.5** | Decisión rápida con contexto |
| 6. Impacto / datos | Buscar cifras con fuente | **Sonnet 5.5** (búsqueda profunda) | Verificar fuentes, no inventar números |
| 6b. Temas extra | Mezcla técnica | **Sonnet 5.5**; **Fable** para 6b.1 y 6b.7 | Esas dos son las preguntas difíciles del jurado |
| 6c. Encaje con devs | Decidir la historia dev y el modo de adopción | **Fable 5.2** (con búsquedas de Sonnet sobre frameworks y jueces) | Define el producto; si sale mal, el pitch no encaja en el track |
| 7. Entrega | Leer reglas | **Haiku 5.5** | Trivial |
| 8. Pitch y respuestas al jurado | Escribir y pulir argumentos | **Fable 5.2** | La nota depende de cómo se cuente |

Si Fable no está disponible para alguno, usar **Opus 5.5** en su lugar.

**Para los agentes del demo** (no es lo mismo que la investigación): usar los modelos open-source de **Velum Labs** (tokens ilimitados durante la hackathon) y **Mistral** de respaldo. Hay que confirmar en el bloque 3 qué modelos ofrece Velum y que soporten *tool calling*. Para la demo de miles de agentes alcanza con un modelo chico y rápido. Para el agente "incident-fix", que se ve en pantalla, conviene uno mediano que responda bien.

---

## Entregable de la investigación

Al terminar, actualizar `IDEA.md` (o crear `DECISIONES.md`) con:
1. Resultado del spike de pi durable (✅ / ⚠️ / ❌ y qué plan se sigue).
2. Tabla de competencia y la frase diferenciadora.
3. Modelo principal y de respaldo.
4. Máquina de estados + 3 reglas del scheduler.
5. Stack elegido.
6. Frase de impacto con un número.
7. Historia dev principal, modo de adopción (pi durable / adaptador / gateway) y la frase que une "quién lo instala" con "quién se beneficia".
8. Checklist de entrega confirmado.

Con eso se empieza a construir el MVP de `IDEA.md` §6.
