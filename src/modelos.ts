/**
 * Modelos reales y credenciales (REQUISITOS.md, requisito 8).
 *
 * - `ArchivoCredenciales`: `CredentialStore` de pi-ai guardado en un JSON con permisos 0600 dentro de `DATA_DIR`,
 *   que está fuera del repositorio (`.gitignore`). Pi Durable solo guarda el nombre del modelo de cada conversación y
 *   lee `models` en cada llamada, así que las credenciales nunca entran en el estado durable y se pueden cambiar sin
 *   tocar las ejecuciones.
 * - `crearModelos`: el modelo simulado más los proveedores reales de `PROVEEDORES`.
 * - `proveedorDeCuenta`: otra cuenta del mismo proveedor (por ahora, OpenAI). pi-ai guarda una credencial por
 *   proveedor, así que cada cuenta extra es un proveedor más con id `openai~nombre` y su propia credencial.
 * - `Credenciales`: lo que la página necesita: estado por proveedor, guardar una API key, iniciar sesión por OAuth
 *   (solo donde el proveedor permite usar la suscripción en herramientas de terceros) y cerrar sesión.
 * - `esLimiteDeUso`: si el error de un modelo es un límite de uso o una saturación pasajera, que el scheduler trata
 *   como espera durable.
 */
import { randomUUID } from "node:crypto";
import { chmod, readFile, rename, writeFile } from "node:fs/promises";
import type { ApiKeyAuth, AuthContext, AuthEvent, AuthPrompt, Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai";
import { createModels, type MutableModels, type Provider } from "@earendil-works/pi-ai/models";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { mistralProvider } from "@earendil-works/pi-ai/providers/mistral";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { simProvider } from "./durable.ts";

export { esLimiteDeUso } from "./limites.ts";

/**
 * Proveedores reales y si se ofrece iniciar sesión con la suscripción. Anthropic prohíbe usar los tokens de Claude
 * Pro/Max fuera de sus productos, así que solo admite API key aunque pi-ai traiga ese OAuth. "Sign in with ChatGPT"
 * está pensado para herramientas de terceros. El OAuth de OpenRouter crea una API key normal.
 */
export const PROVEEDORES = [
	{ id: "openai", crear: openaiProvider, suscripcion: "permitida", multicuenta: true },
	{ id: "anthropic", crear: anthropicProvider, suscripcion: "prohibida", multicuenta: false },
	{ id: "google", crear: googleProvider, suscripcion: "no_aplica", multicuenta: false },
	{ id: "mistral", crear: mistralProvider, suscripcion: "no_aplica", multicuenta: false },
	{ id: "openrouter", crear: openrouterProvider, suscripcion: "permitida", multicuenta: false },
] as const;

type Base = (typeof PROVEEDORES)[number];
const OAUTH = new Set<string>(PROVEEDORES.filter((p) => p.suscripcion === "permitida").map((p) => p.id));

// ---------------------------------------------------------------------------------------------------------------
// Varias cuentas del mismo proveedor
// ---------------------------------------------------------------------------------------------------------------

/** Separa el proveedor base de la cuenta en `openai~trabajo`. La cuenta principal (`openai`) no lleva nombre. */
const SEPARADOR = "~";
/** Minúsculas, cifras y guiones: no puede chocar con claves del JSON (`__proto__`) ni con la `/` de `proveedor/modelo`. */
const NOMBRE_CUENTA = /^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/;
export const MAX_CUENTAS = 20;

/** `{ base, cuenta }` de un id de proveedor válido, o `undefined`. La cuenta principal tiene `cuenta: null`. */
export function separarCuenta(id: unknown): { base: Base; cuenta: string | null } | undefined {
	if (typeof id !== "string") return undefined;
	const corte = id.indexOf(SEPARADOR);
	const base = PROVEEDORES.find((p) => p.id === (corte === -1 ? id : id.slice(0, corte)));
	if (!base) return undefined;
	if (corte === -1) return { base, cuenta: null };
	const cuenta = id.slice(corte + 1);
	return base.multicuenta && NOMBRE_CUENTA.test(cuenta) ? { base, cuenta } : undefined;
}

/** Contexto de auth sin variables de entorno ni archivos: una cuenta extra solo usa la credencial que se le guardó. */
const SIN_ENTORNO: AuthContext = { env: async () => undefined, fileExists: async () => false };

function soloGuardada(apiKey: ApiKeyAuth): ApiKeyAuth {
	return {
		name: apiKey.name,
		...(apiKey.login ? { login: apiKey.login.bind(apiKey) } : {}),
		...(apiKey.check ? { check: (input) => apiKey.check!({ ...input, ctx: SIN_ENTORNO }) } : {}),
		resolve: (input) => apiKey.resolve({ ...input, ctx: SIN_ENTORNO }),
	};
}

/**
 * Otra cuenta de `base`, con id `base~nombre`. `Models` busca la credencial y renueva el OAuth por id de proveedor,
 * así que cada cuenta tiene su credencial y su renovación aparte. Sus modelos se publican con el id de la cuenta
 * (así `Models` elige la credencial correcta) y se devuelven con el id original justo antes de llamar a la API, que
 * decide por `model.provider === "openai"` si la credencial es una API key o un token de ChatGPT.
 */
export function proveedorDeCuenta(base: Provider, nombre: string): Provider {
	if (!NOMBRE_CUENTA.test(nombre)) throw new RangeError("Nombre de cuenta inválido.");
	const id = base.id + SEPARADOR + nombre;
	const deCuenta = <M extends { provider: string }>(m: M): M => ({ ...m, provider: id });
	const original = <M extends { provider: string }>(m: M): M => {
		if (m.provider !== id) throw new Error(`El modelo ${m.provider} no es de la cuenta ${id}.`);
		return { ...m, provider: base.id };
	};
	const deCuentaLista = <M extends { provider: string }>(lista: readonly M[]) => lista.map(deCuenta);
	const auth = {
		...(base.auth.apiKey ? { apiKey: soloGuardada(base.auth.apiKey) } : {}),
		...(base.auth.oauth ? { oauth: base.auth.oauth } : {}),
	};
	const cuenta: Provider = {
		id,
		name: `${base.name} · ${nombre}`,
		...(base.baseUrl ? { baseUrl: base.baseUrl } : {}),
		...(base.headers ? { headers: base.headers } : {}),
		auth,
		getModels: () => deCuentaLista(base.getModels()),
		...(base.getAllModels ? { getAllModels: () => deCuentaLista(base.getAllModels!()) } : {}),
		...(base.filterModels ? { filterModels: (lista, credential) => deCuentaLista(base.filterModels!(lista.map(original), credential)) } : {}),
		...(base.filterAllModels ? { filterAllModels: (lista, credential) => deCuentaLista(base.filterAllModels!(lista.map(original), credential)) } : {}),
		stream: (model, context, options) => base.stream(original(model), context, options),
		streamSimple: (model, context, options) => base.streamSimple(original(model), context, options),
		...(base.fetchDeferred ? { fetchDeferred: (model, handle, options) => base.fetchDeferred!(original(model), handle, options) } : {}),
		...(base.cancelDeferred ? { cancelDeferred: (model, handle, options) => base.cancelDeferred!(original(model), handle, options) } : {}),
		...(base.generateImages ? { generateImages: (model, context, options) => base.generateImages!(original(model), context, options) } : {}),
		...(base.classify ? { classify: (model, context, options) => base.classify!(original(model), context, options) } : {}),
	};
	return cuenta;
}

// ---------------------------------------------------------------------------------------------------------------
// Almacén en archivo
// ---------------------------------------------------------------------------------------------------------------

type Contenido = Record<string, Credential>;

/** `CredentialStore` en un JSON 0600. Serializa las escrituras en el proceso y reemplaza el archivo de forma atómica. */
export class ArchivoCredenciales implements CredentialStore {
	readonly #ruta: string;
	#cadena: Promise<unknown> = Promise.resolve();

	constructor(ruta: string) {
		this.#ruta = ruta;
	}

	async #leer(): Promise<Contenido> {
		try {
			const datos = JSON.parse(await readFile(this.#ruta, "utf8")) as unknown;
			return datos && typeof datos === "object" && !Array.isArray(datos) ? (datos as Contenido) : {};
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
			throw error;
		}
	}

	async #escribir(contenido: Contenido): Promise<void> {
		const temporal = `${this.#ruta}.${process.pid}.tmp`;
		await writeFile(temporal, JSON.stringify(contenido, null, 2), { mode: 0o600 });
		await chmod(temporal, 0o600);
		await rename(temporal, this.#ruta);
	}

	#enCola<T>(trabajo: () => Promise<T>): Promise<T> {
		const resultado = this.#cadena.then(trabajo, trabajo);
		this.#cadena = resultado.catch(() => {});
		return resultado;
	}

	async read(providerId: string): Promise<Credential | undefined> {
		return (await this.#leer())[providerId];
	}

	async list(): Promise<readonly CredentialInfo[]> {
		return Object.entries(await this.#leer()).map(([providerId, c]) => ({ providerId, type: c.type }));
	}

	modify(providerId: string, fn: (current: Credential | undefined) => Promise<Credential | undefined>): Promise<Credential | undefined> {
		return this.#enCola(async () => {
			const contenido = await this.#leer();
			const nueva = await fn(contenido[providerId]);
			if (nueva === undefined) delete contenido[providerId];
			else contenido[providerId] = nueva;
			await this.#escribir(contenido);
			return nueva;
		});
	}

	delete(providerId: string): Promise<void> {
		return this.#enCola(async () => {
			const contenido = await this.#leer();
			if (!(providerId in contenido)) return;
			delete contenido[providerId];
			await this.#escribir(contenido);
		});
	}
}

