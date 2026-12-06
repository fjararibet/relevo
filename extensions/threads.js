import { stripVTControlCharacters } from "node:util";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { Input, Key, matchesKey, truncateToWidth } from "@earendil-works/pi-tui";

const states = {
  running: "En ejecución", cancelling: "Cancelando", queued: "En cola", waiting: "En espera",
  finished: "Terminado", failed: "Fallido", cancelled: "Cancelado",
};
const clean = value => stripVTControlCharacters(String(value ?? "")).replace(/[\p{Cc}\u2028\u2029]/gu, " ").trim();
const normalize = value => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function threadRows(state) {
  const positions = new Map(state.queue.map((run, i) => [run.id, i + 1]));
  const lastEvent = new Map();
  for (const event of state.events) lastEvent.set(event.id, event);
  return state.runs.map(run => {
    const position = positions.get(run.id);
    const event = lastEvent.get(run.id);
    const active = run.status === "running" || run.status === "cancelling";
    const paused = run.manualHold && ["queued", "waiting"].includes(run.status);
    let status = states[run.status] ?? run.status;
    if (paused) status = "Pausado";
    if (run.status === "running" && run.manualHold) status = "Pausa solicitada";
    if (position) status += " #" + position;
    let piId;
    if (run.kind === "external" && run.model === "pi-child") piId = run.title;
    if (run.kind === "external" && run.model === "pi") piId = / · #([\w.-]+)$/.exec(run.title)?.[1];
    return { ...run, piId, statusText: status, position, event,
      group: active ? 0 : position ? 1 : (paused || run.status === "waiting" || run.status === "queued") ? 2 : 3 };
  }).sort((a, b) => a.group - b.group || (a.position ?? 0) - (b.position ?? 0) ||
    (b.event?.seq ?? 0) - (a.event?.seq ?? 0));
}

const filters = [
  { label: "Todos", matches: () => true },
  { label: "En ejecución", matches: row => row.status === "running" || row.status === "cancelling" },
  { label: "Esperando cupo", matches: row => row.status === "queued" && !row.manualHold },
  { label: "Inactivos", matches: row => row.status === "waiting" && !row.manualHold },
  { label: "Pausados", matches: row => row.manualHold && ["waiting", "queued"].includes(row.status) },
];

