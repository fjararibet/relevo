/**
 * Modelos reales y credenciales (REQUISITOS.md, requisito 8).
 *
 * - `ArchivoCredenciales`: `CredentialStore` de pi-ai guardado en un JSON con permisos 0600 dentro de `DATA_DIR`,
 *   que está fuera del repositorio (`.gitignore`). Pi Durable solo guarda el nombre del modelo de cada conversación y
 *   lee `models` en cada llamada, así que las credenciales nunca entran en el estado durable y se pueden cambiar sin
 *   tocar las ejecuciones.
 * - `crearModelos`: el modelo simulado más los proveedores reales de `PROVEEDORES`.
 * - `Credenciales`: lo que la página necesita: estado por proveedor, guardar una API key, iniciar sesión por OAuth
 *   (solo donde el proveedor permite usar la suscripción en herramientas de terceros) y cerrar sesión.
 * - `esLimiteDeUso`: si el error de un modelo es un límite de uso o una saturación pasajera, que el scheduler trata
 *   como espera durable.
 */
import { randomUUID } from "node:crypto";
import { chmod, readFile, rename, writeFile } from "node:fs/promises";
import type { AuthEvent, AuthPrompt, Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai";
import { createModels, type Models } from "@earendil-works/pi-ai/models";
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
	{ id: "openai", crear: openaiProvider, suscripcion: "permitida" },
	{ id: "anthropic", crear: anthropicProvider, suscripcion: "prohibida" },
	{ id: "google", crear: googleProvider, suscripcion: "no_aplica" },
	{ id: "mistral", crear: mistralProvider, suscripcion: "no_aplica" },
	{ id: "openrouter", crear: openrouterProvider, suscripcion: "permitida" },
] as const;

const OAUTH = new Set<string>(PROVEEDORES.filter((p) => p.suscripcion === "permitida").map((p) => p.id));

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
export function crearModelos(options: { credentials?: CredentialStore; simTimeScale?: number } = {}): Models {
	const models = createModels(options.credentials ? { credentials: options.credentials } : {});
	models.setProvider(simProvider(options.simTimeScale ?? 1));
	for (const proveedor of PROVEEDORES) models.setProvider(proveedor.crear());
	return models;
}

// ---------------------------------------------------------------------------------------------------------------
// Gestión desde la página
// ---------------------------------------------------------------------------------------------------------------

export type EstadoProveedor = {
	id: string;
	nombre: string;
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
	readonly models: Models;
	readonly #store: CredentialStore;
	readonly #dispositivo: () => string;
	#login: LoginEnCurso | null = null;

	constructor(models: Models, store: CredentialStore, dispositivo: () => string = () => randomUUID()) {
		this.models = models;
		this.#store = store;
		this.#dispositivo = dispositivo;
	}

	#proveedor(id: unknown): string {
		if (typeof id !== "string" || !PROVEEDORES.some((p) => p.id === id)) throw new RangeError("Proveedor desconocido.");
		return id;
	}

	async estado(): Promise<{ proveedores: EstadoProveedor[]; login: EstadoLogin | null }> {
		const guardadas = new Map((await this.#store.list()).map((c) => [c.providerId, c.type]));
		const proveedores = await Promise.all(
			PROVEEDORES.map(async ({ id, suscripcion }) => {
				const provider = this.models.getProviders().find((p) => p.id === id)!;
				let credencial: EstadoProveedor["credencial"] = guardadas.get(id) ?? null;
				if (credencial === null) credencial = (await this.models.checkAuth(id).catch(() => undefined)) ? "env" : null;
				return { id, nombre: provider.name, credencial, suscripcion, modelos: credencial ? this.models.getModels(id).map((m) => ({ id: m.id, nombre: m.name || m.id })) : [] };
			}),
		);
		return { proveedores, login: this.estadoLogin() };
	}

	estadoLogin(): EstadoLogin | null {
		if (!this.#login) return null;
		const { proveedor, estado, eventos, pregunta, error } = this.#login;
		return { proveedor, estado, eventos, pregunta, error };
	}

	async guardarClave(proveedor: unknown, clave: unknown): Promise<void> {
		const id = this.#proveedor(proveedor);
		if (typeof clave !== "string" || !clave.trim() || clave.length > 4096) throw new RangeError("Clave inválida.");
		await this.#store.modify(id, async () => ({ type: "api_key", key: clave.trim() }));
	}

	async cerrarSesion(proveedor: unknown): Promise<void> {
		await this.models.logout(this.#proveedor(proveedor));
	}

	/** Inicia el OAuth del proveedor. Responde enseguida; la página sigue el avance con `estado()`. */
	iniciarLogin(proveedor: unknown): void {
		const id = this.#proveedor(proveedor);
		if (!OAUTH.has(id)) throw new RangeError("Este proveedor no permite usar la suscripción en herramientas de terceros.");
		if (this.#login?.estado === "en_curso") throw new RangeError("Ya hay un inicio de sesión en curso.");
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
