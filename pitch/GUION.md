# Guion del pitch de Relevo

Hack Infra Futuro 2026 · Track 05. Hay dos rondas y son dos pitches distintos:

| Ronda | Cuándo | Cómo es |
|---|---|---|
| En la mesa | 13:45–15:45 | Una conversación. Pantalla hacia el jurado, habla una persona, 3 minutos y espacio para preguntas. |
| En el escenario | 16:15–17:00 | Una presentación. Notificaciones apagadas, ensayado en 4 minutos. Solo si pasamos. |

El deck tiene cinco escenas y casi no tiene texto: lo que explica son las animaciones, y lo demás se dice. Las frases entre comillas conviene clavarlas; el resto, con palabras propias. Las mismas notas están en el deck: tecla **N**.

## El hilo conductor

Se cuenta en primera persona, como empresa:

> **En mi empresa los agentes acaparan los recursos. Para lanzar más —o para atender algo urgente— hoy hay que escalar verticalmente, interrumpir agentes o esperar. Eso es lo que queremos cambiar.**

Y la idea en una frase:

> **Hicimos Relevo para que una empresa con sus recursos acaparados por agentes pueda atender lo urgente en segundos, sin escalar la máquina, sin interrumpir a ninguno y sin esperar a que terminen.**

## Reparto del tiempo

Las diapositivas toman cerca de un minuto y medio; el otro minuto y medio es la demo real, en el panel.

| Parte | Tiempo | Escena |
|---|---|---|
| Por qué ahora | 0:00–0:15 | 2 |
| El problema | 0:15–0:40 | 3 |
| El relevo, animado | 0:40–1:00 | 4 |
| La parte difícil | 1:00–1:15 | 5 |
| Las políticas | 1:15–1:35 | 6 |
| La demo real | 1:35–2:45 | 7 (enlace al panel) |
| El cierre y el equipo | 2:45–3:00 | 8 |

En la mesa habla una persona y otra maneja el teclado.

## Cómo correrlo

| Qué | Cómo |
|---|---|
| Deck | `npm start` y abrir `http://localhost:3000/pitch.html`. También funciona abierto como archivo o desde un sitio estático: el deck ya no habla con el scheduler. |
| Demo real | Escena 7: clic en `demo ↗`, que abre el panel en otra pestaña. El scheduler tiene que estar corriendo. |
| Equipo | Tecla **A**: los nombres aparecen en el cierre. |
| Avanzar | **→** muestra lo siguiente y después pasa de escena. **←** retrocede. También sirve tocar la pantalla. En el final, **→** ya no avanza. |
| Ir a una escena | Teclas **1** a **9**. La **1** es la portada y la **9** el final, las dos solo con el nombre. La **0** (qué sigue) es un anexo para las preguntas. |
| Repetir la animación | **Espacio**, en la escena 4. |
| Otras teclas | **N** notas · **T** reinicia el reloj · **F** pantalla completa. |
| Reloj | Abajo a la derecha. Parte con el primer **→** y se pone rojo a los 3:00. |

Antes de cada juez: **T** para el reloj, tecla **1** (la portada), y el panel ya abierto y preparado en otra pestaña.

## Escena por escena

### 2 · Por qué ahora (0:00–0:15)

**En pantalla.** «Cada mes corren más agentes.» y tres cifras que cuentan solas.

- «Según METR, la tarea de software que un agente termina solo pasó de una hora a veintisiete. En un mes, 110 millones de pull requests partieron con un agente. Y la memoria casi duplicó su precio en un trimestre.»

### 3 · El problema (0:15–0:40)

**En pantalla.** «Los agentes acaparan recursos. Y llega algo urgente.» Con cada **→** aparece una de las tres salidas de hoy.

- «En mi empresa los agentes acaparan los recursos: llevan horas trabajando y ocupan todo. Llega algo urgente: se cayó pagos. Hoy hay tres salidas.»
- **→** «Escalar verticalmente: pagar una máquina más grande, que casi siempre sobra. Es lo que hacemos hoy para lanzar más agentes, y es lo que queremos cambiar.»
- **→** «Interrumpirlos: pierdo el trabajo y los tokens que ya pagué.»
- **→** «O lo urgente hace fila hasta que terminen.»

### 4 · El relevo, animado (0:40–1:00)

**En pantalla.** «Guarda, releva y retoma.» y tres filas que se dibujan solas en unos 8 segundos. Cada palabra del titular se enciende con su color cuando ocurre. Es una animación, no el sistema: lo real viene en la demo.

- «Hicimos Relevo, un scheduler para agentes. Cada fila es un cupo de la máquina y cada bloque es un paso de un agente.»
- «Llega lo urgente. Un agente termina su paso y **guarda**. Lo urgente lo **releva**. Y cuando termina, el agente **retoma** en el paso siguiente.»

