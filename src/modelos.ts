/**
 * Modelos reales y credenciales.
 *
 * - `ArchivoCredenciales`: `CredentialStore` de pi-ai guardado en un JSON con permisos 0600 dentro de `DATA_DIR`,
 *   que está fuera del repositorio (`.gitignore`). Pi Durable solo guarda el nombre del modelo de cada conversación y
 *   lee `models` en cada llamada, así que las credenciales nunca entran en el estado durable y se pueden cambiar sin
 *   tocar las ejecuciones.
 * - `ArchivoCatalogos`: el catálogo de modelos de cada cuenta conectada, para no depender de la red al reiniciar.
 * - `ModelosRechazados`: los modelos que un proveedor rechazó porque la cuenta no puede usarlos. Se dejan de ofrecer
 *   hasta que cambie la credencial.
 * - `crearModelos`: el modelo simulado más los proveedores reales de `PROVEEDORES` (`proveedores.ts`).
 * - `Credenciales`: lo que la página necesita: estado por proveedor, guardar una API key, conectar por preguntas,
 *   iniciar sesión por OAuth (solo donde el proveedor permite usar la cuenta en herramientas de terceros) y cerrar
 *   sesión.
 * - `esLimiteDeUso`: si el error de un modelo es un límite de uso o una saturación pasajera, que el scheduler trata
 *   como espera durable.
 */
import { randomUUID } from "node:crypto";
import { chmod, readFile, rename, writeFile } from "node:fs/promises";
import type { AuthEvent, AuthInteraction, AuthPrompt, Credential, CredentialInfo, CredentialStore, ModelsStore, ModelsStoreEntry } from "@earendil-works/pi-ai";
import { createModels, type Models } from "@earendil-works/pi-ai/models";
import { simProvider } from "./durable.ts";
import { CONEXION_PROPIA, PROVEEDORES, crearProveedores, enCatalogoDePi, traducir, traducirEvento, vigilarRechazos, type Proveedor } from "./proveedores.ts";

export { esLimiteDeUso } from "./limites.ts";
export { PROVEEDORES } from "./proveedores.ts";

// ---------------------------------------------------------------------------------------------------------------
// Archivos de DATA_DIR
// ---------------------------------------------------------------------------------------------------------------

/** Un objeto JSON en un archivo 0600. Serializa las escrituras en el proceso y reemplaza el archivo de forma atómica. */
class ArchivoJson<T extends object> {
	readonly #ruta: string;
	#cadena: Promise<unknown> = Promise.resolve();

	constructor(ruta: string) {
		this.#ruta = ruta;
	}

	async leer(): Promise<T> {
		try {
			const datos = JSON.parse(await readFile(this.#ruta, "utf8")) as unknown;
			return (datos && typeof datos === "object" && !Array.isArray(datos) ? datos : {}) as T;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return {} as T;
			throw error;
		}
	}

	/** `cambio` recibe el contenido actual y lo modifica en el lugar. Con `escribir` en `false`, el archivo no se toca. */
	cambiar<R>(cambio: (contenido: T) => Promise<{ escribir: boolean; resultado: R }>): Promise<R> {
		const trabajo = async () => {
			const contenido = await this.leer();
			const { escribir, resultado } = await cambio(contenido);
			if (escribir) {
				const temporal = `${this.#ruta}.${process.pid}.tmp`;
				await writeFile(temporal, JSON.stringify(contenido, null, 2), { mode: 0o600 });
				await chmod(temporal, 0o600);
				await rename(temporal, this.#ruta);
			}
			return resultado;
		};
		const resultado = this.#cadena.then(trabajo, trabajo);
		this.#cadena = resultado.catch(() => {});
		return resultado;
	}
}

/** `CredentialStore` de pi-ai en `credenciales.json`. */
export class ArchivoCredenciales implements CredentialStore {
	readonly #archivo: ArchivoJson<Record<string, Credential>>;

	constructor(ruta: string) {
		this.#archivo = new ArchivoJson(ruta);
	}

	async read(providerId: string): Promise<Credential | undefined> {
		return (await this.#archivo.leer())[providerId];
	}

	async list(): Promise<readonly CredentialInfo[]> {
		return Object.entries(await this.#archivo.leer()).map(([providerId, c]) => ({ providerId, type: c.type }));
	}

	/**
	 * Si `fn` devuelve `undefined`, la credencial queda como estaba: pi-ai lo usa cuando dos solicitudes quieren
	 * renovar el mismo token y la segunda encuentra que la primera ya lo hizo.
	 */
	modify(providerId: string, fn: (current: Credential | undefined) => Promise<Credential | undefined>): Promise<Credential | undefined> {
		return this.#archivo.cambiar(async (contenido) => {
			const nueva = await fn(contenido[providerId]);
			if (nueva !== undefined) contenido[providerId] = nueva;
			return { escribir: nueva !== undefined, resultado: nueva ?? contenido[providerId] };
		});
	}

	delete(providerId: string): Promise<void> {
		return this.#archivo.cambiar(async (contenido) => {
			const existia = providerId in contenido;
			delete contenido[providerId];
			return { escribir: existia, resultado: undefined };
		});
	}
}

/** `ModelsStore` de pi-ai en `catalogos.json`: el catálogo de la cuenta de los proveedores que lo consultan. */
export class ArchivoCatalogos implements ModelsStore {
	readonly #archivo: ArchivoJson<Record<string, ModelsStoreEntry>>;

