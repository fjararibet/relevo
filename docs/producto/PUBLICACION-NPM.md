# Plan: publicar Relevo en npm

**Estado:** propuesta. Hay dos frentes independientes, cada uno con su paquete, su tag y su workflow de GitHub Actions.

| Frente | Paquete npm | Directorio | Para quién | Depende de |
| --- | --- | --- | --- | --- |
| Extensión de Pi | `relevo-pi` | `extensions/` | Personas que usan Pi | Nada nuevo: se puede publicar ya |
| Paquete genérico | `relevo-client` (con el comando `relevo-client`) | `packages/client/` (nuevo) | Cualquier app que lance agentes: Claude Code, Codex, T3, scripts | [API de cupos](API-CUPOS.md) implementada |
| Servidor | No se publica por ahora | raíz | Se ejecuta desde el repo con `npm start` | — |

## Nombres

Revisado en el registro de npm el 2026-12-06:

| Nombre | Estado |
| --- | --- |
| `relevo` | **Ocupado.** `relevo` 0.3.3 de `davo20019` (github.com/davo20019/relevo), un espacio de trabajo multiagente sin relación. También instala un comando `relevo`. |
| Scope `@relevo` | **Ocupado.** Es una organización que ya existe y publica `@relevo/skills` 2.0.0 (de `fuuta1`, comando `relevo-skills`). No podemos publicar bajo él. |
| `relevo-pi`, `relevo-client` | Libres. |
| Scopes `@fjararibet`, `@relevo-dev`, `@relevo-ai`, `@relevohq`, `@getrelevo` | Libres: no existe ninguna organización con ese nombre. |

- **Paquetes:** `relevo-pi` y `relevo-client`, sin scope. Están libres, no hay que crear una organización y siguen la costumbre de Pi de nombrar los paquetes por el host.
- **Comando:** `relevo-client`, no `relevo`. Así no choca con el comando del otro paquete `relevo` si alguien instala ambos de forma global.
- **Si se prefiere un scope**, la alternativa es `@fjararibet` (`@fjararibet/relevo-pi` y `@fjararibet/relevo-client`).
- **Raíz del repo:** `redesigned-waffle` pasa a `relevo-server` y sigue con `private: true`. El nombre aparece en `package.json` y en `package-lock.json`.
- **Tags:** `pi-v<versión>` publica la extensión y `client-v<versión>` publica el paquete genérico. Cada paquete versiona por separado.

## Publicación común a ambos frentes

Se usa Trusted Publishing (OIDC): GitHub Actions publica sin token guardado y npm agrega la procedencia automáticamente.

1. Crear o usar una cuenta de npm con 2FA para el primer publish y agregar como mantenedores a quienes publican.
2. Hacer a mano el primer `npm publish --access public` de cada paquete. npm solo deja configurar un publicador de confianza en un paquete que ya existe.
3. En npmjs.com → paquete → Settings → Trusted Publisher → GitHub Actions: owner `fjararibet`, repositorio `relevo` y el archivo de workflow correspondiente (`publish-pi.yml` o `publish-client.yml`).
4. En el `package.json` de cada paquete, `repository.url` debe ser `git+https://github.com/fjararibet/relevo.git`. Sin eso, npm rechaza la publicación por OIDC.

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
  "files": ["relevo.js", "CHANGELOG.md"],
  "peerDependencies": { "@earendil-works/pi-tui": "*" },
  "pi": { "extensions": ["./relevo.js"] }
}
```

- `pi-package` la hace visible en la galería de pi.dev.
- Pi muestra `CHANGELOG.md` tras cada actualización si tiene encabezados `## [0.1.0]`.
- Cuando exista la API de cupos, el adaptador de turnos de Pi va en esta misma extensión y usa `relevo-client` como `dependency`. Se puede porque el cliente no tiene dependencias y no arrastra paquetes del host.

`.github/workflows/publish-pi.yml`:

