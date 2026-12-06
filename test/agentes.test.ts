import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { AssistantMessage, Context, TranscriptContext } from "@earendil-works/pi-ai";
import { createModels, createProvider } from "@earendil-works/pi-ai/models";
import { createFauxCore, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { type AgentSpec, type DurableEvent, PiDurableAdapter, PiDurableRuntime, simProvider, type StepContext } from "../src/durable.ts";
import { ArchivoCredenciales, Credenciales, crearModelos, esLimiteDeUso } from "../src/modelos.ts";
import { Scheduler, type SchedulerRuntime, type StepResult } from "../src/scheduler.ts";

const dirs: string[] = [];
after(async () => {
	for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});
async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "agentes-test-"));
	dirs.push(dir);
	return dir;
}

/** Proveedor `prueba/m` que responde con `respuestas` en orden, una por llamada al modelo. */
function modelosDePrueba(respuestas: ((context: TranscriptContext) => AssistantMessage)[]) {
	const core = createFauxCore({ api: "prueba", provider: "prueba", models: [{ id: "m", contextWindow: 100_000 }] });
	const llamadas: Context[] = [];
	let i = 0;
	const responder = (context: Context) => {
		llamadas.push(context);
		core.appendResponses([(transcript) => respuestas[Math.min(i++, respuestas.length - 1)]!(transcript)]);
	};
	const models = createModels();
	models.setProvider(simProvider(0));
	models.setProvider(
		createProvider({
			id: "prueba",
			name: "Prueba",
			auth: { apiKey: { name: "Prueba", resolve: async () => ({ auth: {} }) } },
			models: core.models,
			api: {
				...core,
				stream: (model, context, options) => (responder(context), core.stream(model, context, options)),
				streamSimple: (model, context, options) => (responder(context), core.streamSimple(model, context, options)),
			},
		}),
	);
	return { models, llamadas };
}

const agente: AgentSpec = { provider: "prueba", modelId: "m", prompt: "Resume el informe." };
const herramienta = () => fauxAssistantMessage(fauxToolCall("anotar", { texto: "leído" }, { id: "c1" }), { stopReason: "toolUse" });
const respuesta = () => fauxAssistantMessage("Listo.");
const limite = () => fauxAssistantMessage("", { stopReason: "error", errorMessage: "subscription_sharing_usage_limit_exceeded: usage limit reached" });

function contexto(id: string, step: number, steps: number): StepContext {
	return { id, priority: "background", step, steps, deadline: null, signal: new AbortController().signal, agent: agente };
}

test("un agente real da un paso por permiso y termina antes si responde", async () => {
	const { models, llamadas } = modelosDePrueba([herramienta, respuesta]);
	const durable = await PiDurableAdapter.open({ storage: new MemoryStorage(), models });
	const runtime = new PiDurableRuntime(durable);
	assert.equal(await runtime.runStep(contexto("a", 1, 9)), "completed");
	assert.equal((await durable.transcript("a")).at(-1)?.role, "assistant", "la herramienta espera el permiso del paso 2");
	assert.equal(await runtime.runStep(contexto("a", 2, 9)), "completed");
	assert.equal(await runtime.runStep(contexto("a", 3, 9)), "finished");
	assert.equal((await durable.state("a"))?.phase, "done");
	assert.deepEqual(
		(await durable.transcript("a")).map((m) => m.text),
		["Resume el informe.", 'anotar({"texto":"leído"})', "Anotado: leído", "Listo."],
	);
	assert.equal(llamadas.length, 2);
	// Pi Durable ofrece las herramientas en mensajes de sistema (`toolsAdded`): solo `anotar`, sin las del simulado.
	const ofrecidas = llamadas[0]!.messages.flatMap((m) => ((m as { toolsAdded?: { name: string }[] }).toolsAdded ?? []).map((t) => t.name));
	assert.deepEqual(ofrecidas, ["anotar"]);
	await durable.close();
});

test("un límite de uso libera el cupo con una espera durable y el paso se repite al despertar", async () => {
	const { models, llamadas } = modelosDePrueba([limite, respuesta]);
	const events: DurableEvent[] = [];
	const durable = await PiDurableAdapter.open({ storage: new MemoryStorage(), models, onEvent: (e) => events.push(e), limitBaseMs: 40 });
	const runtime = new PiDurableRuntime(durable);
	const despertares: [string, number][] = [];
	await runtime.connect((id, step) => (despertares.push([id, step]), true));
	assert.equal(await runtime.runStep(contexto("b", 1, 3)), "limited");
	const enEspera = await durable.state("b");
	assert.equal(enEspera?.phase, "waiting");
	assert.match(enEspera?.limit?.detail ?? "", /usage limit/);
	await durable.until("b", (s) => s.phase === "safe_point");
	assert.deepEqual(despertares, [["b", 0]], "despierta en el punto seguro anterior al paso limitado");
	assert.equal(await runtime.runStep(contexto("b", 1, 3)), "finished");
	assert.equal(llamadas.length, 2);
	// El intento fallido queda en el historial, pero Pi no se lo vuelve a mandar al modelo.
	assert.deepEqual((await durable.transcript("b")).map((m) => m.text), ["Resume el informe.", "", "Listo."]);
	assert.deepEqual(llamadas[1]!.messages.map((m) => m.role).filter((r) => r !== "system"), ["user"]);
	assert.deepEqual(events.filter((e) => e.execId === "b").map((e) => e.type), ["step_started", "limited", "woken", "step_started", "finished"]);
	await durable.close();
});

