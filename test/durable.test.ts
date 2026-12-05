import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { MemoryStorage } from "@earendil-works/pi-durable";
import {
	type DurableEvent,
	type ExecState,
	PiDurableAdapter,
	PiDurableRuntime,
	SLOT_PHASES,
	simAction,
	type StepContext,
} from "../src/durable.ts";

const dirs: string[] = [];
after(async () => {
	for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});
async function tempDb(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "durable-test-"));
	dirs.push(dir);
	return join(dir, "pi.sqlite");
}

async function memory(events: DurableEvent[] = []) {
	return PiDurableAdapter.open({ storage: new MemoryStorage(), onEvent: (e) => events.push(e), simTimeScale: 1 });
}

const atSafePoint = (step: number) => (s: ExecState) => s.phase === "safe_point" && s.step === step;

test("el modelo simulado es reproducible", async () => {
	const spec = { steps: 5, seed: 42, stepMs: [0, 20] as [number, number] };
	assert.deepEqual(simAction(spec, 3), simAction(spec, 3));
	assert.notDeepEqual(simAction(spec, 1), simAction({ ...spec, seed: 43 }, 1));
	const transcripts = [];
	for (let i = 0; i < 2; i++) {
		const durable = await memory();
		await durable.create("a", spec);
		for (let step = 1; step <= 5; step++) {
			assert.equal((await durable.grant("a", `g${step}`)).ok, true);
			if (step < 5) await durable.until("a", atSafePoint(step));
		}
		assert.equal((await durable.waitFinished("a")).phase, "done");
		transcripts.push(await durable.transcript("a"));
		await durable.close();
	}
	assert.deepEqual(transcripts[0], transcripts[1]);
	assert.deepEqual(
		transcripts[0]!.map((m) => m.role),
		["user", "assistant", "toolResult", "assistant", "toolResult", "assistant"],
	);
});

test("cada permiso da exactamente un paso: llamada al modelo o ronda de herramientas", async () => {
	const events: DurableEvent[] = [];
	const durable = await memory(events);
	await durable.create("x", { steps: 3, seed: 1, stepMs: [0, 0] });
	assert.deepEqual(await durable.grant("x", "nope-before"), { ok: true, step: 1, duplicate: false });
	await durable.until("x", atSafePoint(1));
	// Paso 1 = llamada al modelo. La herramienta que pidió todavía no corrió.
	assert.deepEqual((await durable.transcript("x")).map((m) => m.role), ["user", "assistant"]);
	// Repetir el mismo permiso no da otro paso.
	assert.deepEqual(await durable.grant("x", "nope-before"), { ok: true, step: 1, duplicate: true });

	await durable.grant("x", "g2");
	await durable.until("x", atSafePoint(2));
	// Paso 2 = ronda de herramientas. La siguiente llamada al modelo espera otro permiso.
	assert.deepEqual((await durable.transcript("x")).map((m) => m.role), ["user", "assistant", "toolResult"]);

	await durable.grant("x", "g3");
	const done = await durable.waitFinished("x");
	assert.equal(done.phase, "done");
	assert.equal(done.step, 3);
	assert.deepEqual(
		events.filter((e) => e.type !== "finished").map((e) => `${e.type}:${e.step}`),
		["step_started:1", "safe_point:1", "step_started:2", "safe_point:2", "step_started:3"],
	);
	assert.equal((await durable.grant("x", "g4")).ok, false);
	await durable.close();
});

test("un permiso fuera de un punto seguro se rechaza", async () => {
	const durable = await memory();
	await durable.create("busy", { steps: 3, seed: 1, stepMs: [300, 300] });
	await durable.grant("busy", "g1");
	assert.deepEqual(await durable.grant("busy", "g2"), { ok: false, reason: "not_at_safe_point", phase: "running" });
	await durable.abort("busy");
	await durable.close();
});

test("preempción: con un cupo, el urgente pasa antes del segundo paso de fondo", async () => {
	const log: string[] = [];
	const durable = await memory();
	durable.subscribe((e) => {
		if (e.type === "step_started" || e.type === "finished") log.push(`${e.execId}:${e.type}:${e.step}`);
	});
	await durable.create("fondo", { steps: 2, seed: 1, stepMs: [100, 100] }, { priority: "background" });
	await durable.create("urgente", { steps: 1, seed: 2, stepMs: [10, 10] }, { priority: "urgent" });
	await durable.grant("fondo", "f1");
	// El urgente llega durante el primer paso de fondo; el fondo cede en su punto seguro.
	await durable.until("fondo", atSafePoint(1));
	await durable.grant("urgente", "u1");
	await durable.waitFinished("urgente");
	await durable.grant("fondo", "f2");
	await durable.waitFinished("fondo");
	assert.deepEqual(log, ["fondo:step_started:1", "urgente:step_started:1", "urgente:finished:1", "fondo:step_started:2", "fondo:finished:2"]);
	await durable.close();
});

