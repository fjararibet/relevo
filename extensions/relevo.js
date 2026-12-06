import { matchesKey, Key, truncateToWidth } from "@earendil-works/pi-tui";

async function api(path, data) {
  const headers = { "Content-Type": "application/json" };
  if (process.env.RELEVO_TOKEN) headers.Authorization = "Bearer " + process.env.RELEVO_TOKEN;
  const response = await fetch(new URL("/api/" + path, process.env.RELEVO_URL || "http://127.0.0.1:3000"), {
    method: data === undefined ? "GET" : "POST", headers, redirect: "error",
    body: JSON.stringify(data), signal: AbortSignal.timeout(5000),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "HTTP " + response.status);
  return result;
}

const fields = [
  ["minSlots", "Mínimo de cupos", 0, 64],
  ["targetCpuPercent", "Objetivo de CPU (%)", 1, 100],
  ["minAvailableMemoryMiB", "Memoria disponible mínima (MiB)", 1, Number.MAX_SAFE_INTEGER],
];

function panel(ctx, state) {
  const r = state.resources;
  const maximum = 64;
  let limit = r.maxSlots;
  let row = 0;
  return ctx.ui.custom((tui, theme, keys, done) => ({
    render(width) {
      const size = Math.max(4, Math.min(24, width - 15));
      const marker = Math.round(limit / maximum * (size - 1));
      const slider = "─".repeat(marker) + "●" + "─".repeat(size - marker - 1) + "  " + limit;
      const options = ["Turnos simultáneos   " + slider,
        ...fields.map(([key, label]) => label + "   " + (r[key] ?? "Sin configurar")), "Política de planificación"];
      return [theme.fg("accent", "Relevo"), "Máximo " + r.maxSlots +
        "   ·   " + state.occupied + " ocupados   ·   " + r.effectiveLimit + " efectivos   ·   " + state.queue.length + " en cola",
        "", ...options.map((label, i) => i === row ? theme.fg("accent", "› " + label) : "  " + label),
        "", "↑↓ Elegir   ←→ Ajustar turnos   Enter Aplicar/editar   Esc Cerrar"].map(line => truncateToWidth(line, width));
    },
    handleInput(key) {
      if (keys.matches(key, "tui.select.cancel")) return done(null);
      if (keys.matches(key, "tui.select.confirm")) {
        done({ row, limit });
        return;
      }
      if (matchesKey(key, Key.up)) row = Math.max(0, row - 1);
      if (matchesKey(key, Key.down)) row = Math.min(fields.length + 1, row + 1);
      if (row === 0) {
        if (matchesKey(key, Key.left)) limit = Math.max(0, limit - 1);
        if (matchesKey(key, Key.right)) limit = Math.min(maximum, limit + 1);
      }
      tui.requestRender();
    },
    invalidate() {},
  }));
}

async function configure(ctx) {
  while (true) {
    const state = await api("state");
    const choice = await panel(ctx, state);
    if (!choice) return;
    if (choice.row === 0) {
      await api("limit", { limit: choice.limit });
    } else if (choice.row === fields.length + 1) {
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
      const [key, label, min, max] = fields[choice.row - 1];
      const raw = await ctx.ui.input(label + " (vacío para desactivar)", String(state.resources[key] ?? ""));
      if (raw === undefined) continue;
      const value = raw.trim() ? Number(raw) : undefined;
      if (value !== undefined && (!Number.isSafeInteger(value) || value < min || value > max)) {
        ctx.ui.notify("Valor fuera de rango.", "warning");
        continue;
      }
      const { resources } = await api("state");
      const targets = Object.fromEntries(fields.map(([k]) => [k, resources[k]]));
      await api("resources", { ...targets, [key]: value });
    }
    ctx.ui.notify("Configuración guardada en Relevo.", "info");
  }
}

export default function relevo(pi) {
  pi.registerCommand("relevo", {
    description: "Abrir el panel de Relevo: recursos y planificación",
    async handler(_args, ctx) {
      if (!ctx.hasUI) return ctx.ui.notify("Abre /relevo en una sesión interactiva.", "warning");
      try { await configure(ctx); }
      catch (error) { ctx.ui.notify("Relevo: " + error.message, "error"); }
    },
  });
}