test("la espera por límite sobrevive a un reinicio y una señal la despierta antes", async () => {
	const path = join(await tempDir(), "pi.sqlite");
	const primero = modelosDePrueba([limite]);
	let durable = await PiDurableAdapter.open({ path, models: primero.models, limitBaseMs: 3_600_000 });
	assert.equal(await new PiDurableRuntime(durable).runStep(contexto("c", 1, 3)), "limited");
	await durable.close();
	const segundo = modelosDePrueba([respuesta]);
	durable = await PiDurableAdapter.open({ path, models: segundo.models });
	assert.equal(durable.recovered[0]?.phase, "waiting");
	const runtime = new PiDurableRuntime(durable);
	const despertares: [string, number][] = [];
	await runtime.connect((id, step) => (despertares.push([id, step]), true));
	assert.equal(await runtime.signal("c"), "delivered");
	await durable.until("c", (s) => s.phase === "safe_point" && s.retry === true);
	assert.deepEqual(despertares, [["c", 0]]);
	assert.equal(await runtime.runStep(contexto("c", 1, 3)), "finished");
	await durable.close();
});

test("un error que no es límite de uso termina la ejecución como fallo", async () => {
	assert.equal(esLimiteDeUso("429 Too Many Requests"), true);
	assert.equal(esLimiteDeUso("overloaded_error"), true);
	assert.equal(esLimiteDeUso("insufficient_quota: billing"), false);
	assert.equal(esLimiteDeUso("invalid_api_key"), false);
	const { models } = modelosDePrueba([() => fauxAssistantMessage("", { stopReason: "error", errorMessage: "401 invalid_api_key" })]);
	const durable = await PiDurableAdapter.open({ storage: new MemoryStorage(), models });
	assert.equal(await new PiDurableRuntime(durable).runStep(contexto("d", 1, 3)), "failed");
	assert.match((await durable.state("d"))?.detail ?? "", /invalid_api_key/);
	await durable.close();
});

test("el scheduler libera el cupo en un límite, repite el paso al despertar y termina antes con finished", async () => {
	const calls: { step: number; finish: (result: StepResult) => void }[] = [];
	const runtime: SchedulerRuntime = {
		runStep: (context) => new Promise((resolve) => calls.push({ step: context.step, finish: resolve })),
		recoverStep: async () => "retry",
	};
	const s = new Scheduler(":memory:", 1, runtime);
	const [id] = s.batch({ quantity: 1, priority: "background", steps: 5, agent: agente });
	const [otra] = s.batch({ quantity: 1, priority: "background", steps: 1 });
	await new Promise((r) => setImmediate(r));
	calls[0]!.finish("limited");
	await new Promise((r) => setImmediate(r));
	assert.equal(s.status(id!), "waiting");
	assert.equal(calls.length, 2, "el cupo pasa a la otra ejecución");
	assert.equal(s.wake(id!, 0), true);
	calls[1]!.finish("completed");
	await new Promise((r) => setImmediate(r));
	assert.equal(calls[2]!.step, 1, "repite el paso limitado");
	calls[2]!.finish("finished");
	await new Promise((r) => setImmediate(r));
	assert.equal(s.status(id!), "finished");
	assert.equal(s.snapshot().runs.find((r) => r.id === id)?.model, "prueba/m");
	assert.deepEqual(s.snapshot().events.filter((e) => e.id === id).map((e) => [e.type, e.step]), [
		["queued", 0], ["step_start", 1], ["limit", 1], ["wake", 0], ["step_start", 1], ["finished", 1],
	]);
	assert.ok(otra);
	s.close();
});

test("las credenciales quedan en un archivo 0600 y la página nunca ve el secreto", async () => {
	const ruta = join(await tempDir(), "credenciales.json");
	const store = new ArchivoCredenciales(ruta);
	const credenciales = new Credenciales(crearModelos({ credentials: store, simTimeScale: 0 }), store);
	await credenciales.guardarClave("mistral", "  clave-secreta  ");
	assert.equal((await stat(ruta)).mode & 0o777, 0o600);
	assert.deepEqual(JSON.parse(await readFile(ruta, "utf8")), { mistral: { type: "api_key", key: "clave-secreta" } });
	const estado = await credenciales.estado();
	assert.ok(!JSON.stringify(estado).includes("clave-secreta"));
	const mistral = estado.proveedores.find((p) => p.id === "mistral")!;
	assert.equal(mistral.credencial, "api_key");
	assert.ok(mistral.modelos.length > 0);
	const modelo = `mistral/${mistral.modelos[0]!.id}`;
	assert.deepEqual(await credenciales.validarModelo(modelo), { provider: "mistral", modelId: mistral.modelos[0]!.id });
	assert.throws(() => credenciales.iniciarLogin("anthropic"), /no permite/);
	await assert.rejects(credenciales.validarModelo("anthropic/no-existe"), /No existe/);
	await credenciales.cerrarSesion("mistral");
	assert.deepEqual(JSON.parse(await readFile(ruta, "utf8")), {});
});