test("1.000 esperas durables no ocupan cupos y tras reiniciar solo la despertada compite", { timeout: 120_000 }, async () => {
	const path = await tempDb();
	const N = 1000;
	let durable = await PiDurableAdapter.open({ path, simTimeScale: 0 });
	const waiting = new Set<string>();
	durable.subscribe((e) => {
		if (e.type === "waiting") waiting.add(e.execId);
	});
	const ids = Array.from({ length: N }, (_, i) => `w${String(i).padStart(4, "0")}`);
	for (const id of ids) await durable.create(id, { steps: 3, seed: 7, stepMs: [0, 0], waits: [{ afterStep: 1, key: "k" }] });
	await Promise.all(ids.map((id) => durable.grant(id, `${id}#1`)));
	for (const id of ids) await durable.until(id, (s) => s.phase === "waiting");
	assert.equal(waiting.size, N);
	const live = await durable.live();
	assert.equal(live.filter((s) => SLOT_PHASES.has(s.phase)).length, 0);
	await durable.close();

	const events: DurableEvent[] = [];
	durable = await PiDurableAdapter.open({ path, simTimeScale: 0, onEvent: (e) => events.push(e) });
	assert.equal(durable.recovered.length, N);
	assert.ok(durable.recovered.every((s) => s.phase === "waiting" && s.step === 1));
	assert.equal(await durable.signal("w0500", { hola: 1 }), "delivered");
	assert.equal(await durable.signal("w0500", { hola: 2 }), "duplicate");
	await durable.until("w0500", atSafePoint(1));
	assert.deepEqual(await durable.pendingWakes(), [{ execId: "w0500", step: 1 }]);
	await new Promise((r) => setTimeout(r, 50));
	assert.deepEqual(
		[...new Set(events.map((e) => e.execId))],
		["w0500"],
		"ninguna otra ejecución se movió",
	);
	const after = await durable.live();
	assert.equal(after.filter((s) => s.phase === "waiting").length, N - 1);
	assert.equal(after.filter((s) => s.phase === "safe_point").map((s) => s.execId).join(), "w0500");
	// El scheduler autoriza el paso 2: eso confirma el despertar.
	await durable.grant("w0500", "w0500#2");
	assert.deepEqual(await durable.pendingWakes(), []);
	await durable.close();
});

test("una espera con plazo despierta sola con el temporizador de Pi", async () => {
	const events: DurableEvent[] = [];
	const durable = await memory(events);
	await durable.create("t", { steps: 2, seed: 3, stepMs: [0, 0], waits: [{ afterStep: 1, key: "t1", timeoutMs: 80 }] });
	await durable.grant("t", "g1");
	await durable.until("t", (s) => s.phase === "waiting");
	await durable.until("t", atSafePoint(1));
	assert.ok(events.some((e) => e.type === "woken" && e.step === 1));
	assert.deepEqual(await durable.pendingWakes(), [{ execId: "t", step: 1 }]);
	await durable.ackWake("t", 1);
	assert.deepEqual(await durable.pendingWakes(), []);
	await durable.close();
});

test("abortar cancela el paso activo, impide nuevos pasos y libera al cesar la actividad", async () => {
	const durable = await memory();
	await durable.create("d", { steps: 3, seed: 1, stepMs: [10_000, 10_000] });
	await durable.grant("d", "g1"); // llamada al modelo de 10 s
	await new Promise((r) => setTimeout(r, 50));
	const t0 = Date.now();
	const state = await durable.abort("d", "deadline");
	assert.ok(Date.now() - t0 < 2000, "el abort no esperó a la herramienta");
	assert.equal(state?.phase, "aborted");
	assert.equal(state?.detail, "deadline");
	assert.deepEqual(await durable.grant("d", "g3"), { ok: false, reason: "closed", phase: "aborted" });
	assert.equal((await durable.live()).length, 0);
	await durable.close();
});

test("tras reiniciar, un punto seguro sigue esperando permiso y nada corre sin él", async () => {
	const path = await tempDb();
	let durable = await PiDurableAdapter.open({ path, simTimeScale: 0 });
	await durable.create("r", { steps: 3, seed: 5, stepMs: [0, 0] });
	await durable.grant("r", "r#1");
	await durable.until("r", atSafePoint(1));
	await durable.close();

	const events: DurableEvent[] = [];
	durable = await PiDurableAdapter.open({ path, simTimeScale: 0, onEvent: (e) => events.push(e) });
	assert.deepEqual(durable.recovered.map((s) => [s.execId, s.phase, s.step]), [["r", "safe_point", 1]]);
	await new Promise((r) => setTimeout(r, 50));
	assert.deepEqual(events, []);
	assert.deepEqual((await durable.transcript("r")).map((m) => m.role), ["user", "assistant"]);
	await durable.grant("r", "r#2");
	await durable.until("r", atSafePoint(2));
	await durable.grant("r", "r#3");
	assert.equal((await durable.waitFinished("r")).phase, "done");
	await durable.close();
});

