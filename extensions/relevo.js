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
  ["maxSlots", "Cupos normales", 0, 64],
  ["minSlots", "Mínimo de cupos", 0, 64],
  ["targetCpuPercent", "Objetivo de CPU (%)", 1, 100],
  ["minAvailableMemoryMiB", "Memoria disponible mínima (MiB)", 1, Number.MAX_SAFE_INTEGER],
];

function panel(ctx, state) {
  const r = state.resources;
  const maximum = Math.min(64, r.maxSlots);
  let limit = Math.min(maximum, r.ecoLimit ?? 1);
  let row = 0;
  return ctx.ui.custom((tui, theme, keys, done) => ({
    render(width) {
      const size = Math.max(4, Math.min(24, width - 15));
      const marker = Math.round((limit - 1) / Math.max(1, maximum - 1) * (size - 1));
      const slider = maximum ? "─".repeat(marker) + "●" + "─".repeat(size - marker - 1) + "  " + limit : "En pausa";
      const options = ["Límite eco   " + slider, "Volver al modo normal",
        ...fields.map(([key, label]) => label + "   " + (r[key] ?? "Sin configurar")), "Política de planificación"];
      return [theme.fg("accent", "Relevo"), (r.ecoLimit == null ? "Normal" : "Eco · techo " + r.ecoLimit) +
        "   ·   " + state.occupied + " ocupados   ·   " + r.effectiveLimit + " efectivos   ·   " + state.queue.length + " en cola",
        "", ...options.map((label, i) => i === row ? theme.fg("accent", "› " + label) : "  " + label),
        "", "↑↓ Elegir   ←→ Ajustar eco   Enter Aplicar/editar   Esc Cerrar"].map(line => truncateToWidth(line, width));
    },
    handleInput(key) {
      if (keys.matches(key, "tui.select.cancel")) return done(null);
      if (keys.matches(key, "tui.select.confirm")) {
        if (row !== 0 || maximum) done({ row, limit });
        return;
      }
      if (matchesKey(key, Key.up)) row = Math.max(0, row - 1);
      if (matchesKey(key, Key.down)) row = Math.min(fields.length + 2, row + 1);
      if (row === 0 && maximum) {
        if (matchesKey(key, Key.left)) limit = Math.max(1, limit - 1);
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
    if (!Object.hasOwn(state.resources ?? {}, "ecoLimit")) throw Error("Actualiza el servidor de Relevo para usar este panel.");
    const choice = await panel(ctx, state);
    if (!choice) return;
    if (choice.row < 2) {
      await api("eco", { limit: choice.row === 0 ? choice.limit : null });
    } else if (choice.row === fields.length + 2) {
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
      const [key, label, min, max] = fields[choice.row - 2];
      const raw = await ctx.ui.input(label + (key === "maxSlots" ? "" : " (vacío para desactivar)"), String(state.resources[key] ?? ""));
      if (raw === undefined) continue;
      const value = raw.trim() ? Number(raw) : undefined;
      if (value === undefined ? key === "maxSlots" : !Number.isSafeInteger(value) || value < min || value > max) {
        ctx.ui.notify("Valor fuera de rango.", "warning");
        continue;
      }
      if (key === "maxSlots") await api("limit", { limit: value });
      else {
        const { resources } = await api("state");
        const targets = Object.fromEntries(fields.slice(1).map(([k]) => [k, resources[k]]));
        await api("resources", { ...targets, [key]: value });
      }
    }
    ctx.ui.notify("Configuración guardada en Relevo.", "info");
  }
}

export default function relevo(pi) {
  pi.registerCommand("relevo", {
    description: "Abrir el panel de Relevo: modo eco, recursos y planificación",
    async handler(_args, ctx) {
      if (!ctx.hasUI) return ctx.ui.notify("Abre /relevo en una sesión interactiva.", "warning");
      try { await configure(ctx); }
      catch (error) { ctx.ui.notify("Relevo: " + error.message, "error"); }
    },
  });
}
