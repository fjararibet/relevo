/**
 * Proveedores de modelos que se pueden conectar desde la interfaz, a partir de los que trae pi-ai.
 *
 * - `PROVEEDORES`: los proveedores expuestos, con la regla de `suscripcion` y la forma de conectarlos.
 *   `NO_EXPUESTOS` lista los que quedan fuera y por qué.
 * - `crearProveedores`: los `Provider` de pi-ai ya preparados. OpenAI y OpenRouter consultan el catálogo de la cuenta
 *   conectada para ofrecer solo los modelos que esa cuenta puede usar.
 * - `vigilarRechazos`: avisa cuando el proveedor rechaza un modelo porque la cuenta no puede usarlo.
 * - `traducir`: los textos de los flujos de conexión de pi-ai, en español.
 */
import type { AnyModel, Api, ApiKeyCredential, AuthEvent, AuthPrompt, Model } from "@earendil-works/pi-ai";
import { isModelType, type Provider, type RefreshModelsContext } from "@earendil-works/pi-ai/models";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { personalizeOpenRouterCatalog } from "@earendil-works/pi-ai/providers/openrouter";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";

// ---------------------------------------------------------------------------------------------------------------
// Qué se expone
// ---------------------------------------------------------------------------------------------------------------

/**
 * Inicios de sesión que el proveedor destina a herramientas de terceros: «Sign in with ChatGPT» registra a cada
 * aplicación como cliente propio, el de OpenRouter crea una API key normal y Radius es la pasarela de Pi.
 *
 * Los demás OAuth de pi-ai se presentan como el cliente oficial del proveedor (Claude Code, Copilot Chat de VS Code,
 * Kimi Code, Muse Code, Grok CLI). Anthropic lo prohíbe de forma expresa y de los otros no consta que lo permitan, así
 * que esos proveedores quedan como `prohibida` y se conectan solo con API key.
 */
const SUSCRIPCION_PERMITIDA = new Set(["openai", "openrouter", "radius"]);

/** Proveedores de pi-ai que no se ofrecen, con el motivo. */
export const NO_EXPUESTOS: Readonly<Record<string, string>> = {
	"openai-codex": "Solo admite la sesión de Codex CLI, que pi-ai da por reemplazada por «Sign in with ChatGPT» del proveedor OpenAI.",
	typesafe: "Solo tiene modelos clasificadores, que un agente no puede usar para conversar.",
};

/** Proveedores cuya conexión pide más de un dato: se hace por preguntas, como el inicio de sesión. */
const CON_ASISTENTE = new Set(["amazon-bedrock", "azure", "cloudflare-ai-gateway", "cloudflare-workers-ai", "google-vertex"]);

type Preguntar = (pregunta: AuthPrompt) => Promise<string>;

/**
 * Conexiones que pi-ai deja a medias. Su flujo de Azure pide solo la API key y espera el recurso en una variable de
 * entorno del servidor; aquí se piden los dos datos y el recurso viaja en `env` de la credencial.
 */
