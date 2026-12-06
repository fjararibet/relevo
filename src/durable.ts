import { InvalidSubmission, piAgent, type Grant, type Outcome, type RunUsage, type Submission } from './runs.ts';
/**
 * Adaptador entre el scheduler (cola y cupos en SQLite, en el servidor) y Pi Durable, más un modelo simulado
 * reproducible para los agentes de prueba.
 *
 * ## Dependencias (versiones exactas, ver package.json)
 *
 * - `@earendil-works/pi-durable@1.8.0`: Harness durable sobre SQLite. API experimental que cambia sin aviso entre
 *   versiones; por eso la versión queda fijada.
 * - `@earendil-works/pi-ai@1.8.0`: núcleo `faux` sobre el que se construye el modelo simulado `sim/sim-1`.
 * - `@earendil-works/chord@1.8.0`: `Context` de cancelación que piden todas las llamadas de Pi.
 * - `@earendil-works/pi-schema@1.8.0`: esquemas de las señales y de los argumentos de las herramientas.
 * - Node.js >= 22.5 (`node:sqlite`, que usa `openNodeSqliteStorage`). Probado con Node 22.23 y
 *   `--experimental-strip-types`. Desarrollo: `typescript@5.9.3`, `@types/node@22.19.1`.
 *
 * ## Modelo de ejecución
 *
 * Una **ejecución** es una conversación de Pi Durable. Un **paso** es una llamada al modelo o
 * una ronda de herramientas. Los pasos impares son llamadas y los pares, rondas. Cada paso necesita su propio
 * **permiso** (`grant`), así que el modelo nunca encadena una ronda sin otro permiso:
 *
 * - Paso 1: el permiso admite la entrada de la conversación. Antes de él no existe ninguna solicitud y Pi no hace nada.
 * - Tras una llamada al modelo, las herramientas que pidió se estacionan antes de ejecutarse: guardan el punto
 *   seguro y duermen sobre la señal durable `sched.permit`. Solo corren al recibir el permiso de la ronda.
 * - Tras una ronda, el hook `afterTools` crea una tarea `sched.gate`. En un mismo commit, la tarea guarda el punto
 *   seguro y duerme hasta el permiso de la siguiente llamada al modelo.
 * - En un **punto seguro**, el progreso está guardado y no queda ninguna operación en curso. Ahí el scheduler puede
 *   autorizar la misma ejecución o dar el cupo a otra (preempción cooperativa).
 * - **Espera durable** tras el paso k (`waits`): antes del punto seguro, la ejecución duerme sobre la señal
 *   `sched.wake` y, si se configuró plazo, sobre un temporizador de Pi (`waiting`, sin cupo). Al despertar pasa a su
 *   punto seguro, donde vuelve a pedir cupo. Si k es el último paso, termina al despertar.
 * - El último paso termina la ejecución: si es una llamada, con la respuesta final del modelo; si es una ronda, con
 *   `terminate`, sin otra llamada.
 *
 * Cada transición queda en el documento `sched.exec` de la conversación. Admisión, punto seguro de la compuerta,
 * entrega de permisos y señales: en el mismo commit que el cambio de Pi que la provoca. Las ejecuciones vivas y los
 * despertares pendientes quedan en `sched.index`. Al reabrir, `open()` lee ambos documentos y entrega en `recovered`
 * el estado de cada ejecución viva.
 *
 * ## API del adaptador (`PiDurableAdapter`)
 *
 * ```ts
 * const durable = await PiDurableAdapter.open({ path: "data/pi.sqlite", onEvent });
 * durable.recovered;                                   // ejecuciones vivas tras el reinicio
 * await durable.create("exec-1", { steps: 3, seed: 7, waits: [{ afterStep: 1, key: "k" }] }, { priority: "background" });
 * await durable.grant("exec-1", "exec-1#1");           // exactamente un paso; idempotente por grantId
 * await durable.until("exec-1", (s) => s.phase === "waiting");
 * await durable.signal("exec-1", { ok: true });        // despierta la espera vigente
 * await durable.grant("exec-1", "exec-1#2");           // solo válido en `created` o `safe_point`
 * await durable.abort("exec-1", "deadline");           // corta el paso activo; resuelve cuando cesa la actividad
 * await durable.pendingWakes(); await durable.ackWake("exec-1", 1);
 * await durable.close();
 * ```
 *
 * Fases (`ExecPhase`): `created`, `running`, `safe_point`, `waiting`, `resuming`, `aborting`, `done`, `failed`,
 * `aborted`. Ocupan cupo `running` y `aborting`; el resto no. Tras un reinicio, una ejecución en `running` continúa
 * su paso por sí sola, así que cuenta como ocupando cupo: Pi reintenta la llamada al modelo y solo repite las
 * herramientas con `replay: "safe"`.
 *
 * Eventos (`onEvent` o `subscribe`), emitidos tras guardar su commit: `step_started`, `safe_point`, `waiting`,
 * `woken` (por señal o por plazo), `aborting` y `finished` (`done`, `failed` o `aborted`).
 *
 * ## Contrato con el scheduler SQLite (`PiDurableRuntime`, ver la clase)
 *
 * ```ts
 * const runtime = new PiDurableRuntime(durable);
 * const scheduler = new Scheduler("queue.db", limit, runtime);
 * await runtime.connect((id, step) => scheduler.wake(id, step));
 * await runtime.signal(id, payload);                   // señal externa: no llamar a scheduler.wake directamente
 * ```
 *
 * `StepContext` usa `id`, `step`, `steps`, `signal` y, para el simulador, `stepMs`, `waitAfterStep` y `waitMs`. El
 * guion se fija en el paso 1 con una semilla derivada del id. La pareja `(id, step)` da el permiso `${id}#${step}`.
 *
 * Señal guardada en Pi y caída antes de que el scheduler la registre: el mismo commit que entrega la señal guarda el
 * despertar pendiente `(id, step)` en `sched.index.woken`. Se vuelve a entregar en `connect()` y tras cada paso que
 * resuelve `waiting`. Se borra cuando `scheduler.wake` devuelve `true`, cuando se autoriza el paso siguiente o cuando
 * el scheduler confirma un estado terminal. `wake` valida el paso, así que repetir una entrega no tiene efecto.
 *
 * ## Agentes reales y límites de uso
 *
 * Con `spec.agent`, la conversación usa ese modelo de pi-ai (ver src/modelos.ts) y el texto de la instrucción como
 * entrada. Se le ofrecen `anotar`, una herramienta sin efectos externos, y las que habilitó quien instala el scheduler
 * (ver src/herramientas.ts). Todas se estacionan en el permiso como las del simulador. `steps` es el máximo: si el modelo responde antes, `runStep` devuelve `finished`. Cuando Pi agota sus
 * reintentos o el proveedor informa un límite de plan, la ejecución pasa a `waiting` con la tarea durable
 * `sched.limit` en el mismo commit y `runStep` devuelve `limited`. Al vencer (o con `signal`), la tarea la deja en el
 * punto seguro del paso anterior y avisa `(id, step - 1)`. El siguiente permiso repite el paso con un `continue` de
 * Pi, que no le manda al modelo el intento fallido.
 *
 * ## Trabajo externo
 *
 * Las herramientas del simulador no tocan nada fuera del proceso. `sim_work` es segura de repetir
 * (`replay: "safe"`). `sim_external` simula un efecto externo **no** repetible: si el proceso muere mientras corre, Pi
 * no la vuelve a ejecutar y el modelo recibe un resultado de error `interrupted`. Mientras una herramienta espera su
 * permiso, un reinicio no ejecuta su código. Una herramienta real con efectos externos debe elegir uno de dos
 * caminos: ser idempotente (memorizar una clave con `api.memo` antes del efecto) y declarar `replay: "safe"`, o no
 * declarar `replay`, para que Pi nunca la repita sola. `gate` hace que cualquier herramienta se estacione en el
 * permiso, sin conocerla. El simulador pide una herramienta por ronda; un modelo real puede pedir varias, que corren
 * de a una y cada una con su propio permiso, así que cada llamada cuenta como un paso.
 */
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import { getPromptCacheTtlMs, type AssistantMessage, type Message, type SimpleStreamOptions, type TranscriptContext } from "@earendil-works/pi-ai";
import { createModels, createProvider, type Models, type Provider } from "@earendil-works/pi-ai/models";
import { createFauxCore, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import {
	createRegistry,
	defineDoc,
	defineExtension,
	defineSignal,
	defineTask,
	defineTool,
	type AfterToolsDecision,
	type Conversation,
	InboxDoc,
	UsageDoc,
	GenerationTask,
	Harness,
	hook,
	hookTask,
	type Report,
	type SetTimer,
	type SignalKey,
	type SignalResult,
	type Storage,
	type Tx,
	type ToolRegistration,
	type ConversationId,
	type SubmissionId,
	type TaskId,
} from "@earendil-works/pi-durable";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { num, obj, str } from "@earendil-works/pi-schema";
import { conclusion, evidence, exampleFor } from "./sample-work.ts";
import { esLimiteDeUso } from "./limites.ts";

// ---------------------------------------------------------------------------------------------------------------
// Tipos públicos
// ---------------------------------------------------------------------------------------------------------------

/** Fase durable de una ejecución, tal como la ve el scheduler. */
export type ExecPhase =
	| "created" // creada, sin permiso todavía
	| "running" // tiene permiso y está dando un paso
	| "safe_point" // paso terminado y guardado; espera permiso para el siguiente
	| "waiting" // en espera durable (señal o temporizador), sin operaciones en curso
	| "resuming" // una señal la despertó; llegará a un punto seguro sin necesitar permiso
	| "aborting" // se pidió cancelar; espera a que cese la actividad
	| "done"
	| "failed"
	| "aborted";

export const TERMINAL_PHASES: ReadonlySet<ExecPhase> = new Set(["done", "failed", "aborted"]);

/** Fases que ocupan un cupo hasta que cambien. */
export const SLOT_PHASES: ReadonlySet<ExecPhase> = new Set(["running", "aborting"]);

/** Espera durable de una ejecución. */
export type ExecWait = { taskId: TaskId; key: string; until: number | null };

/** Estado durable de una ejecución (documento `sched.exec`). */
export type ExecState = {
	execId: string;
	conversationId: ConversationId;
	phase: ExecPhase;
	/** Pasos autorizados hasta ahora (el paso en curso o el último terminado). */
	step: number;
	spec: SimSpec;
	/** Datos opacos del servidor (prioridad, lote, etc.); el adaptador no los interpreta. */
	meta: JsonValue;
	submissionId: SubmissionId | null;
	/** Tarea `sched.gate` que espera el permiso, en `safe_point`. */
	gateTaskId: TaskId | null;
	wait: ExecWait | null;
	/** Paso en que la ejecución entró en espera durable por última vez. */
	waitedStep: number | null;
	/** Paso cuya espera ya se consumió (señal o plazo). */
	wokenStep: number | null;
	lastGrant: string | null;
	abortReason: string | null;
	/** Por qué falló o se abortó, si aplica. */
	detail: string | null;
	/** Espera por límite de uso del proveedor en el paso `step`, hasta `until` (ms). */
	limit?: { step: number; until: number; detail: string } | null;
	/** Límites de uso seguidos, para el retroceso exponencial. */
	limitHits?: number;
	/** Tras un límite de uso: el próximo permiso reintenta el paso con un `continue` de Pi. */
	retry?: boolean;
	/** Contador de transiciones, para ordenar eventos y detectar estados viejos. */
	seq: number;
};

export type DurableEvent =
	| { type: "step_started"; execId: string; step: number; seq: number }
	| { type: "safe_point"; execId: string; step: number; seq: number }
	| { type: "waiting"; execId: string; step: number; key: string; until: number | null; seq: number }
	| { type: "woken"; execId: string; step: number; key: string; seq: number }
	| { type: "aborting"; execId: string; step: number; reason: string; seq: number }
	| { type: "limited"; execId: string; step: number; until: number; detail: string; seq: number }
	| { type: "finished"; execId: string; step: number; outcome: "done" | "failed" | "aborted"; detail: string | null; seq: number };

export type GrantResult =
	| { ok: true; step: number; duplicate: boolean }
	| { ok: false; reason: "not_found" | "closed" | "not_at_safe_point"; phase?: ExecPhase };

export type WakeResult = SignalResult | "not_waiting";

export type AdapterOptions = {
	/** Archivo SQLite de Pi Durable. Ignorado si se pasa `storage`. */
	path?: string;
	/** Almacenamiento ya abierto (por ejemplo `MemoryStorage` en pruebas). */
	storage?: Storage;
	/** Recibe cada transición. Se llama de forma síncrona; no debe lanzar. */
	onEvent?: (event: DurableEvent) => void;
	/** Errores internos de Pi (tareas que fallan, hooks que lanzan). */
	onReport?: (report: Report) => void;
	/** Reloj y temporizadores de Pi, para pruebas con reloj falso. Todo proceso que abra la base debe usar el mismo. */
	now?: () => number;
	setTimer?: SetTimer;
	/** Escala de tiempo del modelo simulado (1 = milisegundos de la especificación; 0 = instantáneo). */
	simTimeScale?: number;
	/** Modelos y credenciales (ver src/modelos.ts). Por defecto, solo el simulado. */
	models?: Models;
	/** Herramientas que habilitó quien instala (ver src/herramientas.ts). El adaptador les agrega la espera del permiso. */
	tools?: readonly ToolRegistration[];
	/** Carpeta donde cada ejecución con herramientas recibe su propio directorio de trabajo. */
	workspaceRoot?: string;
	/** Primera espera tras un límite de uso; se duplica en cada límite seguido, hasta `limitMaxMs`. */
	limitBaseMs?: number;
	limitMaxMs?: number;
};

// ---------------------------------------------------------------------------------------------------------------
// Modelo simulado reproducible
// ---------------------------------------------------------------------------------------------------------------

/**
 * Guion de un agente de prueba. El mismo `SimSpec` produce siempre las mismas llamadas, argumentos y duraciones.
 *
 * Pasos (1-based): los impares son llamadas al modelo y los pares, rondas de herramientas.
 * - `steps`: pasos totales. Si `steps` es impar, la última llamada al modelo responde texto. Si es par, la ejecución
 *   termina al cerrar la última ronda de herramientas, sin otra llamada al modelo.
 * - `seed`: semilla de las duraciones.
 * - `stepMs`: rango [min, max] de la duración de cada paso. Por defecto [200, 800].
 * - `waits`: espera durable después del paso `afterStep`, con su clave y un plazo opcional (`timeoutMs`; 0 = sin plazo).
 *   Una espera tras el último paso termina la ejecución al despertar.
 * - `external`: rondas (pasos pares) que usan `sim_external`, un efecto externo no repetible.
 */
export type SimSpec = {
	steps: number | null;
	/** Agente real: modelo de pi-ai e instrucción inicial. Sin él, responde el modelo simulado. */
	agent?: AgentSpec;
	seed: number;
	stepMs?: [number, number];
	waits?: { afterStep: number; key: string; timeoutMs?: number }[];
	external?: number[];
};

/** Instrucciones de los agentes reales que no traen las suyas. */
const AGENT_INSTRUCTIONS =
	"Trabajas por pasos: cada llamada al modelo y cada llamada a una herramienta espera un permiso del scheduler, así " +
	"que entre una y otra puede pasar tiempo. Usa la herramienta `anotar` para dejar avances intermedios. Cuando " +
	"termines, responde con el resultado final.";

export type SimAction =
	| { kind: "tool"; step: number; modelMs: number; tool: "sim_work" | "sim_external"; toolMs: number }
	| { kind: "answer"; step: number; modelMs: number; text: string };

/** PRNG mulberry32: determinista y sin dependencias. */
function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Duración simulada del paso `step` (ms). Pura. */
export function simStepMs(spec: SimSpec, step: number): number {
	const [min, max] = spec.stepMs ?? [200, 800];
	const rand = mulberry32(Math.imul(spec.seed, 0x9e3779b1) ^ step);
	return Math.round(min + rand() * Math.max(0, max - min));
}

/** Qué responde el modelo simulado en el paso `step` (impar). Pura: depende solo de `spec` y `step`. */
export function simAction(spec: SimSpec, step: number): SimAction {
	const modelMs = simStepMs(spec, step);
	if (spec.steps !== null && step >= spec.steps) return { kind: "answer", step, modelMs, text: `Listo: ${spec.steps} pasos (semilla ${spec.seed}).` };
	const round = step + 1;
	return { kind: "tool", step, modelMs, tool: spec.external?.includes(round) ? "sim_external" : "sim_work", toolMs: simStepMs(spec, round) };
}

const SIM_PROVIDER = "sim";
const SIM_MODEL = "sim-1";
const SIM_PREFIX = "SIM:";

function validateSpec(spec: SimSpec): void {
	if (spec.steps === null ? !spec.agent : !Number.isInteger(spec.steps) || spec.steps < 1) throw new RangeError("steps debe ser un entero >= 1");
	if (!Number.isInteger(spec.seed)) throw new RangeError("seed debe ser un entero");
	const keys = new Set<string>();
	const after = new Set<number>();
	for (const w of spec.waits ?? []) {
		if (!(Number.isInteger(w.afterStep) && w.afterStep >= 1 && w.afterStep <= (spec.steps ?? Infinity))) throw new RangeError(`la espera ${w.key} está fuera de 1..steps`);
		if (keys.has(w.key) || after.has(w.afterStep)) throw new RangeError("esperas repetidas");
		keys.add(w.key);
		after.add(w.afterStep);
	}
	for (const s of spec.external ?? []) if (s % 2 !== 0) throw new RangeError("external solo admite pasos pares (rondas de herramientas)");
	if (spec.agent !== undefined) {
		const { provider, modelId, prompt } = spec.agent;
		if (!provider || !modelId || typeof prompt !== "string" || !prompt.trim()) throw new RangeError("el agente necesita modelo e instrucción");
	}
}

function specFromContext(messages: readonly Message[]): SimSpec {
	const first = messages.find((m) => m.role === "user");
	const text = typeof first?.content === "string" ? first.content : first?.content.find((c) => c.type === "text")?.text;
	if (text === undefined || !text.startsWith(SIM_PREFIX)) throw new Error("La conversación no tiene un guion SIM:");
	return JSON.parse(text.slice(SIM_PREFIX.length)) as SimSpec;
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(signal.reason);
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason ?? new Error("aborted"));
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/**
 * Proveedor de pi-ai con el modelo `sim/sim-1`. Cada respuesta se calcula a partir de la conversación: el guion está
 * en el primer mensaje del usuario, y el paso es 2 × (respuestas previas del asistente) + 1.
 */
export function simProvider(timeScale = 1): Provider {
	const core = createFauxCore({ api: "sim", provider: SIM_PROVIDER, models: [SIM_MODEL, "echo"].map(id => ({ id, contextWindow: 1_000_000 })) });
	const respond = async (modelId: string, context: TranscriptContext, options: SimpleStreamOptions | undefined): Promise<AssistantMessage> => {
		if (modelId === "echo") {
			const input = context.messages.findLast(message => message.role === "user");
			return fauxAssistantMessage(input ? messageText(input) : "");
		}
		// Casos de ejemplo: consulta sus registros, anota la conclusión y responde.
		const first = context.messages.find(m => m.role === "user");
		const example = first && exampleFor(messageText(first));
		if (example) {
			await sleep(1100 * timeScale, options?.signal);
			const n = context.messages.filter(m => m.role === "toolResult").length;
			if (n < example.lookups.length) return fauxAssistantMessage(fauxToolCall("consultar_registro", { referencia: example.lookups[n] }, { id: `registro_${n + 1}` }), { stopReason: "toolUse" });
			if (n === example.lookups.length) return fauxAssistantMessage(fauxToolCall("anotar", { texto: conclusion(example.id) }, { id: `nota_${n + 1}` }), { stopReason: "toolUse" });
			return fauxAssistantMessage(conclusion(example.id));
		}
		const spec = specFromContext(context.messages);
		const step = 2 * context.messages.filter((m) => m.role === "assistant").length + 1;
		const action = simAction(spec, step);
		await sleep(action.modelMs * timeScale, options?.signal);
		if (action.kind === "answer") return fauxAssistantMessage(action.text);
		return fauxAssistantMessage(fauxToolCall(action.tool, { step: step + 1, ms: Math.round(action.toolMs * timeScale) }, { id: `call_${step + 1}` }), {
			stopReason: "toolUse",
		});
	};
	// El núcleo faux consume una respuesta por solicitud; se encola una justo antes de cada una para que haya siempre
	// exactamente una, también con muchas conversaciones en paralelo.
	const stream: typeof core.stream = (model, context, options) => {
		core.appendResponses([(ctx, opts) => respond(model.id, ctx, opts)]);
		return core.stream(model, context, options);
	};
	const streamSimple: typeof core.streamSimple = (model, context, options) => {
		core.appendResponses([(ctx, opts) => respond(model.id, ctx, opts)]);
		return core.streamSimple(model, context, options);
	};
	return createProvider({
		id: SIM_PROVIDER,
		name: "Simulado",
		auth: { apiKey: { name: "Sim", resolve: async () => ({ auth: {} }) } },
		models: core.models,
		api: { stream, streamSimple, fetchDeferred: core.fetchDeferred, cancelDeferred: core.cancelDeferred },
	});
}

/** Colección con solo el modelo simulado. */
export function createSimModels(timeScale = 1): Models {
	const models = createModels();
	models.setProvider(simProvider(timeScale));
	return models;
}

// ---------------------------------------------------------------------------------------------------------------
// Estado durable propio
// ---------------------------------------------------------------------------------------------------------------

const EMPTY_STATE: ExecState = {
	execId: "",
	conversationId: 0 as ConversationId,
	phase: "created",
	step: 0,
	spec: { steps: 1, seed: 0 },
	meta: null,
	submissionId: null,
	gateTaskId: null,
	wait: null,
	waitedStep: null,
	wokenStep: null,
	lastGrant: null,
	abortReason: null,
	detail: null,
	seq: 0,
};

/** Estado de la ejecución, uno por conversación. */
const ExecDoc = defineDoc<ExecState>({
	kind: "sched.exec",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ ...EMPTY_STATE }),
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 32,
});

