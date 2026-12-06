# Formulario de entrega: material por campo

Cierra hoy, domingo 6 de diciembre, a las 13:00.

El formulario avisa: «Escríbelo tú. Vamos a pasar las respuestas por Pangram para detectar texto generado con IA.» Por eso esto es material en notas, no texto para pegar. Redacta cada respuesta con tus palabras a partir de los puntos: son cinco minutos y es la única forma segura de que pase.

## Nombre (máximo 80 caracteres)

- Relevo

## Descripción corta (máximo 12 palabras: qué hace y para quién)

Ideas que tiene que contener, elige dos o tres:

- Qué es: un planificador (scheduler) de agentes de IA.
- Qué hace: lo urgente pasa primero; el agente de fondo cede su cupo y después sigue donde iba.
- Qué no se pierde: ni trabajo ni tokens.
- Para quién: quien corre muchos agentes en una máquina o una cuota limitada.

Cuenta las palabras: el límite es 12.

## Link de presentación

- Tiene que ser público. El juez lo abre desde su pantalla.
- El deck es `public/pitch.html` con `pitch.css`, `pitch.js` y `pitch-fuentes.css`. En un sitio estático corre con una simulación en el navegador.
- Pendiente: decidir dónde se publica.

## Desafío técnico («qué parte fue difícil de construir o hacer funcionar»)

Hechos que puedes usar, todos están en el repositorio:

- Sacar a un agente que ya corre sin perder su trabajo. Las colas con prioridad solo ordenan a los que esperan.
- La cesión ocurre solo en un punto seguro: entre pasos, con el avance ya guardado. Nunca a mitad de una llamada al modelo o a una herramienta.
- Cada llamada al modelo y a una herramienta pide su permiso al scheduler, y ese permiso es idempotente.
- El estado del scheduler y el progreso del agente se guardan de forma que un reinicio recupera prioridad, orden de cola y plazos desde SQLite.
- Las esperas no ocupan cupo: 1.000 agentes esperando con los 8 cupos libres.
- Los cupos siguen la CPU y la memoria de la máquina: si falta, recorta y los agentes ceden solos.
- Cifras propias, con modelo simulado: retomar cuesta 1,47 ms en p95 y un agente pausado ocupa unos 23 KB.

Cuenta lo que de verdad les costó a ustedes: el juez pregunta por eso en la mesa.

## Link de publicación en redes

- Sirve un post en LinkedIn con una foto, un TikTok o una demo en Instagram. Tiene que ser público.
- Una captura del relevo en vivo (los bloques burdeos de lo urgente entre «◆ guardado» y «retoma») funciona como imagen.

## Herramientas de sponsors

El formulario pregunta por Mistral AI, ElevenLabs, Firecrawl y Croma. Marca solo las que el proyecto use de verdad.
