# Historial de cambios

## [0.2.2]

- La raíz (`/`) abre la flota, `relevo.html`. El panel anterior sigue en `/index.html`.

## [0.2.1]

- Funciona con Node.js 22.19 o posterior. Con 0.2.0, que pedía 24.12, `npx relevo-ai` en Node 22 instalaba el cliente 0.1.0.

## [0.2.0]

- `relevo-ai` pasa a ser el servidor de Relevo: `npx relevo-ai` inicia el scheduler y su panel en `http://127.0.0.1:3000`.
- Instalado, guarda sus bases en `~/.relevo`. `DATA_DIR` elige otro directorio.
- Retira el cliente de sesiones (`openSession`, `withTurn`) y el comando `relevo-ai run`. Las aplicaciones piden cupo con la API HTTP de sesiones externas.
- Requiere Node.js 24.12 o posterior.

## [0.1.0]

- Incorpora el cliente HTTP para sesiones de Relevo y el ayudante `withTurn`.
- Añade el comando `relevo-ai run` para ejecutar procesos con cupo.
