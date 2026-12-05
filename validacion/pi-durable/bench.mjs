// Mide el costo de pausar (park) y retomar un agente en Pi Durable 1.8.0 con SQLite.
// Modelo simulado (faux): no hay red ni tokens; mide solo el overhead del runtime durable.
// Instalar: npm install @earendil-works/pi-durable@1.8.0 @earendil-works/pi-ai@1.8.0 @earendil-works/chord@1.8.0
// Uso: node --no-warnings --expose-gc bench.mjs <rondas_previas> <bytes_por_resultado> <agentes> <dir_tmp>
// Imprime una línea JSON por corrida; los resultados están en resultados.csv y RESULTADOS.md.
import { mkdtemp, stat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setImmediate as tick } from "node:timers/promises";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { bool, obj } from "@earendil-works/pi-schema";
import { createRegistry, defineExtension, defineSignal, defineTool, Harness, hook, LiveDoc, ToolTask } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const K = Number(process.argv[2] ?? 0);          // rondas de herramientas antes de pausar
const P = Number(process.argv[3] ?? 4096);       // bytes que devuelve cada herramienta
const N = Number(process.argv[4] ?? 50);         // agentes
const dir = await mkdtemp(join(process.argv[5] ?? "/tmp", "pdb."));

const agent = { model: { provider: "faux", modelId: "faux-1" } };
const permit = defineSignal({ name: "bench.permit", version: 1, schema: obj({ allow: bool() }) });
const payload = "x".repeat(P);
const execAt = new Map();      // conversación -> instante en que corrió la herramienta retomada
const gateAt = new Map();      // conversación -> instante en que el gate decidió pausar
let current = null;

const work = defineTool({ name: "work", description: "Trabajo previo", parameters: obj({}),
  execute: async () => ({ content: [{ type: "text", text: payload }] }) });
const record = defineTool({ name: "record", description: "Herramienta que se pausa", parameters: obj({}),
  execute: async (_a, api) => { execAt.set(current, performance.now()); return { content: [{ type: "text", text: "ok" }] }; } });

const registry = createRegistry();
registry.install(defineExtension({
  name: "gate", tools: [work, record],
  hooks: [hook(ToolTask, {
    beforeTool: async (call, api, context) => {
      if (call.name !== "record") return undefined;
      const g = await api.readSignal(permit, "grant", context);
      if (g?.kind === "value" && g.value.allow) return undefined;
      gateAt.set(current, performance.now());
      return { sleep: { signals: [permit.key("grant")] } };
    },
  })],
}));

const faux = fauxProvider();
const responses = [];
for (let i = 0; i < N; i++) {
  for (let k = 0; k < K; k++) responses.push(fauxAssistantMessage(fauxToolCall("work", {}), { stopReason: "toolUse" }));
  responses.push(fauxAssistantMessage(fauxToolCall("record", {}), { stopReason: "toolUse" }));
}
for (let i = 0; i < N; i++) responses.push(fauxAssistantMessage("listo"));
faux.setResponses(responses);
const models = createModels();
models.setProvider(faux.provider);
const dbPath = join(dir, "bench.sqlite");
const open = async () => Harness.open(await openNodeSqliteStorage(dbPath), { models, registry }, ctx);

async function parkedTask(h, id) {
  for (let i = 0; i < 200000; i++) {
    const slot = (await h.snapshot(LiveDoc, id, ctx))?.tools?.find((t) => t.status === "sleeping");
    if (slot) return slot.taskId;
    await tick();
  }
  throw Error("no se pausó");
}
const dirBytes = async () => (await Promise.all((await readdir(dir)).map(async (f) => (await stat(join(dir, f))).size))).reduce((a, b) => a + b, 0);
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))]; };

// 1) Pausar: el agente hace K rondas y se pausa antes de `record`.
let h = await open();
const parked = [];
const parkMs = [], runMs = [];
const bytes0 = await dirBytes();
for (let i = 0; i < N; i++) {
  const conv = await h.createConversation({ ownership: { kind: "ownerless" }, agent }, ctx);
  current = conv.id;
  const t0 = performance.now();
  const sub = await conv.submit({ type: "input", content: "tarea " + i }, ctx);
  const taskId = await parkedTask(h, conv.id);
  const t1 = performance.now();
  parkMs.push(t1 - gateAt.get(conv.id));   // desde que el gate decide hasta que la pausa está guardada
  runMs.push(gateAt.get(conv.id) - t0);    // las K rondas previas
  parked.push({ id: conv.id, sub: sub.id, taskId });
}
global.gc?.();
const rssParked = process.memoryUsage().rss;
await h.close(ctx);
const bytesParked = await dirBytes();

// 2) Reabrir el proceso con N agentes pausados.
const tOpen0 = performance.now();
h = await open();
h.resume();
const openMs = performance.now() - tOpen0;

// 3) Retomar: señal -> la herramienta vuelve a ejecutarse.
const resumeMs = [], finishMs = [];
for (const p of parked) {
  current = p.id;
  const t0 = performance.now();
  await h.signal(p.taskId, permit, "grant", { allow: true }, ctx);
  const s = await h.submission(p.sub, ctx);
  await s.wait(ctx);
  resumeMs.push(execAt.get(p.id) - t0);
  finishMs.push(performance.now() - t0);
}
await h.close(ctx);

const f = (x) => Math.round(x * 100) / 100;
console.log(JSON.stringify({
  rondas_previas: K, bytes_por_resultado: P, agentes: N,
  historial_kb_aprox: f((K * P) / 1024),
  rondas_previas_ms_p50: f(pct(runMs, 0.5)),
  pausar_ms_p50: f(pct(parkMs, 0.5)), pausar_ms_p95: f(pct(parkMs, 0.95)),
  retomar_ms_p50: f(pct(resumeMs, 0.5)), retomar_ms_p95: f(pct(resumeMs, 0.95)),
  retomar_y_terminar_ms_p50: f(pct(finishMs, 0.5)),
  reabrir_con_pausados_ms: f(openMs),
  disco_kb_por_agente: f((bytesParked - bytes0) / N / 1024),
  rss_mb_con_pausados: f(rssParked / 1048576),
}));