/** El modelo simulado `sim/sim-1` más los proveedores de `PROVEEDORES`, con las credenciales de `credentials`. */
export function crearModelos(options: { credentials?: CredentialStore; simTimeScale?: number } = {}): MutableModels {
	const models = createModels(options.credentials ? { credentials: options.credentials } : {});
	models.setProvider(simProvider(options.simTimeScale ?? 1));
	for (const proveedor of PROVEEDORES) models.setProvider(proveedor.crear());
	return models;
}

/** Registra la cuenta `id` (`openai~trabajo`) si aún no existe. */
function registrarCuenta(models: MutableModels, id: string): void {
	if (models.getProvider(id)) return;
	const partes = separarCuenta(id);
	if (!partes?.cuenta) throw new RangeError("Cuenta inválida.");
	models.setProvider(proveedorDeCuenta(partes.base.crear(), partes.cuenta));
}

/**
 * Registra las cuentas extra que tienen credencial guardada. Llamarla antes de abrir Pi Durable, para que las
 * ejecuciones recuperadas encuentren el proveedor de su cuenta.
 */
export async function registrarCuentasGuardadas(models: MutableModels, store: CredentialStore): Promise<string[]> {
	const ids = (await store.list()).map((c) => c.providerId).filter((id) => separarCuenta(id)?.cuenta);
	for (const id of ids) registrarCuenta(models, id);
	return ids;
}

