# Relevo en Pi

## Configurar el uso del equipo

El comando `/relevo` abre una configuración persistente y compartida en el servidor. El slider fija el objetivo de uso de CPU total del equipo (1–100 %). Después de 100 % se puede elegir «Sin objetivo». Enter guarda el valor y Esc descarta la edición. Para volver a aumentar la concurrencia se mueve el mismo slider.

| Ajuste | Qué controla |
| --- | --- |
| Turnos simultáneos | Techo de concurrencia. Cero impide conceder nuevos turnos. Los pasos activos llegan al siguiente punto seguro. |
| Objetivo de CPU (%) | Uso total del equipo, incluido Meet. Si la media suavizada supera el objetivo, el scheduler reduce la cantidad de pasos que admite. |
| Memoria disponible mínima (MiB) | Margen para el resto del equipo. Si la estimación de memoria disponible cae por debajo del valor, se reducen los cupos. |
| Mínimo de cupos | Cuánto trabajo se quiere mantener incluso bajo presión, siempre dentro del máximo. Cero permite ceder todos los cupos. |

Con objetivos activos, Relevo toma muestras cada dos segundos. Cuando vuelve a haber margen y hay tareas esperando, recupera un cupo por muestra. Ejemplo para ensayar con Meet: máximo 4 turnos, objetivo de CPU 60 %, memoria disponible mínima 2048 MiB y mínimo 0. Son valores de demostración que conviene contrastar con la carga y la memoria de la máquina donde corre el servicio.

## Qué puede garantizar el ajuste

La admisión entre pasos funciona en macOS y Linux. Un solo turno puede utilizar varios núcleos y mantener memoria mientras espera. Por eso el porcentaje de CPU es un objetivo para decidir cuándo iniciar trabajo. En macOS Relevo estima memoria disponible a partir de páginas libres y respaldadas por archivos. El indicador de presión de memoria de Apple también considera intercambio y memoria cableada. [Monitor de Actividad de Apple](https://support.apple.com/guide/activity-monitor/actmntr1004/mac)

Si se necesita limitar directamente a procesos que ya están ejecutando herramientas en Linux, una alternativa a investigar es lanzar los procesos correspondientes dentro de un cgroup v2 y configurar `cpu.max` (cuota de CPU por período) y `memory.high` (umbral de ralentización y recuperación de memoria). Esto requiere controlar cómo se lanzan y agrupan los procesos. El panel actual actúa sobre la admisión del scheduler. [Documentación del kernel Linux](https://docs.kernel.org/admin-guide/cgroup-v2.html)

## Historias de usuario y aceptación

- **Ajustar durante una reunión.** Con cuatro cupos y CPU objetivo al 70 %, mover el slider a 60 % y pulsar Esc conserva el 70 %. Repetir y confirmar muestra 60 % en otra terminal y conserva los cuatro cupos máximos.
- **Dejar margen a Meet.** Configurar CPU, memoria y mínimo cero. Con tareas de varios pasos y carga real, observar los cupos ocupados y efectivos. Los pasos activos pueden tardar en ceder. Al recuperar margen, las mismas ejecuciones continúan.
- **Volver al trabajo.** Subir el objetivo de CPU o elegir «Sin objetivo» desde otra terminal conserva el margen de memoria y el máximo de turnos.
- **Abrir Pi como siempre.** Con la extensión instalada, abre dos terminales y envía un mensaje en cada una. Con un cupo, el segundo turno espera hasta que el primero termina. Esc en la terminal en cola retira la solicitud y deja el chat disponible.
- **Recuperarse de una desconexión.** Si Relevo no concede el permiso o se pierde el latido, Pi solicita la interrupción del turno. Tras recuperar la conexión puedes volver a escribir en la misma conversación.

## Integración del lanzador Pi

La extensión utiliza la [API de sesiones externas](../chapters/api.md#sesiones-externas) en el modo interactivo de Pi. Al iniciar un turno registra o reutiliza una sesión, espera la concesión y renueva el permiso durante la respuesta del modelo y la ejecución de sus herramientas. Al finalizar el turno lo devuelve con `idle`. Si el modelo necesita otro turno tras una herramienta, vuelve a pedirlo. Una conversación abierta mientras escribes no ocupa cupo. Los comandos de shell escritos directamente por la persona y los procesos que una herramienta deje en segundo plano quedan fuera del turno.

## Probar con dos terminales

1. Conecta ambas TUI al mismo servicio y abre `/relevo`. Pon el máximo de turnos simultáneos en cero.
2. Envía un mensaje en una de las TUI. El estado muestra «Relevo · esperando cupo» y el mensaje espera en el chat.
3. Desde la otra TUI sube el máximo a uno. La primera muestra «Relevo · cupo activo» y recibe la respuesta en el chat. Al terminar, el servidor recupera el cupo.
4. Repite la espera y pulsa Esc antes de devolver la capacidad. Comprueba que la solicitud sale de la cola. Al terminar, restablece los ajustes originales.

## Agentes en segundo plano

Desde el directorio de trabajo, envía el encargo al lanzador de Pi.

```sh
ruta=/ruta/al/repositorio/extensions/pi-live.py
printf '%s\n' 'Investiga una línea de trabajo y resume su avance.' | "$ruta" spawn "$(uuidgen)"
```

El lanzador devuelve un ID `pi-live-…`. Pi ejecuta el encargo en segundo plano con el perfil y las herramientas del usuario, guarda el historial y libera el cupo al terminar. Para trabajar por rondas, añade `--continuo`. Cada ronda vuelve a solicitar un cupo. `"$ruta" pause ID` deja terminar la ronda en curso y `"$ruta" status ID` devuelve el estado y la última respuesta guardada.

En `/relevo threads`, pulsa Tab para alternar entre **Todos**, **En ejecución**, **Esperando cupo**, **Inactivos** y **Pausados**. La búsqueda por nombre o ID se combina con el filtro elegido. «Esperando cupo» muestra a quienes ya solicitaron su próximo turno. «Inactivos» muestra sesiones a la espera de nuevas instrucciones.

Abre `/resume` y busca el nombre del encargo. Pulsa Tab en el selector de Pi para incluir otros directorios. Si el agente está trabajando, entras directamente a su conversación y ves el texto y las herramientas en curso. Escribe y pulsa Enter para enviar una indicación al mismo proceso mediante el steer de Pi. El agente la incorpora en el siguiente punto en que Pi procesa mensajes. Ctrl+C interrumpe el trabajo actual y te devuelve la conversación para seguir escribiendo, con el borrador que tenías. Esc te devuelve al chat de origen y deja al agente trabajando. Ctrl+P pausa las rondas futuras. Los procesos iniciados con versiones anteriores conservan su vista de lectura. Si el agente termina mientras lo observas, Pi abre automáticamente la conversación para escribir. Ctrl+O desde el monitor abre el mismo historial.
