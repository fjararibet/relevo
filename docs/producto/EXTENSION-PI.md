# Relevo en Pi

**Propuesta para validar con el equipo.** Trabajo con tres terminales de Pi y estoy por entrar a Meet. Quiero reducir la carga desde cualquiera de ellas y después continuar con los mismos agentes, conversaciones y directorios.

## Uso propuesto

Cada terminal con la extensión solicita permiso al mismo scheduler antes de cada turno. Al activar eco desde cualquiera de ellas, el servicio aplica el techo al conjunto de sesiones, incluidas las que se abran después. La coordinación automática de los turnos interactivos está pendiente. Los turnos que ya comenzaron conservan el permiso hasta su punto seguro.

- `/relevo` abre el panel de configuración con un slider de **turnos simultáneos** dentro de Pi. Las flechas izquierda y derecha recorren valores enteros desde 1 hasta el máximo normal configurado (hasta 64). La posición inicial es el techo eco vigente, o 1 si se entra desde modo normal. El valor elegido aparece en cifras junto al control.
- **Enter** aplica el valor al scheduler compartido y muestra el techo confirmado. **Esc** cierra el control y conserva la configuración vigente. Si el máximo normal es cero, mostrar «Scheduler en pausa» y mantener la pausa.
- El mismo panel permite ajustar cupos normales y mínimos, objetivo de CPU, memoria disponible mínima y política de planificación.
- El panel `/relevo` muestra el techo solicitado, los cupos efectivos y los ocupados.
- **Volver al modo normal** retira el techo temporal.

## Historias de usuario y criterios de aceptación

| Historia | Cómo la validamos |
| --- | --- |
| **Abrir Pi como siempre.** Como desarrolladora, quiero que cada terminal nueva use el scheduler automáticamente para compartir los recursos de mi PC. | Tras una instalación global, abrir Pi en tres directorios distintos. Cada sesión muestra si está conectada y solicita un cupo al mismo servicio antes de trabajar. Enviar un prompt normal basta para participar. |
| **Hacer espacio para Meet.** Como persona que entra a una reunión, quiero escribir `/relevo` una vez para reducir la concurrencia de todas las sesiones. | Con tres turnos activos, abrir el slider, elegir un cupo y confirmar desde una terminal. Los turnos en curso llegan a su punto seguro. Una vez liberados, avanza como máximo uno a la vez. Un límite efectivo de cero por presión de recursos sigue teniendo precedencia. Activar el modo dos veces produce el mismo resultado. |
| **Ajustar el esfuerzo visualmente.** Quiero elegir cuántos turnos pueden avanzar sin recordar un argumento numérico. | Con cuatro cupos normales, mover el slider a dos y pulsar Esc conserva el modo anterior. Repetir y pulsar Enter muestra un techo de dos en otra terminal. |
| **Entender por qué sigue ocupada la máquina.** Como usuaria, quiero consultar el panel `/relevo` para saber si aún hay trabajos terminando. | Desde otra terminal se ve el mismo modo, el límite efectivo y cuántos turnos están en curso o esperando. Mientras termina una herramienta larga, el estado refleja su cupo ocupado. |
| **Volver al trabajo.** Al terminar Meet, quiero elegir **Volver al modo normal** desde cualquier terminal para recuperar la capacidad habitual. | Cerrar la terminal que activó el modo y desactivarlo desde otra. Se retira el techo temporal y se respetan los límites normales vigentes. Las sesiones que siguen abiertas conservan su historial y continúan sus turnos pendientes. |
| **Recuperar un cupo después de un cierre.** Como usuaria, quiero cerrar una terminal sin dejar bloqueadas las demás. | Cancelar una sesión que espera retira su solicitud. El cierre de una sesión activa permite recuperar el cupo cuando cesa su trabajo. Una reconexión o una liberación repetida nunca concede dos turnos por la misma solicitud. |

## Plan de implementación

1. **Comprobar el límite del turno en Pi.** Con dos sesiones y un cupo, verificar en la versión instalada que el hook elegido puede esperar antes de la primera llamada al modelo y de cada turno posterior. Comprobar la liberación después de persistir resultados, incluidos error, cancelación y herramientas paralelas. Verificar que se puede invocar el comando mientras hay trabajo en curso. Si Pi continúa al fallar un hook, resolver ese comportamiento antes de prometer control automático.
2. **Conceder permisos desde el scheduler existente.** Representar cada solicitud con identidad de sesión y turno. Diseñar adquisición, cancelación y liberación idempotentes. Los permisos externos y las ejecuciones existentes deben compartir la cuenta de cupos y la política de admisión. Definir cómo reconciliar un cliente caído, un reinicio del servicio y posibles procesos hijos aún activos. Validar que una terminal esperando recibe turno cuando las demás ceden. Respetar el control de acceso del servidor.
3. **Aplicar un techo temporal compartido.** Guardar el modo en el servicio. Mientras esté activo, usar el menor valor entre el techo eco elegido y la capacidad normal efectiva. Conservar los ajustes de CPU, memoria y capacidad aunque cambien durante la llamada. Exponer el estado y las operaciones de activar y desactivar a todas las sesiones.
4. **Entregar la extensión global y ensayar la demo.** Registrar las sesiones y los comandos al cargar Pi. Mostrar espera, concesión y desconexión. Si el servicio deja de responder, mantener los turnos nuevos en espera y permitir cancelar. Usar los mismos prompts y la misma carga local para comparar el comportamiento antes, durante y después de la llamada.

## Guion de la demo

Abrir tres terminales con tareas de varios turnos que hagan trabajo local de CPU en tramos cortos. Observar los cupos y la CPU del equipo. Abrir `/relevo` mientras las tres trabajan, mover el slider a un cupo, confirmar y consultar el estado desde otra terminal. Mostrar cómo baja la concurrencia al terminar los turnos activos. Elegir **Volver al modo normal** y mostrar que esas mismas sesiones vuelven a progresar.

Un cupo corresponde a un turno de Pi. Dentro del turno puede haber varias herramientas en paralelo. Un comando largo retrasa la cesión y una sesión en espera puede conservar memoria. La demo debe medir cuánto tarda en bajar la carga en el PC elegido. Los procesos iniciados fuera de Pi quedan fuera del alcance de esta integración.

**Decisión para el equipo:** ¿basta para la demo ceder entre turnos, incluso si una herramienta tarda en terminar? La primera etapa y el ensayo con carga real permiten decidir si hace falta controlar también la ejecución de herramientas individuales.
