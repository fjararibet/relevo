/**
 * Herramientas que quien instala el scheduler deja disponibles para los agentes. Se declaran en
 * `DATA_DIR/herramientas.json`, o en la ruta de `TOOLS_CONFIG`:
 *
 * ```json
 * {
 *   "tools": ["read", "write", "edit", "bash"],
 *   "mcpServers": {
 *     "archivos": {"command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/datos"]},
 *     "tickets": {"url": "https://mcp.ejemplo.cl/mcp", "headers": {"Authorization": "Bearer …"}}
 *   }
 * }
 * ```
 *
 * - `tools`: herramientas de Pi Durable. Leen, escriben y ejecutan comandos en la máquina del scheduler, con el
 *   usuario del proceso. Cada ejecución parte en su propia carpeta, pero esa carpeta no es una jaula.
 * - `mcpServers`: servidores MCP, con el mismo formato que usan otros clientes MCP.
 *
 * Sin archivo, los agentes solo tienen `anotar`. Cada aplicación nombra en `agent.tools` las que quiere usar. El
 * scheduler no interpreta ninguna: solo hace que cada llamada espere su permiso (ver `gate` en durable.ts).
 */
import {readFile} from 'node:fs/promises';
import type {ToolRegistration} from '@earendil-works/pi-durable';
import {createBashTool, createEditTool, createReadTool, createWriteTool} from '@earendil-works/pi-durable/tools';
import {McpConnection, type McpServerConfig, type McpStatus} from './mcp.ts';

const builtIn = {
  read: () => createReadTool(),
  write: () => createWriteTool(),
  edit: () => createEditTool(),
  // Los comandos no heredan el entorno del scheduler, que puede traer claves de proveedores y la clave de acceso.
  bash: () => createBashTool({prepare: execution => {
    execution.inheritEnv = false;
    execution.env = {...shellEnv(), ...execution.env};
  }}),
} satisfies Record<string, () => unknown>;

/** Descripción para las personas. Al modelo le llega la de Pi Durable, en inglés. */
const builtInSummary: Record<keyof typeof builtIn, string> = {
  read: 'Lee archivos de texto e imágenes.',
  write: 'Crea un archivo o reemplaza su contenido.',
  edit: 'Modifica partes de un archivo.',
  bash: 'Ejecuta comandos en la máquina del scheduler, con el usuario del servicio.',
};

export type BuiltInTool = keyof typeof builtIn;

export interface ToolsConfig {
  tools: BuiltInTool[];
  mcpServers: Record<string, McpServerConfig>;
}

export interface ToolInfo {
  name: string;
  description: string;
  /** `pi` para las integradas de Pi Durable y `mcp:<servidor>` para las de un servidor MCP. */
  source: string;
}

export interface Toolbox {
  /** Herramientas sin compuerta: el adaptador de Pi Durable les agrega la espera del permiso. */
  registrations: readonly ToolRegistration[];
  catalog: readonly ToolInfo[];
  servers(): McpStatus[];
  close(): Promise<void>;
}

export const emptyToolsConfig: ToolsConfig = {tools: [], mcpServers: {}};

function shellEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && /^(HOME|LOGNAME|PATH|SHELL|TERM|USER|LANG|LC_\w+|TMPDIR|TZ)$/.test(key)) env[key] = value;
  }
  return env;
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
const isStringMap = (value: unknown): value is Record<string, string> => isRecord(value) && Object.values(value).every(item => typeof item === 'string');

function fields(name: string, value: Record<string, unknown>, known: string[]) {
  const unknown = Object.keys(value).find(key => !known.includes(key));
  if (unknown) throw new RangeError('Campo desconocido en ' + name + ': ' + unknown + '.');
}

