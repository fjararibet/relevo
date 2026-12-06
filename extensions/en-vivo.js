import { getAgentDir, SessionManager, TreeSelectorComponent } from "@earendil-works/pi-coding-agent";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { access, rename, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const launcher = fileURLToPath(new URL("./pi-live.py", import.meta.url));
const jobId = /^pi-live-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function iniciarSesionViva(pi) {
  // Pi abre el JSONL elegido una vez que su escritor de fondo ha terminado.
  pi.on("session_before_switch", async (event, ctx) => {
    if (ctx.mode !== "tui" || event.reason !== "resume" || !event.targetSessionFile) return;
    const id = basename(event.targetSessionFile, ".jsonl").split("_").at(-1);
    if (!jobId.test(id)) return;
    try {
      await access(join(getAgentDir(), "relevo-jobs", "live", id, "signature"));
    } catch (error) {
      if (error.code === "ENOENT") return;
      ctx.ui.notify(error.message, "error");
      return { cancel: true };
    }
    try {
      const { stdout } = await exec("python3", [launcher, "active", id]);
      if (!JSON.parse(stdout)) return;
      const pause = "Pausar después de esta ronda";
      const view = "Ver historial guardado";
      const choice = await ctx.ui.select("El agente sigue trabajando", [view, pause]);
      if (choice === view) {
        const session = SessionManager.open(event.targetSessionFile);
        await ctx.ui.custom((tui, _theme, _keys, done) => new TreeSelectorComponent(
          session.getTree(), session.getLeafId(), tui.terminal.rows, () => done(), () => done(),
          undefined, undefined, "all"));
      }
      if (choice === pause) {
        await exec("python3", [launcher, "pause", id]);
        ctx.ui.notify("Al terminar la ronda, abre la conversación con /resume.", "info");
      }
    } catch (error) { ctx.ui.notify(error.message, "error"); }
    return { cancel: true };
  });

  const id = process.env.RELEVO_LIVE_ID;
  const dir = process.env.RELEVO_LIVE_DIR;
  if (!jobId.test(id) || !dir) return;
  const owns = ctx => ctx.mode === "print" && ctx.sessionManager.getSessionId() === id;
  const marker = join(dir, "continuo");
  let last = {};
  async function record(status) {
    const file = join(dir, "estado.json");
    await writeFile(file + ".tmp", JSON.stringify({ status, ...last }), { mode: 0o600 });
    await rename(file + ".tmp", file);
  }
  pi.on("turn_end", async (event, ctx) => {
    if (!owns(ctx)) return;
    if (event.outcome !== "completed") {
      await rm(marker, { force: true });
      last = { error: event.message.errorMessage || event.outcome };
    } else {
      const output = event.message.content.filter(c => c.type === "text").map(c => c.text).join("\n");
      if (output) last = { output };
    }
  });
  pi.on("agent_before_settle", async (event, ctx) => {
    if (!owns(ctx) || event.outcome !== "completed") return;
    try { await access(marker); }
    catch (error) { if (error.code === "ENOENT") return; throw error; }
    return { entries: [...event.entries, { type: "custom_message", customType: "relevo-ronda",
      content: "Continúa el encargo original desde tu último avance. Elige un siguiente paso concreto y registra el resultado.", display: true }], continue: true };
  });
  pi.on("agent_settled", async (event, ctx) => {
    if (!owns(ctx)) return;
    if (event.aborted && !last.error) last = { error: "Turno interrumpido" };
    await record(last.error ? "failed" : "finished");
  });
  return (ctx, status) => owns(ctx) ? record(status) : undefined;
}