function ctx(id: string, step: number, steps: number, extra: Partial<StepContext> = {}): StepContext {
	return { id, priority: "background", step, steps, deadline: null, signal: new AbortController().signal, stepMs: 0, ...extra };
}

test("runtime: runStep, espera tras un paso, despertar y reconciliación", async () => {
	const durable = await memory();
	const runtime = new PiDurableRuntime(durable);
	const wakes: string[] = [];
	const schedulerWaiting = new Set<string>();
	await runtime.connect((id, step) => {
		wakes.push(`${id}:${step}`);
		return schedulerWaiting.delete(`${id}:${step}`);
	});

	assert.equal(await runtime.runStep(ctx("a", 1, 3, { waitAfterStep: 2 })), "completed");
	assert.equal(await runtime.runStep(ctx("a", 2, 3, { waitAfterStep: 2 })), "waiting");
	schedulerWaiting.add("a:2");
	assert.equal(await runtime.signal("a", { ok: true }), "delivered");
	await durable.until("a", atSafePoint(2));
	assert.deepEqual(wakes, ["a:2"]);
	await new Promise((r) => setTimeout(r, 10));
	assert.deepEqual(await durable.pendingWakes(), []);
	assert.equal(await runtime.runStep(ctx("a", 3, 3)), "completed");
	assert.equal((await durable.state("a"))?.phase, "done");

	// Espera tras el último paso: termina al despertar sin otra llamada al modelo.
	assert.equal(await runtime.runStep(ctx("b", 1, 1, { waitAfterStep: 1, waitMs: 60 })), "waiting");
	schedulerWaiting.add("b:1");
	assert.equal((await durable.waitFinished("b")).phase, "done");
	await new Promise((r) => setTimeout(r, 10));
	assert.ok(wakes.includes("b:1"));

	// recoverStep: un permiso que nunca se confirmó se puede reintentar.
	assert.equal(await runtime.recoverStep(ctx("c", 1, 2)), "retry");
	await durable.create("c", { steps: 2, seed: 1, stepMs: [0, 0] });
	assert.equal(await runtime.recoverStep(ctx("c", 1, 2)), "retry");
	assert.equal(await runtime.runStep(ctx("c", 1, 2)), "completed");
	assert.equal(await runtime.recoverStep(ctx("c", 1, 2)), "completed");
	await durable.close();
});

test("runtime: la cancelación por plazo aborta en Pi y responde tras cesar la actividad", async () => {
	const durable = await memory();
	const runtime = new PiDurableRuntime(durable);
	const controller = new AbortController();
	const started = new Promise<void>((resolve) => durable.subscribe((e) => e.type === "step_started" && resolve()));
	const pending = runtime.runStep(ctx("slow", 1, 2, { stepMs: 10_000, signal: controller.signal }));
	await started;
	controller.abort();
	assert.equal(await pending, "failed");
	assert.equal((await durable.state("slow"))?.phase, "aborted");
	await durable.close();
});

test("al reabrir, una autorización ya terminada conserva su resultado y no se repite", async () => {
  const path = await tempDb();
  let durable = await PiDurableAdapter.open({path});
  const step = ctx("persistida", 1, 1, {stepMs:1});
  assert.equal(await new PiDurableRuntime(durable).runStep(step), "completed");
  await durable.close();
  durable = await PiDurableAdapter.open({path});
  try {
    assert.equal(await new PiDurableRuntime(durable).recoverStep(step), "completed");
    assert.equal((await durable.transcript(step.id)).filter(m => m.role === "assistant").length, 1);
  } finally {
    await durable.close();
  }
});

test("Pi registra la interrupción de una herramienta externa sin repetir su efecto", { timeout:10000 }, async () => {
  const {spawn} = await import("node:child_process");
  const {once} = await import("node:events");
  const path = await tempDb();
  const script = `
    import {PiDurableAdapter} from './src/durable.ts';
    const pi = await PiDurableAdapter.open({path:process.argv[1]});
    await pi.create('external', {steps:2, seed:1, stepMs:[2000,2000], external:[2]});
    await pi.grant('external', 'model');
    await pi.until('external', s => s.phase === 'safe_point');
    await pi.grant('external', 'tool');
    setTimeout(() => process.send('running'), 100);
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script, path], {stdio:["ignore","ignore","inherit","ipc"]});
  const exited = once(child, "exit");
  try {
    const [message] = await Promise.race([once(child, "message"), exited]);
    assert.equal(message, "running");
  } finally {
    child.kill("SIGKILL");
    await exited;
  }
  const pi = await PiDurableAdapter.open({path});
  try {
    await pi.waitFinished("external");
    const outputs = (await pi.transcript("external")).filter(m => m.role === "toolResult");
    assert.equal(outputs.length, 1);
    assert.match(outputs[0].text, /interrupt/i);
  } finally {
    await pi.close();
  }
});