// ---------------------------------------------------------------------------------------------------------------
// Gestión desde la página
// ---------------------------------------------------------------------------------------------------------------

export type EstadoProveedor = {
	/** `openai` o, para una cuenta extra, `openai~trabajo`. */
	id: string;
	nombre: string;
	base: string;
	/** Nombre de la cuenta extra, o `null` en la cuenta principal. */
	cuenta: string | null;
	/** Si el proveedor admite añadir más cuentas. */
	multicuenta: boolean;
	/** Tipo de la credencial guardada, o `env` si solo hay una variable de entorno. Nunca el secreto. */
	credencial: Credential["type"] | "env" | null;
	suscripcion: (typeof PROVEEDORES)[number]["suscripcion"];
	modelos: { id: string; nombre: string }[];
};

export type EstadoLogin = {
	proveedor: string;
	estado: "en_curso" | "listo" | "error";
	eventos: AuthEvent[];
	pregunta: { tipo: AuthPrompt["type"]; mensaje: string; opciones?: { id: string; label: string }[] } | null;
	error?: string;
};

type LoginEnCurso = EstadoLogin & { responder?: (valor: string) => void; cancelar: AbortController };

export class Credenciales {
	readonly models: MutableModels;
	readonly #store: CredentialStore;
	readonly #dispositivo: () => string;
	#login: LoginEnCurso | null = null;