/** Ejecuciones no terminadas: `execId -> conversationId`. Es lo único que se recorre al reabrir. */
const IndexDoc = defineDoc<{ live: Record<string, ConversationId>; finished?: Record<string, ConversationId>; woken: Record<string, number> }>({
	kind: "sched.index",
	version: 1,
	scope: "session",
	initial: () => ({ live: {}, woken: {} }),
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 256,
});

/** Permiso para el siguiente paso, dirigido a la tarea `sched.gate`. */
const Permit = defineSignal({ name: "sched.permit", version: 1, schema: obj({ grantId: str() }) });
/** Despertar de una espera durable; `payload` es JSON serializado. */
const Wake = defineSignal({ name: "sched.wake", version: 1, schema: obj({ payload: str() }) });

/** Herramientas propias del scheduler, sin efectos fuera de la conversación. Las demás trabajan en una carpeta. */
const OWN_TOOLS: ReadonlySet<string> = new Set(["anotar", "consultar_registro"]);

/** Clave de la señal que despierta una espera por límite de uso. */
const LIMIT_KEY = "limite";

class Conflict extends Error {}

function copy(state: Readonly<ExecState>): ExecState {
	return JSON.parse(JSON.stringify(state)) as ExecState;
}

// ---------------------------------------------------------------------------------------------------------------
// Adaptador
// ---------------------------------------------------------------------------------------------------------------

