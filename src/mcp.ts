/**
 * Servidores MCP como herramientas de los agentes. Cada herramienta del servidor `tickets` llamada `buscar` se ofrece
 * como `mcp__tickets__buscar`. El scheduler no interpreta lo que hacen: solo entrega la llamada y devuelve el
 * resultado.
 */
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {defineTool, type ToolRegistration} from '@earendil-works/pi-durable';

/** Un servidor local, que se inicia como proceso, o uno remoto, por HTTP. */
export type McpServerConfig =
  | {command: string; args?: string[]; env?: Record<string, string>; cwd?: string; timeoutMs?: number}
  | {url: string; headers?: Record<string, string>; timeoutMs?: number};

export interface McpStatus {
  name: string;
  connected: boolean;
  tools: number;
  error?: string;
}

type Content = {type: 'text'; text: string} | {type: 'image'; data: string; mimeType: string};

/** Los proveedores de modelos limitan el nombre de una herramienta a estos caracteres y a 64 de largo. */
const toolName = (server: string, tool: string) => 'mcp__' + server + '__' + tool.replace(/[^a-zA-Z0-9_-]/g, '_');

function content(result: Record<string, unknown>): Content[] {
  const items: Content[] = [];
  for (const item of Array.isArray(result.content) ? result.content : []) {
    if (item?.type === 'text' && typeof item.text === 'string') items.push({type: 'text', text: item.text});
    else if (item?.type === 'image' && typeof item.data === 'string') items.push({type: 'image', data: item.data, mimeType: String(item.mimeType)});
    else if (item?.type === 'resource' && typeof item.resource?.text === 'string') items.push({type: 'text', text: item.resource.text});
    else if (item?.type === 'resource_link' && typeof item.uri === 'string') items.push({type: 'text', text: item.uri});
    else items.push({type: 'text', text: '[Contenido ' + String(item?.type ?? 'desconocido') + ' no admitido]'});
  }
  if (!items.length && result.structuredContent !== undefined) items.push({type: 'text', text: JSON.stringify(result.structuredContent)});
  return items;
}

export class McpConnection {
  readonly name: string;
  /** Herramientas del servidor, listas para registrar en Pi Durable. Vacío si no se pudo conectar. */
  tools: ToolRegistration[] = [];
  error?: string;
  #config: McpServerConfig;
  #client?: Client;
  #connecting?: Promise<Client>;

  constructor(name: string, config: McpServerConfig) {
    this.name = name;
    this.#config = config;
  }

  get status(): McpStatus {
    return {name: this.name, connected: this.#client !== undefined, tools: this.tools.length, ...(this.error ? {error: this.error} : {})};
  }

  /** Conecta y lee la lista de herramientas. Un servidor que no responde queda registrado con su error, sin herramientas. */
  async open(): Promise<void> {
    try {
      const client = await this.#ensure();
      const found: ToolRegistration[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? {cursor} : undefined);
        for (const tool of page.tools) {
          const name = toolName(this.name, tool.name);
          if (name.length > 64) {
            console.warn('MCP ' + this.name + ': se omite ' + tool.name + ' porque su nombre supera los 64 caracteres.');
            continue;
          }
          found.push(defineTool({
            name,
            description: tool.description ?? tool.title ?? tool.name,
            parameters: tool.inputSchema as object,
            // Sin `replay`: no se sabe si repetir la llamada es seguro, así que Pi no la repite tras una caída.
            execute: async (args, _api, context) => {
              const result = await this.#call(tool.name, args as Record<string, unknown>, context.abortSignal);
              return {output: content(result), ...(result.isError === true ? {isError: true} : {})};
            },
          }) as ToolRegistration);
        }
        cursor = page.nextCursor;
      } while (cursor);
      this.tools = found;
      this.error = undefined;
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  async close(): Promise<void> {
    const client = this.#client;
    this.#client = undefined;
    await client?.close().catch(() => {});
  }

  async #call(tool: string, args: Record<string, unknown>, signal: AbortSignal | undefined) {
    const client = await this.#ensure();
    return client.callTool({name: tool, arguments: args}, undefined, {
      ...(signal ? {signal} : {}),
      timeout: this.#config.timeoutMs ?? 5 * 60_000,
      resetTimeoutOnProgress: true,
    });
  }

  /** Reconecta si el servidor se cayó: la siguiente llamada lo vuelve a iniciar. */
  #ensure(): Promise<Client> {
    if (this.#client) return Promise.resolve(this.#client);
    this.#connecting ??= (async () => {
      const config = this.#config;
      const transport = 'command' in config
        ? new StdioClientTransport({command: config.command, args: config.args, env: config.env && {...stdioEnv(), ...config.env}, cwd: config.cwd, stderr: 'ignore'})
        : new StreamableHTTPClientTransport(new URL(config.url), {requestInit: {headers: config.headers}});
      const client = new Client({name: 'scheduler-de-agentes', version: '1'});
      client.onclose = () => {
        if (this.#client === client) this.#client = undefined;
      };
      await client.connect(transport);
      this.#client = client;
      return client;
    })().finally(() => {
      this.#connecting = undefined;
    });
    return this.#connecting;
  }
}

/** Entorno mínimo de un servidor local: el del SDK, sin las variables del scheduler (claves, tokens). */
function stdioEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ['HOME', 'LOGNAME', 'PATH', 'SHELL', 'TERM', 'USER', 'LANG', 'TMPDIR']) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}
