"use strict";

const byId = (id) => document.getElementById(id);
const pageSize = 25;
const pages = { events: 0, runs: 0 };
const lastRender = new Map();
const timeFormat = new Intl.DateTimeFormat("es", {
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});
const priorities = { urgent: "Urgente", background: "De fondo" };
const labels = new Map(Object.entries({
  yield: "Cedió el cupo", resume: "Reanudada", wait: "En espera", wake: "Despertada",
  cancel_requested: "Cancelación solicitada", cancelling: "Cancelando", retry: "Reintento",
  runtime_error: "Error del runtime", recovery_error: "Error de recuperación",
  queued: "En cola", ready: "Lista", running: "En curso", started: "Iniciada",
  step_started: "Inicio de paso", step_start: "Inicio de paso",
  step_completed: "Paso completado", yielded: "Cedió el cupo",
  preempted: "Cedió el cupo", resumed: "Reanudada", waiting: "En espera",
  blocked: "Bloqueada", woken: "Despertada", completed: "Completada",
  finished: "Finalizada", failed: "Fallida", cancelled: "Cancelada",
  canceled: "Cancelada", expired: "Plazo vencido",
}));

let state;
let limitEdited = false;
let pollTimer;
let polling = false;
let refreshPending = false;

function label(value) {
  return labels.get(value.toLowerCase().replaceAll("-", "_")) ?? value;
}

function renderChanged(key, data) {
  const signature = JSON.stringify(data);
  if (lastRender.get(key) === signature) return false;
  lastRender.set(key, signature);
  return true;
}

function renderQueue(priority, ids) {
  if (!renderChanged(priority, ids)) return;
  byId(priority + "-count").textContent = ids.length;
  const content = byId(priority + "-queue");
  if (!ids.length) {
    content.textContent = "Sin ejecuciones en cola.";
    return;
  }
  const list = document.createElement("ol");
  for (const id of ids) {
    const item = document.createElement("li");
    item.textContent = id;
    list.append(item);
  }
  content.replaceChildren(list);
}

function renderPage(view) {
  if (!state) return;
  const items = state[view];
  const total = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.max(0, Math.min(pages[view], total - 1));
  pages[view] = page;
  const rows = items.slice(page * pageSize, (page + 1) * pageSize);
  if (!renderChanged(view, [page, total, rows])) return;
  const body = document.createDocumentFragment();
  for (const item of rows) {
    const cells = view === "events"
      ? [item.seq, timeFormat.format(item.time), item.id, label(item.type), item.step]
      : [item.id, label(item.status), priorities[item.priority] ?? item.priority, item.step];
    const row = document.createElement("tr");
    for (const value of cells) row.insertCell().textContent = value;
    body.append(row);
  }
  byId(view + "-body").replaceChildren(body);
  const empty = byId(view + "-empty");
  empty.hidden = items.length > 0;
  empty.textContent = view === "events" ? "Aún no hay eventos." : "Aún no hay ejecuciones.";
  const pager = byId(view + "-pager");
  pager.hidden = total === 1;
  pager.querySelector("span").textContent = (page + 1) + " / " + total;
  pager.firstElementChild.disabled = page === 0;
  pager.lastElementChild.disabled = page === total - 1;
}

function renderState(snapshot) {
  snapshot.events.sort((a, b) => b.seq - a.seq);
  state = snapshot;
  byId("occupied").textContent = state.occupied;
  byId("available").textContent = state.available;
  if (!limitEdited) byId("limit").value = state.limit;
  for (const priority of Object.keys(priorities)) renderQueue(priority, state.queue[priority]);
  renderPage("events");
  renderPage("runs");
}

async function request(path, data) {
  const options = data === undefined
    ? { cache: "no-store" }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
  const response = await fetch("/api/" + path, { ...options, signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    const message = detail?.error ?? detail?.message;
    throw new Error(typeof message === "string" ? message : "Error HTTP " + response.status);
  }
  if (data === undefined) return response.json();
}

function connection(online) {
  const indicator = byId("connection");
  const status = online ? "online" : "offline";
  if (indicator.dataset.state === status) return;
  indicator.dataset.state = status;
  indicator.textContent = online ? "En vivo" : "Sin conexión · Reintentando";
}

async function refresh() {
  clearTimeout(pollTimer);
  if (polling) {
    refreshPending = true;
    return;
  }
  polling = true;
  try {
    renderState(await request("state"));
    connection(true);
  } catch {
    connection(false);
  } finally {
    polling = false;
    pollTimer = setTimeout(refresh, refreshPending ? 0 : 1000);
    refreshPending = false;
  }
}

function bindForm(formId, path, payload, success) {
  const form = byId(formId);
  const button = form.querySelector("button[type=submit]");
  const feedback = form.querySelector(".feedback");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    const data = payload(new FormData(form));
    button.disabled = true;
    feedback.classList.remove("error");
    feedback.textContent = "Enviando…";
    try {
      await request(path, data);
      feedback.textContent = success(data);
      refresh();
    } catch (error) {
      feedback.classList.add("error");
      feedback.textContent = "No se pudo confirmar la solicitud. " + error.message;
    } finally {
      button.disabled = false;
    }
  });
}

byId("limit").addEventListener("input", () => { limitEdited = true; });
bindForm("limit-form", "limit", (fields) => ({ limit: Number(fields.get("limit")) }), (data) => {
  if (Number(byId("limit").value) === data.limit) limitEdited = false;
  return "Límite actualizado.";
});

bindForm("batch-form", "batches", (fields) => {
  const data = { priority: fields.get("priority") };
  for (const name of ["quantity", "steps", "deadlineMs", "waitAfterStep", "waitMs", "stepMs"]) {
    const value = fields.get(name);
    if (value !== "") data[name] = Number(value);
  }
  return data;
}, () => "Lote enviado.");

bindForm("wake-form", "wake", (fields) => ({ id: fields.get("id") }),
  () => "Señal de reanudación enviada.");

for (const view of ["events", "runs"]) {
  byId("show-" + view).addEventListener("click", () => {
    for (const name of ["events", "runs"]) {
      byId(name + "-view").hidden = name !== view;
      byId("show-" + name).setAttribute("aria-pressed", String(name === view));
    }
  });
  for (const button of byId(view + "-pager").querySelectorAll("button")) {
    button.addEventListener("click", () => {
      pages[view] += Number(button.dataset.offset);
      renderPage(view);
    });
  }
}

refresh();
