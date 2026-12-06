import { access } from "node:fs/promises";
import { matchesKey, Key, truncateToWidth } from "@earendil-works/pi-tui";
import { iniciarSesionViva } from "./en-vivo.js";
import { verThreads } from "./threads.js";
import { coordinarTurnos } from "./turnos.js";

async function api(path, data, { signal, timeout = 5000 } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (process.env.RELEVO_TOKEN) headers.Authorization = "Bearer " + process.env.RELEVO_TOKEN;
  const response = await fetch(new URL("/api/" + path, process.env.RELEVO_URL || "http://127.0.0.1:3000"), {
    method: data === undefined ? "GET" : "POST", headers, redirect: "error",
    body: JSON.stringify(data), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(Error(result.error || "HTTP " + response.status), { status: response.status, view: result });
  return result;
}

const fields = [
  ["minSlots", "Mínimo de cupos", 0, 64],
  ["maxSlots", "Máximo de turnos simultáneos", 0, 64],
  ["minAvailableMemoryMiB", "Memoria disponible mínima (MiB)", 1, Number.MAX_SAFE_INTEGER],
];

function panel(ctx, state) {
  // Después de 100 % se puede desactivar el objetivo sin cambiar los demás ajustes.
  const off = 101;
  let cpu = state.resources.targetCpuPercent ?? off;
  let row = 0;
  return ctx.ui.custom((tui, theme, keys, done) => {
    const stop = new AbortController();
    let error;
    async function refresh() {
      try {
        const latest = await api("state", undefined, { signal: stop.signal });
        if (cpu === (state.resources.targetCpuPercent ?? off)) cpu = latest.resources.targetCpuPercent ?? off;
        state = latest;
        error = undefined;
      } catch (cause) { error = cause.message; }
      if (stop.signal.aborted) return;
      tui.requestRender();
      timer = setTimeout(refresh, 2000);
    }
    let timer = setTimeout(refresh, 2000);
    return {
      render(width) {
        const r = state.resources;
        const size = Math.max(3, Math.min(24, width - 28));
        const marker = Math.round((cpu - 1) / (off - 1) * (size - 1));
        const slider = "─".repeat(marker) + "●" + "─".repeat(size - marker - 1);
        const options = ["CPU objetivo   " + (cpu === off ? "Sin objetivo" : cpu + " %") + "  " + slider,
          ...fields.map(([key, label]) => label + "   " + (r[key] ?? "Sin configurar")), "Política de planificación", "Ver threads"];
        return [theme.fg("accent", "Relevo"), "Máximo " + r.maxSlots +
          "   ·   " + state.occupied + " ocupados   ·   " + r.effectiveLimit + " efectivos   ·   " + state.queue.length + " en cola",
          state.host ? "RAM disponible   " + state.host.availableMemoryMiB + " MiB" : "",
          ...(error ? ["Relevo · " + error] : []),
          "", ...options.map((label, i) => i === row ? theme.fg("accent", "› " + label) : "  " + label),
          "", "↑↓ Elegir   ←→ Ajustar CPU   Enter Aplicar/editar   Esc Cerrar"].map(line => truncateToWidth(line, width));
      },
      handleInput(key) {
        if (keys.matches(key, "tui.select.cancel")) return done(null);
        if (keys.matches(key, "tui.select.confirm")) {
          done({ row, targetCpuPercent: cpu === off ? undefined : cpu });
          return;
        }
        if (matchesKey(key, Key.up)) row = Math.max(0, row - 1);
        if (matchesKey(key, Key.down)) row = Math.min(fields.length + 2, row + 1);
        if (row === 0) {
          if (matchesKey(key, Key.left)) cpu = Math.max(1, cpu - 1);
          if (matchesKey(key, Key.right)) cpu = Math.min(off, cpu + 1);
        }
        tui.requestRender();
      },
      dispose() { clearTimeout(timer); stop.abort(); },
      invalidate() {},
    };
  });
}

async function configure(ctx) {
  while (true) {
    const state = await api("state");
    const choice = await panel(ctx, state);
    if (!choice) return;
    if (choice.row === fields.length + 2) {
      const history = await verThreads(ctx, api);
      if (history) return history;
      continue;
    }
    if (choice.row === fields.length + 1) {
      const { policy, recipes } = await api("policy");
      const custom = "Editar política completa";
      const name = await ctx.ui.select("Política de planificación", [custom, ...recipes.map(r => r.name)]);
      if (!name) continue;
      if (name === custom) {
        const raw = await ctx.ui.editor(custom, JSON.stringify(policy, null, 2));
        if (raw === undefined) continue;
        await api("policy", JSON.parse(raw));
      } else {
        await api("policy", recipes.find(r => r.name === name).policy);
      }
    } else {
      let key = "targetCpuPercent";
      let value = choice.targetCpuPercent;
      if (choice.row !== 0) {
        const [field, label, min, max] = fields[choice.row - 1];
        key = field;
        const hint = key === "maxSlots" ? label : label + " (vacío para desactivar)";
        const raw = await ctx.ui.input(hint, String(state.resources[key] ?? ""));
        if (raw === undefined) continue;
        value = raw.trim() ? Number(raw) : undefined;
        if (value === undefined ? key === "maxSlots" : !Number.isSafeInteger(value) || value < min || value > max) {
          ctx.ui.notify("Valor fuera de rango.", "warning");
          continue;
        }
      }
      if (key === "maxSlots") {
        await api("limit", { limit: value });
      } else {
        const { resources } = await api("state");
        const { minSlots, targetCpuPercent, minAvailableMemoryMiB } = resources;
        await api("resources", { minSlots, targetCpuPercent, minAvailableMemoryMiB, [key]: value });
      }
    }
    ctx.ui.notify("Configuración guardada en Relevo.", "info");
  }
}

export default function relevo(pi) {
  const estadoVivo = iniciarSesionViva(pi);
  coordinarTurnos(pi, api, estadoVivo);
  pi.registerCommand("relevo", {
    description: "Abrir el panel de Relevo: recursos y planificación",
    async handler(args, ctx) {
      if (!ctx.hasUI) return ctx.ui.notify("Abre /relevo en una sesión interactiva.", "warning");
      try {
        const history = args.trim().toLowerCase() === "threads" ? await verThreads(ctx, api) : await configure(ctx);
        if (!history) return;
        const paths = history.map(s => s.path);
        const path = paths.length === 1 ? paths[0] : await ctx.ui.select("Abrir sesión de Pi", paths);
        if (!path || path === ctx.sessionManager.getSessionFile()) return;
        try { await access(path); }
        catch { return ctx.ui.notify("El historial ya no está disponible en este equipo.", "warning"); }
        await ctx.switchSession(path);
      }
      catch (error) { ctx.ui.notify("Relevo: " + error.message, "error"); }
    },
  });
}
