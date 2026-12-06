# Pivotes — a qué público apuntar

Sábado 5 de diciembre de 2026, noche. Entrega: domingo 1:00 PM.

Síntesis de cuatro frentes de investigación sobre la demanda del producto y sus posibles pivotes. El detalle y las fuentes están en las notas de [`notas/`](notas/) que se listan al final. Cada dato dice quién lo comprobó: **yo** (lo leí en la fuente) o **subagente** (lo leyó un subagente; conviene abrir la URL antes de usarlo en una slide).

Si un dato difiere entre notas, vale este documento: la última nota en terminar corrigió a las dos anteriores (ver «Correcciones entre notas»).

## La duda que se puso a prueba

«La idea es buena, pero no vemos tanta demanda. Quien necesita una cantidad enorme de agentes a la vez suele tener plata para comprar más hardware, y el resto no necesita tantos.»

## Resumen

1. **La duda es correcta donde el recurso se compra.** La máquina nunca fue el cuello de botella: la validación del equipo midió unos 23 KiB de disco por agente pausado. Y quien se queda sin cuota del plan compra otra cuenta. La petición de cuota más apoyada en el orquestador de agentes más grande empieza: «I have several managed subscription accounts registered on one Orca host (2 Claude Max, 4 Codex)» (subagente).
2. **El equipo típico corre pocos agentes.** Mediana de 5 por equipo (subagente, encuesta de Temporal, 554 respuestas). «Más agentes por máquina» no tiene comprador.
3. **Ningún público pide preempción entre agentes con fuerza.** Ninguna encuesta lista colas, prioridad ni preempción como dolor. Los testimonios de «lo urgente espera detrás del fondo» son tres, sin reacciones (subagente).
4. **El producto vale donde el recurso no se compra.** Encontramos dos casos:
   - **Un deploy.** La ventana de gracia de un orquestador es de 15 a 30 segundos y un paso de agente dura minutos. Eso no se amplía con plata.
   - **Una GPU local.** Quien sirve modelos en su propia máquina comparte unos pocos slots entre su chat y sus agentes. El hardware no llega el lunes.
5. **Recomendación: no cambiar de producto, cambiar el comprador y el orden.** El comprador es quien hospeda Pi Durable en sus propios procesos. La primera escena es el deploy. El público de la preempción es la inferencia local. La cuota de los planes no se promete.

## Dónde hay demanda y dónde sirve lo construido

Van en sentidos opuestos. Ningún público gana en las dos columnas.

| Público | Recurso escaso | ¿Se arregla comprando más? | Demanda demostrada | Encaje con lo construido |
|---|---|---|---|---|
| Abanicos de agentes sobre un plan de suscripción | La ventana de uso del plan | Sí: más cuentas | Fuerte para «se acaba la cuota»; nula para «prioridad» | Bajo: el adaptador no gobierna sesiones de Claude Code ni Codex |
| Equipos que despliegan con agentes largos corriendo | La ventana de gracia del deploy | No | Media | Alto |
| Inferencia local con pocas GPU | Slots y memoria de una GPU | No | Débil a media | Medio a alto |
| Quien hospeda Pi Durable | El de cada anfitrión | Depende | Débil en volumen, precisa | Máximo |
| Clave de API compartida entre lote e interactivo | Tope de gasto y límites de rampa | Sí, con trámite | Media | Medio |
| Plataformas internas con varios equipos | Presupuesto repartido | Sí, pero decide otro | Media, a nivel de gateway | Bajo |
| La máquina del dev con muchos agentes de código | CPU, RAM, simuladores | Sí: nube | Débil | Bajo |
| Navegadores, sandboxes, licencias | Topes del plan | Casi siempre sí | Débil | Medio |
| Evals contra producción | — | Sí | No encontrada | Medio |
| América Latina como caso distinto | — | — | No encontrada | — |

## Por qué no apuntar a los planes de suscripción

Es el dolor con más ruido: issues con 728, 557 y 545 reacciones sobre límites de uso (subagente). Aun así no conviene como pivote:

- **El proveedor ya lo resolvió en buena parte.** El changelog de Claude Code, versión 2.1.271, dice: «Improved dynamic workflows to pause when you hit your usage limit and continue automatically when it resets, instead of dropping the affected agents» (yo, `CHANGELOG.md` del repo). Otra versión escalona el arranque de agentes hermanos para aprovechar la caché, y otra corrige la reanudación.
- **Ya hay herramientas de terceros.** oh-my-claudecode trae un guardia «for people who run many Claude Code sessions at once on one Claude subscription», que retiene las llamadas de todas las sesiones al 97 % de la ventana y permite excluir una sesión interactiva (yo, su README). gastown trae un scheduler con tope de concurrencia (subagente).
- **Los usuarios pesados compran más cuentas.**
- **Lo construido no llega a ese usuario.** Haría falta otro adaptador y un modelo real.

