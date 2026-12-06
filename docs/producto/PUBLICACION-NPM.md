# Plan: publicar Relevo en npm

**Estado:** publicado. Hay dos paquetes independientes, cada uno con su workflow de GitHub Actions. El 2026-12-06 el equipo decidió dejar de lado el cliente genérico y publicar el servidor como `relevo-ai`.

| Frente | Paquete npm | Directorio | Para quién | Depende de |
| --- | --- | --- | --- | --- |
| Extensión de Pi | `relevo-pi` | `extensions/` | Personas que usan Pi | Nada nuevo: se puede publicar ya |
| Servidor | `relevo-ai` (con el comando `relevo-ai`) | raíz | Quien quiera el scheduler en su máquina: `npx relevo-ai` | Node.js 22.19 o posterior |

## Nombres

Revisado en el registro de npm el 2026-12-06:

| Nombre | Estado |
| --- | --- |
| `relevo` | **Ocupado.** `relevo` 0.3.3 de `davo20019` (github.com/davo20019/relevo), un espacio de trabajo multiagente sin relación. También instala un comando `relevo`. |
| Scope `@relevo` | **Ocupado.** Es una organización que ya existe y publica `@relevo/skills` 2.0.0 (de `fuuta1`, comando `relevo-skills`). No podemos publicar bajo él. |
| `relevo-pi`, `relevo-ai` | Libres. |
| Scopes `@fjararibet`, `@relevo-dev`, `@relevo-ai`, `@relevohq`, `@getrelevo` | Libres: no existe ninguna organización con ese nombre. |

- **Paquetes (decidido):** `relevo-pi` para la extensión y `relevo-ai` para el servidor, ambos sin scope. Están libres y no hay que crear una organización.
- **Comando:** `relevo-ai`, no `relevo`. Así no choca con el comando del otro paquete `relevo` si alguien instala ambos de forma global.
- **Raíz del repo:** es el paquete `relevo-ai`. El nombre aparece en `package.json` y en `package-lock.json`.
- **Versiones:** cada paquete versiona por separado. Publicar una versión nueva consiste en subir `version` en su `package.json`, agregar la entrada al CHANGELOG y llegar a `main`.

## Publicación común a ambos frentes

Se usa Trusted Publishing (OIDC): GitHub Actions publica sin token guardado y npm agrega la procedencia automáticamente.

1. Crear o usar una cuenta de npm con 2FA para el primer publish y agregar como mantenedores a quienes publican.
2. Hacer a mano el primer `npm publish --access public` de cada paquete. npm solo deja configurar un publicador de confianza en un paquete que ya existe.
3. En npmjs.com → paquete → Settings → Trusted Publisher → GitHub Actions: owner `fjararibet`, repositorio `relevo` y el archivo de workflow correspondiente (`publish-pi.yml` o `publish-client.yml`).
4. En el `package.json` de cada paquete, `repository.url` debe ser `git+https://github.com/fjararibet/relevo.git`. Sin eso, npm rechaza la publicación por OIDC.

**Cuándo publica cada workflow.** Al hacer push a `main` que cambie el `package.json` del paquete (también se puede lanzar a mano desde la pestaña Actions). Primero consulta npm: si esa versión ya existe, termina sin publicar. Así, un cambio en `package.json` que no toque la versión no falla, y no hacen falta tags.

Alternativa sin OIDC: un token granular de npm como secret `NPM_TOKEN` y `env: NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` en el paso de publicación.

## Frente 1: extensión de Pi (`relevo-pi`)

`extensions/relevo.js` ya funciona con `pi install ./extensions`. Para publicarla solo hay que completar el manifiesto. Según `docs/packages.md` de Pi, los paquetes que aporta el host (`pi-tui`, `pi-ai`, `pi-coding-agent`, `pi-agent-core`, `typebox`) van en `peerDependencies` con `"*"`, nunca en `dependencies`. Hoy `relevo.js` importa `@earendil-works/pi-tui` sin declararlo.

```json
{
  "name": "relevo-pi",
  "version": "0.1.0",
  "description": "Panel de Relevo para Pi: turnos simultáneos, CPU objetivo y memoria mínima",
  "type": "module",
  "license": "MIT",
  "repository": { "type": "git", "url": "git+https://github.com/fjararibet/relevo.git", "directory": "extensions" },
  "keywords": ["pi-package"],
  "files": ["relevo.js", "turnos.js", "CHANGELOG.md"],
  "peerDependencies": { "@earendil-works/pi-tui": "*" },
  "pi": { "extensions": ["./relevo.js"] }
}
```

- `pi-package` la hace visible en la galería de pi.dev.
- Pi muestra `CHANGELOG.md` tras cada actualización si tiene encabezados `## [0.1.0]`.
- La extensión habla con la API de sesiones por HTTP. No depende de `relevo-ai`.

`.github/workflows/publish-pi.yml` publica desde `extensions/` según la regla común descrita arriba.

Instalación para usuarios: `pi install npm:relevo-pi`. En el README, esa línea reemplaza a `pi install ./extensions`, que se mantiene para desarrollo.

## Frente 2: servidor (`relevo-ai`)

`npx relevo-ai` descarga el paquete e inicia el scheduler con su panel en `http://127.0.0.1:3000`. Instalado, guarda las bases en `~/.relevo`; desde el repositorio (`npm start`), en `./data`. `DATA_DIR`, `PORT`, `HOST` y `ACCESS_TOKEN` funcionan igual en ambos casos.

La versión 0.1.0 era un cliente de sesiones (`openSession`, `withTurn`, `relevo-ai run`). Desde la 0.2.0 el nombre corresponde al servidor y el cliente queda fuera: las aplicaciones usan la API HTTP de sesiones externas.

**Compilación:** Node no elimina los tipos de archivos `.ts` que están dentro de `node_modules` (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`). Por eso se publica compilado: `npm run build` ejecuta `tsc -p tsconfig.build.json`, que escribe `dist/` y reescribe los imports `.ts` a `.js`. `npm start` sigue ejecutando `src/` sin compilar.

- **Contenido publicado:** `dist/`, `public/` (el panel, que `http.ts` busca en `../public/` junto a `dist/`) y `CHANGELOG.md`.
- **Comando:** `bin.relevo-ai` apunta a `dist/server.js`, que empieza con `#!/usr/bin/env node`.
- **Node.js 22.19 o posterior**, lo mismo que exigen `pi-ai` y `pi-durable`. El paquete compilado no necesita la eliminación de tipos de Node 24.12, que solo usa `npm start`. Si `engines` exige más de lo necesario, npm elige para `npx` la versión más alta cuyo `engines` acepta el Node instalado: con Node 22 y `engines` en 24.12, `npx relevo-ai` instalaba el cliente 0.1.0.
- **Sin módulos nativos:** usa `node:sqlite`, así que instalar no compila nada. Con la caché vacía, `npx` tarda unos 20 s en arrancar por las dependencias de `pi-ai`.

`.github/workflows/publish-client.yml` publica desde la raíz cuando cambia la versión en `package.json`. El archivo conserva su nombre porque es el que figura como publicador de confianza de `relevo-ai` en npmjs.com. `prepublishOnly` compila.

## Decisiones abiertas

- **Licencia:** el repositorio no declara una. `relevo-ai` declara MIT en su `package.json`.
- **Versión 0.1.0:** hay que marcarla como obsoleta, porque npm prefiere las versiones no obsoletas al elegir. Se hace con `npm deprecate relevo-ai@0.1.0 "Usa 0.2.0 o posterior: relevo-ai ahora es el servidor"`.