export const CONEXION_PROPIA: Readonly<Record<string, (preguntar: Preguntar) => Promise<ApiKeyCredential>>> = {
	azure: async (preguntar) => {
		const key = await preguntar({ type: "secret", message: "API key de Azure OpenAI" });
		const destino = await preguntar({
			type: "text",
			message: "Nombre del recurso de Azure OpenAI, o su URL base si usa un dominio propio",
			placeholder: "mi-recurso",
		});
		if (!destino) throw new Error("Falta el recurso de Azure OpenAI.");
		return { type: "api_key", key, env: { [/^https?:\/\//i.test(destino) ? "AZURE_OPENAI_BASE_URL" : "AZURE_OPENAI_RESOURCE_NAME"]: destino } };
	},
};

export type Suscripcion = "permitida" | "prohibida" | "no_aplica";

export type Proveedor = {
	id: string;
	nombre: string;
	/** Si se ofrece iniciar sesión con la cuenta del proveedor. `no_aplica`: pi-ai no trae ese inicio de sesión. */
	suscripcion: Suscripcion;
	/** La sesión usa una suscripción de pago (ChatGPT); si no, es solo otra forma de obtener una API key. */
	esSuscripcion: boolean;
	/** `clave`: basta una API key. `asistente`: la conexión pide varios datos, uno por pregunta. */
	conexion: "clave" | "asistente";
};

function expuestos(): Provider[] {
	return builtinProviders().filter((p) => !Object.hasOwn(NO_EXPUESTOS, p.id));
}

const DE_PI = expuestos();

/** Proveedores que la interfaz permite conectar, en orden alfabético. */
export const PROVEEDORES: readonly Proveedor[] = DE_PI
	.map((p): Proveedor => ({
		id: p.id,
		nombre: p.name,
		suscripcion: !p.auth.oauth ? "no_aplica" : SUSCRIPCION_PERMITIDA.has(p.id) ? "permitida" : "prohibida",
		esSuscripcion: p.auth.oauth?.isSubscription === true,
		conexion: CON_ASISTENTE.has(p.id) ? "asistente" : "clave",
	}))
	.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

const CATALOGO_DE_PI = new Map(DE_PI.map((p) => [p.id, new Set(p.getModels().map((m) => m.id))]));

/** El modelo figura en el catálogo que trae pi-ai, lo pueda usar la cuenta conectada o no. */
export function enCatalogoDePi(proveedor: string, modelo: string): boolean {
	return CATALOGO_DE_PI.get(proveedor)?.has(modelo) ?? false;
}

// ---------------------------------------------------------------------------------------------------------------
// Catálogo de la cuenta
// ---------------------------------------------------------------------------------------------------------------

/**
 * Hace que `provider` ofrezca el catálogo de la cuenta conectada cuando `consultar` lo conoce. `consultar` devuelve
 * `undefined` si la credencial no tiene catálogo propio (rige el de pi-ai) y lanza si la consulta falla (se conserva
 * el último conocido). `Models.refresh()` lo llama dos veces: primero sin red, para restaurar lo guardado, y después
 * con red.
 */
function conCatalogoDeCuenta(
	provider: Provider,
	consultar: (todos: readonly AnyModel[], context: RefreshModelsContext) => Promise<readonly AnyModel[] | undefined>,
): Provider & { catalogoDeCuenta: () => boolean } {
	const todos = () => provider.getAllModels?.() ?? provider.getModels();
	let propios: readonly AnyModel[] | undefined;
	return {
		...provider,
		catalogoDeCuenta: () => propios !== undefined,
		getModels: () => (propios ? propios.filter((m): m is Model<Api> => isModelType(m, "chat")) : provider.getModels()),
		getAllModels: () => propios ?? todos(),
		refreshModels: async (context) => {
			if (!context.allowNetwork) {
				const guardados = context.stored?.models.filter((m) => m.provider === provider.id);
				await context.publish({ update: () => void (propios = guardados) });
				return;
			}
			const cuenta = await consultar(todos(), context);
			if (context.signal.aborted) return;
			await context.publish({
				persist: cuenta ? { models: cuenta, checkedAt: Date.now() } : null,
				update: () => void (propios = cuenta),
			});
		},
	};
}

const CODEX = new Set(openaiCodexProvider().getModels().map((m) => m.id));

/**
 * Con sesión de ChatGPT, OpenAI atiende solo los modelos del plan y rechaza el resto (`model_not_found`). La
 * documentación de «Sign in with ChatGPT» indica consultar `GET /v1/models` con el mismo token: responde `models[]`
 * con `slug` y `visibility`, donde `list` marca los que se muestran. Con API key rige el catálogo de pi-ai.
 *
 * Mientras esa consulta no haya respondido, la sesión se limita a los modelos que pi-ai conoce para las cuentas de
 * ChatGPT (el catálogo de su proveedor `openai-codex`).
 */
function openaiConCatalogo(provider: Provider): Provider {
	const conCatalogo = conCatalogoDeCuenta(provider, async (todos, context) => {
		if (context.credential?.type !== "oauth") return undefined;
		const base = (context.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
		const response = await fetch(`${base}/models`, {
			headers: { accept: "application/json", authorization: `Bearer ${context.credential.access}` },
			signal: AbortSignal.any([context.signal, AbortSignal.timeout(15_000)]),
		});
		if (!response.ok) throw new Error(`La consulta de modelos de OpenAI falló: HTTP ${response.status}`);
		const body = (await response.json()) as { models?: unknown; data?: unknown } | null;
		const lista = Array.isArray(body?.models) ? body.models : Array.isArray(body?.data) ? body.data : null;
		if (!lista) throw new Error("La consulta de modelos de OpenAI devolvió un formato desconocido.");
		const ids = new Set<string>();
		for (const item of lista as { slug?: unknown; id?: unknown; visibility?: unknown }[]) {
			const id = typeof item?.slug === "string" ? item.slug : item?.id;
			if (typeof id === "string" && (item.visibility === undefined || item.visibility === "list")) ids.add(id);
		}
		const cuenta = todos.filter((m) => !isModelType(m, "chat") || ids.has(m.id));
		// Una lista sin ningún modelo conocido delata un formato distinto del documentado: mejor no vaciar el selector.
		if (!cuenta.some((m) => isModelType(m, "chat"))) throw new Error("La consulta de modelos de OpenAI no trajo ningún modelo conocido.");
		return cuenta;
	});
	return {
		...conCatalogo,
		filterModels: (models, credential) =>
			credential?.type === "oauth" && !conCatalogo.catalogoDeCuenta() ? models.filter((m) => CODEX.has(m.id)) : models,
	};
}

/** Los `Provider` de pi-ai de `PROVEEDORES`, recién construidos. */
export function crearProveedores(): Provider[] {
	return expuestos().map((provider) => {
		if (provider.id === "openai") return openaiConCatalogo(provider);
		// `GET /models/user`: los modelos que la clave puede usar según la configuración de la cuenta, con sus precios.
		if (provider.id === "openrouter") return conCatalogoDeCuenta(provider, personalizeOpenRouterCatalog);
		return provider;
	});
}

// ---------------------------------------------------------------------------------------------------------------
// Modelos que la cuenta no puede usar
// ---------------------------------------------------------------------------------------------------------------

/**
 * Los proveedores no comparten un código para «esta cuenta no puede usar este modelo», así que se reconoce por el
 * texto del error. La lista es corta a propósito: un falso positivo dejaría de ofrecer un modelo que sí funciona.
 */
const MODELO_RECHAZADO = new RegExp([
	"model_not_found", "model_not_in_accessible_catalog", "model_not_supported", "invalid_model",
	"not supported when using Codex with a ChatGPT account",
	"does not exist or you do not have access",
	"not_found_error[^]{0,40}model:",
	"is not a valid model ID",
	"models/[\\w.-]+ is not found for API version",
].join("|"), "i");

export function esRechazoDeModelo(detalle: string): boolean {
	return MODELO_RECHAZADO.test(detalle);
}

/**
 * Devuelve `provider` con sus respuestas vigiladas: si una termina en un rechazo del modelo, llama a `alRechazar` y
 * deja su resultado como mensaje del error. Así el fallo de la ejecución ya dice, en español, qué pasó.
 */
export function vigilarRechazos(provider: Provider, alRechazar: (model: Model<Api>, detalle: string) => Promise<string>): Provider {
	const vigilar = (model: Model<Api>, origen: AssistantMessageEventStream): AssistantMessageEventStream => {
		const salida = new AssistantMessageEventStream();
		void (async () => {
			for await (const evento of origen) {
				if (evento.type === "error" && evento.reason === "error") {
					const detalle = evento.error.errorMessage ?? "";
					if (esRechazoDeModelo(detalle)) evento.error.errorMessage = await alRechazar(model, detalle).catch(() => detalle);
				}
				salida.push(evento);
			}
			salida.end(await origen.result());
		})();
		return salida;
	};
	return {
		...provider,
		stream: (model, context, options) => vigilar(model, provider.stream(model, context, options)),
		streamSimple: (model, context, options) => vigilar(model, provider.streamSimple(model, context, options)),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Textos de los flujos de pi-ai
// ---------------------------------------------------------------------------------------------------------------

const TEXTOS: Readonly<Record<string, string>> = {
	// Amazon Bedrock
	"Select Amazon Bedrock authentication method:": "Elige cómo se autentica Amazon Bedrock:",
	"Bearer token": "Token de portador (bearer)",
	"AWS profile": "Perfil de AWS del servidor",
	"Existing AWS credential chain": "Credenciales de AWS ya configuradas en el servidor",
	"Enter Amazon Bedrock bearer token": "Token de portador de Amazon Bedrock",
	"Amazon Bedrock supports AWS profiles, IAM credentials, and role-based credentials.": "Amazon Bedrock admite perfiles de AWS, credenciales de IAM y roles. Deben estar configurados en la máquina del servidor.",
	"AWS credential provider chain": "Cadena de credenciales de AWS",
	"Enter AWS profile name": "Nombre del perfil de AWS",
	"Configure AWS credentials, then press Enter to continue": "Configura las credenciales de AWS en el servidor y envía esta respuesta vacía para continuar",
	// Google Vertex AI
	"Select Google Vertex AI authentication method:": "Elige cómo se autentica Google Vertex AI:",
	"Google Cloud API key": "API key de Google Cloud",
	"Application Default Credentials": "Credenciales predeterminadas de la aplicación (ADC) del servidor",
	"Service account credentials file": "Archivo de credenciales de una cuenta de servicio, en el servidor",
	"Enter Google Cloud API key": "API key de Google Cloud",
	"Run `gcloud auth application-default login`, then provide the project and location.": "Ejecuta `gcloud auth application-default login` en el servidor y luego indica el proyecto y la ubicación.",
	"Provide a service account credentials file, project, and location.": "Indica el proyecto, la ubicación y la ruta del archivo de credenciales en el servidor.",
	"Enter Google Cloud project ID": "ID del proyecto de Google Cloud",
	"Enter Google Cloud location": "Ubicación de Google Cloud (por ejemplo, us-central1)",
	"Enter service account credentials file path": "Ruta del archivo de credenciales en el servidor",
	// Cloudflare
	"Enter Cloudflare API key": "API key de Cloudflare",
	"Enter Cloudflare account ID": "ID de la cuenta de Cloudflare",
	"Enter Cloudflare AI Gateway ID": "ID del AI Gateway de Cloudflare",
	// Inicios de sesión
	"Complete login in your browser, or paste the final redirect URL here:": "Termina el inicio de sesión en el navegador. Si la página final no carga, pega aquí su dirección completa:",
	"Complete sign-in in your browser, or paste the authorization code / redirect URL here:": "Termina el inicio de sesión en el navegador. Si la página final no carga, pega aquí su dirección completa o el código de autorización:",
	"Exchanging authorization code for tokens...": "Canjeando el código de autorización…",
	"Exchanging authorization code for an API key...": "Canjeando el código de autorización por una API key…",
	"Sign in with browser (recommended)": "Con el navegador de esta máquina (recomendado)",
	"Sign in with device code (when signing in from another device)": "Con un código, desde otro dispositivo",
	"Device authorization expired.": "El código de autorización venció.",
	"Device authorization was denied.": "La autorización fue rechazada.",
	"Login cancelled": "Cancelado.",
	"Paste the full callback URL from the browser": "Pega la dirección completa de la página final del navegador.",
	"Missing authorization code": "La dirección pegada no trae el código de autorización.",
	"Missing OAuth state": "La dirección pegada no corresponde a este inicio de sesión.",
	"OAuth state mismatch": "La dirección pegada no corresponde a este inicio de sesión.",
};

const PATRONES: readonly [RegExp, string][] = [
	[/^Sign in to (.+):$/, "Elige cómo iniciar sesión en $1:"],
	[/^Listening for (?:.+ )?OAuth callback on (\S+)$/, "Esperando la respuesta del navegador en $1"],
	[/^The pasted callback URL must start with (\S+)$/, "La dirección pegada debe empezar con $1"],
	[/^ChatGPT authorization failed: (.+)$/, "ChatGPT rechazó la autorización: $1"],
	[/^Port (\d+) is in use.*$/, "El puerto $1 está ocupado, quizá por otro inicio de sesión sin terminar o por Codex CLI. Ciérralo y vuelve a intentar."],
];

/** Traduce un texto conocido de pi-ai. Los que no conoce pasan tal cual. */
export function traducir(texto: string): string {
	const exacto = TEXTOS[texto];
	if (exacto !== undefined) return exacto;
	for (const [patron, reemplazo] of PATRONES) if (patron.test(texto)) return texto.replace(patron, reemplazo);
	return texto;
}

export function traducirEvento(evento: AuthEvent): AuthEvent {
	if (evento.type === "info") {
		return { ...evento, message: traducir(evento.message), links: evento.links?.map((l) => ({ ...l, ...(l.label ? { label: traducir(l.label) } : {}) })) };
	}
	return evento.type === "progress" ? { ...evento, message: traducir(evento.message) } : evento;
}
