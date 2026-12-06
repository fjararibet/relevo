import { enviarControl } from "./control-vivo.js";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { Editor, Key, matchesKey, wrapTextWithAnsi, truncateToWidth } from "@earendil-works/pi-tui";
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
  if (process.env.RELEVO_DEMO_INDEX !== undefined) {
    pi.events.on("relevo:demo-progress", text => { message = text; schedule(); });
  }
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
    let stopped = false, timer, size = -1, latest = "", activity = "", status = "", error = "";
    let nextCheck = 0, offset = 0, paused = false;
    const color = name => text => theme.fg(name, text);
    let input, focused = false;
    function compose() {
      input = new Editor(tui, {
        borderColor: color("borderMuted"),
        selectList: { selectedPrefix: color("accent"), selectedText: color("accent"), description: color("muted"),
          scrollInfo: color("dim"), noMatch: color("dim") },
      });
      input.focused = focused;
      input.onSubmit = text => { if (text.trim()) void send("steer", text); };
      notice = "";
    }
    let connected, sending = false, notice = "";
    async function send(action, text) {
      if (sending) return;
      sending = true;
      try {
        await enviarControl(dir, action, text);
        if (action === "steer") input = undefined;
        notice = action === "steer" ? "Instrucción enviada a Pi" : "Interrupción solicitada";
      } catch (cause) {
        if (action === "steer") input.setText(text);
        notice = "Sin confirmación de Pi · " + clean(cause.message);
      }
      finally { sending = false; if (!stopped) tui.requestRender(); }
    }
    async function refresh() {
      try {
        const info = await stat(path);
        if (size !== info.size) {
          const entry = SessionManager.open(path).getBranch().findLast(e => e.type === "message");
          latest = entry ? clean(content(entry.message.content)).slice(-4000) : "";
          size = info.size;
        }
        activity = clean(await optionalJSON(join(dir, "actividad.json")) ?? "");
        const state = await optionalJSON(join(dir, "estado.json"));
        status = state?.status === "queued" ? "Esperando cupo" : "Trabajando";
        if (Date.now() >= nextCheck) {
          nextCheck = Date.now() + 1500;
          if (!await active() && !stopped && !sending) { done({ text: input?.getExpandedText() }); return; }
          connected = await stat(join(dir, "control")).then(info => info.isSocket(), () => false);
        }
        error = "";
      } catch (cause) {
        if (cause.code === "ENOENT" && !stopped) {
          ctx.ui.notify("El historial del agente se retiró de /resume.", "info");
          done(false);
          return;
        }
        error = clean(cause.message);
      }
      if (!stopped) { tui.requestRender(); timer = setTimeout(refresh, 250); }
    }
    void refresh();
    return {
      render(width) {
        const editor = input?.render(width) ?? [];
        const height = Math.max(1, tui.terminal.rows - 7 - editor.length);
        const body = wrapTextWithAnsi(activity || latest, Math.max(1, width));
        offset = Math.min(offset, Math.max(0, body.length - height));
        const end = body.length - offset;
        return [theme.fg("accent", "Relevo · " + (status || "En vivo")),
          ...body.slice(Math.max(0, end - height), end),
          ...editor,
          truncateToWidth(error || notice || (paused ? "Rondas pausadas" : ""), width),
          truncateToWidth(input ? "Enter Enviar steer · Esc Descartar · Ctrl+C Interrumpir" :
            (connected === false ? "Ctrl+S no disponible en este agente · " : connected ? "Ctrl+S Enviar steer · " : "") + "Ctrl+P Pausar rondas · Esc Volver", width)];
      },
      get focused() { return focused; },
      set focused(value) { focused = value; if (input) input.focused = value; },
      handleInput(key) {
        if (sending) return;
        if (input) {
          if (matchesKey(key, Key.ctrl("c"))) { void send("abort"); return; }
          if (keys.matches(key, "tui.select.cancel")) input = undefined;
          else input.handleInput(key);
        } else if (keys.matches(key, "tui.select.cancel")) return done(false);
        else if (matchesKey(key, Key.ctrl("s"))) {
          if (connected) compose();
          else notice = connected === false ? "Para usar steer, lanza un agente nuevo con la extensión actual." : "Comprobando el canal de steer…";
        }
        else if (matchesKey(key, Key.up) || matchesKey(key, Key.pageUp)) offset += matchesKey(key, Key.up) ? 1 : 8;
        else if (matchesKey(key, Key.down) || matchesKey(key, Key.pageDown)) offset = Math.max(0, offset - (matchesKey(key, Key.down) ? 1 : 8));
        else if ((matchesKey(key, Key.ctrl("p")) || (!connected && key === "p")) && !paused) {
          void pause().then(() => { paused = true; notice = "Rondas pausadas"; tui.requestRender(); })
            .catch(cause => ctx.ui.notify(cause.message, "error"));
        }
        tui.requestRender();
      },
      invalidate() { input?.invalidate(); },
      dispose() { stopped = true; clearTimeout(timer); },
    };
  });
}
