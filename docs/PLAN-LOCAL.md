# Plan: demo enfocada en administrar recursos locales

Propuesta para evaluar si es factible antes de la entrega (domingo 6 de diciembre, 13:00). No reemplaza todavía a `IDEA.md`. Si el equipo la aprueba, se reescriben sus secciones 6 a 8.

## Idea central

Hoy el **cupo** es un número que el usuario configura. Para que el jurado vea que administramos recursos de la máquina, el cupo debe representar un recurso real. Proponemos usar **un modelo que corra en el laptop** (Ollama o llama.cpp). Su capacidad para atender peticiones a la vez es el recurso más escaso de un laptop.

- **Encaja con el track.** Responde al eje "Velocidad, costo y memoria: … inferencia local".
- **Permite validar con un modelo real.** La validación anterior quedó pendiente por falta de API key. Con un modelo local se puede hacer sin gastar.
- **Da un argumento de costo.** Los agentes de fondo corren en el hardware que ya se pagó, sin consumir tokens de una API.
- **Viabilidad por confirmar.** pi-ai acepta servidores compatibles con OpenAI con un `baseUrl` propio. Su código menciona llama.cpp y vLLM. Falta probar Ollama.

## Pitch

> "Tu laptop puede tener **miles de agentes vivos**, pero solo unos pocos pueden pensar a la vez. Hoy, o los lanzas todos y la máquina se ahoga, o los lanzas de a uno y esperas. Nuestro scheduler los guarda en disco mientras no piensan y decide quién usa el modelo según tus prioridades. Si necesitas algo urgente, pausa al resto en segundos sin perder nada."

## Demo, unos 3 minutos, en un solo laptop

1. **El problema (30 s).** Sin scheduler, 20 agentes reales llaman al modelo local al mismo tiempo. La RAM llega al límite, las respuestas se demoran o fallan y el urgente queda esperando.
2. **Miles de agentes vivos (30 s).** Lanzamos 1.000 agentes de fondo. Caben en unos 500 MB porque están guardados en disco. En loica cupieron 16.064 agentes pausados en 504 MiB. Solo N usan el modelo a la vez.
3. **Urgente (40 s).** Llega "arregla este test". Un agente de fondo cede el modelo al terminar su paso, y el panel compara la espera con y sin scheduler.
4. **Nada se pierde (30 s).** Matamos el proceso con `kill -9` y lo levantamos de nuevo. Cada agente sigue desde su último paso. Los tests ya cubren este caso.
5. **Cierre (20 s).** Con `npm start`, otro equipo lo instala el lunes.

## Encaje con la rúbrica

| Criterio | Argumento |
|---|---|
| **Impacto (35%)** | Corre agentes de fondo con $0 de tokens en hardware propio, sin ahogar la máquina y sin que lo urgente espere. La simulación bajó la espera p95 de 178 s a 6 s; hay que repetir la medición en vivo con el modelo real. |
| **Creatividad (25%)** | Lleva a los agentes de IA la multitarea con preempción de un sistema operativo. El cupo depende de recursos reales y la prioridad se configura. |
| **Funcionalidad (25%)** | El flujo ya funciona de punta a punta. Falta conectar el modelo real. |
| **Complejidad (15%)** | Preempción en puntos seguros, reconciliación tras una caída y permisos por ejecución y paso que evitan duplicar trabajo. |

## Qué sale del alcance

- **Demo con varios workers** (contenedores, `ap drain`, migración entre workers). `IDEA.md` la describe, pero no calza con el enfoque local.
- **Relevo** (rama `feat/relevo-demo`). Es otro producto: un mapa operativo y un editor de flujos.
- **Prioridad aprendida con un bandit.** Queda como siguiente paso. Para la hackatón basta un objetivo configurable, por ejemplo cuánto pesa la latencia urgente frente al trabajo de fondo completado, más una estimación de la duración de cada tipo de paso a partir de lo ya ejecutado.

## Login para agentes externos

El equipo está implementando un login para que otros agentes se conecten al scheduler. Encaja así: **un agente externo pide un cupo del recurso local, como cualquier otro**. Recomendamos **un token por agente** en lugar de un login completo con usuarios. Eso basta para la demo y deja más tiempo para las tareas 1 a 4.

## Tareas, en orden

| # | Tarea | Por qué |
|---|---|---|
| 1 | Instalar Ollama con un modelo chico y conectarlo a pi-ai vía `baseUrl` | Sin esto, el enfoque local se queda en una diapositiva |
| 2 | Medir con el modelo real la espera p95 urgente con y sin preempción, la RAM y si la conversación sigue coherente después de pausar | Es el número principal del pitch |
| 3 | Mostrar en el panel la RAM y la CPU en vivo, junto con la cola del modelo | El jurado tiene que ver cómo se llena el recurso |
| 4 | Agregar un modo "sin scheduler" para comparar | La comparación es lo que convence |
| 5 | Reescribir las secciones 6 a 8 de `IDEA.md` | Para que el equipo trabaje con la misma versión |
| 6 | Grabar un video de respaldo y publicar la evidencia en redes | Es un requisito de la entrega |
| Extra | Ajustar los cupos según la RAM libre | Solo si sobra tiempo |

## Preguntas para el equipo

- ¿pi-ai 1.8.0 funciona con Ollama? ¿Qué modelo conviene en 16 GB y cuántas peticiones simultáneas soporta antes de degradarse?
- ¿Cuántas horas toma cada tarea y qué bloquea a las demás?
- ¿Alcanza el login con token por agente o hace falta más?