export class PiDurableAdapter {
	readonly harness: Harness;
	readonly models: Models;
	/** Ejecuciones vivas encontradas al abrir, antes de autorizar nada. */
	readonly recovered: readonly ExecState[];
	#ctx: Context = BACKGROUND_CONTEXT;
	#listeners: Set<(event: DurableEvent) => void>;
	#watching = new Set<string>();
	#closed = false;
	#agentTools: readonly ToolRegistration[];
	#workspaceRoot: string | undefined;
	#now: () => number;
	#limitBaseMs: number;
	#limitMaxMs: number;
	#limitTask: LimitTaskDef;

	private constructor(
		harness: Harness,
		recovered: ExecState[],
		listeners: Set<(event: DurableEvent) => void>,
		parts: { models: Models; agentTools: readonly ToolRegistration[]; limitTask: LimitTaskDef; options: AdapterOptions },
	) {
		this.harness = harness;
		this.models = parts.models;
		this.recovered = recovered;
		this.#listeners = listeners;
		this.#agentTools = parts.agentTools;
		this.#workspaceRoot = parts.options.workspaceRoot;
		this.#limitTask = parts.limitTask;
		this.#now = parts.options.now ?? Date.now;
		this.#limitBaseMs = parts.options.limitBaseMs ?? 30_000;
		this.#limitMaxMs = parts.options.limitMaxMs ?? 15 * 60_000;
	}

