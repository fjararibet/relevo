/**
 * Varias cuentas del mismo proveedor (REQUISITOS.md, requisito 8). Usa el proveedor real de OpenAI de pi-ai y
 * cambia `fetch` por uno falso que registra cada petición, para comprobar qué credencial sale hacia OpenAI.
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import type { Credential } from "@earendil-works/pi-ai";
import { PiDurableAdapter, PiDurableRuntime, type StepContext } from "../src/durable.ts";
import { ArchivoCredenciales, Credenciales, crearModelos, MAX_CUENTAS, registrarCuentasGuardadas, separarCuenta } from "../src/modelos.ts";
import { Scheduler } from "../src/scheduler.ts";

const dirs: string[] = [];
after(async () => {
	for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});
async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "cuentas-test-"));
	dirs.push(dir);
	return dir;
}

// ---------------------------------------------------------------------------------------------------------------
// fetch falso
// ---------------------------------------------------------------------------------------------------------------

type Peticion = { url: string; auth: string | null; body: Record<string, unknown> | string };
let peticiones: Peticion[] = [];
let responder: (p: Peticion) => Response = () => error(401, "invalid_api_key");
const fetchReal = globalThis.fetch;
const entornoReal = process.env.OPENAI_API_KEY;

beforeEach(() => {
	peticiones = [];
	responder = () => error(401, "invalid_api_key");
	process.env.OPENAI_API_KEY = "sk-del-entorno";
	globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
		const request = new Request(input, init);
		const texto = await request.text();
		let body: Peticion["body"] = texto;
		try {
			body = JSON.parse(texto) as Record<string, unknown>;
		} catch { /* formulario */ }
		const p = { url: request.url, auth: request.headers.get("authorization"), body };
		peticiones.push(p);
		return responder(p);
	};
});
afterEach(() => {
	globalThis.fetch = fetchReal;
	if (entornoReal === undefined) delete process.env.OPENAI_API_KEY;
	else process.env.OPENAI_API_KEY = entornoReal;
});

function error(status: number, code: string, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify({ error: { message: code, type: code, code } }), { status, headers: { "content-type": "application/json", ...headers } });
}

