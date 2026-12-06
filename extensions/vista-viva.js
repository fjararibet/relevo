import { SessionManager } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, wrapTextWithAnsi, truncateToWidth } from "@earendil-works/pi-tui";
import { readFile, stat } from "node:fs/promises";
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

const clean = value => stripVTControlCharacters(String(value)).replace(/[^\S\n]+/gu, " ")
  .replace(/[\p{Cc}\p{Cf}]/gu, ch => ch === "\n" ? ch : "");
function toolLabel(name, args) {
  const subject = args?.command ?? args?.path ?? args?.pattern;
  return "→ " + name + (typeof subject === "string" ? " " + subject.slice(0, 500) : "");
}
function content(blocks) {
  if (typeof blocks === "string") return blocks;
  if (!Array.isArray(blocks)) return "";
  return blocks.map(b => b.type === "text" ? b.text :
    b.type === "toolCall" ? toolLabel(b.name, b.arguments) : "").filter(Boolean).join("\n");
}

// Sólo el escritor de la sesión publica la actividad transitoria. El historial
// nativo sigue siendo la fuente de los mensajes y resultados terminados.
export function publicarActividad(pi, dir, owns) {
  const file = join(dir, "actividad.json");
  const tools = new Map();
  let message, timer;
  function publish() {
    clearTimeout(timer);
    timer = undefined;
    try {
      const activity = [message, ...tools.values()].filter(Boolean).join("\n").slice(-16000);
      writeFileSync(file + ".tmp", JSON.stringify(activity), { mode: 0o600 });
      renameSync(file + ".tmp", file);
    } catch { /* La vista es opcional durante el trabajo. */ }
  }
  function schedule() { timer ??= setTimeout(publish, 150); }
  pi.on("message_update", (event, ctx) => {
    if (!owns(ctx) || event.message.role !== "assistant") return;
    message = content(event.message.content).slice(-8000);
    schedule();
  });
  pi.on("message_end", (event, ctx) => {
    if (!owns(ctx) || event.message.role !== "assistant") return;
    message = undefined;
    schedule();
  });
  for (const type of ["tool_execution_start", "tool_execution_update", "tool_execution_end"]) {
    pi.on(type, (event, ctx) => {
      if (!owns(ctx)) return;
      if (type === "tool_execution_end") tools.delete(event.toolCallId);
      else tools.set(event.toolCallId, toolLabel(event.toolName, event.args) + "\n" + content(event.partialResult?.content).slice(-4000));
      schedule();
    });
  }
  pi.on("session_shutdown", (_event, ctx) => {
    if (owns(ctx)) { message = undefined; tools.clear(); publish(); }
  });
}

async function optionalJSON(file) {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}

export function seguirSesion(ctx, path, dir, active, pause) {
  return ctx.ui.custom((tui, theme, keys, done) => {
    let stopped = false, timer, size = -1, history = "", activity = "", status = "", error = "";
    let nextCheck = 0, offset = 0, paused = false;
    async function refresh() {
      try {
        const info = await stat(path);
        if (size !== info.size) {
          const branch = SessionManager.open(path).getBranch().slice(-60);
          history = branch.filter(e => e.type === "message").map(({ message: m }) => {
            const role = { user: "Tú", assistant: "Pi", toolResult: m.toolName ?? "Herramienta" }[m.role];
            return role ? role + " › " + clean(content(m.content)).slice(-4000) : "";
          }).filter(Boolean).join("\n\n").slice(-20000);
          size = info.size;
        }
        activity = clean(await optionalJSON(join(dir, "actividad.json")) ?? "");
        const state = await optionalJSON(join(dir, "estado.json"));
        status = state?.status === "queued" ? "Esperando cupo" : "En vivo";
        if (Date.now() >= nextCheck) {
          nextCheck = Date.now() + 1500;
          if (!await active() && !stopped) { done(true); return; }
        }
        error = "";
      } catch (cause) { error = clean(cause.message); }
      if (!stopped) { tui.requestRender(); timer = setTimeout(refresh, 250); }
    }
    void refresh();
    return {
      render(width) {
        const height = Math.max(1, tui.terminal.rows - 7);
        const body = wrapTextWithAnsi([history, activity].filter(Boolean).join("\n\n"), Math.max(1, width));
        offset = Math.min(offset, Math.max(0, body.length - height));
        const end = body.length - offset;
        return [theme.fg("accent", "Relevo · " + (status || "En vivo")),
          ...body.slice(Math.max(0, end - height), end),
          truncateToWidth(error || (paused ? "Rondas pausadas · Esc Volver" : "↑↓ Desplazar · p Pausar después de la ronda · Esc Volver"), width)];
      },
      handleInput(key) {
        if (keys.matches(key, "tui.select.cancel")) return done(false);
        if (matchesKey(key, Key.up)) offset++;
        if (matchesKey(key, Key.down)) offset = Math.max(0, offset - 1);
        if (key === "p" && !paused) void pause().then(() => { paused = true; tui.requestRender(); })
          .catch(cause => ctx.ui.notify(cause.message, "error"));
        tui.requestRender();
      },
      invalidate() {},
      dispose() { stopped = true; clearTimeout(timer); },
    };
  });
}