	/**
	 * Abre (o crea) la base, reinstala la extensión y devuelve el adaptador con `recovered`: el estado durable de cada
	 * ejecución no terminada. Ninguna recibe un permiso nuevo hasta que el scheduler llame a `grant`. Las que estaban en
	 * `running` continúan su paso; las que estaban en `aborting` terminan de abortarse; las compuertas y las esperas
	 * siguen dormidas en sus señales y no ocupan nada.
	 */
	static async open(options: AdapterOptions = {}): Promise<PiDurableAdapter> {
		const storage = options.storage ?? (await openNodeSqliteStorage(options.path ?? "pi-durable.sqlite"));
		const listeners = new Set<(event: DurableEvent) => void>();
		if (options.onEvent) listeners.add(options.onEvent);
		const emit = (event: DurableEvent) => {
			for (const listener of [...listeners]) {
				try {
					listener(event);
				} catch {
					// Un listener que falla no debe romper un commit ya hecho.
				}
			}
		};
		const registry = createRegistry();
		const parts = schedulerExtension(emit, options.tools ?? []);
		registry.install(parts.extension);
		const models = options.models ?? createSimModels(options.simTimeScale ?? 1);
		const harness = await Harness.open(
			storage,
			{
				models,
				registry,
				// Los reintentos de Pi (3, con 2-8 s de espera) cubren fallos breves y llamadas cortadas por un reinicio, y
				// conservan el cupo. Si se agotan, o el error es un límite de plan que Pi no reintenta, `#limitWait` lo
				// vuelve una espera durable que sí lo libera.
				settings: { toolExecution: "sequential", afterFailedRun: "withdraw" },
				// Las herramientas de Pi (read, write, edit, bash) actúan en la carpeta de trabajo de su ejecución.
				...(options.workspaceRoot !== undefined
					? { env: ({ cwd }: { cwd?: string }) => new NodeExecutionEnv({ cwd: cwd ?? options.workspaceRoot! }) }
					: {}),
				...(options.onReport !== undefined ? { onReport: options.onReport } : {}),
				...(options.now !== undefined ? { now: options.now } : {}),
				...(options.setTimer !== undefined ? { setTimer: options.setTimer } : {}),
			},
			BACKGROUND_CONTEXT,
		);
		const recovered: ExecState[] = [];
		const index = await harness.snapshot(IndexDoc, BACKGROUND_CONTEXT);
		for (const conversationId of Object.values(index?.live ?? {})) {
			const state = await harness.snapshot(ExecDoc, conversationId, BACKGROUND_CONTEXT);
			if (state !== undefined) recovered.push(copy(state));
		}
		const adapter = new PiDurableAdapter(harness, recovered, listeners, { models, agentTools: parts.agentTools, limitTask: parts.limitTask, options });
		harness.resume();
		for (const state of recovered) {
			if (state.submissionId !== null) adapter.#watchFinish(state.execId, state.conversationId, state.submissionId);
			if (state.phase === "aborting") void adapter.abort(state.execId, state.abortReason ?? "restart").catch(() => {});
		}
		return adapter;
	}

