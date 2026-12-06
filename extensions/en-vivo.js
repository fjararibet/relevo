import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { readFile, rename, rm, writeFile } from "node:fs/promises";

const exec = promisify(execFile);
export const esSesionViva = id => /^pi-live-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);

// Cada hijo tiene su propio servidor tmux local. Un ID del scheduler nunca se interpreta como comando.
export async function entrarEnVivo(id, tui) {
  if (!esSesionViva(id)) return false;
  try { await exec("tmux", ["-L", id, "has-session", "-t", "=" + id]); }
  catch { return false; }
  if (process.env.RELEVO_LIVE_ID === id) return true;
  const env = { ...process.env };
  delete env.TMUX;
  delete env.TMUX_PANE;
  tui.stop();
  try {
    await new Promise((resolve, reject) => {
      const proc = spawn("tmux", ["-L", id, "attach-session", "-t", "=" + id], { stdio: "inherit", env });
      proc.once("error", reject);
      proc.once("close", code => code === 0 ? resolve() : reject(Error("tmux no pudo adjuntar la terminal.")));
    });
    return true;
  } finally {
    tui.start();
    tui.requestRender(true);
  }
}

export function iniciarSesionViva(pi) {
  const id = process.env.RELEVO_LIVE_ID;
  const dir = process.env.RELEVO_LIVE_DIR;
  if (!esSesionViva(id) || !dir) return;
  const owns = ctx => ctx.mode === "tui" && ctx.sessionManager.getSessionId() === id;
  const marker = join(dir, "continuo");
  const pause = () => rm(marker, { force: true });
  let last = {};
  const nextRound = "Continúa el encargo original desde tu último avance. Elige un siguiente paso concreto y registra el resultado.";
  pi.registerCommand("rondas", {
    description: "Controlar rondas automáticas de este hijo: /rondas pausar o /rondas continuar",
    async handler(args, ctx) {
      if (!owns(ctx)) return ctx.ui.notify("Abre la TUI viva del hijo para controlar sus rondas.", "warning");
      if (args.trim() === "pausar") {
        await pause();
        return ctx.ui.notify("Rondas en pausa.", "info");
      }
      if (args.trim() !== "continuar") return ctx.ui.notify("Usa /rondas pausar o /rondas continuar.", "info");
      await writeFile(marker, "", { mode: 0o600 });
      if (ctx.isIdle()) pi.sendUserMessage(nextRound);
      ctx.ui.notify("Rondas automáticas activas.", "info");
    },
  });
  async function record(status) {
    const file = join(dir, "estado.json");
    await writeFile(file + ".tmp", JSON.stringify({ status, ...last }), { mode: 0o600 });
    await rename(file + ".tmp", file);
  }

  pi.on("session_start", async (_event, ctx) => {
    if (!owns(ctx)) return;
    try {
      const saved = JSON.parse(await readFile(join(dir, "estado.json"), "utf8"));
      if (saved.output) last = { output: saved.output };
    } catch (error) { if (error.code !== "ENOENT") throw error; }
    const initial = join(dir, "encargo");
    let prompt;
    try { prompt = await readFile(initial, "utf8"); }
    catch (error) { if (error.code === "ENOENT") return; throw error; }
    await rm(initial);
    pi.sendUserMessage(prompt);
  });
  pi.on("turn_end", async (event, ctx) => {
    if (!owns(ctx)) return;
    if (event.outcome !== "completed") {
      await pause();
      last = { error: event.message.errorMessage || event.outcome };
    } else {
      const output = event.message.content.filter(c => c.type === "text").map(c => c.text).join("\n");
      if (output) last = { output };
    }
  });
  pi.on("agent_before_settle", async (event, ctx) => {
    if (!owns(ctx) || event.outcome !== "completed") return;
    try { await readFile(marker); }
    catch (error) { if (error.code === "ENOENT") return; throw error; }
    return { entries: [...event.entries, { type: "custom_message", customType: "relevo-ronda",
      content: nextRound, display: true }], continue: true };
  });
  pi.on("agent_settled", async (event, ctx) => {
    if (!owns(ctx)) return;
    if (event.aborted) await pause();
    await record(last.error ? "failed" : "waiting");
  });
  pi.on("session_shutdown", async (_event, ctx) => {
    if (!owns(ctx)) return;
    await pause();
    await record("closed");
  });
  return (ctx, status) => owns(ctx) ? record(status) : undefined;
}
