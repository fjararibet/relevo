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
- **Abrir Pi como siempre.** Pendiente de implementación: cada sesión interactiva debe adquirir un permiso del mismo servicio antes de cada turno. Validar con tres terminales y comprobar que cerrar una sesión en espera retira su solicitud.
- **Recuperarse de una desconexión.** Pendiente: reconciliar sesiones y permisos ante cancelación o cierre inesperado sin duplicar concesiones ni perder el historial.

## Validación pendiente de los turnos de Pi

Comprobar en dos sesiones si los hooks de Pi pueden esperar antes de cada llamada y devolver el permiso tras persistir el turno, incluidas las herramientas paralelas. Implementar adquisición, cancelación y liberación idempotentes junto a la cola existente. Ensayar con tres terminales y trabajo de CPU en tramos cortos, medir cuánto tarda en bajar la carga y observar si un comando largo exige un control más fino.
