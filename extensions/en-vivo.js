import { recibirControl } from "./control-vivo.js";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { access, rename, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const launcher = fileURLToPath(new URL("./pi-live.py", import.meta.url));
const jobId = /^pi-live-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function iniciarSesionViva(pi) {
  for (const [command, description] of [
    ["demo", "Lanzar diez agentes con diez cupos y ajustar los recursos desde /relevo"],
    ["kill", "Detener todos los agentes locales de Relevo y archivar sus historiales de /resume"],
  ]) {
    pi.registerCommand(command, { description, async handler(_args, ctx) {
      if (ctx.mode !== "tui") return;
      try {
        const args = [launcher, command];
        if (command === "kill") args.push("--current-session", ctx.sessionManager.getSessionId());
        const { stdout } = await exec("python3", args, { cwd: ctx.cwd, env: { ...process.env, RELEVO_URL: process.env.RELEVO_URL || "http://127.0.0.1:3000" } });
        const result = JSON.parse(stdout);
        if (command === "demo") ctx.ui.notify(result.agents.length + " agentes en bucle · 10 cupos sin objetivos de CPU ni RAM. /relevo para ajustar los recursos · /kill para detenerlos.", "info");
        else {
          if (result.currentArchived) await ctx.newSession();
          ctx.ui.notify(result.stopped + " agentes detenidos · " + result.archived + " historiales archivados.", "info");
        }
      } catch (error) { ctx.ui.notify(error.stderr?.trim() || error.message, "error"); }
    } });
  }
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
      await exec("python3", [launcher, "takeover", id]);
      return; // Pi abre la rama original y dibuja sus mensajes y herramientas.
    } catch (error) { ctx.ui.notify(error.message, "error"); }
    return { cancel: true };
  });

  const id = process.env.RELEVO_LIVE_ID;
  const dir = process.env.RELEVO_LIVE_DIR;
  if (!jobId.test(id) || !dir) return;
  const owns = ctx => ctx.mode === "print" && ctx.sessionManager.getSessionId() === id;
  recibirControl(pi, dir, owns);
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
  return (ctx, status) => {
    if (!owns(ctx)) return;
    if (status === "queued" && process.env.RELEVO_DEMO_INDEX !== undefined) pi.events.emit("relevo:demo-en-cola");
    return record(status);
  };
}
