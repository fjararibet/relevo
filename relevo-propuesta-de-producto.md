# Relevo — Mapa operativo de procesos y agentes

**Propuesta de producto · Diciembre de 2026**

Relevo conecta los procesos que una empresa ya ejecuta y los organiza en un mapa por área o proyecto. Desde la vista general, el equipo puede ver qué está pasando, entrar al área afectada y seguir las conexiones hasta la ejecución concreta. En ese mismo mapa, un developer puede diseñar un flujo nuevo combinando procesos existentes e incorporando un agente en el paso que requiere interpretación o decisión.

Cuando dos trabajos necesitan un recurso ocupado, la empresa define cuál tiene prioridad. Si el trabajo en curso admite pausa, Relevo guarda su avance, libera el recurso y lo reanuda cuando vuelve a estar disponible. La aspiración es sostener miles de sesiones de agentes con estado en una máquina y dedicar capacidad de ejecución a las que tienen trabajo pendiente.

## Una empresa, varias lecturas del mismo mapa

La pantalla inicial debe responder **qué está ocurriendo y dónde conviene mirar**. Arriba aparece un resumen compacto con el trabajo activo, los conteos por estado y el último evento. Debajo, cada área muestra la actividad que agrega de sus flujos. Un área puede mostrar al mismo tiempo «1 en ejecución» y «1 en pausa». El color ayuda a localizarla y el texto explica qué significa.

El recorrido es **empresa → área o proyecto → flujo → paso → detalle de ejecución**. Cada caja contiene el siguiente nivel. Al pulsarla, el mapa hace zoom hacia su interior y conserva una ruta para volver. Cada nivel debe caber en la pantalla, con las conexiones y el resumen visibles.

| Quién consulta | Pregunta que debe poder responder |
|---|---|
| Gerencia | ¿Qué resultado de negocio está pendiente, a qué área afecta y cuánto falta para su hora límite? |
| Operaciones | ¿Qué flujo está en ejecución, en cola, pausado o con error? ¿Qué ocurrió en el último intento? |
| Desarrollo | ¿Qué recibió este paso, qué devolvió, de qué depende y qué puedo conectar después? |

Para informar a gerencia, cada flujo necesita una definición de éxito de negocio. Por ejemplo, un reporte diario se considera entregado cuando llega a su destino con los datos completos. El éxito técnico del comando que lo generó solo acredita una parte de ese resultado.

## La mayoría de las cajas son procesos

Un **proceso** puede ser un script, un job, una operación de una API o un flujo reutilizable. Un **agente** es un tipo de paso que recibe contexto, usa un modelo y herramientas, y entrega un resultado. Un servicio, una base de datos o un sandbox también puede figurar en el mapa como **recurso**. El diagrama debe distinguir la relación «este paso usa esta base» de la instrucción «al terminar este paso, ejecuta el siguiente».

Por ejemplo, el flujo **Calidad de datos** del prototipo tiene cuatro procesos y un agente:

- **Camino habitual.** Leer lote → Contrastar totales → Publicar control.
- **Cuando hay un desvío.** Contrastar totales → Agente que explica las diferencias → Adjuntar análisis → Publicar control.

Otro flujo, **Copias de seguridad**, puede ejecutarse entero con procesos convencionales. El valor de Relevo está también en hacer visible y reutilizable lo que ya funciona.

## Cómo se conecta y se crea un flujo

El developer publica una operación en el catálogo de la empresa. Un repositorio puede aportar varias operaciones independientes. Como contrato inicial, proponemos declarar sus entradas, salidas, forma de invocación, eventos de estado y condición de término. Para seguir un trabajo a través de varios procesos hace falta además un identificador compartido, como el ID de un lote o una ejecución. Cuando una operación admite reintentos o pausas, su contrato debe indicar cómo retomar y cómo evitar repetir efectos externos.

En el editor visual, el developer selecciona operaciones, enlaza la salida de una con la entrada de otra y define cuándo se activa cada conexión. Al agregar un agente, elige el modelo, las herramientas y qué parte del resultado anterior recibirá. También puede describir la intención en palabras:

> Cuando termine la carga, contrasta los totales. Si hay diferencias, pídele a un agente que las explique y adjunta su análisis antes de publicar el control.

El producto propondría un **diagrama editable** con los pasos, las condiciones y los datos que circularían por cada flecha. Queda por definir quién puede activar esa propuesta en producción. La incorporación puede ser gradual: un proceso registrado puede empezar informando su estado y habilitar después su invocación, reintento o pausa.

## Qué aporta el scheduler