	constructor(ruta: string) {
		this.#archivo = new ArchivoJson(ruta);
	}

	async read(providerId: string): Promise<ModelsStoreEntry | undefined> {
		return (await this.#archivo.leer())[providerId];
	}

	write(providerId: string, entry: ModelsStoreEntry): Promise<void> {
		return this.#archivo.cambiar(async (contenido) => {
			contenido[providerId] = entry;
			return { escribir: true, resultado: undefined };
		});
	}

	delete(providerId: string): Promise<void> {
		return this.#archivo.cambiar(async (contenido) => {
			const existia = providerId in contenido;
			delete contenido[providerId];
			return { escribir: existia, resultado: undefined };
		});
	}
}

type TipoCredencial = Credential["type"] | "env";
type Rechazos = Record<string, { credencial: TipoCredencial; modelos: Record<string, { detalle: string; cuando: number }> }>;

/**
 * Modelos que un proveedor rechazó porque la cuenta conectada no puede usarlos, por proveedor y tipo de credencial,
 * en `modelos-rechazados.json`. Un rechazo vale mientras dure esa credencial: `olvidar` lo borra cuando cambia.
 */
export class ModelosRechazados {
	readonly #archivo: ArchivoJson<Rechazos>;
	#datos: Rechazos;

	private constructor(archivo: ArchivoJson<Rechazos>, datos: Rechazos) {
		this.#archivo = archivo;
		this.#datos = datos;
	}

	static async abrir(ruta: string): Promise<ModelosRechazados> {
		const archivo = new ArchivoJson<Rechazos>(ruta);
		return new ModelosRechazados(archivo, await archivo.leer());
	}

	/** Identificadores rechazados con esta credencial. */
	de(proveedor: string, credencial: TipoCredencial): string[] {
		const entrada = this.#datos[proveedor];
		return entrada?.credencial === credencial ? Object.keys(entrada.modelos) : [];
	}

	async registrar(proveedor: string, credencial: TipoCredencial, modelo: string, detalle: string): Promise<void> {
		this.#datos = await this.#archivo.cambiar(async (contenido) => {
			if (contenido[proveedor]?.credencial !== credencial) contenido[proveedor] = { credencial, modelos: {} };
			contenido[proveedor].modelos[modelo] = { detalle: detalle.slice(0, 500), cuando: Date.now() };
			return { escribir: true, resultado: contenido };
		});
	}

	async olvidar(proveedor: string): Promise<void> {
		this.#datos = await this.#archivo.cambiar(async (contenido) => {
			const existia = proveedor in contenido;
			delete contenido[proveedor];
			return { escribir: existia, resultado: contenido };
		});
	}
}

const ETIQUETA_CREDENCIAL: Record<TipoCredencial, string> = { api_key: "API key", oauth: "sesión iniciada", env: "credenciales del servidor" };

/**
 * El modelo simulado `sim/sim-1` más los proveedores de `PROVEEDORES`, con las credenciales de `credentials`. Con
 * `rechazos`, cada rechazo de un modelo queda registrado y el error de esa respuesta lo explica en español.
 */