```yaml
name: Publicar relevo-pi
on:
  push:
    tags: ["pi-v*"]

permissions:
  contents: read
  id-token: write

jobs:
  publish:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: extensions
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          registry-url: https://registry.npmjs.org
      - run: npm install -g npm@latest
      - run: test "pi-v$(node -p 'require("./package.json").version')" = "$GITHUB_REF_NAME"
      - run: npm publish --access public
```

Instalación para usuarios: `pi install npm:relevo-pi`. En el README, esa línea reemplaza a `pi install ./extensions`, que se mantiene para desarrollo.

## Frente 2: paquete genérico (`relevo-client`)

Corresponde a las fases «cliente JS» y «comando de terminal» de [API-CUPOS.md](API-CUPOS.md). Sirve para que cualquier lanzador de agentes pida un cupo antes de cada turno y lo devuelva al terminar. Habla HTTP con el servidor de Relevo, y no incluye ni el servidor ni Pi.

**Contenido:**

- **Biblioteca:** `openSession`, `waitTurn` (usa `GET ?wait=`), `release`, `heartbeat` y `cancel`, con `RELEVO_URL` y `RELEVO_TOKEN` como en la extensión. Un ayudante `withTurn(session, fn)` pide el turno, mantiene el latido y devuelve el cupo aunque `fn` falle.
- **Comando `relevo-client`:** `relevo-client run --client claude -- <comando>` envuelve un proceso cualquiera en un turno. Sirve para apps sin hooks.
- **Sin dependencias de ejecución.** Usa solo `fetch` y `node:*`, para que cualquier app (incluida la extensión de Pi) lo pueda instalar sin conflictos.

**Compilación:** Node no elimina los tipos de archivos `.ts` que están dentro de `node_modules` (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`). Por eso este paquete, a diferencia del servidor, se publica compilado: `tsc` a `dist/` con `.d.ts`.

```text
packages/client/
├── package.json
├── tsconfig.json      # outDir dist, declaration true
└── src/
    ├── index.ts       # cliente de /api/sessions
    └── cli.ts         # comando relevo-client
```

```json
{
  "name": "relevo-client",
  "version": "0.1.0",
  "description": "Pide y devuelve cupos de Relevo antes de cada turno de un agente",
  "type": "module",
  "license": "MIT",
  "repository": { "type": "git", "url": "git+https://github.com/fjararibet/relevo.git", "directory": "packages/client" },
  "engines": { "node": ">=20" },
  "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } },
  "bin": { "relevo-client": "./dist/cli.js" },
  "files": ["dist"],
  "scripts": { "build": "tsc -p .", "prepublishOnly": "npm run build" }
}
```

Para compartir el `typescript` de la raíz y que `npm run check` también revise este paquete, se agrega `"workspaces": ["packages/*"]` al `package.json` de la raíz. `extensions/` queda fuera del workspace porque Pi lo instala por su cuenta.

`.github/workflows/publish-client.yml`: igual que el de Pi, con `tags: ["client-v*"]`, `working-directory: packages/client`, `npm ci` en la raíz antes de publicar y la comprobación `client-v<versión>`. `prepublishOnly` compila.

## Orden propuesto

1. Renombrar la raíz a `relevo-server` y publicar `relevo-pi` 0.1.0 con el panel actual.
2. Implementar la API de cupos ([API-CUPOS.md](API-CUPOS.md)).
3. Crear `packages/client`, publicar `relevo-client` 0.1.0 y documentarlo en `docs/chapters/api.md`.
4. Publicar `relevo-pi` 0.2.0 con el adaptador de turnos sobre `relevo-client`.

## Decisiones abiertas

- **Nombres:** `relevo-pi` y `relevo-client` sin scope (propuesta) o bajo `@fjararibet`. `relevo` y `@relevo` ya están tomados.
- **Licencia:** el repositorio no declara una. npm la muestra en la página del paquete.
- **Servidor en npm:** queda fuera por ahora. Publicarlo (`npx relevo-server`) requeriría compilarlo a JS por la misma restricción de `node_modules`, y además arrastra Pi Durable y `pi-ai`.
