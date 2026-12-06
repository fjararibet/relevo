import { createServer, createConnection } from "node:net";
import { mkdtemp, readlink, rm, symlink } from "node:fs/promises";
import { join } from "node:path";

// El socket corto cabe en sockaddr_un de macOS aunque el perfil tenga una ruta larga.
// mkdtemp crea un directorio 0700 y sólo el proceso de Pi escribe la conversación.
export function recibirControl(pi, dir, owns) {
  let server, temporary;
  const link = join(dir, "control");
  pi.on("agent_start", async (_event, ctx) => {
    if (!owns(ctx) || server) return;
    temporary = await mkdtemp("/tmp/relevo-pi-");
    const address = join(temporary, "control");
    server = createServer({ allowHalfOpen: true }, socket => {
      socket.setEncoding("utf8");
      socket.setTimeout(5000, () => socket.destroy());
      socket.on("error", () => {});
      let data = "";
      socket.on("data", part => {
        data += part;
        if (data.length > 131072) socket.destroy();
      });
      socket.on("end", () => {
        try {
          const { action, text } = JSON.parse(data);
          if (ctx.isIdle()) throw Error("El agente ya terminó el turno.");
          if (action === "abort") ctx.abort();
          else if (action === "steer" && typeof text === "string" && text.trim()) {
            pi.sendUserMessage(text, { deliverAs: "steer", expandPromptTemplates: false });
          } else throw Error("Mensaje inválido.");
          socket.end(JSON.stringify({ ok: true }));
        } catch (error) { socket.end(JSON.stringify({ error: error.message })); }
      });
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(address, resolve);
    });
    await rm(link, { force: true });
    await symlink(address, link);
  });
  pi.on("session_shutdown", async () => {
    if (!server) return;
    server.close();
    await rm(link, { force: true });
    await rm(temporary, { recursive: true, force: true });
  });
}

export async function enviarControl(dir, action, text) {
  const address = await readlink(join(dir, "control"));
  const request = JSON.stringify({ action, text });
  if (request.length > 131072) throw Error("El mensaje supera el límite de 128 KiB.");
  return new Promise((resolve, reject) => {
    const socket = createConnection(address, () => socket.end(request));
    socket.setTimeout(5000, () => socket.destroy(Error("Pi no confirmó la recepción.")));
    socket.setEncoding("utf8");
    let reply = "";
    socket.on("data", part => { reply += part; });
    socket.on("error", reject);
    socket.on("end", () => {
      try {
        const result = JSON.parse(reply);
        if (!result.ok) throw Error(result.error);
        resolve();
      } catch (error) { reject(error); }
    });
  });
}