### 5 · La parte difícil (1:00–1:15)

**En pantalla.** «Retoma sin perder nada.» y un solo dibujo: el agente baja del cupo al disco y vuelve.

- «Pausar es fácil. Lo difícil es no perder nada.»
- «El agente pausado baja al disco: 23 KB, y no ocupa cupo. Volver le toma un milisegundo y medio, y sigue en el paso siguiente.»

### 6 · Las políticas (1:15–1:35)

**En pantalla.** «Tú decides quién pasa primero.» y cuatro políticas dibujadas con bloques: preempción, FIFO, round-robin y ponderado 4:1. Burdeos es lo urgente; blanco y azul son dos agentes de fondo.

- «El relevo es una política de scheduling, como las de un sistema operativo. Relevo trae nueve, y se cambian con el sistema corriendo.»
- «Preempción por prioridad es lo que vieron. FIFO: orden de llegada, nadie cede. Round-robin: todos rotan tras cada paso. Ponderado: cuatro pasos para lo urgente por cada uno del resto.»
- Las otras cinco, para las preguntas: preempción con cola al final, prioridad sin preempción, por vencimiento, por caché de prompts y tareas cortas primero. Están en `src/policy.ts`.

### 7 · La demo real (1:35–2:45)

Clic en el enlace y mostrar el panel. Al volver a la pestaña del deck, **→** pasa al cierre.

### 8 · El cierre y el equipo (2:45–3:00)

**En pantalla.** «Misma máquina. Lo urgente pasa. Nadie pierde su trabajo.», las tres salidas tachadas y la fila de Relevo.

- «En la misma máquina: el agente guarda, lo urgente lo releva y el agente retoma donde iba.»
- «Somos…» y los nombres.

### Anexo para las preguntas

- **Tecla 0 · Qué sigue.** «Hoy el cupo es la CPU y la memoria de una máquina, física o virtual. Lo que sigue es lo mismo con la GPU que comparte un equipo y con la cuota de la API de una empresa.» Decirlo como plan: hoy está construido solo lo primero.
- **Para decir, sin diapositiva:** nunca se corta una llamada a medias (se cede entre pasos); si el proceso muere, la flota vuelve del disco con su orden y su prioridad.

## En el escenario (4 minutos)

Lo mismo, con un minuto más para la demo. Notificaciones apagadas y pantalla completa (**F**) antes de subir.

## Para que no lo confundan con «otro proyecto de IA»

- **La categoría es scheduler, no agente.** Relevo no hace nada con IA: decide qué agente corre.
- **El enemigo es el statu quo.** Escalar, interrumpir o esperar. Temporal y LangGraph quedan para las preguntas.
- **Solo se dice «Relevo».** Pi Durable y Ciruela no se nombran en los 3 minutos.
- **Lo que no está construido no va en los 3 minutos.** GPU compartida y cuota de API son el anexo (tecla 0).

## Respuestas para el jurado