	constructor(models: MutableModels, store: CredentialStore, dispositivo: () => string = () => randomUUID()) {
		this.models = models;
		this.#store = store;
		this.#dispositivo = dispositivo;
	}

	/** Id de un proveedor o cuenta ya registrados. */
	#proveedor(id: unknown): string {
		if (!separarCuenta(id) || !this.models.getProvider(id as string)) throw new RangeError("Proveedor desconocido.");
		return id as string;
	}

	/** Como `#proveedor`, pero registra la cuenta extra si es nueva (al guardar una clave o iniciar sesión). */
	#proveedorOCuentaNueva(id: unknown): string {
		const partes = separarCuenta(id);
		if (!partes) throw new RangeError(typeof id === "string" && id.includes(SEPARADOR) ? "Nombre de cuenta inválido: usa minúsculas, cifras y guiones (hasta 24)." : "Proveedor desconocido.");
		const ref = id as string;
		if (partes.cuenta && !this.models.getProvider(ref)) {
			const existentes = this.#cuentas().filter((c) => c.startsWith(partes.base.id + SEPARADOR)).length;
			if (existentes >= MAX_CUENTAS) throw new RangeError(`Como máximo ${MAX_CUENTAS} cuentas extra por proveedor.`);
			registrarCuenta(this.models, ref);
		}
		return ref;
	}

	/** Ids de las cuentas extra registradas. */
	#cuentas(): string[] {
		return this.models.getProviders().map((p) => p.id).filter((id) => separarCuenta(id)?.cuenta);
	}

	/** Quita del registro una cuenta extra sin credencial guardada (un login fallido o una cuenta desconectada). */
	async #olvidarSiVacia(id: string): Promise<void> {
		if (!separarCuenta(id)?.cuenta) return;
		if (this.#login?.estado === "en_curso" && this.#login.proveedor === id) return;
		if (await this.#store.read(id)) return;
		this.models.deleteProvider(id);
	}

	async estado(): Promise<{ proveedores: EstadoProveedor[]; login: EstadoLogin | null }> {
		const guardadas = new Map((await this.#store.list()).map((c) => [c.providerId, c.type]));
		const ids = [...PROVEEDORES.map((p) => p.id as string), ...this.#cuentas().sort()];
		const proveedores = await Promise.all(
			ids.map(async (id): Promise<EstadoProveedor> => {
				const { base, cuenta } = separarCuenta(id)!;
				const provider = this.models.getProvider(id)!;
				let credencial: EstadoProveedor["credencial"] = guardadas.get(id) ?? null;
				if (credencial === null) credencial = (await this.models.checkAuth(id).catch(() => undefined)) ? "env" : null;
				const modelos = credencial ? this.models.getModels(id).map((m) => ({ id: m.id, nombre: m.name || m.id })) : [];
				return { id, nombre: provider.name, base: base.id, cuenta, multicuenta: base.multicuenta, credencial, suscripcion: base.suscripcion, modelos };
			}),
		);
		const login = this.#login && { proveedor: this.#login.proveedor, estado: this.#login.estado, eventos: this.#login.eventos, pregunta: this.#login.pregunta, ...(this.#login.error ? { error: this.#login.error } : {}) };
		return { proveedores, login };
	}

	async guardarClave(proveedor: unknown, clave: unknown): Promise<void> {
		if (typeof clave !== "string" || !clave.trim() || clave.length > 4096) throw new RangeError("Clave inválida.");
		const id = this.#proveedorOCuentaNueva(proveedor);
		try {
			await this.#store.modify(id, async () => ({ type: "api_key", key: clave.trim() }));
		} finally {
			await this.#olvidarSiVacia(id);
		}
	}

	async cerrarSesion(proveedor: unknown): Promise<void> {
		const id = this.#proveedor(proveedor);
		await this.models.logout(id);
		await this.#olvidarSiVacia(id);
	}

	/** Inicia el OAuth del proveedor. Responde enseguida; la página sigue el avance con `estado()`. */
	iniciarLogin(proveedor: unknown): void {
		const partes = separarCuenta(proveedor);
		if (partes && !OAUTH.has(partes.base.id)) throw new RangeError("Este proveedor no permite usar la suscripción en herramientas de terceros.");
		if (this.#login?.estado === "en_curso") throw new RangeError("Ya hay un inicio de sesión en curso.");
		const id = this.#proveedorOCuentaNueva(proveedor);
		const cancelar = new AbortController();
		const login: LoginEnCurso = { proveedor: id, estado: "en_curso", eventos: [], pregunta: null, cancelar };
		this.#login = login;
		void this.models
			.login(id, "oauth", {
				signal: cancelar.signal,
				notify: (evento) => void login.eventos.push(evento),
				prompt: (pregunta) =>
					new Promise<string>((resolve, reject) => {
						const opciones = pregunta.type === "select" ? pregunta.options.map((o) => ({ id: o.id, label: o.label })) : undefined;
						login.pregunta = { tipo: pregunta.type, mensaje: pregunta.message, ...(opciones ? { opciones } : {}) };
						const terminar = () => {
							login.pregunta = null;
							login.responder = undefined;
						};
						login.responder = (valor) => {
							terminar();
							resolve(valor);
						};
						// `manual_code` compite con el servidor local de callback: si este gana, la pregunta se cancela.
						pregunta.signal?.addEventListener("abort", () => {
							terminar();
							reject(pregunta.signal!.reason);
						}, { once: true });
					}),
			}, { getDeviceId: this.#dispositivo })
			.then(() => {
				login.estado = "listo";
			})
			.catch((error: unknown) => {
				login.estado = "error";
				login.error = cancelar.signal.aborted ? "Cancelado." : error instanceof Error ? error.message : String(error);
			})
			.finally(() => {
				login.pregunta = null;
				void this.#olvidarSiVacia(id);
			});
	}

	responderLogin(valor: unknown): void {
		if (typeof valor !== "string" || valor.length > 8192) throw new RangeError("Respuesta inválida.");
		if (!this.#login?.responder) throw new RangeError("No hay ninguna pregunta pendiente.");
		this.#login.responder(valor);
	}

	cancelarLogin(): void {
		this.#login?.cancelar.abort(new Error("Cancelado."));
	}

	/** Valida `proveedor/modelo` para un lote: debe existir y tener credencial. */
	async validarModelo(ref: unknown): Promise<{ provider: string; modelId: string }> {
		if (typeof ref !== "string") throw new RangeError("Modelo inválido.");
		const corte = ref.indexOf("/");
		const provider = this.#proveedor(ref.slice(0, corte));
		const modelId = ref.slice(corte + 1);
		if (!this.models.getModel(provider, modelId)) throw new RangeError(`No existe el modelo ${ref}.`);
		if (!(await this.models.checkAuth(provider).catch(() => undefined))) throw new RangeError(`Falta la credencial de ${provider}.`);
		return { provider, modelId };
	}
}
