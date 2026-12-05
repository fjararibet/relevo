# Scheduler de Agentes

Un scheduler para agentes de IA sobre [Pi Durable](https://github.com/earendil-works/pi/tree/main/packages/durable). Cuando llega una solicitud urgente y no quedan cupos, una ejecución de fondo cede el suyo en un punto seguro y se reanuda después, sin perder trabajo.

Proyecto para Hack Infra Futuro 2026, Track 05 (Infraestructura y Dev Tools). Entrega: domingo 6 de diciembre a la 1:00 PM.

## Documentación

| Documento | Qué responde |
|---|---|
| [`REQUISITOS.md`](REQUISITOS.md) | **Qué construimos.** Tecnologías, definiciones, requisitos y criterios de aceptación del MVP. Es la fuente de verdad |
| [`docs/investigacion/`](docs/investigacion/README.md) | **Por qué y con qué.** Todo lo investigado antes de construir. Solo lectura de fuentes: nada se ejecutó |
| ↳ [`DECISIONES.md`](docs/investigacion/DECISIONES.md) | Qué hace pi durable de verdad, competencia, modelos, impacto con fuentes y respuestas para el jurado |
| ↳ [`STACK.md`](docs/investigacion/STACK.md) | Lenguaje, frameworks y tecnologías por componente, con respaldo y versión; 14 pruebas que correr antes de construir |
| ↳ [`IDEA.md`](docs/investigacion/IDEA.md) | La idea, el diseño técnico, el guion del demo y el pitch |
| ↳ [`HACKATHON.md`](docs/investigacion/HACKATHON.md) | Reglas, rúbrica, premios y herramientas de la hackathon |
| ↳ [`INVESTIGACION.md`](docs/investigacion/INVESTIGACION.md) | El plan de investigación original |
| ↳ [`notas/`](docs/investigacion/notas/) | Notas detalladas con citas: pi durable, scheduler, runtime, panel y despliegue |

## Por dónde empezar

- **Voy a construir:** [`REQUISITOS.md`](REQUISITOS.md), después la sección "Worker" de [`STACK.md`](docs/investigacion/STACK.md) y [`notas/integracion_pi_durable.md`](docs/investigacion/notas/integracion_pi_durable.md), que explican cómo pausar en un punto seguro y qué no está documentado.
- **Voy a preparar el pitch o el demo:** las secciones 7 y 8 de [`IDEA.md`](docs/investigacion/IDEA.md), y en [`DECISIONES.md`](docs/investigacion/DECISIONES.md) las secciones 2 (competencia), 6 (impacto), 7 (encaje como devtool) y las respuestas para el jurado.
- **Necesito las reglas o la rúbrica:** [`HACKATHON.md`](docs/investigacion/HACKATHON.md).

## En ramas, todavía no en `main`

| Documento | Rama |
|---|---|
| `docs/scheduler.md` | `feat/scheduler-sqlite`, `feat/relevo-demo` |
| `relevo-propuesta-de-producto.md` | `feat/relevo-demo` |

Al fusionar esas ramas, agregar sus documentos a la tabla de arriba y quitar esta sección.

## Dónde va cada documento

- **Raíz:** este README y `REQUISITOS.md`.
- **`docs/`:** documentación del producto.
- **`docs/investigacion/`:** investigación previa, con sus fuentes.
