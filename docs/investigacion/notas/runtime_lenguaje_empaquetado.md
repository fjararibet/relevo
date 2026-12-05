# Runtime, lenguaje y empaquetado para Agentes Preemptivos (estado a 5 dic 2026)

Nota de método: las versiones "actuales" salen de `registry.npmjs.org/<pkg>/latest` consultado hoy. Las páginas de docs de npm, pnpm y tsdown no pudieron leerse (el chequeo de seguridad del dominio quedó limitado por tasa); esos puntos van marcados "sin verificar" o con fuente secundaria.

## 1. Runtime: Node vs Bun vs Deno

### Takeaway
Recomendado: **Node.js 24 (Krypton, LTS activo, línea 24.x)**; respaldo: **Node 22.19+ (Jod)** o Node 26 LTS. pi-durable usa el módulo integrado `node:sqlite` (no hay addon nativo), así que Node lo cubre sin instalar nada. Bun no implementa `node:sqlite` según su propia referencia y Deno sí (desde 2.2), pero ni uno ni otro está probado por pi-durable; no vale el riesgo en 15 horas.

### Cited Findings
- Líneas de Node a dic 2026: v26 "Lithium" LTS (primera versión 5 may 2026), v24 "Krypton" LTS, v22 "Jod" LTS, v27 en alpha; v25 ya EOL — [nodejs.org previous-releases](https://nodejs.org/en/about/previous-releases)
- Calendario oficial: v22 LTS desde 2024-10-29, mantenimiento desde 2025-10-21, fin 2027-04-30; v24 LTS desde 2025-10-28, mantenimiento desde 2026-10-20, fin 2028-04-30; v26 LTS desde 2026-10-28, mantenimiento 2027-10-20, fin 2029-04-30 — [nodejs/Release schedule.json](https://raw.githubusercontent.com/nodejs/Release/main/schedule.json). Por tanto hoy v26 es el LTS activo más nuevo, v24 ya está en mantenimiento y v22 en mantenimiento hasta abril 2027.
- pi-durable 1.8.0: `engines.node >=22.19.0`, `type: module`, sin `bin`, sin peerDependencies; dependencias: chord 1.8.0, pi-ai 1.8.0, pi-codemode 1.8.0, pi-images 0.1.1, pi-schema 1.8.0, pi-telemetry 1.8.0, `@silvia-odwyer/photon` 0.3.3, `diff` 8.0.4 — [package.json](https://unpkg.com/@earendil-works/pi-durable@1.8.0/package.json)
- `openNodeSqliteStorage` delega en `@earendil-works/chord/sqlite/node`, que importa `DatabaseSync` de `node:sqlite`, `node:fs/promises` y `node:path`; no usa better-sqlite3. Abre en WAL, `synchronous=NORMAL`, busy timeout 5000 ms por defecto, transacciones `BEGIN IMMEDIATE`, y al cerrar hace `wal_checkpoint(TRUNCATE)` — [pi-durable storage/sqlite/node.js](https://unpkg.com/@earendil-works/pi-durable@1.8.0/dist/storage/sqlite/node.js), [chord sqlite/node.js](https://unpkg.com/@earendil-works/chord@1.8.0/dist/sqlite/node.js). chord 1.8.0 no declara addons nativos y exige Node >=22.19.0 — [chord package.json](https://unpkg.com/@earendil-works/chord@1.8.0/package.json)
- Estabilidad de `node:sqlite`: "Stability 1.2 – Release candidate" desde v25.7.0; sin flag desde v22.13.0 / v23.4.0 (aún experimental entonces); añadido en v22.5.0 — [nodejs.org/api/sqlite](https://nodejs.org/api/sqlite.html). Detalle: la página dice que fue promovido en v25.7.0; no se verificó si ese cambio se retropuertó a 22/24 (la tabla leída no lo lista), así que en 22.x/24.x puede seguir emitiendo aviso experimental (sin verificar).
- README de pi-durable: los "portable cores" de `/storage/sqlite` y `/storage/jsonl` "run without Node APIs, for example on Bun or in Cloudflare Durable Objects", pero necesitan que tú aportes una fachada `SqliteDatabase` asíncrona o un `FileSystem`. `openNodeSqliteStorage`, el JSONL de Node, `NodeExecutionEnv`, el watcher y el worker de imágenes son específicos de Node. Deno no se menciona — [README 1.8.0](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- Bun: la referencia oficial marca `node:sqlite` como "Not implemented", recomienda `bun:sqlite` — [bun.sh/reference/node/sqlite](https://bun.sh/reference/node/sqlite) (puede estar desactualizada; una doc de terceros sugiere lo contrario, sin versión: [docs.openclaw.ai](https://docs.openclaw.ai/install/bun-compatibility.md)). Versión actual del paquete npm `bun`: 1.4.5 — [registry](https://registry.npmjs.org/bun/latest)
- Deno: `DatabaseSync` de `node:sqlite` disponible desde Deno 2.2 — [docs.deno.com](https://docs.deno.com/api/node/sqlite/)

### Inferences
- Con Node >=22.19 no hay que compilar nada nativo: `npm install` no depende de binarios prebuilt (ventaja para "instalar el lunes").
- Para Bun habría que escribir una fachada `SqliteDatabase` sobre `bun:sqlite`, es decir, trabajo extra y código no soportado por el autor. Descartado.
- Elegir 24.x como objetivo y declarar `engines: ">=22.19.0"` (igual que pi-durable) cubre a quien tenga 22, 24 o 26. Las pruebas de CI/Docker pueden usar `node:24` (la imagen del demo).

### Gaps
- No confirmé si `node:sqlite` aún imprime ExperimentalWarning en 22.19+/24.x (la doc leída solo muestra v25.7.0 como paso a RC). Ver una ejecución real al empezar (hay que correrlo, fuera de este alcance).
- Versión exacta más reciente de Node 24/26 (la página solo dio v26.14.0 como último LTS).

## 2. Cómo ejecutar TypeScript

### Takeaway
Recomendado: **desarrollo con type stripping nativo de Node (sin flags en 22.18+/24) y publicación compilando a JS con tsdown**. Respaldo: `tsx` para desarrollo si aparece sintaxis no soportada (enums, decorators, alias de paths).

### Cited Findings
- Type stripping: estable (Stability 2) desde v25.2.0 y v24.12.0; activo por defecto desde v23.6.0 y v22.18.0; sin aviso experimental desde v24.3.0 / v22.18.0; se desactiva con `--no-strip-types` — [nodejs.org/api/typescript](https://nodejs.org/api/typescript.html)
- Por tanto Node 22.19 (mínimo de pi-durable) ya lo trae activo sin flag. El flag `--experimental-strip-types` de los ejemplos de pi-durable es redundante en 22.19+ (inferencia; el flag sigue existiendo).
- Limitaciones: sin `enum`, `namespace` con runtime, parameter properties, import aliases, decoradores; ignora `tsconfig.json` (no `paths`; usar subpath imports `#...`); extensiones `.ts` obligatorias en imports; `import type` obligatorio para tipos; sin `.tsx`; sin chequeo de tipos (hay que correr `tsc --noEmit`) — misma página.
- **Archivos bajo `node_modules` se rechazan**: no se puede publicar `.ts` crudo y ejecutarlo vía `npx`; hace falta publicar JS compilado — misma página.
- `--experimental-transform-types` (que permitía enums) se añadió en v22.7.0 y se eliminó en v26.0.0 — misma página y [Node 26 release notes](https://nodejs.org/en/blog/release/v26.0.0).
- Config recomendada de tsconfig (TS 5.8+): `noEmit`, `module: nodenext`, `rewriteRelativeImportExtensions`, `erasableSyntaxOnly`, `verbatimModuleSyntax` — misma página.
- pi-durable exporta la condición `source` apuntando a `./src/index.ts` además de `dist`; sus ejemplos corren con `node --conditions=source --experimental-strip-types` — [package.json](https://unpkg.com/@earendil-works/pi-durable@1.8.0/package.json), [README](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md). Esa condición solo sirve dentro del repo de pi (el paquete publicado lista `files: dist, README, CHANGELOG`, sin `src`). Para nosotros: importar normal, usa `dist/`.

### Inferences
- Regla de equipo: escribir TS "borrable" (sin enums ni decoradores, imports con `.ts` y `import type`), `erasableSyntaxOnly: true`. Así `node src/cli.ts worker` funciona en dev sin build, y el build solo se corre para publicar.
- Si alguien necesita alias, usar `#imports` en package.json en vez de `paths`.

### Gaps
- No verifiqué la versión actual de `tsx` ni su estado (no consultada).

## 3. Gestor de paquetes y layout

### Takeaway
Recomendado: **npm workspaces** (cero instalación extra, funciona con `npm install` en cualquier máquina). Respaldo: **pnpm 12** si hay problemas de hoisting. Layout mínimo: un único paquete publicado `agentes-preemptivos` con el CLI `ap`, el SDK y el código de scheduler/worker, más un dashboard estático dentro.

### Cited Findings
- pnpm actual: 12.26.0 (`engines.node >=18`) — [registry](https://registry.npmjs.org/pnpm/latest)
- Detalles de `bin`, `workspace:` y publicación no pude leerlos de docs.npmjs.com ni pnpm.io (límite de dominio): sin verificar con fuente primaria. Conocimiento general (anterior a 2026): `bin` acepta string u objeto, el archivo necesita shebang `#!/usr/bin/env node`; `npx <pkg> <cmd>` ejecuta el bin cuyo nombre coincide con el paquete o el único bin del paquete.

### Inferences
- `npx agentes-preemptivos worker --slots 4` solo funciona sin ambigüedad si `bin` tiene una entrada llamada igual que el paquete (o es la única). Recomendación: `"bin": { "ap": "./dist/cli.js", "agentes-preemptivos": "./dist/cli.js" }`. Si el paquete es ámbito (`@scope/x`), npx usa el bin sin ámbito.
- Layout para 15 h: un solo paquete (`src/{scheduler,worker,sdk,cli,dashboard}`), sin monorepo, con subpath exports (`.` = SDK, `./worker`). Un monorepo con `packages/*` agrega publicar 3-4 paquetes con versiones sincronizadas: costo sin beneficio para el MVP. Si el equipo insiste, npm workspaces con `packages/core` y `packages/cli`, y publicar solo el CLI con el SDK bundleado.
- Dashboard: HTML estático copiado a `dist/` (`files` lo incluye) y servido por el scheduler.

### Gaps
- Docs de `bin`/`exports`/workspaces sin leer de fuente primaria. Bun workspaces no investigados (no recomendado por la decisión de runtime).

## 4. Build y publicación

### Takeaway
Recomendado: **tsdown** (0.23.8) con salida **solo ESM**, target Node 22. Respaldo: **`tsc` plano** (sin bundler) con `rewriteRelativeImportExtensions`. tsup está en desuso.

### Cited Findings
- tsup: README con aviso de que ya no se mantiene activamente y recomienda tsdown — [README de tsup](https://cdn.jsdelivr.net/gh/egoist/tsup@main/README.md) (visto solo en resumen de búsqueda; reintento rate-limited), [Socket.dev tsup 8.5.1](https://socket.dev/npm/package/tsup/overview/8.5.1). El registro npm de `latest` mostró tsup 9.0.0 sin campo `deprecated` — [registry](https://registry.npmjs.org/tsup/latest); esto contradice o complica el resumen; tratar tsup como no recomendado igualmente.
- tsdown: versión 0.23.8, "The Elegant Bundler for Libraries", MIT, engines `^22.18.0 || ^24.11.0 || >=26.0.0` — [registry](https://registry.npmjs.org/tsdown/latest). Aún 0.x (API puede cambiar). Basado en rolldown, mantenido por quien co-mantenía tsup; trae `npx tsdown migrate` — [búsqueda](https://alan.norbauer.com/articles/tsdown-bundler) (fuente secundaria).
- Ya hay librerías del ecosistema (cac 7.1.1, valibot) que usan tsdown como devDependency — [registry cac](https://registry.npmjs.org/cac/latest), [registry valibot](https://registry.npmjs.org/valibot/latest).
- pi-durable es solo ESM (`type: module`, exports con `import`/`default`) — [package.json](https://unpkg.com/@earendil-works/pi-durable@1.8.0/package.json). Un paquete nuestro CJS no podría hacer `require()` de él fácilmente; ESM-only es lo coherente.
- Dependencias de pi-durable están **fijadas exactas** (`"pi-ai": "1.8.0"`, `"chord": "1.8.0"`) — package.json arriba; el README nota que la API "changes without notice" — citado en [DECISIONES.md] §1.

### Inferences
- Gotcha: si nuestra `dependencies` pone `"@earendil-works/pi-durable": "1.8.0"` exacto, los usuarios que ya tengan otra versión de pi-durable tendrán dos copias en el árbol (duplicado funcionalmente OK, pero los tipos/instancias no se comparten entre agentes que pasen objetos). Mitigación: dependencia exacta como `dependency` (no peer) porque el scheduler ejecuta los agentes dentro del worker; los agentes del usuario deberían importarse con el mismo pi-durable. Alternativa: declararlo como `peerDependency: "1.8.0"` para forzar una sola copia (npm 7+ lo instala solo). Para el hackathon: peerDependency exacta + devDependency, documentando "instala pi-durable 1.8.0 y pi-ai 1.8.0".
- Publicar con `npm publish --access public` desde un paquete con `files: ["dist"]`; añadir `prepublishOnly: tsdown`. Probar con `npm pack` + `npx ./agentes-preemptivos-0.1.0.tgz worker` antes del domingo.
- Evitar `.d.ts` bundling si da problemas: tsdown genera dts, pero con `tsc --emitDeclarationOnly` como respaldo.
- Nombre en npm: reservar con anticipación; sin verificar que `agentes-preemptivos` esté libre.

### Gaps
- No pude abrir tsdown.dev ni docs.npmjs.com; opciones exactas de tsdown (shebang automático, `exports` autogen) sin verificar. unbuild no investigado.

## 5. Framework de CLI

### Takeaway
Recomendado: **`util.parseArgs` integrado de Node + un pequeño switch de subcomandos** (0 dependencias, cero tamaño) para 5 comandos. Respaldo: **commander 15.1.0**.

### Cited Findings
- commander 15.1.0: engines `>=22.12.0`, sin dependencias runtime, tipos incluidos (`typings/index.d.ts`) — [registry](https://registry.npmjs.org/commander/latest)
- citty 0.2.2: sin dependencias, sin `engines`, "Elegant CLI Builder" (de la familia unjs) — [registry](https://registry.npmjs.org/citty/latest). Versión 0.x.
- cac 7.1.1: Node `>=20.19.0`, sin dependencias — [registry](https://registry.npmjs.org/cac/latest)
- yargs 18.2.0: Node `^20.19.0 || ^22.12.0 || >=23`, 6 dependencias (cliui, string-width, yargs-parser, etc.) — [registry](https://registry.npmjs.org/yargs/latest)
- clipanion 4.0.0-rc.4: depende de typanion; versión aún release candidate — [registry](https://registry.npmjs.org/clipanion/latest)
- `util.parseArgs`: no verificada contra docs de Node en esta sesión (sin verificar); conocimiento general: estable y disponible en Node 18.3+.

### Inferences
- Con 5 comandos (`worker`, `submit`, `ps`, `pause/resume`, `drain`), commander da `--help` y errores automáticos con una sola dependencia sin árbol; es el más predecible. parseArgs ahorra una dependencia pero hay que escribir el help a mano. Si el tiempo apremia, elegir commander directamente y no debatir más (el costo es ~1 dependencia). Decisión final sugerida: **commander 15** como primario si se quiere help gratis; parseArgs si se prioriza cero deps. Para evitar debate: commander.

### Gaps
- Tamaños en KB no medidos (registro abreviado no los dio).

## 6. Esquemas y validación de mensajes

### Takeaway
Recomendado: **zod 4.6.7** para los mensajes scheduler/worker (tipos inferidos, ergonomía, ya es lo que usa el ecosistema). Respaldo: **valibot 1.6.0** si importa el tamaño. No reutilizar pi-schema.

### Cited Findings
- pi-schema 1.8.0: "JSON Schema validation without eval: drafts 2020-12 and 7, compiled into plain closures"; sin dependencias runtime; Node >=22.19.0 — [package.json](https://unpkg.com/@earendil-works/pi-schema@1.8.0/package.json). Es un validador de JSON Schema, no un builder con inferencia de tipos TS. Sus devDependencies incluyen zod 4.6.7 y typebox 1.3.27 (usados para comparar rendimiento/pruebas).
- README: pi-schema se usa para definir parámetros de tools y señales (`obj`, `str`, `num`) y se carga desde la raíz porque la tool task valida args con `validateToolArguments()` de pi-ai — [README](https://unpkg.com/@earendil-works/pi-durable@1.8.0/README.md)
- zod 4.6.7, sin dependencias runtime — [registry](https://registry.npmjs.org/zod/latest)
- valibot 1.6.0, sin dependencias runtime, peer opcional typescript — [registry](https://registry.npmjs.org/valibot/latest)
- typebox 1.4.8 (JSON Schema + tipos estáticos), sin dependencias — [registry](https://registry.npmjs.org/typebox/latest)

### Inferences
- Los parámetros de las **tools de los agentes** sí van con pi-schema (obligatorio por pi-durable). Para el **protocolo propio** (WebSocket), zod da `z.discriminatedUnion("type", [...])` con tipos inferidos; el costo de rendimiento es irrelevante a esa escala (decenas de mensajes por segundo).
- Si se quiere una sola librería: reutilizar pi-schema evita una dependencia extra, pero no da inferencia de tipos (hay que escribir interfaces aparte).
- Benchmarks de tamaño/rendimiento: no verificados (sin fuente primaria leída).

### Gaps
- Comparativas de bundle size y velocidad no consultadas.

## 7. ¿Otro lenguaje para el scheduler?

### Takeaway
No hay razón creíble en 15 horas: Go, Rust o Elixir dan mejor concurrencia y un binario único, pero partirían el esfuerzo en dos lenguajes, duplicarían el protocolo y el empaquetado (npm vs binarios) y los workers deben ser TypeScript igualmente.

### Cited Findings
- Los workers deben abrir los SQLite de pi-durable con `node:sqlite` en Node >=22.19 — [chord sqlite/node.js](https://unpkg.com/@earendil-works/chord@1.8.0/dist/sqlite/node.js), [package.json](https://unpkg.com/@earendil-works/pi-durable@1.8.0/package.json).

### Inferences
- Honesto: el scheduler es un solo proceso con cola, leases y WebSocket; Node lo maneja de sobra para decenas de workers. El beneficio de Go/Rust/Elixir (supervisión, miles de conexiones, binario único) aparece a escala que el MVP no tiene. Un solo lenguaje permite compartir tipos del protocolo y distribuir con un solo `npm install`.
- Esta sección no tiene fuente adicional: es juicio de ingeniería.

### Gaps
- No se investigó nada específico de Go/Rust/Elixir (no necesario).

## Resumen de decisiones (una recomendada, un respaldo)

| Decisión | Recomendado | Respaldo |
|---|---|---|
| Runtime | Node 24 LTS (>=22.19 soportado, 26 también) | Node 22.19+ |
| Ejecutar TS | Type stripping nativo en dev, build a JS para publicar | tsx |
| Gestor / layout | npm, un solo paquete `agentes-preemptivos` | pnpm 12 con workspaces |
| Build | tsdown 0.23.8, ESM-only | tsc plano |
| CLI | commander 15.1.0 | util.parseArgs |
| Mensajes | zod 4.6.7 (tools con pi-schema) | valibot 1.6.0 |
| Scheduler | TypeScript | ninguno |