/** Respuesta mínima en streaming de la Responses API: un mensaje con `texto`. */
function respuesta(texto: string): Response {
	const item = { id: "msg_1", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: texto, annotations: [] }] };
	const usage = { input_tokens: 3, output_tokens: 2, total_tokens: 5, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } };
	const eventos = [
		{ type: "response.created", response: { id: "resp_1", status: "in_progress", output: [] } },
		{ type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
		{ type: "response.content_part.added", output_index: 0, item_id: "msg_1", content_index: 0, part: { type: "output_text", text: "", annotations: [] } },
		{ type: "response.output_text.delta", output_index: 0, item_id: "msg_1", content_index: 0, delta: texto },
		{ type: "response.output_text.done", output_index: 0, item_id: "msg_1", content_index: 0, text: texto },
		{ type: "response.output_item.done", output_index: 0, item },
		{ type: "response.completed", response: { id: "resp_1", status: "completed", output: [item], usage } },
	];
	const sse = eventos.map((e, i) => `event: ${e.type}\ndata: ${JSON.stringify({ ...e, sequence_number: i })}\n\n`).join("");
	return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const aOpenAI = (p: Peticion) => p.url.startsWith("https://api.openai.com/v1/responses");
const MODELO = "gpt-5";

async function preparar() {
	const dir = await tempDir();
	const ruta = join(dir, "credenciales.json");
	const store = new ArchivoCredenciales(ruta);
	const models = crearModelos({ credentials: store, simTimeScale: 0 });
	const credenciales = new Credenciales(models, store);
	return { dir, ruta, store, models, credenciales };
}

function modelo(models: ReturnType<typeof crearModelos>, proveedor: string) {
	const m = models.getModel(proveedor, MODELO);
	assert.ok(m, `existe ${proveedor}/${MODELO}`);
	return m;
}

const oauth = (access: string, expires = Date.now() + 3_600_000): Credential =>
	({ type: "oauth", access, refresh: `refresh-${access}`, expires, clientId: "cliente", scopes: ["chatgpt.tokens.use.direct"] }) as Credential;

// ---------------------------------------------------------------------------------------------------------------
// Pruebas
// ---------------------------------------------------------------------------------------------------------------

test("el catálogo de OpenAI de pi-ai incluye el modelo de las pruebas", async () => {
	const { models } = await preparar();
	modelo(models, "openai");
});

test("los nombres de cuenta solo aceptan minúsculas, cifras y guiones, y solo en OpenAI", () => {
	assert.deepEqual(separarCuenta("openai~trabajo-2")?.cuenta, "trabajo-2");
	assert.equal(separarCuenta("openai")?.cuenta, null);
	for (const malo of ["openai~", "openai~Trabajo", "openai~a/b", "openai~__proto__", "openai~a~b", "openai~-x", "openai~" + "a".repeat(25), "mistral~otra", "nada~x", 7, null]) {
		assert.equal(separarCuenta(malo), undefined, String(malo));
	}
});

test("cada cuenta manda su propia API key y nunca la de otra ni la del entorno", async () => {
	const { ruta, models, credenciales } = await preparar();
	await Promise.all([
		credenciales.guardarClave("openai~personal", "sk-personal"),
		credenciales.guardarClave("openai~trabajo", "sk-trabajo"),
	]);
	assert.equal((await stat(ruta)).mode & 0o777, 0o600);
	assert.deepEqual(JSON.parse(await readFile(ruta, "utf8")), {
		"openai~personal": { type: "api_key", key: "sk-personal" },
		"openai~trabajo": { type: "api_key", key: "sk-trabajo" },
	});
	for (const [proveedor, esperada] of [["openai", "sk-del-entorno"], ["openai~personal", "sk-personal"], ["openai~trabajo", "sk-trabajo"]] as const) {
		peticiones = [];
		const r = await models.completeSimple(modelo(models, proveedor), { messages: [{ role: "user", content: "hola", timestamp: 0 }] });
		assert.equal(r.stopReason, "error");
		assert.deepEqual(peticiones.filter(aOpenAI).map((p) => p.auth), [`Bearer ${esperada}`], proveedor);
		// La respuesta sigue diciendo "openai": el historial no cambia al pasar por una cuenta extra.
		assert.equal(r.provider, "openai");
	}
	// La página nunca recibe un secreto.
	const estado = JSON.stringify(await credenciales.estado());
	for (const secreto of ["sk-personal", "sk-trabajo", "sk-del-entorno"]) assert.ok(!estado.includes(secreto), secreto);
});

test("una cuenta extra sin credencial no usa OPENAI_API_KEY", async () => {
	const { models, store } = await preparar();
	await store.modify("openai~vacia", async () => oauth("token-vacia"));
	await registrarCuentasGuardadas(models, store);
	await store.delete("openai~vacia");
	assert.equal(await models.checkAuth("openai~vacia"), undefined);
	const r = await models.completeSimple(modelo(models, "openai~vacia"), { messages: [{ role: "user", content: "hola", timestamp: 0 }] });
	assert.equal(r.stopReason, "error");
	assert.match(r.errorMessage ?? "", /not configured/);
	assert.equal(peticiones.length, 0, "no sale ninguna petición");
});

test("una cuenta extra con ChatGPT pide lo mismo que la cuenta principal con ChatGPT", async () => {
	const { models, store } = await preparar();
	await store.modify("openai", async () => oauth("token-principal"));
	await store.modify("openai~familia", async () => oauth("token-familia"));
	await registrarCuentasGuardadas(models, store);
	const cuerpos: Record<string, unknown>[] = [];
	for (const [proveedor, token] of [["openai", "token-principal"], ["openai~familia", "token-familia"]] as const) {
		peticiones = [];
		await models.completeSimple(modelo(models, proveedor), { messages: [{ role: "user", content: "hola", timestamp: 0 }] }, { sessionId: "s", cacheRetention: "long" });
		const [p] = peticiones.filter(aOpenAI);
		assert.equal(p?.auth, `Bearer ${token}`);
		cuerpos.push(p!.body as Record<string, unknown>);
	}
	// Si la API viera "openai~familia", no reconocería el token de ChatGPT y mandaría campos que ChatGPT rechaza.
	assert.deepEqual(cuerpos[1], cuerpos[0]);
	assert.equal(cuerpos[0]!.prompt_cache_retention, undefined);
});

test("al vencer, cada token de ChatGPT se renueva con su propio refresh token y se guarda en su cuenta", async () => {
	const { ruta, models, store } = await preparar();
	await store.modify("openai", async () => oauth("principal-viejo"));
	await store.modify("openai~trabajo", async () => oauth("trabajo-viejo", Date.now() - 1000));
	await registrarCuentasGuardadas(models, store);
	responder = (p) => {
		if (p.url === "https://auth.openai.com/api/accounts/oauth/token") {
			const form = new URLSearchParams(p.body as string);
			return Response.json({ access_token: `nuevo-de-${form.get("refresh_token")}`, refresh_token: "refresh-nuevo", expires_in: 3600, scope: "openid chatgpt.tokens.use.direct" });
		}
		return error(401, "invalid_api_key");
	};
	await models.completeSimple(modelo(models, "openai~trabajo"), { messages: [{ role: "user", content: "hola", timestamp: 0 }] });
	assert.deepEqual(peticiones.map((p) => p.auth ?? "sin auth"), ["sin auth", "Bearer nuevo-de-refresh-trabajo-viejo"]);
	const guardado = JSON.parse(await readFile(ruta, "utf8")) as Record<string, { access: string }>;
	assert.equal(guardado["openai~trabajo"]!.access, "nuevo-de-refresh-trabajo-viejo");
	assert.equal(guardado.openai!.access, "principal-viejo", "la cuenta principal no cambia");
});

test("quitar una cuenta solo borra esa credencial y la saca de la lista", async () => {
	const { ruta, models, credenciales } = await preparar();
	await credenciales.guardarClave("openai", "sk-principal");
	await credenciales.guardarClave("openai~trabajo", "sk-trabajo");
	assert.deepEqual((await credenciales.estado()).proveedores.filter((p) => p.base === "openai").map((p) => [p.id, p.nombre, p.credencial]), [
		["openai", "OpenAI", "api_key"],
		["openai~trabajo", "OpenAI · trabajo", "api_key"],
	]);
	await credenciales.cerrarSesion("openai~trabajo");
	assert.deepEqual(JSON.parse(await readFile(ruta, "utf8")), { openai: { type: "api_key", key: "sk-principal" } });
	assert.equal(models.getProvider("openai~trabajo"), undefined);
	assert.deepEqual((await credenciales.estado()).proveedores.filter((p) => p.base === "openai").map((p) => p.id), ["openai"]);
	await assert.rejects(credenciales.validarModelo(`openai~trabajo/${MODELO}`), /Proveedor desconocido/);
});

test("la página no puede crear cuentas inválidas, en otros proveedores ni sin límite", async () => {
	const { models, credenciales } = await preparar();
	const antes = models.getProviders().length;
	await assert.rejects(credenciales.guardarClave("openai~__proto__", "sk-x"), /Nombre de cuenta inválido/);
	await assert.rejects(credenciales.guardarClave("mistral~otra", "x"), /Nombre de cuenta inválido/);
	await assert.rejects(credenciales.guardarClave("openai~vacia", "   "), /Clave inválida/);
	assert.throws(() => credenciales.iniciarLogin("anthropic~otra"), /no permite|inválido/);
	await assert.rejects(credenciales.cerrarSesion("openai~nunca"), /Proveedor desconocido/);
	assert.equal(models.getProviders().length, antes, "nada inválido queda registrado");
	for (let i = 0; i < MAX_CUENTAS; i++) await credenciales.guardarClave(`openai~c${i}`, `sk-${i}`);
	await assert.rejects(credenciales.guardarClave("openai~una-mas", "sk-x"), /Como máximo/);
	await credenciales.guardarClave("openai~c0", "sk-reemplazo");
});

test("un login fallido de una cuenta nueva no deja la cuenta registrada", async () => {
	const { models, credenciales } = await preparar();
	credenciales.iniciarLogin("openai~nueva");
	assert.ok(models.getProvider("openai~nueva"), "existe mientras dura el login");
	credenciales.cancelarLogin();
	for (let i = 0; i < 100 && (await credenciales.estado()).login?.estado === "en_curso"; i++) await new Promise((r) => setTimeout(r, 10));
	await new Promise((r) => setTimeout(r, 20));
	assert.equal((await credenciales.estado()).login?.estado, "error");
	assert.equal(models.getProvider("openai~nueva"), undefined);
});

test("un agente en una cuenta extra termina tras reiniciar, sin secretos en el estado durable", async () => {
	const { dir, store, credenciales } = await preparar();
	await credenciales.guardarClave("openai~trabajo", "sk-trabajo-secreta");
	const path = join(dir, "pi.sqlite");
	const ref = await credenciales.validarModelo(`openai~trabajo/${MODELO}`);
	assert.deepEqual(ref, { provider: "openai~trabajo", modelId: MODELO });
	const cola = new Scheduler(join(dir, "queue.sqlite"), 1, { runStep: async () => "completed", recoverStep: async () => "retry" });
	cola.batch({ quantity: 1, priority: "background", steps: 1, agent: { ...ref, prompt: "Resume." } });
	cola.close({ abortActive: false });
	const paso = (id: string): StepContext => ({ id, priority: "background", step: 1, steps: 3, deadline: null, signal: new AbortController().signal, agent: { ...ref, prompt: "Resume." } });

	// Primer proceso: el límite de uso de esa cuenta deja la ejecución en espera durable.
	responder = () => error(429, "usage_limit_reached", { "retry-after-ms": "1" });
	const primeros = crearModelos({ credentials: store });
	await registrarCuentasGuardadas(primeros, store);
	let durable = await PiDurableAdapter.open({ path, models: primeros, limitBaseMs: 3_600_000 });
	assert.equal(await new PiDurableRuntime(durable).runStep(paso("x")), "limited", (await durable.state("x"))?.detail ?? undefined);
	assert.deepEqual(peticiones.filter(aOpenAI).map((p) => p.auth).at(-1), "Bearer sk-trabajo-secreta");
	await durable.close();

	// Segundo proceso: modelos nuevos, sin iniciar sesión de nuevo. Solo se registran las cuentas guardadas.
	responder = (p) => (aOpenAI(p) ? respuesta("Listo.") : error(404, "no"));
	peticiones = [];
	const models = crearModelos({ credentials: store });
	assert.deepEqual(await registrarCuentasGuardadas(models, store), ["openai~trabajo"]);
	durable = await PiDurableAdapter.open({ path, models });
	const runtime = new PiDurableRuntime(durable);
	await runtime.connect(() => true);
	assert.equal(await runtime.signal("x"), "delivered");
	await durable.until("x", (s) => s.phase === "safe_point");
	assert.equal(await runtime.runStep(paso("x")), "finished");
	assert.deepEqual(peticiones.filter(aOpenAI).map((p) => p.auth), ["Bearer sk-trabajo-secreta"]);
	await durable.close();

	// Ni Pi Durable ni la cola guardan la clave; solo el nombre de la cuenta.
	for (const archivo of await readdir(dir)) {
		if (archivo === "credenciales.json") continue;
		const bytes = await readFile(join(dir, archivo));
		assert.ok(!bytes.includes("sk-trabajo-secreta"), archivo);
	}
	assert.ok((await readFile(join(dir, "queue.sqlite"))).includes("openai~trabajo"));
});