Lo que sigue fallando ahí es la reanudación: 28 subagentes bloqueados 2 h 08 min retomaron en el mismo minuto con la caché vencida y reescribieron 4,75 millones de tokens de caché en tres minutos (yo, issue 103207 de `anthropics/claude-code`, 18 de octubre de 2026, abierto). Sirve como contexto del dolor, no como promesa propia.

## El producto, replanteado

**Para quién.** Quien hospeda agentes de Pi Durable en sus propios procesos.

**Qué es.** La capa de operación que le falta a Pi Durable. Pi Durable guarda el progreso de cada agente; el scheduler decide entre agentes: cuál cede, cuándo y en qué orden vuelven.

**Qué resuelve, en este orden:**

1. **Desplegar sin matar agentes.** Se dejan de admitir pasos nuevos, los activos terminan y guardan, el proceso se reinicia y cada agente sigue en su paso siguiente.
2. **Lo interactivo primero cuando los agentes comparten una GPU.** El cupo es el slot del servidor de inferencia. El agente de fondo cede al guardar su paso y sigue después.
3. **Miles de agentes en espera que no ocupan nada.** Es una propiedad de Pi Durable; sirve como diez segundos de demo, no como titular.

**Frase.** «La capa de operación de Pi Durable: despliega sin matar agentes, y cuando tus agentes comparten una sola GPU, lo interactivo pasa primero y lo de fondo sigue después.»

**Respuesta a la duda.** «Tienen razón donde el recurso se compra: quien se queda sin cuota compra otra cuenta. Vendemos donde no se compra: en un deploy, porque el tiempo de gracia no se amplía, y en una GPU local, porque no llega el lunes.»

## Evidencia de los dos públicos

### Deploy

- Pi Durable no tiene drenado. El issue 12512, «allow pausing new task dispatch while draining active steps on shutdown», está abierto desde el 25 de noviembre de 2026, asignado y con cero reacciones (yo, API de GitHub).
- LangGraph ya lo construyó, lo que prueba la demanda y agota la novedad fuera de Pi. Su changelog dice: «Enables cooperative draining and resumption by default for Postgres deployments running langgraph 1.2.15 or later» (yo, versión 0.20.0rc1).
- Seis operadores independientes cuentan que un deploy o un reinicio les mató ejecuciones largas (subagente).
- Mastra tiene abierto un pedido parecido, el issue 31496 (subagente; no lo pude verificar).

### Inferencia local

- Un usuario midió su chat sobre un servidor Ollama que comparte con sus agentes: 98,6 tokens por segundo en vacío, 48,7 con tres flujos de fondo y 33,7 con siete. Escribió: «More parallel slots cannot fix this: the background requests are not wrong to run, my request just needs to go first» (yo, issue 20006 de `ollama/ollama`, 29 de noviembre de 2026, abierto, sin respuestas).
- Ollama no tiene prioridad entre peticiones. llama.cpp cerró dos pedidos como «not planned». vLLM sí la tiene, a nivel de petición (subagente).
- Pi tiene proveedores para servidores locales: el pedido de una extensión oficial tuvo 47 reacciones y se cerró como completado (subagente).

## Lo que hay que decir sin adornos

- **La evidencia del público local es poca y reciente:** unas ocho señales en ocho meses, ninguna con más de cinco reacciones, y casi todas piden prioridad entre peticiones, no entre agentes.
- **El scheduler cede entre pasos, no a mitad de una respuesta.** En hardware local una llamada puede durar decenas de segundos, y lo urgente espera a que termine.
- **Nada se probó contra un modelo local.** Que Pi Durable hable con Ollama sin cambios y que ceder entre pasos baje la espera son inferencias.
- **No se sabe cuántos equipos hospedan Pi Durable por su cuenta.** La estimación es de cientos a pocos miles, deducida de las descargas de adaptadores de terceros (subagente).
- **El producto es una capa delgada.** Los mantenedores de Pi Durable pueden incorporar el drenado cuando quieran: el issue está asignado.
- **Nadie pidió en público la preempción entre agentes.** Solo la respalda la simulación del equipo.

## Frases del pitch que hay que corregir