Las respuestas completas están en [`docs/producto/IDEA.md`](../docs/producto/IDEA.md#11-respuestas-para-el-jurado). Las que conviene ensayar:

1. **«¿Esto no lo hace Temporal o LangGraph?»** Ordenan la cola. Ninguno saca a un agente que ya tiene cupo. LangSmith lo dice en su documentación: «A run that already has a slot keeps it».
2. **«¿Cuánto espera lo urgente?»** Lo que le falta al paso en curso. Con más cupos espera menos, porque basta con que termine el primero.
3. **«¿Qué pasa si se pausa mandando un correo?»** La cesión ocurre en un punto seguro, nunca durante una herramienta.
4. **«¿Y en la nube?»** Hoy es un proceso en una máquina, física o virtual. El cupo puede ser la cuota de la organización: Bedrock y OpenAI documentan que sus niveles de prioridad salen de la misma cuota.
5. **«¿Los agentes de la demo son reales?»** Decir qué modelo corre en el panel, o que es simulado. El scheduler, los cupos y el guardado son reales en los dos casos.
6. **«Entonces, ¿no escalan nunca?»** Relevo no agrega capacidad: reparte mejor la que hay. Con la misma máquina se lanzan más agentes de los que caben, porque los que esperan no ocupan cupo. Si la cola crece sin parar, ahí sí hay que crecer.

## Preguntas que faltan ensayar

Salieron de una revisión del pitch contra la rúbrica. Las pistas son puntos de partida: confírmenlas contra lo construido antes de decirlas.

1. **«¿Qué construyeron ustedes y qué venía hecho?»** Sin respuesta escrita. Es la pregunta más probable de un juez técnico.
2. **«Kubernetes y Slurm ya tienen preempción. ¿Cuál es la diferencia?»** Pista: ahí se saca un proceso o un contenedor; aquí cede un agente entre dos pasos, con su conversación guardada, y no se vuelve a pagar ningún token.
3. **«¿Y si un paso dura diez minutos?»** Pista: lo urgente espera ese paso. La cesión es cooperativa: es el costo de no cortar nada a medias.
4. **«¿Quién lo usa el lunes?»** Está en [`IDEA.md`](../docs/producto/IDEA.md), no en este guion.
5. **«Si lo urgente no para de llegar, ¿el fondo avanza alguna vez?»** Pista: la política del scheduler tiene envejecimiento y un tope de cesiones por agente.
6. **«¿Lo corrieron con un modelo real?»** Solo decir que sí si la demo del panel corre con uno.
7. **«¿Cuánto cuesta en tokens ceder, si se pierde la caché del proveedor?»** Sin respuesta escrita.
8. **«¿Funciona con más de una máquina?»** Hoy no: es un proceso en una máquina.

## Datos y fuentes

La investigación del 6 de diciembre leyó cada fuente. Conviene abrir el enlace antes de citar una cifra frente al jurado.

| Dato | Fuente | Dónde se usa |
|---|---|---|
| Horizonte de tareas: «around 1 hour (Sonnet 3.7)» en marzo de 2025 y «up to 27 hours on the verifiable subset of our TH2 tasks» en noviembre de 2026; «doubling roughly every 3.6 months». Mide cuánto le toma a una persona la tarea que el agente termina solo la mitad de las veces. Las dos cifras salen de conjuntos de tareas distintos | [METR](https://metr.org/blog/2026-11-20-q4-2026-capability-update/), 20 de noviembre de 2026 | Escena 2. Decir «según METR» y «tareas de software». No decir 30 ni 40 horas |
| «By September 2026, more than 40% of pull requests on GitHub started with an agent's first draft, up from 17% in March. That is 110 million in September alone». Cuenta solo agentes detectables | [GitHub Octoverse](https://github.blog/news-insights/octoverse/octoverse-commits-pushes-reach-new-highs-in-2026-as-developers-build-with-agents/) | Escena 2 |
| Precio de contrato de la memoria DRAM: +90–95 % en el primer trimestre de 2026 respecto del anterior. Es una proyección, «revised upward, from a previous estimate of 55–60% to now 90–95%», atribuida a la demanda de IA y centros de datos | [TrendForce](https://www.trendforce.com/presscenter/news/20260202-12911.html), 2 de febrero de 2026 | Escena 2. Decir «casi se duplicó», no «se duplicó» |
| La memoria sigue escasa: «Server DRAM is therefore expected to remain undersupplied in 4Q26» | [TrendForce](https://www.trendforce.com/presscenter/news/20260930-13258.html), 30 de septiembre de 2026 | Preguntas |
| Faltan unos 13 GW de centros de datos en el mundo: «The current global shortfall of data center supply is about 13 GW and growing» | [BCG](https://www.bcg.com/publications/2026/ai-data-center-supply-demand-outlook), 20 de noviembre de 2026 | Preguntas |
| Retomar un agente: 1,47 ms en p95 | Medición propia, modelo simulado: [`validacion/`](../validacion/) | Escena 5 |
| Un agente pausado ocupa 23 KB en disco | Medición propia, modelo simulado: [`validacion/`](../validacion/) | Escena 5 |
| 1.000 agentes en espera con cero cupos ocupados | Prueba propia: [`IDEA.md`](../docs/producto/IDEA.md) | Preguntas |
| Más de 1.300 PR por semana hechos solo por agentes | [Stripe](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-part-2), febrero de 2026 | Preguntas |
| «killing the background agents mid-run with no checkpoint» | [Issue 80037 de Claude Code](https://github.com/anthropics/claude-code/issues/80037), julio de 2026 | Preguntas |
| «Sometimes I have to wait over 5min for a reply. Cause the GPU is maxed out» | [Foro de NVIDIA](https://forums.developer.nvidia.com/t/prioritizing-compute-on-the-gb10/385139), octubre de 2026 | Preguntas |
| LangSmith: «A run that already has a slot keeps it» | [LangSmith](https://docs.langchain.com/langsmith/run-priority) | Preguntas |
| Espera p95 de lo urgente de 178 s a 6 s | Simulación propia | Preguntas. Decir siempre «en simulación» |

## Errores que evitar

- Pasarse de los 3 minutos: el reloj se pone rojo.
- Hablar del stack o de TypeScript.
- Decir «agentes reales» si la demo corre con el modelo simulado.
- Hablar de lo que sigue como si existiera. La GPU compartida y la cuota de API son plan.
- Disculparse si algo falla. Si el panel no carga, la animación de la escena 4 cuenta lo mismo.
- Leer la pantalla: tiene pocas palabras a propósito.