function parseServer(name: string, value: unknown): McpServerConfig {
  const where = 'mcpServers.' + name;
  if (!/^[a-zA-Z0-9_-]{1,24}$/.test(name)) throw new RangeError('El nombre del servidor MCP «' + name + '» debe tener hasta 24 letras, dígitos, guiones o guiones bajos.');
  if (!isRecord(value)) throw new RangeError(where + ' debe ser un objeto.');
  const {timeoutMs} = value;
  if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1)) {
    throw new RangeError(where + '.timeoutMs debe ser un entero positivo.');
  }
  const timeout = timeoutMs === undefined ? {} : {timeoutMs};
  if (typeof value.url === 'string') {
    fields(where, value, ['url', 'headers', 'timeoutMs']);
    const url = URL.parse(value.url);
    if (!url || !/^https?:$/.test(url.protocol)) throw new RangeError(where + '.url debe ser una dirección http o https.');
    if (value.headers !== undefined && !isStringMap(value.headers)) throw new RangeError(where + '.headers debe ser un objeto de textos.');
    return {url: url.href, ...(value.headers ? {headers: value.headers} : {}), ...timeout};
  }
  fields(where, value, ['command', 'args', 'env', 'cwd', 'timeoutMs']);
  if (typeof value.command !== 'string' || !value.command) throw new RangeError(where + ' necesita command o url.');
  if (value.args !== undefined && !isStrings(value.args)) throw new RangeError(where + '.args debe ser una lista de textos.');
  if (value.env !== undefined && !isStringMap(value.env)) throw new RangeError(where + '.env debe ser un objeto de textos.');
  if (value.cwd !== undefined && typeof value.cwd !== 'string') throw new RangeError(where + '.cwd debe ser un texto.');
  return {command: value.command, ...(value.args ? {args: value.args} : {}), ...(value.env ? {env: value.env} : {}),
    ...(value.cwd ? {cwd: value.cwd} : {}), ...timeout};
}

export function parseToolsConfig(value: unknown): ToolsConfig {
  if (!isRecord(value)) throw new RangeError('La configuración de herramientas debe ser un objeto.');
  fields('la configuración de herramientas', value, ['tools', 'mcpServers']);
  const tools = value.tools ?? [];
  if (!isStrings(tools)) throw new RangeError('tools debe ser una lista de nombres.');
  const unknown = tools.find(name => !Object.hasOwn(builtIn, name));
  if (unknown !== undefined) throw new RangeError('Herramienta desconocida: ' + unknown + '. Las integradas son ' + Object.keys(builtIn).join(', ') + '.');
  const servers = value.mcpServers ?? {};
  if (!isRecord(servers)) throw new RangeError('mcpServers debe ser un objeto.');
  return {
    tools: [...new Set(tools)] as BuiltInTool[],
    mcpServers: Object.fromEntries(Object.entries(servers).map(([name, server]) => [name, parseServer(name, server)])),
  };
}

/** Lee la configuración. Sin archivo no hay herramientas adicionales; un archivo inválido detiene el arranque. */
export async function loadToolsConfig(path: string): Promise<ToolsConfig> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyToolsConfig;
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new RangeError(path + ' no contiene JSON válido.');
  }
  return parseToolsConfig(value);
}

/** ¿La configuración abre algo más que `anotar`? Entonces el servidor no debe quedar expuesto sin clave. */
export const opensTools = (config: ToolsConfig) => config.tools.length > 0 || Object.keys(config.mcpServers).length > 0;

/** Crea las herramientas integradas y conecta los servidores MCP. Un servidor que falla no impide el arranque. */
export async function openToolbox(config: ToolsConfig): Promise<Toolbox> {
  const registrations: ToolRegistration[] = [];
  const catalog: ToolInfo[] = [];
  for (const name of config.tools) {
    const tool = builtIn[name]() as ToolRegistration;
    registrations.push(tool);
    catalog.push({name: tool.name, description: builtInSummary[name], source: 'pi'});
  }
  const connections = Object.entries(config.mcpServers).map(([name, server]) => new McpConnection(name, server));
  await Promise.all(connections.map(connection => connection.open()));
  for (const connection of connections) {
    if (connection.error) console.warn('Servidor MCP ' + connection.name + ' sin conexión: ' + connection.error);
    for (const tool of connection.tools) {
      registrations.push(tool);
      catalog.push({name: tool.name, description: firstLine(tool.description), source: 'mcp:' + connection.name});
    }
  }
  return {
    registrations,
    catalog,
    servers: () => connections.map(connection => connection.status),
    close: async () => void await Promise.all(connections.map(connection => connection.close())),
  };
}

const firstLine = (text: string) => text.trim().split('\n')[0].slice(0, 240);