| Frase actual | Problema | Reemplazo |
|---|---|---|
| «LangChain reconoce que desplegar cancela los runs» | LangGraph drena y reanuda por defecto desde noviembre de 2026 (yo) | «LangGraph tuvo que construirlo; Pi Durable no lo tiene» |
| «No encontramos a nadie que pause un agente en curso» | Lambda, Cloudflare Workflows y Restate tienen pausa manual (subagente) | «No encontramos ningún producto que decida solo a quién pausar» |
| «Nadie muestra quién cedió a quién» | Nomad lo muestra, aunque ahí el desplazado muere (subagente) | «Ningún orquestador durable ni gestor de agentes lo muestra» |
| 1,8 millones de descargas semanales como base instalada | No se pudo atribuir de dónde vienen (subagente) | Quitarla |
| «Miles de agentes por máquina» | No tiene comprador | «No necesitas mil agentes: con cinco ya te pasa» |

La mejor cita a favor es de LangGraph, sobre su prioridad de runs: «a burst of background runs makes an interactive chat wait behind them», y su límite: «A run that already has a slot keeps it» (yo, `docs.langchain.com/langsmith/run-priority`). Reconoce el problema y admite que no saca al que ya corre.

## Para las horas que quedan

1. **Escena de deploy.** Aceptar límite 0 en la API y en el panel, botón «Drenar / Reanudar», indicador «0 activos, seguro para reiniciar». Ensayar tres veces el ciclo drenar, matar, reiniciar, reanudar: no está probado desde la API.
2. **Espera medida de lo urgente** en el panel. Los 178 s contra 6 s de `feat/estadisticas` son de simulación y hay que decirlo.
3. **Una diapositiva con la tabla del issue de Ollama** como evidencia del público de la preempción.
4. **Solo si un modelo local se conecta en menos de dos horas:** repetir la escena de preempción contra Ollama, con cupos igual al número de slots del servidor. Si no, decirlo como siguiente paso.
5. **No tocar:** cuota de planes, Relevo, flota en spot, tiers de precio.

Los cambios de panel que acompañan esto están en [`PANTALLAS.md`](PANTALLAS.md).

## Direcciones descartadas

| Dirección | Por qué no |
|---|---|
| Orquestador personal de agentes de código | La mayor demanda, pero es otro producto, con repos de 30.000 a 160.000 estrellas, y el proveedor absorbe cada función en semanas |
| El cupo es la cuota | Ya lo cubren Claude Code y herramientas de terceros; para límites por minuto basta un gateway |
| Sesiones que duermen | Lo dan Cloudflare Agents y el propio Pi Durable |
| Supervisión humana | Lo dan LangGraph, Cloudflare y HumanLayer |
| Repetición y auditoría | LangSmith y Langfuse |
| Relevo | Es la categoría de n8n; el demo sería simulado y no se instala el lunes |
| Flota en spot | Sin evidencia de demanda para agentes |
| Plazos y garantías | Es una función, no un producto |

## Correcciones entre notas

- [`demanda_dolores_agentes.md`](notas/demanda_dolores_agentes.md) dice que no encontró a nadie que pause un abanico entero al agotarse la cuota. Claude Code lo hace desde la versión 2.1.271 (yo).
- [`pivote_direcciones.md`](notas/pivote_direcciones.md) puntúa la cuota con 5 en demanda y la propone como tercera escena. Con lo anterior, no conviene presentarla.
- Ambas proponen «tu abanico no pierde el trabajo cuando se acaba la cuota» como encuadre. Ya es función del incumbente.

## Cautelas

- La mayoría de las citas marcadas «subagente» pasaron por un lector automático que resume.
- No se leyó Reddit ni Discord. El público de inferencia local puede estar subestimado.
- Los conteos de reacciones en los issues de cuota miden enojo con el límite, no con la concurrencia.
- Los informes con encuesta tienen el sesgo de quien los publica: Temporal vende ejecución durable, Datadog observabilidad, LangChain evals.

## Notas detalladas

| Nota | Qué responde |
|---|---|
| [`demanda_dolores_agentes.md`](notas/demanda_dolores_agentes.md) | Evidencia de cada dolor; mapa de dolores según encuestas; qué limita de verdad a quien corre muchos agentes |
| [`pivote_segmentos_con_escasez.md`](notas/pivote_segmentos_con_escasez.md) | Diez públicos, con su recurso escaso, evidencia, tamaño y encaje |
| [`pivote_direcciones.md`](notas/pivote_direcciones.md) | Diez direcciones de producto, con comparables y puntaje; pitch y guion propuestos |
| [`competencia_ampliada.md`](notas/competencia_ampliada.md) | Quién pausa, quién preempta y quién drena; respuestas a las objeciones de Slurm y de los sandboxes |