	/** Suscribe un listener de eventos; devuelve la función para quitarlo. */
	subscribe(listener: (event: DurableEvent) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	/** Crea la ejecución sin iniciar nada. Idempotente por `execId` (devuelve la existente, sin cambiar su guion). */
	async create(execId: string, spec: SimSpec, meta: JsonValue = null): Promise<ExecState> {
		validateSpec(spec);
		const existing = await this.state(execId);
		if (existing !== undefined) return existing;
		const toolNames = spec.agent?.tools;
		// `consultar_registro` lee los casos de ejemplo: solo la reciben los agentes simulados.
		const available = this.#agentTools.filter(tool => spec.agent?.provider === SIM_PROVIDER || tool.name !== "consultar_registro");
		const tools = toolNames ? available.filter(tool => toolNames.includes(tool.name)) : available;
		// Carpeta propia para las ejecuciones que reciben herramientas del instalador. Es su punto de partida, no una jaula.
		let cwd: string | undefined;
		if (spec.agent && this.#workspaceRoot !== undefined && tools.some(tool => !OWN_TOOLS.has(tool.name))) {
			cwd = join(this.#workspaceRoot, execId);
			await mkdir(cwd, { recursive: true });
		}
		let created: ExecState | undefined;
		await this.harness.createConversation(
			{
				ownership: { kind: "ownerless" },
				agent: spec.agent
					? {
						model: { provider: spec.agent.provider, modelId: spec.agent.modelId },
						tools,
						modelTools: tools,
						instructions: spec.agent.instructions ?? AGENT_INSTRUCTIONS,
						...(cwd !== undefined ? { cwd } : {}),
					}
					: { model: { provider: SIM_PROVIDER, modelId: SIM_MODEL } },
				init: async (tx, conversationId) => {
					const index = await tx.doc(IndexDoc);
					if (index.live[execId] !== undefined) throw new Conflict(`La ejecución ${execId} ya existe`);
					index.live[execId] = conversationId;
					const doc = await tx.doc(ExecDoc, conversationId);
					Object.assign(doc, { ...EMPTY_STATE, execId, conversationId, spec, meta, seq: 1 });
					created = copy(doc);
				},
			},
			this.#ctx,
		);
		return created!;
	}

	/** Nombres de las herramientas que un agente real puede pedir. */
	get toolNames(): string[] {
		return this.#agentTools.filter(tool => tool.name !== "consultar_registro").map(tool => tool.name);
	}

	/** Estado durable actual; también de ejecuciones terminadas en este proceso. */
	async state(execId: string): Promise<ExecState | undefined> {
		const conversationId = await this.#conversationId(execId);
		return conversationId === undefined ? undefined : this.stateOf(conversationId);
	}

	/** Estado por conversación. */
	async stateOf(conversationId: ConversationId): Promise<ExecState | undefined> {
		const state = await this.harness.snapshot(ExecDoc, conversationId, this.#ctx);
		return state === undefined || state.execId === "" ? undefined : copy(state);
	}

	/** Ejecuciones no terminadas, con su fase. */
	async live(): Promise<ExecState[]> {
		const index = await this.harness.snapshot(IndexDoc, this.#ctx);
		const out: ExecState[] = [];
		for (const conversationId of Object.values(index?.live ?? {})) {
			const state = await this.stateOf(conversationId);
			if (state !== undefined) out.push(state);
		}
		return out;
	}

	/**
	 * Autoriza exactamente un paso. Válido en `created` (primer paso) o en `safe_point`. `grantId` hace el permiso
	 * idempotente: repetir el último id responde `duplicate` sin dar otro paso. Autorizar un paso confirma también que
	 * el scheduler ya consumió el despertar anterior (lo saca de `pendingWakes`).
	 */
	async grant(execId: string, grantId: string): Promise<GrantResult> {
		const conversationId = await this.#conversationId(execId);
		if (conversationId === undefined) return { ok: false, reason: "not_found" };
		const conversation = await this.harness.conversation(conversationId, this.#ctx);
		if (conversation === undefined) return { ok: false, reason: "not_found" };
		let event: DurableEvent | undefined;
		let admitted: SubmissionId | undefined;
		let result: GrantResult;
		try {
			result = await this.harness.commit(async (tx) => {
				const doc = await tx.doc(ExecDoc, conversationId);
				if (doc.lastGrant === grantId) return { ok: true, step: doc.step, duplicate: true } as const;
				if (TERMINAL_PHASES.has(doc.phase) || doc.phase === "aborting") throw new Conflict("closed");
				if (doc.phase === "created") {
					doc.submissionId = admitted = await conversation.admit(tx, {
						type: "input",
						content: doc.spec.agent ? doc.spec.agent.prompt : SIM_PREFIX + JSON.stringify(doc.spec),
						requestId: `exec:${execId}`,
					});
				} else if (doc.phase === "safe_point" && doc.retry) {
					// Tras un límite de uso: Pi retoma la conversación tal como quedó, sin otro mensaje.
					doc.submissionId = admitted = await conversation.admit(tx, { type: "continue" });
					doc.retry = false;
				} else if (doc.phase === "safe_point" && doc.gateTaskId !== null) {
					const delivered = await tx.signal(doc.gateTaskId as never, Permit, "go", { grantId });
					if (delivered !== "delivered") throw new Conflict("not_at_safe_point");
					doc.gateTaskId = null;
				} else {
					throw new Conflict("not_at_safe_point");
				}
				const index = await tx.doc(IndexDoc);
				if (index.woken[execId] !== undefined) delete index.woken[execId];
				doc.phase = "running";
				doc.step += 1;
				doc.lastGrant = grantId;
				doc.seq += 1;
				event = { type: "step_started", execId, step: doc.step, seq: doc.seq };
				return { ok: true, step: doc.step, duplicate: false } as const;
			}, this.#ctx);
		} catch (error) {
			if (!(error instanceof Conflict)) throw error;
			const phase = (await this.stateOf(conversationId))?.phase;
			return { ok: false, reason: error.message === "closed" ? "closed" : "not_at_safe_point", ...(phase ? { phase } : {}) };
		}
		if (event !== undefined) this.#emit(event);
		if (admitted !== undefined) this.#watchFinish(execId, conversationId, admitted);
		return result;
	}

	/**
	 * Despierta la espera durable vigente (o la de clave `key`) con `payload` JSON. En el mismo commit que entrega la
	 * señal a Pi se guarda el despertar pendiente `(execId, step)` (ver `pendingWakes`). Una segunda entrega responde
	 * `duplicate`.
	 */
	async signal(execId: string, payload: JsonValue = null, key?: string): Promise<WakeResult> {
		const conversationId = await this.#conversationId(execId);
		if (conversationId === undefined) return "not_found";
		let event: DurableEvent | undefined;
		let result: WakeResult;
		try {
			result = await this.harness.commit(async (tx) => {
				const doc = await tx.doc(ExecDoc, conversationId);
				if (doc.wait === null || (key !== undefined && doc.wait.key !== key)) throw new Conflict("not_waiting");
				const delivered = await tx.signal(doc.wait.taskId as never, Wake, doc.wait.key, { payload: JSON.stringify(payload) });
				// La tarea de la espera por límite registra ella misma el despertar (ver `schedulerExtension`).
				if (delivered === "delivered" && doc.phase === "waiting" && !doc.limit) {
					doc.phase = "resuming";
					doc.wokenStep = doc.step;
					(await tx.doc(IndexDoc)).woken[execId] = doc.step;
					doc.seq += 1;
					event = { type: "woken", execId, step: doc.step, key: doc.wait.key, seq: doc.seq };
				}
				return delivered;
			}, this.#ctx);
		} catch (error) {
			if (error instanceof Conflict) return "not_waiting";
			throw error;
		}
		if (event !== undefined) this.#emit(event);
		return result;
	}

	/**
	 * Despertares ya entregados a Pi que el scheduler quizá no registró (por ejemplo, si el proceso murió entre la
	 * señal y `scheduler.wake`). Se borran con `ackWake` o al autorizar el paso siguiente.
	 */
	async pendingWakes(): Promise<{ execId: string; step: number }[]> {
		const index = await this.harness.snapshot(IndexDoc, this.#ctx);
		return Object.entries(index?.woken ?? {}).map(([execId, step]) => ({ execId, step }));
	}

	/** Confirma que el scheduler registró el despertar `(execId, step)`. */
	async ackWake(execId: string, step: number): Promise<void> {
		await this.harness.commit(async (tx) => {
			const index = await tx.doc(IndexDoc);
			if (index.woken[execId] === step) delete index.woken[execId];
		}, this.#ctx);
	}

	/**
	 * Cancela la ejecución: impide nuevos pasos de inmediato, aborta el paso activo (o la espera) y resuelve cuando ya no
	 * queda actividad, con el evento `finished` (`aborted`). Sobre una ejecución terminada no hace nada.
	 */
	async abort(execId: string, reason = "cancel"): Promise<ExecState | undefined> {
		const conversationId = await this.#conversationId(execId);
		if (conversationId === undefined) return undefined;
		let started = true;
		let event: DurableEvent | undefined;
		let terminal = false;
		await this.harness.commit(async (tx) => {
			const doc = await tx.doc(ExecDoc, conversationId);
			if (TERMINAL_PHASES.has(doc.phase)) {
				terminal = true;
				return;
			}
			started = doc.submissionId !== null || doc.limit != null;
			if (doc.phase !== "aborting") {
				doc.phase = "aborting";
				doc.abortReason = reason;
				doc.seq += 1;
				event = { type: "aborting", execId, step: doc.step, reason, seq: doc.seq };
			}
		}, this.#ctx);
		if (terminal) return this.stateOf(conversationId);
		if (event !== undefined) this.#emit(event);
		if (started) {
			const conversation = await this.harness.conversation(conversationId, this.#ctx);
			// Retira la entrada, aborta la generación, las herramientas y las compuertas; resuelve cuando está ociosa.
			await conversation?.abort(this.#ctx);
		}
		await this.#finish(execId, conversationId, "aborted", reason);
		return this.stateOf(conversationId);
	}

	/** Tokens y costo acumulados de la ejecución, tal como los lleva Pi Durable. Los intentos fallidos también cuentan. */
	async usage(execId: string): Promise<RunUsage | undefined> {
		const id = await this.#conversationId(execId);
		if (id === undefined) return;
		const state = await this.harness.snapshot(UsageDoc, id, this.#ctx);
		if (state === undefined) return;
		const total: RunUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
		for (const usage of [...Object.values(state.models), ...Object.values(state.tools)]) {
			total.input += usage.input;
			total.output += usage.output;
			total.cacheRead += usage.cacheRead;
			total.cacheWrite += usage.cacheWrite;
			total.cost += usage.cost.total;
		}
		return total;
	}

	async lastAssistantMessage(execId: string): Promise<AssistantMessage | undefined> {
		const id = await this.#conversationId(execId);
		if (id === undefined) return;
		const conversation = await this.harness.conversation(id, this.#ctx);
		if (!conversation) return;
		let cursor: Parameters<Conversation["entries"]>[2];
		do {
			const page = await conversation.entries({ order: "descending" }, 16, cursor, this.#ctx);
			for (const entry of page.items) {
				const message = entry.model?.findLast(message => message.role === "assistant");
				if (message) return message;
			}
			cursor = page.next;
		} while (cursor !== undefined);
	}

	async chat(execId: string) {
        const state = await this.state(execId);
        if (!state) return null;
        const conv = await this.harness.conversation(state.conversationId, this.#ctx);
        if (!conv) return null;
        const items: Record<string, unknown>[] = [];
        let cursor: Parameters<Conversation["entries"]>[2];
        do {
            const page = await conv.entries({order:"ascending"}, 250, cursor, this.#ctx);
            for (const entry of page.items) for (const m of entry.model ?? []) {
                if (m.role === "system") continue;
                if (m.role === "toolResult") {
                    items.push({kind:"result", id:m.toolCallId, name:m.toolName, error:m.isError, details:m.details, duration:m.durationMs,
                        text:m.content.map(b=>b.type==="text"?b.text:"[Imagen]").join("\n")});
                } else if (typeof m.content === "string") items.push({kind:m.role,text:m.content});
                else for (const b of m.content) {
                    if (b.type==="text") items.push({kind:m.role,text:b.text});
                    else if (b.type==="toolCall") items.push({kind:"call",id:b.id,name:b.name,args:b.arguments});
                    else if (b.type==="image") items.push({kind:m.role,text:"[Imagen]"});
                }
            }
            cursor = page.next;
        } while(cursor !== undefined);
        const inbox = await this.harness.snapshot(InboxDoc,state.conversationId,this.#ctx);
        return {items,pending:inbox?.items.flatMap(i=>i.mode==="steer"&&typeof i.content==="string"?[i.content]:[])??[],
            phase:state.phase, model:state.spec.agent?.modelId??"sim/sim-1",
            // Motivo del fallo y espera pedida por el proveedor: sin ellos, una ejecución con modelo real falla o se detiene sin explicación.
            detail:state.phase==="failed"?state.detail:null, limit:state.limit?{until:state.limit.until,detail:state.limit.detail}:null,
            writable:!!state.submissionId&&!state.limit&&!TERMINAL_PHASES.has(state.phase)&&state.phase!=="aborting"};
    }

    async steer(execId:string,text:string,requestId:string) {
        const id=await this.#conversationId(execId);
        if (!id) return null;
        const conv=await this.harness.conversation(id,this.#ctx);
        if (!conv) return null;
        try {
            return await conv.commit(async tx=>{
                const d=await tx.doc(ExecDoc,id);
                const sub=d.submissionId ? await tx.submission(d.submissionId) : undefined;
                if (!sub || sub.status!=="placed" || d.limit || TERMINAL_PHASES.has(d.phase)||d.phase==="aborting") return null;
                return conv.admit(tx,{type:"input",content:text,whenBusy:"steer",whenIdle:"reject",requestId:"chat:"+requestId});
            },this.#ctx);
        } catch(err){if(err instanceof Error && err.name==="ConversationIdle") return null;throw err}
    }

	/** Mensajes guardados (sin los de sistema), para depurar y para comprobar que el simulador es reproducible. */
	async transcript(execId: string): Promise<{ role: string; text: string }[]> {
		const conversationId = await this.#conversationId(execId);
		if (conversationId === undefined) return [];
		const conversation = await this.harness.conversation(conversationId, this.#ctx);
		const out: { role: string; text: string }[] = [];
		let cursor: Parameters<Conversation["entries"]>[2];
		do {
			const page = await conversation!.entries({ order: "ascending" }, 500, cursor, this.#ctx);
			for (const entry of page.items) for (const m of entry.model ?? []) if (m.role !== "system") out.push({ role: m.role, text: messageText(m) });
			cursor = page.next;
		} while (cursor !== undefined);
		return out;
	}

	/**
	 * Espera hasta que `predicate` se cumpla sobre el estado durable de la ejecución. Revisa el estado al empezar y tras
	 * cada evento de esa ejecución, así que no se pierde una transición ocurrida antes de llamar.
	 */
	async until(execId: string, predicate: (state: ExecState) => boolean, signal?: AbortSignal): Promise<ExecState> {
		let wakeUp: (() => void) | undefined;
		let dirty = true;
		const unsubscribe = this.subscribe((event) => {
			if (event.execId !== execId) return;
			dirty = true;
			wakeUp?.();
		});
		const onAbort = () => wakeUp?.();
		signal?.addEventListener("abort", onAbort);
		try {
			for (;;) {
				if (signal?.aborted) throw signal.reason ?? new Error("aborted");
				if (this.#closed) throw new Error("Adaptador cerrado");
				if (dirty) {
					dirty = false;
					const state = await this.state(execId);
					if (state === undefined) throw new Error(`No existe ${execId}`);
					if (predicate(state)) {
						const gate = state.phase === "waiting" ? state.wait?.taskId :
							state.phase === "safe_point" ? state.gateTaskId : null;
						if (gate == null) return state;
						const task = await this.harness.commit(tx => tx.task(gate), this.#ctx);
						if (task?.state.status === "sleeping") return state;
						// El documento del hook precede al commit que estaciona la herramienta.
						// Conservar el cupo hasta que Pi confirme ese segundo commit.
						dirty = true;
						await new Promise<void>(resolve => setImmediate(resolve));
					}
				}
				if (!dirty) await new Promise<void>((resolve) => (wakeUp = resolve));
				wakeUp = undefined;
			}
		} finally {
			unsubscribe();
			signal?.removeEventListener("abort", onAbort);
		}
	}

	/** Espera a que la ejecución termine. */
	waitFinished(execId: string): Promise<ExecState> {
		return this.until(execId, (s) => TERMINAL_PHASES.has(s.phase));
	}

	async close(): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		await this.harness.close(this.#ctx);
	}

	#emit(event: DurableEvent): void {
		for (const listener of [...this.#listeners]) {
			try {
				listener(event);
			} catch {
				// ignorado
			}
		}
	}

	async #conversationId(execId: string): Promise<ConversationId | undefined> {
		const index = await this.harness.snapshot(IndexDoc, this.#ctx);
		return index?.live[execId] ?? index?.finished?.[execId];
	}

	#watchFinish(execId: string, conversationId: ConversationId, submissionId: SubmissionId): void {
		if (this.#watching.has(execId)) return;
		this.#watching.add(execId);
		void (async () => {
			try {
				const submission = await this.harness.submission(submissionId as never, this.#ctx);
				if (submission === undefined) return;
				const settled = await submission.wait(this.#ctx);
				// La respuesta se confirma antes de las tareas `afterRun` (la compuerta final puede seguir esperando).
				await (await this.harness.conversation(conversationId, this.#ctx))?.waitForIdle(this.#ctx);
				const current = await this.stateOf(conversationId);
				// El abort termina la ejecución por su cuenta, tras esperar a que cese la actividad.
				if (current === undefined || current.phase === "aborting") return;
				if (settled.status === "done") return await this.#finish(execId, conversationId, "done", null);
				const detail = typeof settled.detail === "string" ? settled.detail : "";
				if (current.spec.agent && settled.reason === "model_error" && esLimiteDeUso(detail)) {
					// Ya se registró (por ejemplo, al reabrir tras un reinicio).
					if (current.limit || current.retry || current.submissionId !== submissionId) return;
					return await this.#limitWait(execId, conversationId, submissionId, detail);
				}
				await this.#finish(execId, conversationId, "failed", detail ? `${settled.reason}: ${detail}` : (settled.reason ?? "unanswered"));
			} catch {
				// La espera se corta al cerrar el Harness; el próximo `open()` la retoma.
			} finally {
				this.#watching.delete(execId);
			}
		})();
	}

	/**
	 * Límite de uso del proveedor en el paso actual: en un solo commit crea la tarea `sched.limit`, que duerme hasta el
	 * vencimiento (o una señal `limite`), y deja la ejecución en `waiting` sin operaciones en curso. El scheduler libera
	 * el cupo. Al despertar, la tarea devuelve la ejecución al punto seguro del paso anterior con `retry`, y el próximo
	 * permiso repite el paso.
	 */
	async #limitWait(execId: string, conversationId: ConversationId, submissionId: SubmissionId, detail: string): Promise<void> {
		const conversation = await this.harness.conversation(conversationId, this.#ctx);
		if (conversation === undefined) return;
		let event: DurableEvent | undefined;
		await conversation.commit(async (tx) => {
			const doc = await tx.doc(ExecDoc, conversationId);
			if (doc.phase !== "running" || doc.submissionId !== submissionId || doc.limit) return;
			const hits = (doc.limitHits ?? 0) + 1;
			const until = this.#now() + Math.min(this.#limitMaxMs, this.#limitBaseMs * 2 ** (hits - 1));
			const taskId = await tx.createTask(this.#limitTask, { until }, { ownership: { kind: "conversation" } });
			doc.phase = "waiting";
			doc.wait = { taskId, key: LIMIT_KEY, until };
			doc.limit = { step: doc.step, until, detail };
			doc.limitHits = hits;
			doc.seq += 1;
			event = { type: "limited", execId, step: doc.step, until, detail, seq: doc.seq };
		}, this.#ctx);
		if (event !== undefined) this.#emit(event);
	}

	async #finish(execId: string, conversationId: ConversationId, outcome: "done" | "failed" | "aborted", detail: string | null): Promise<void> {
		let event: DurableEvent | undefined;
		await this.harness.commit(async (tx) => {
			const doc = await tx.doc(ExecDoc, conversationId);
			if (TERMINAL_PHASES.has(doc.phase)) return;
			doc.phase = outcome;
			doc.detail = detail;
			doc.gateTaskId = null;
			doc.wait = null;
			doc.seq += 1;
			const index = await tx.doc(IndexDoc);
			if (!index.finished) index.finished = {};
			index.finished[execId] = conversationId;
			delete index.live[execId];
			event = { type: "finished", execId, step: doc.step, outcome, detail, seq: doc.seq };
		}, this.#ctx);
		if (event !== undefined) this.#emit(event);
	}
}

// ---------------------------------------------------------------------------------------------------------------
// Integración de Pi Durable con el scheduler SQLite
// ---------------------------------------------------------------------------------------------------------------

export type AgentSpec = {
	/** Pausa de presentación por paso, exclusiva de los ejemplos del modelo local. */
	demoPauseMs?: number;
	provider: string;
	modelId: string;
	instructions?: string;
	tools?: string[];
	prompt: string;
}

/** Contexto que el scheduler pasa en cada paso. `stepMs`, `waitAfterStep` y `waitMs` configuran el agente simulado. */
export interface StepContext {
	id: string;
	step: number;
	signal: AbortSignal;
	priority: number;
	deadline: number | null;
	steps: number | null;
	agent?: AgentSpec | null;
	stepMs?: number;
	waitAfterStep?: number | null;
	waitMs?: number | null;
}

export type TurnRequest =
	| ({ kind: "application" } & Grant)
	| ({ kind: "batch"; steps: number } & StepContext);

export type StepResult = "completed" | "waiting" | "failed" | "finished" | "limited";

/** Despierta la ejecución en el scheduler; `true` si consumió una espera vigente (p. ej. `scheduler.wake`). */
export type WakeHandler = (id: string, step: number) => boolean;

/** Semilla estable a partir del id (FNV-1a de 32 bits). */
export function seedOf(id: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
	return h | 0;
}

/**
 * Coordina los permisos y las señales de Pi Durable:
 *
 * - `runStep`: autoriza exactamente el paso `step` (permiso idempotente `${id}#${step}`) y resuelve cuando Pi guardó
 *   el punto seguro (`completed`, también al terminar en el último paso), cuando quedó en espera durable (`waiting`) o
 *   cuando falló (`failed`). Si la ejecución aún sale de una espera, primero espera su punto seguro.
 * - `recoverStep`: `retry` solo si Pi prueba que el permiso de ese paso nunca se confirmó; `waiting` si Pi estacionó
 *   en ese paso; si el paso sigue activo, lo observa como `runStep`.
 * - Cancelación (`signal`): aborta la conversación en Pi y resuelve cuando cesa la actividad: `completed` si el paso
 *   ya tenía punto seguro, `failed` si no.
 * - Despertares: `signal(id, payload)` entrega la señal a Pi; el adaptador avisa a `connect(handler)` con
 *   `(id, step)`, también para los plazos que vencen solos. Los despertares no confirmados se repiten en `connect()` y
 *   tras cada paso que resuelve `waiting`; se borran cuando el handler devuelve `true`, al autorizar el paso siguiente
 *   o si el scheduler confirma un estado terminal.
 */
export class PiDurableRuntime {
	readonly adapter: PiDurableAdapter;
	#wake: WakeHandler | undefined;

	constructor(adapter: PiDurableAdapter) {
		this.adapter = adapter;
		adapter.subscribe((event) => {
			if (event.type === "woken") this.#deliver(event.execId, event.step);
		});
	}

	/** Conecta el despertar del scheduler y entrega los pendientes. Llamar tras construir el scheduler. */
	async connect(wake: WakeHandler): Promise<void> {
		this.#wake = wake;
		for (const { execId, step } of await this.adapter.pendingWakes()) await this.#deliver(execId, step);
	}

	async cancelParked(id: string): Promise<void> {
		await this.adapter.abort(id, "deadline");
	}

	validateAgent(request: Submission): AgentSpec {
		const agent = piAgent(request);
		if ((agent.provider === SIM_PROVIDER && agent.modelId === SIM_MODEL) || !this.adapter.models.getModel(agent.provider, agent.modelId)) {
			throw new InvalidSubmission(`Unavailable agent model: ${agent.provider}/${agent.modelId}`);
		}
		const available = this.adapter.toolNames;
		const missing = agent.tools.find(name => !available.includes(name));
		if (missing !== undefined) throw new InvalidSubmission(`Herramienta no disponible: ${missing}. Disponibles: ${available.join(", ")}.`);
		return agent;
	}

	/** Da un paso y, si el agente usa un modelo real, agrega al resultado el consumo acumulado de la ejecución. */
	async advance(grant: TurnRequest, recovering: boolean): Promise<Outcome> {
		const outcome = await this.#advance(grant, recovering);
		const provider = grant.kind === "batch" ? grant.agent?.provider : grant.agent.model.provider;
		if (provider === undefined || provider === SIM_PROVIDER) return outcome;
		const usage = await this.adapter.usage(grant.id);
		return usage ? { ...outcome, usage } : outcome;
	}

	async #advance(grant: TurnRequest, recovering: boolean): Promise<Outcome> {
		if (grant.kind === "batch") {
			const result = recovering ? await this.recoverStep(grant) : await this.runStep(grant);
			switch (result) {
				case "retry": case "limited": case "waiting": return { state: result };
				case "failed": return { state: "failed", error: "Simulator step failed" };
				case "finished": return { state: "completed", output: null };
				case "completed": return grant.step === grant.steps ? { state: "completed", output: null } : { state: "ready" };
			}
		}
		let agent: AgentSpec;
		try {
			agent = this.validateAgent(grant);
		} catch (error) {
			if (error instanceof InvalidSubmission) return { state: "failed", error: error.message };
			throw error;
		}
		const context = { id: grant.id, step: grant.step, steps: null, agent,
			priority: grant.priority, deadline: grant.deadlineAt ? Date.parse(grant.deadlineAt) : null, signal: grant.signal };
		const result = recovering ? await this.recoverStep(context) : await this.runStep(context);
		if (result === "retry" || result === "limited") return { state: result };
		if (result === "failed") return { state: "failed", error: (await this.adapter.state(grant.id))?.detail ?? "Pi Durable execution failed" };
		if (result === "finished") {
			const message = await this.adapter.lastAssistantMessage(grant.id);
			return { state: "completed", output: message ? messageText(message) : "" };
		}
		const state = result === "waiting" ? "waiting" : "ready";
		const model = this.adapter.models.getModel(agent.provider, agent.modelId);
		const ttl = model && getPromptCacheTtlMs(model, undefined);
		if (ttl) {
			const message = await this.adapter.lastAssistantMessage(grant.id);
			if (message && message.provider === agent.provider && message.model === agent.modelId &&
				(message.usage.cacheRead > 0 || message.usage.cacheWrite > 0)) {
				return { state, cacheExpiresAt: message.timestamp + ttl };
			}
		}
		return { state };
	}

	/** Entrega una señal externa a la espera vigente de `id`. */
	signal(id: string, payload: JsonValue = null, key?: string): Promise<WakeResult> {
		return this.adapter.signal(id, payload, key);
	}

	async runStep(context: StepContext): Promise<StepResult> {
		const { id, step } = context;
		let state = await this.adapter.state(id);
		if (state === undefined) {
			if (step !== 1) return "failed";
			const stepMs = context.stepMs ?? 1000;
			const waitAfter = context.waitAfterStep ?? null;
			state = await this.adapter.create(
				id,
				{
					steps: context.steps,
					seed: seedOf(id),
					stepMs: [stepMs, stepMs],
					waits: waitAfter !== null ? [{ afterStep: waitAfter, key: `wait-${waitAfter}`, timeoutMs: context.waitMs ?? 0 }] : [],
					...(context.agent ? { agent: context.agent } : {}),
				},
				{ priority: context.priority, deadline: context.deadline },
			);
		}
		if (context.signal.aborted) return this.#cancel(id, step);
		if (state.step < step) {
			// Si viene de una espera, primero debe llegar al punto seguro (sin permiso: no hace trabajo nuevo).
			try {
				state = await this.adapter.until(id, (s) => s.phase === "created" || s.phase === "safe_point" || TERMINAL_PHASES.has(s.phase) || s.phase === "aborting", context.signal);
			} catch {
				return this.#cancel(id, step);
			}
			if (state.step !== step - 1) return "failed";
			if (context.agent?.provider === SIM_PROVIDER && context.agent.demoPauseMs) {
				try { await sleep(context.agent.demoPauseMs, context.signal); }
				catch { return this.#cancel(id, step); }
			}
			const granted = await this.adapter.grant(id, `${id}#${step}`);
			if (!granted.ok) return "failed";
		}
		return this.#observe(context);
	}

	async recoverStep(context: StepContext): Promise<StepResult | "retry"> {
		const { id, step } = context;
		const state = await this.adapter.state(id);
		if (state === undefined) return context.signal.aborted ? "failed" : "retry";
		if (state.step < step) {
			if (state.phase === "created" || state.phase === "safe_point") return context.signal.aborted ? this.#cancel(id, step) : "retry";
			if (state.phase === "aborting" || TERMINAL_PHASES.has(state.phase)) return this.#cancel(id, step);
			// Saliendo de una espera: el paso no empezó; se repite cuando llegue al punto seguro.
			return context.signal.aborted ? this.#cancel(id, step) : "retry";
		}
		return this.#observe(context);
	}

	async #observe(context: StepContext): Promise<StepResult> {
		const { id, step } = context;
		const settled = (s: ExecState) =>
			s.step > step ||
			s.waitedStep === step ||
			s.limit?.step === step ||
			(s.step === step && (s.phase === "safe_point" || TERMINAL_PHASES.has(s.phase)));
		let state: ExecState;
		try {
			state = await this.adapter.until(id, settled, context.signal);
		} catch {
			return this.#cancel(id, step);
		}
		if (state.limit?.step === step) return "limited";
		if (state.waitedStep === step) {
			if (state.wokenStep === step) setImmediate(() => void this.#deliver(id, step));
			return state.phase === "failed" || (state.phase === "aborted" && state.step === step && state.wokenStep !== step) ? "failed" : "waiting";
		}
		if (state.phase === "failed" || state.phase === "aborted") return "failed";
		return state.phase === "done" && (context.steps === null || step < context.steps) ? "finished" : "completed";
	}

	/** Aborta en Pi y espera a que cese la actividad. */
	async #cancel(id: string, step: number): Promise<StepResult> {
		const before = await this.adapter.state(id);
		const checkpointed = before !== undefined && (before.step > step || (before.step === step && (before.phase === "safe_point" || before.phase === "done" || before.waitedStep === step)));
		await this.adapter.abort(id, "deadline");
		return checkpointed ? "completed" : "failed";
	}

	async #deliver(execId: string, step: number): Promise<void> {
		if (this.#wake === undefined) return;
		let consumed = false;
		try {
			consumed = this.#wake(execId, step);
		} catch {
			return;
		}
		const state = await this.adapter.state(execId);
		if (consumed || (state !== undefined && state.step > step)) await this.adapter.ackWake(execId, step);
	}
}

function messageText(m: Message): string {
	if (m.role === "user") return typeof m.content === "string" ? m.content : m.content.map((c) => (c.type === "text" ? c.text : "")).join("");
	if (m.role === "assistant")
		return m.content
			.map((c) => (c.type === "text" ? c.text : c.type === "toolCall" ? `${c.name}(${JSON.stringify(c.arguments)})` : ""))
			.join("");
	if (m.role === "toolResult") return m.content.map((c) => (c.type === "text" ? c.text : "")).join("");
	return "";
}

// ---------------------------------------------------------------------------------------------------------------
// Extensión de Pi: compuerta en el punto seguro y herramientas del simulador
// ---------------------------------------------------------------------------------------------------------------

/** Qué hacer al cerrar el paso `doc.step`. */
type Settle = { kind: "wait"; key: string; until: number | null } | { kind: "permit" } | { kind: "finish" } | { kind: "aborting" };

/**
 * Cierra el paso actual dentro de un commit de Pi: primero la espera durable configurada tras ese paso (si aún no se
 * hizo), luego el punto seguro, que duerme hasta el permiso del siguiente paso, o el fin si era el último. `taskId` es
 * la tarea (compuerta o herramienta) que va a dormir: a ella se dirigen las señales.
 */
async function settleStep(tx: Tx, conversationId: ConversationId, taskId: TaskId, now: number, events: DurableEvent[], final = false): Promise<Settle> {
	const doc = await tx.doc(ExecDoc, conversationId);
	if (doc.phase === "aborting") return { kind: "aborting" };
	const k = doc.step;
	const wait = doc.spec.waits?.find((w) => w.afterStep === k);
	if (wait !== undefined && doc.waitedStep !== k) {
		const until = wait.timeoutMs !== undefined && wait.timeoutMs > 0 ? now + wait.timeoutMs : null;
		doc.phase = "waiting";
		doc.wait = { taskId, key: wait.key, until };
		doc.waitedStep = k;
		doc.gateTaskId = null;
		doc.seq += 1;
		events.push({ type: "waiting", execId: doc.execId, step: k, key: wait.key, until, seq: doc.seq });
		return { kind: "wait", key: wait.key, until };
	}
	if (wait !== undefined && doc.wokenStep !== k && doc.wait !== null &&
		(doc.wait.until === null || doc.wait.until > now)) {
		// Reejecución después del commit del documento y antes de registrar el sueño.
		return { kind: "wait", key: doc.wait.key, until: doc.wait.until };
	}
	if (wait !== undefined && doc.wokenStep !== k) {
		// Despertó por el plazo: el despertar no pasó por `signal()`.
		doc.wokenStep = k;
		(await tx.doc(IndexDoc)).woken[doc.execId] = k;
		doc.seq += 1;
		events.push({ type: "woken", execId: doc.execId, step: k, key: wait.key, seq: doc.seq });
	}
	doc.wait = null;
	doc.limitHits = 0;
	// `final`: el modelo ya respondió (un agente real puede terminar antes de agotar sus pasos).
	if (final || (doc.spec.steps !== null && k >= doc.spec.steps)) return { kind: "finish" };
	doc.phase = "safe_point";
	doc.gateTaskId = taskId;
	doc.seq += 1;
	events.push({ type: "safe_point", execId: doc.execId, step: k, seq: doc.seq });
	return { kind: "permit" };
}

function sleepFor(settle: Settle): { signals: SignalKey<unknown>[]; until?: number } {
	if (settle.kind === "wait") return { signals: [Wake.key(settle.key)], ...(settle.until !== null ? { until: settle.until } : {}) };
	return { signals: [Permit.key("go")] };
}

function schedulerExtension(emit: (event: DurableEvent) => void, installed: readonly ToolRegistration[]) {
	/**
	 * Compuerta de tarea. `afterTools` la crea al terminar cada ronda (paso par) y `afterRun` tras la respuesta final
	 * (paso impar). Cierra el paso con `settleStep` en el mismo commit en que se duerme. Tras una ronda, el permiso deja
	 * pasar a la siguiente llamada al modelo; si era el último paso, termina la ejecución sin otra llamada.
	 */
	const Gate = defineTask<{ final: boolean }, { phase: "settle" } | { phase: "pass" }, AfterToolsDecision | null>({
		name: "sched.gate",
		version: 1,
		initial: () => ({ phase: "settle" }),
		phases: {
			settle: async (task, runtime, context) => {
				const events: DurableEvent[] = [];
				await runtime.commit(async (tx) => {
					const settle = await settleStep(tx, runtime.conversationId, task.id, runtime.now(), events, task.input.final);
					if (settle.kind === "aborting") return { status: "terminal", outcome: { status: "aborted" } };
					if (settle.kind === "finish") return { status: "terminal", outcome: { status: "completed", result: task.input.final ? null : { terminate: true } } };
					// Tras una espera se vuelve a `settle`, que pasa al punto seguro.
					return { status: "sleeping", ...sleepFor(settle), checkpoint: { phase: settle.kind === "wait" ? "settle" : "pass" } };
				}, context);
				for (const event of events) emit(event);
			},
			// `grant` ya marcó `running` en el commit que entregó el permiso.
			pass: (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context),
		},
		abort: (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});

	/**
	 * Compuerta de herramienta. Antes de ejecutarse, la llamada se estaciona en el punto seguro que dejó el paso anterior
	 * y solo corre al recibir el permiso. Así ninguna herramienta corre sin su permiso, sea del simulador, de Pi o de
	 * un servidor MCP: el scheduler no necesita saber qué hace. Entre el commit del punto seguro y el estacionamiento
	 * solo queda devolver el park; si el proceso muere ahí, Pi no ejecuta nada externo (la llamada se repite si es
	 * `replay: "safe"`, o termina `interrupted` si no).
	 */
	const gate = (tool: ToolRegistration): ToolRegistration => ({
		...tool,
		execute: async (args, api, context) => {
			const permit = await api.readSignal(Permit, "go", context);
			if (permit?.kind !== "value") {
				const events: DurableEvent[] = [];
				const settle = await api.commit((tx) => settleStep(tx, api.conversationId, api.taskId, api.now(), events), context);
				for (const event of events) emit(event);
				if (settle.kind === "aborting") return { output: [{ type: "text", text: "cancelada" }], isError: true };
				if (settle.kind === "finish") return { output: [{ type: "text", text: "sin pasos restantes" }], control: { terminate: true } };
				return { kind: "sleep", ...sleepFor(settle), checkpoint: {} };
			}
			return tool.execute(args, api, context);
		},
	});
	// `args` llega validado por el esquema de cada herramienta.
	const gatedTool = <P extends object>(name: string, description: string, parameters: P, replaySafe: boolean, run: (args: any, signal: AbortSignal | undefined) => Promise<string>) =>
		gate(defineTool({
			name,
			description,
			parameters,
			...(replaySafe ? { replay: "safe" as const } : {}),
			execute: async (args, _api, context) => ({ output: [{ type: "text", text: await run(args, context.abortSignal) }] }),
		}) as ToolRegistration);
	const simParams = obj({ step: num(), ms: num() });
	const simRun = (external: boolean) => async (args: { step: number; ms: number }, signal: AbortSignal | undefined) => {
		await sleep(args.ms, signal);
		return external ? `efecto externo del paso ${args.step}` : `paso ${args.step}: ${args.ms} ms`;
	};
	/** Herramienta de los agentes reales: guarda un avance en la conversación. Sin efectos externos. */
	const consultar = gatedTool("consultar_registro","Consulta un registro ficticio del conjunto de ejemplo.",obj({ referencia:str() }),true,async ({referencia})=>JSON.stringify(evidence(referencia)??{error:"Sin registro"}));
	const anotar = gatedTool("anotar", "Registra un avance intermedio del trabajo.", obj({ texto: str() }), true, async ({ texto }: { texto: string }) => `Anotado: ${texto}`);

	/**
	 * Espera por límite de uso (ver `PiDurableAdapter.#limitWait`). Duerme hasta `until` o la señal `limite`; al
	 * despertar devuelve la ejecución al punto seguro del paso anterior con `retry`, para que el próximo permiso repita
	 * el paso con un `continue` de Pi.
	 */
	const Limit = defineTask<{ until: number }, { phase: "sleep" } | { phase: "wake" }, null>({
		name: "sched.limit",
		version: 1,
		initial: () => ({ phase: "sleep" }),
		phases: {
			sleep: (task, runtime, context) =>
				runtime.commit(() => ({ status: "sleeping", signals: [Wake.key(LIMIT_KEY)], until: task.input.until, checkpoint: { phase: "wake" } }), context),
			wake: async (task, runtime, context) => {
				let event: DurableEvent | undefined;
				await runtime.commit(async (tx) => {
					const doc = await tx.doc(ExecDoc, runtime.conversationId);
					if (doc.phase === "waiting" && doc.limit && doc.wait?.taskId === task.id) {
						const step = doc.limit.step - 1;
						doc.step = step;
						doc.phase = "safe_point";
						doc.retry = true;
						doc.lastGrant = null;
						doc.wait = null;
						doc.limit = null;
						doc.gateTaskId = null;
						(await tx.doc(IndexDoc)).woken[doc.execId] = step;
						doc.seq += 1;
						event = { type: "woken", execId: doc.execId, step, key: LIMIT_KEY, seq: doc.seq };
					}
					return { status: "terminal", outcome: { status: "completed", result: null } };
				}, context);
				if (event !== undefined) emit(event);
			},
		},
		abort: (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});

	const reserved = new Set(["anotar", "consultar_registro", "sim_work", "sim_external"]);
	const clash = installed.find(tool => reserved.has(tool.name));
	if (clash) throw new RangeError(`La herramienta ${clash.name} usa un nombre reservado del scheduler.`);
	const extra = installed.map(gate);

	const extension = defineExtension({
		name: "scheduler",
		tasks: [Gate, Limit],
		tools: [
			consultar,
			gatedTool("sim_work", "Trabajo simulado de un paso, sin efectos externos.", simParams, true, simRun(false)),
			gatedTool("sim_external", "Efecto externo simulado que no es seguro repetir.", simParams, false, simRun(true)),
			anotar,
			...extra,
		],
		hooks: [
			hook(GenerationTask, {
				afterTools: () => ({ tasks: [hookTask(Gate, { final: false })] }),
				afterRun: () => ({ tasks: [hookTask(Gate, { final: true })] }),
			}),
		],
	});
	return { extension, agentTools: [anotar, consultar, ...extra] as readonly ToolRegistration[], limitTask: Limit };
}

type LimitTaskDef = ReturnType<typeof schedulerExtension>["limitTask"];