export function crearModelos(options: { credentials?: CredentialStore; catalogos?: ModelsStore; rechazos?: ModelosRechazados; simTimeScale?: number } = {}): Models {
	const { credentials, catalogos, rechazos } = options;
	const models = createModels({ ...(credentials ? { credentials } : {}), ...(catalogos ? { modelsStore: catalogos } : {}) });
	models.setProvider(simProvider(options.simTimeScale ?? 1));
	for (const provider of crearProveedores()) {
		models.setProvider(!rechazos ? provider : vigilarRechazos(provider, async (model, detalle) => {
			const credencial: TipoCredencial = (await credentials?.read(provider.id))?.type ?? "env";
			await rechazos.registrar(provider.id, credencial, model.id, detalle);
			return `La cuenta conectada a ${provider.name} (${ETIQUETA_CREDENCIAL[credencial]}) no puede usar el modelo ${model.id}. Ya no se ofrecerá: elige otro modelo. Respuesta del proveedor: ${detalle}`;
		}));
	}
	return models;
}

// ---------------------------------------------------------------------------------------------------------------
// Gestión desde la página
// ---------------------------------------------------------------------------------------------------------------

export type EstadoProveedor = Proveedor & {
	/** Tipo de la credencial guardada, o `env` si solo hay credenciales en el servidor. Nunca el secreto. */
	credencial: TipoCredencial | null;
	/** Para `env`, de dónde salen: el nombre de la variable o del mecanismo (por ejemplo, `OPENAI_API_KEY`). */
	origen: string | null;
	/** Hay una credencial guardada, pero le faltan datos o archivos del servidor y no sirve para llamar al modelo. */
	incompleta: boolean;
	/** Modelos que esta cuenta puede usar. Vacío sin credencial. */
	modelos: { id: string; nombre: string }[];
	/** Modelos que el proveedor rechazó con esta credencial y que por eso no se ofrecen. */
	rechazados: string[];
};

export type EstadoLogin = {
	proveedor: string;
	/** `oauth`: inicio de sesión con la cuenta. `api_key`: conexión por preguntas. */
	tipo: Credential["type"];
	estado: "en_curso" | "listo" | "error";
	eventos: AuthEvent[];
	pregunta: { tipo: AuthPrompt["type"]; mensaje: string; ejemplo?: string; opciones?: { id: string; label: string }[] } | null;
	error?: string;
};

type LoginEnCurso = EstadoLogin & { responder?: (valor: string) => void; cancelar: AbortController };

/** Cada cuánto se vuelve a consultar el catálogo de las cuentas conectadas mientras alguien mira la página. */
const VIGENCIA_CATALOGOS_MS = 10 * 60 * 1000;

export class Credenciales {
	readonly models: Models;
	readonly #store: CredentialStore;
	readonly #dispositivo: () => string;
	readonly #catalogos: ModelsStore | undefined;
	readonly #rechazos: ModelosRechazados | undefined;
	/** Avisa cada avance de la conexión en curso, para quien sigue `estadoLogin()` sin consultarlo con temporizador. */
	readonly #alAvanzar: () => void;
	#login: LoginEnCurso | null = null;
	#catalogosAl = 0;

	constructor(models: Models, store: CredentialStore, dispositivo: () => string = () => randomUUID(),
		options: { catalogos?: ModelsStore; rechazos?: ModelosRechazados; alAvanzarLogin?: () => void } = {}) {
		this.models = models;
		this.#store = store;
		this.#dispositivo = dispositivo;
		this.#catalogos = options.catalogos;
		this.#rechazos = options.rechazos;
		this.#alAvanzar = options.alAvanzarLogin ?? (() => {});
	}

