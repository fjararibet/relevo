# Investigación — Agentes Preemptivos

Todo lo investigado el sábado 5 de diciembre de 2026 antes de construir. **Es solo lectura de fuentes: nada de esto se ejecutó.** Cada documento marca qué está verificado, por quién, y qué quedó "sin verificar".

La definición vigente del MVP es [`REQUISITOS.md`](../../REQUISITOS.md), en la raíz del repo. Esta carpeta es el respaldo: de dónde salen las decisiones, qué se descartó y qué decirle al jurado.

## Qué leer y en qué orden

| Archivo | Qué es | Cuándo leerlo |
|---|---|---|
| [`DECISIONES.md`](DECISIONES.md) | Resultado de la investigación: qué hace pi durable de verdad, competencia, modelos, qué es un slot, impacto con fuentes, encaje como devtool, respuestas para el jurado | Primero. Es el resumen |
| [`STACK.md`](STACK.md) | Lenguaje, frameworks y tecnologías por componente, con respaldo y versión; 14 pruebas que correr antes de construir; lo que quedó sin verificar | Antes de escribir código |
| [`PIVOTES.md`](PIVOTES.md) | A qué público apuntar: dónde hay demanda, dónde sirve lo construido, qué frases del pitch quedaron viejas. Corrige partes de `DECISIONES.md` | Antes de preparar el pitch |
| [`PANTALLAS.md`](PANTALLAS.md) | Qué vistas debe tener el producto, qué datos faltan en el servidor y el recorte para el demo | Antes de tocar el panel |
| [`IDEA.md`](IDEA.md) | La idea y el diseño técnico, actualizados con la investigación; guion del demo y pitch | Para el pitch y el demo |
| [`HACKATHON.md`](HACKATHON.md) | Reglas, rúbrica, premios y herramientas de la hackathon | Referencia |
| [`INVESTIGACION.md`](INVESTIGACION.md) | El plan de investigación original | Solo para entender por qué se investigó cada cosa |
| [`notas/`](notas/) | Notas detalladas con citas, una por frente: pi durable, scheduler, runtime, panel y despliegue | Cuando haga falta el detalle o la fuente exacta |

## Avisos

- **`STACK.md` es el documento más reciente.** Las correcciones que lista en su última sección ya están aplicadas a `DECISIONES.md` e `IDEA.md`. Si aun así un dato difiere entre documentos, vale `STACK.md`.
- **Diferencia con `REQUISITOS.md`.** `REQUISITOS.md` define un solo proceso en una sola máquina con dos prioridades. Estos documentos describen un diseño más amplio: un scheduler con varios workers y prioridades P0 a P5. Lo que aplica igual en ambos es todo lo relativo a pi durable: cómo pausar en un punto seguro, qué pasa al cerrar, y los riesgos.
- **Lo más útil para quien construye:** la sección "Worker" de `STACK.md` y `notas/integracion_pi_durable.md`. Explican el gate de `beforeTool`, cuándo es seguro cerrar y qué no está documentado.
- **pi durable cambia cada semana.** Todo esto corresponde a la versión 1.8.0 exacta.