La prioridad tiene un efecto concreto cuando dos trabajos compiten por el mismo recurso. Con capacidad disponible, el urgente puede empezar de inmediato. Si el recurso está ocupado y el trabajo activo puede retenerlo durante varios pasos, adelantar el urgente en la cola todavía lo deja esperando.

**Caso de referencia.** Un agente investiga una regresión. Ha completado 12 pruebas, conserva hipótesis y tiene cambios locales en un sandbox. Llega un hotfix que necesita ese entorno. Con preempción cooperativa, el recorrido propuesto es:

1. El scheduler identifica la contención y consulta la prioridad de ambos trabajos.
2. El investigador llega al siguiente punto seguro. Guarda la prueba completada, sus hallazgos, los cambios de archivos y la próxima acción.
3. El ejecutor descarga el sandbox y confirma que liberó el recurso. El agente urgente valida el hotfix.
4. Al terminar la validación, el scheduler restituye el entorno del investigador. Este recupera sus archivos y continúa con la siguiente prueba pendiente.
5. El mapa muestra quién cedió el recurso, por qué, cuánto esperó el hotfix y qué trabajo se repitió al reanudar.

Cada política de recuperación necesita una condición de cierre: éxito verificable, límite de intentos o tiempo, y destino del trabajo cuando se agota ese límite. La duración hasta el próximo punto seguro también importa. Determina cuánto puede tardar en empezar la tarea urgente.

## Qué significan «miles de agentes» y «con estado»

Imaginemos una empresa que mantiene una sesión por repositorio. Cada sesión recuerda sus investigaciones y puede despertar cuando llega un commit, termina el CI o una persona responde. Mientras espera, guarda su contexto en almacenamiento persistente. Un conjunto limitado de ejecutores atiende las sesiones listas, sujeto a la memoria disponible, los recursos compartidos y las cuotas de los modelos. La capacidad que interesa medir es **cuántas sesiones puede conservar una máquina, cuántas pueden avanzar simultáneamente y con qué latencia despierta una urgente**.

**Pi Durable es una tecnología candidata** para persistir el estado lógico y recuperar tareas. La gestión global de prioridades, la liberación efectiva de recursos y la restauración de archivos y entornos requieren una integración adicional. Conservar la conversación del agente cubre solo una parte de la recuperación de una investigación.

## Prototipo y siguiente prueba

| Qué se puede explorar hoy | Qué falta demostrar |
|---|---|
| Un HTML interactivo con cuatro áreas, doce flujos, cincuenta pasos de proceso y diez de agente. El estado se propaga al mapa y permite seguir un error hasta su causa. | Incorporar una operación existente de otro equipo y reflejar en el mapa sus eventos y resultados reales. |
| Una simulación permite comparar preempción con cola prioritaria y seguir el cambio de estado de cada agente. | Liberar un recurso real, medir la espera con ambas políticas y restaurar el trabajo con sus archivos e hipótesis. |
| El escenario representa 3.000 sesiones y muestra memoria y tiempos simulados. | Medir en una máquina de capacidad conocida la memoria en reposo, los ejecutores activos, el tiempo de recuperación y el trabajo repetido. |
| El mapa permite recorrer flujos ya definidos y examinar sus conexiones. | Crear o modificar un flujo desde el editor, generar una propuesta en lenguaje natural y ejecutarla de punta a punta. |

Para el **track 5 de la hackathon**, la prueba propuesta es instalar Relevo, registrar un proceso real, provocar una contención y observar toda la secuencia desde el mapa. La comparación debe usar el mismo recurso y los mismos dos trabajos con ambas políticas. Así se puede atribuir al scheduler la diferencia de espera y hacer visible el costo de guardar y restaurar el estado.

## Decisiones abiertas

- **Adopción e infraestructura.** ¿La primera instalación será interna o para terceros? ¿Qué corre dentro de la empresa y cómo se incorporan los procesos existentes?
- **Reglas del mapa.** ¿Quién define los indicadores de negocio y cuándo una demora o un error afecta el estado del área?
- **Alcance del control.** ¿Qué tipos de trabajo podrán pausarse en la primera versión, qué recurso compartirán y cuánto podrá esperar un trabajo urgente?
- **Autoría y operación.** ¿Quién aprueba un flujo propuesto, dónde se versiona y qué acciones puede ejecutar un agente durante una recuperación?
- **Objetivo de capacidad.** ¿Qué hardware, mezcla de trabajos y umbrales de latencia justificarían prometer miles de sesiones?

[Explorar el prototipo HTML](./relevo.html) · [Responder el cuestionario de definición](./cuestionario-plataforma-visual.md)
