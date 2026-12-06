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

## Sesiones interactivas en vivo

Con Pi y tmux instalados, ejecuta desde el directorio de trabajo:

```sh
ruta=/ruta/al/repositorio/extensions/pi-live.py
printf '%s\n' 'Investiga una línea de trabajo y resume su avance.' | "$ruta" spawn "$(uuidgen)"
```

El lanzador devuelve un ID `pi-live-…`. Cada hijo ejecuta Pi interactivo con el perfil y las herramientas del usuario. En `/relevo threads`, selecciona la fila y pulsa Ctrl+O para entrar a su terminal. También puedes ejecutar `"$ruta" attach ID` desde otra terminal. Escribe o interrumpe el turno con Esc como en cualquier TUI de Pi. Para separarte, pulsa Ctrl+B, suelta las teclas y pulsa d. Al salir con `/quit`, Pi guarda la conversación y el monitor puede abrir su historial.

Por defecto Pi responde y espera instrucciones sin ocupar un cupo. Si quieres rondas automáticas, añade `--continuo` a `spawn`. Cada ronda usa el modelo, guarda el avance y vuelve a pedir cupo. `"$ruta" pause ID` desactiva la siguiente ronda y deja abierta la TUI. `"$ruta" status ID` muestra su estado local y la última respuesta disponible. Cada TUI abierta mantiene un proceso en memoria, incluso mientras espera.

Dentro de la TUI viva, `/rondas pausar` desactiva la repetición y `/rondas continuar` la reactiva en la misma conversación.