	#proveedor(id: unknown): Proveedor {
		const proveedor = typeof id === "string" ? PROVEEDORES.find((p) => p.id === id) : undefined;
		if (!proveedor) throw new RangeError("Proveedor desconocido.");
		return proveedor;
	}

	/**
	 * Consulta el catálogo de las cuentas conectadas (los proveedores sin catálogo propio no hacen nada). No lanza:
	 * si un proveedor no responde, sigue rigiendo su último catálogo conocido.
	 */
	async refrescarCatalogos(proveedores?: string[], signal?: AbortSignal): Promise<void> {
		if (!proveedores) this.#catalogosAl = Date.now();
		const { errors } = await this.models.refresh({ ...(proveedores ? { providers: proveedores } : {}), force: true, ...(signal ? { signal } : {}) });
		for (const [id, error] of errors) console.warn(`No se pudo consultar el catálogo de ${id}: ${error.message}`);
	}

	/** La credencial de `id` cambió: lo aprendido con la anterior ya no vale. */
	async #credencialCambiada(id: string): Promise<void> {
		await this.#rechazos?.olvidar(id);
		await this.#catalogos?.delete(id);
		// Con un tope: la respuesta a la página no espera a un proveedor lento. El próximo refresco lo reintenta.
		await this.refrescarCatalogos([id], AbortSignal.timeout(8000));
	}

	async estado(): Promise<{ proveedores: EstadoProveedor[]; login: EstadoLogin | null }> {
		if (Date.now() - this.#catalogosAl > VIGENCIA_CATALOGOS_MS) void this.refrescarCatalogos();
		// Si una conexión termina a mitad de la lectura, lo guardado y lo comprobado no coinciden: se lee de nuevo.
		for (let intento = 0; ; intento++) {
			const guardadas = await this.#store.list();
			const proveedores = await this.#estadoDe(new Map(guardadas.map((c) => [c.providerId, c.type])));
			if (intento === 2 || JSON.stringify(guardadas) === JSON.stringify(await this.#store.list())) return { proveedores, login: this.estadoLogin() };
		}
	}

	#estadoDe(guardadas: Map<string, Credential["type"]>): Promise<EstadoProveedor[]> {
		return Promise.all(
			PROVEEDORES.map(async (proveedor): Promise<EstadoProveedor> => {
				const { id } = proveedor;
				const guardada = guardadas.get(id) ?? null;
				const auth = await this.models.checkAuth(id).catch(() => undefined);
				const credencial = guardada ?? (auth ? "env" : null);
				const rechazados = credencial ? (this.#rechazos?.de(id, credencial) ?? []) : [];
				const disponibles = auth ? await this.models.getAvailable(id).catch(() => []) : [];
				return {
					...proveedor,
					credencial,
					origen: credencial === "env" ? (auth?.source ?? null) : null,
					incompleta: guardada !== null && !auth,
					modelos: disponibles.filter((m) => !rechazados.includes(m.id)).map((m) => ({ id: m.id, nombre: m.name || m.id })),
					rechazados,
				};
			}),
		);
	}

	estadoLogin(): EstadoLogin | null {
		if (!this.#login) return null;
		const { proveedor, tipo, estado, eventos, pregunta, error } = this.#login;
		return { proveedor, tipo, estado, eventos, pregunta, error };
	}

	async guardarClave(proveedor: unknown, clave: unknown): Promise<void> {
		const { id, conexion } = this.#proveedor(proveedor);
		if (conexion !== "clave") throw new RangeError("Este proveedor pide más datos que una API key: conéctalo con «Conectar».");
		if (typeof clave !== "string" || !clave.trim() || clave.length > 4096) throw new RangeError("Clave inválida.");
		await this.#store.modify(id, async () => ({ type: "api_key", key: clave.trim() }));
		await this.#credencialCambiada(id);
	}

	async cerrarSesion(proveedor: unknown): Promise<void> {
		const { id } = this.#proveedor(proveedor);
		await this.models.logout(id);
		await this.#credencialCambiada(id);
	}

	/** Vuelve a ofrecer los modelos que el proveedor había rechazado, por ejemplo tras cambiar de plan. */
	async olvidarRechazos(proveedor: unknown): Promise<void> {
		await this.#rechazos?.olvidar(this.#proveedor(proveedor).id);
	}

	/**
	 * Inicia una conexión que avanza por preguntas: el OAuth del proveedor (`oauth`) o su conexión de varios datos
	 * (`api_key`). Responde enseguida; la página sigue el avance con `estadoLogin()`, que cambia con cada aviso de `alAvanzarLogin`.
	 */
	iniciarLogin(proveedor: unknown, tipo: unknown = "oauth"): void {
		const { id, suscripcion, conexion } = this.#proveedor(proveedor);
		if (tipo !== "oauth" && tipo !== "api_key") throw new RangeError("Tipo de conexión desconocido.");
		if (tipo === "oauth" && suscripcion !== "permitida") throw new RangeError("Este proveedor no permite usar la suscripción en herramientas de terceros.");
		if (tipo === "api_key" && conexion !== "asistente") throw new RangeError("Este proveedor se conecta con una API key.");
		if (this.#login?.estado === "en_curso") throw new RangeError("Ya hay una conexión en curso.");
		const cancelar = new AbortController();
		const login: LoginEnCurso = { proveedor: id, tipo, estado: "en_curso", eventos: [], pregunta: null, cancelar };
		this.#login = login;
		this.#alAvanzar();
		const interaccion: AuthInteraction = {
			signal: cancelar.signal,
			notify: (evento) => {
				login.eventos.push(traducirEvento(evento));
				this.#alAvanzar();
			},
			prompt: (pregunta) =>
				new Promise<string>((resolve, reject) => {
					const opciones = pregunta.type === "select" ? pregunta.options.map((o) => ({ id: o.id, label: traducir(o.label) })) : undefined;
					const ejemplo = pregunta.type === "select" ? undefined : pregunta.placeholder;
					login.pregunta = { tipo: pregunta.type, mensaje: traducir(pregunta.message), ...(ejemplo ? { ejemplo } : {}), ...(opciones ? { opciones } : {}) };
					this.#alAvanzar();
					const terminar = () => {
						login.pregunta = null;
						login.responder = undefined;
						this.#alAvanzar();
					};
					login.responder = (valor) => {
						terminar();
						resolve(valor);
					};
					// `manual_code` compite con el servidor local de callback: si este gana, la pregunta se cancela.
					for (const signal of [pregunta.signal, cancelar.signal]) {
						signal?.addEventListener("abort", () => {
							terminar();
							reject(signal.reason);
						}, { once: true });
					}
				}),
		};
		const propia = tipo === "api_key" ? CONEXION_PROPIA[id] : undefined;
		const conexionLista = propia
			? propia(interaccion.prompt).then((credencial) => this.#store.modify(id, async () => credencial))
			: this.models.login(id, tipo, interaccion, { getDeviceId: this.#dispositivo });
		void conexionLista
			.then(() => this.#credencialCambiada(id))
			.then(() => {
				login.estado = "listo";
			})
			.catch((error: unknown) => {
				login.estado = "error";
				login.error = cancelar.signal.aborted ? "Cancelado." : traducir(error instanceof Error ? error.message : String(error));
			})
			.finally(() => {
				login.pregunta = null;
				this.#alAvanzar();
			});
	}

	responderLogin(valor: unknown): void {
		if (typeof valor !== "string" || valor.length > 8192) throw new RangeError("Respuesta inválida.");
		if (!this.#login?.responder) throw new RangeError("No hay ninguna pregunta pendiente.");
		if (this.#login.pregunta?.tipo === "secret" && !valor.trim()) throw new RangeError("Escribe un valor.");
		this.#login.responder(valor.trim());
	}

	cancelarLogin(): void {
		this.#login?.cancelar.abort(new Error("Cancelado."));
	}

	/** Valida `proveedor/modelo` para un lote: debe existir, tener credencial y estar al alcance de la cuenta. */
	async validarModelo(ref: unknown): Promise<{ provider: string; modelId: string }> {
		if (typeof ref !== "string") throw new RangeError("Modelo inválido.");
		const corte = ref.indexOf("/");
		const { id: provider, nombre } = this.#proveedor(ref.slice(0, corte));
		const modelId = ref.slice(corte + 1);
		const guardada = (await this.#store.read(provider))?.type ?? null;
		if (!(await this.models.checkAuth(provider).catch(() => undefined))) {
			throw new RangeError(guardada ? `La credencial de ${nombre} está incompleta.` : `Falta la credencial de ${nombre}.`);
		}
		const cuenta = `La cuenta conectada a ${nombre} (${ETIQUETA_CREDENCIAL[guardada ?? "env"]})`;
		if (this.#rechazos?.de(provider, guardada ?? "env").includes(modelId)) {
			throw new RangeError(`${cuenta} no puede usar el modelo ${modelId}: el proveedor ya lo rechazó. Elige otro modelo.`);
		}
		if (!(await this.models.getAvailable(provider)).some((m) => m.id === modelId)) {
			throw new RangeError(enCatalogoDePi(provider, modelId) ? `${cuenta} no puede usar el modelo ${modelId}. Elige otro modelo.` : `No existe el modelo ${ref}.`);
		}
		return { provider, modelId };
	}
}