export function verThreads(ctx, api) {
  return ctx.ui.custom((tui, theme, keys, done) => {
    const stop = new AbortController();
    const search = new Input({ prompt: "Buscar › " });
    let filter = 0;
    let state, rows = [], histories = new Map(), selected, detail, timer, error, updated;
    let indexedCount = -1, indexedAt = 0, indexing = false;
    const title = row => clean(histories.get(row.piId)?.[0]?.name || row.title || row.id);
    const pageSize = () => Math.max(1, Math.min(16, tui.terminal.rows - 10));

    async function indexNames() {
      // Los nombres que muestra /resume se leen localmente. Un thread remoto sigue siendo visible por su ID.
      const count = rows.filter(r => r.piId).length;
      if (!count || indexing || (count === indexedCount && Date.now() - indexedAt < 60000)) return;
      if (Date.now() - indexedAt < 5000) return;
      indexedCount = count;
      indexedAt = Date.now();
      indexing = true;
      try {
        const sessions = await SessionManager.listAll(undefined, stop.signal);
        const local = new Map();
        for (const { id, name, path } of sessions) {
          if (!local.has(id)) local.set(id, []);
          local.get(id).push({ name, path });
        }
        histories = local;
      } catch { /* El nombre es opcional cuando el historial no está disponible. */ }
      finally {
        indexing = false;
        if (!stop.signal.aborted) tui.requestRender();
      }
    }

    async function refresh() {
      try {
        const latest = await api("state", undefined, { signal: stop.signal });
        if (stop.signal.aborted) return;
        rows = threadRows(latest);
        state = latest;
        updated = new Date().toLocaleTimeString();
        error = undefined;
        void indexNames();
      } catch (cause) {
        error = clean(cause.message);
      } finally {
        if (!stop.signal.aborted) {
          tui.requestRender();
          timer = setTimeout(refresh, 2000);
        }
      }
    }

    function visible() {
      const query = normalize(search.getValue().trim());
      return rows.filter(row => filters[filter].matches(row) && (!query || normalize([title(row),
        row.id, row.piId, row.model, row.status, row.statusText].join(" ")).includes(query)));
    }

    function open(row) {
      if (!row) return;
      const history = histories.get(row.piId);
      if (history) return done(history);
      detail = row.id;
      tui.requestRender();
    }

    void refresh();
    return {
      render(width) {
        const lines = [theme.fg("accent", "Relevo · Threads")];
        if (state) {
          const r = state.resources;
          lines.push(`${state.occupied}/${r.effectiveLimit} cupos ocupados · ${state.queue.length} en cola · ${updated}`,
            `Mínimo ${r.minSlots ?? 0} · Máximo ${r.maxSlots}`);
        }
        if (error) lines.push(theme.fg("error", "Sin actualizar · " + error));
        if (!state && !error) lines.push("Consultando el scheduler…");
        if (detail) {
          const row = rows.find(r => r.id === detail);
          if (row) {
            lines.push("", title(row), "Estado  " + row.statusText, "ID Relevo  " + row.id);
            if (row.piId) lines.push("ID Pi  " + clean(row.piId));
            lines.push("Origen  " + clean(row.model || row.kind), `Paso  ${row.step}   Prioridad  ${row.priority}`);
            if (row.event) lines.push("Última actividad  " + new Date(row.event.time).toLocaleString());
          } else lines.push("El thread ya no figura en este scheduler.");
          if (histories.has(row?.piId)) lines.push("", "Enter Abrir sesión · Esc Volver");
          else lines.push("", indexing && row?.piId ? "Buscando historial en Pi…" : "Sin historial de Pi en este equipo", "Esc Volver");
        } else {
          lines.push("Tab · Estado: " + filters[filter].label, ...search.render(width));
          const list = visible();
          const index = Math.max(0, list.findIndex(r => r.id === selected));
          const size = pageSize();
          const start = Math.floor(index / size) * size;
          if (state && !list.length) lines.push(rows.length ? "Sin coincidencias" : "Aún no hay threads");
          for (let i = start; i < Math.min(start + size, list.length); i++) {
            const r = list[i];
            const line = (i === index ? "› " : "  ") + r.statusText.padEnd(16) + "  " + title(r);
            lines.push(i === index ? theme.fg("accent", line) : line);
          }
          if (histories.has(list[index]?.piId)) lines.push("Ctrl+O Abrir sesión");
          if (list.length) lines.push(`${index + 1} de ${list.length} · ↑↓ Elegir · RePág/AvPág · Enter Detalle`);
          lines.push("Esc Cerrar");
        }
        return lines.map(line => truncateToWidth(line, width));
      },
      handleInput(key) {
        if (keys.matches(key, "tui.select.cancel")) {
          if (!detail) return done();
          detail = undefined;
        } else if (detail) {
          if (keys.matches(key, "tui.select.confirm")) open(rows.find(r => r.id === detail));
        } else {
          const list = visible();
          const index = Math.max(0, list.findIndex(r => r.id === selected));
          if (matchesKey(key, Key.tab)) {
            filter = (filter + 1) % filters.length;
            selected = undefined;
          } else if (matchesKey(key, Key.ctrl("o"))) {
            open(list[index]);
          } else if (keys.matches(key, "tui.select.confirm")) detail = selected = list[index]?.id;
          else if ([Key.up, Key.down, Key.pageUp, Key.pageDown].some(k => matchesKey(key, k))) {
            const jump = matchesKey(key, Key.pageUp) || matchesKey(key, Key.pageDown) ? pageSize() : 1;
            const delta = matchesKey(key, Key.up) || matchesKey(key, Key.pageUp) ? -jump : jump;
            selected = list[Math.max(0, Math.min(list.length - 1, index + delta))]?.id;
          } else {
            search.handleInput(key);
            selected = undefined;
          }
        }
        tui.requestRender();
      },
      dispose() { clearTimeout(timer); stop.abort(); },
      invalidate() { search.invalidate(); },
    };
  });
}
