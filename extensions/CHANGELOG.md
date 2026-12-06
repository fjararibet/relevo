# Changelog

## Sin publicar

- `/resume` interrumpe el agente seleccionado y abre su conversación en la interfaz nativa de Pi. Ctrl+O expande los resultados de las herramientas.

## [0.2.0]

- `/relevo threads` muestra los threads del scheduler, con su estado, el mínimo y el máximo de cupos. Ctrl+O abre su conversación.
- `/resume` muestra en vivo la respuesta y las herramientas de un agente, con su historial al reanudar. Ctrl+S envía una corrección y Ctrl+C interrumpe el turno.
- `/priority` elige la prioridad del chat, de 0 a 100.
- `/demo` lanza diez agentes locales en bucle para regular la memoria desde `/relevo`. `/kill` los detiene y archiva sus historiales.
- Los agentes en segundo plano corren sin tmux.

## [0.1.0]

- Primera versión publicada en npm.
- Comando `/relevo`: abre el panel con los turnos simultáneos, el objetivo de CPU y la memoria mínima.
- Pide un cupo a Relevo antes de cada turno de Pi y lo devuelve al terminar.
