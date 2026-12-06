"use strict";

const byId = (id) => document.getElementById(id);
const pageSize = 25;
const pages = { events: 0, runs: 0 };
const lastRender = new Map();
const timeFormat = new Intl.DateTimeFormat("es", {
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});
const numberFormat = new Intl.NumberFormat("es");
const queueShown = 200;
const targetNames = ["targetCpuPercent", "minAvailableMemoryMiB", "minSlots"];
const labels = new Map(Object.entries({
  yield: "Cedió el cupo", resume: "Reanudada", wait: "En espera", wake: "Despertada",
  pause_requested: "Pausa solicitada", paused_at_checkpoint: "Pausada en punto seguro", manual_resume: "Pausa retirada",
  cancel_requested: "Cancelación solicitada", cancelling: "Cancelando", retry: "Reintento",
  runtime_error: "Error del runtime", recovery_error: "Error de recuperación",
  queued: "En cola", ready: "Lista", running: "En curso", started: "Iniciada",
  step_started: "Inicio de paso", step_start: "Inicio de paso",
  step_completed: "Paso completado", yielded: "Cedió el cupo",
  preempted: "Cedió el cupo", resumed: "Reanudada", waiting: "En espera",
  blocked: "Bloqueada", woken: "Despertada", completed: "Completada",
  finished: "Finalizada", failed: "Fallida", cancelled: "Cancelada",
  canceled: "Cancelada", expired: "Plazo vencido", limit: "Límite de uso",
  priority_changed: "Prioridad cambiada",
}));
const reasons = { manual: "por una persona", deadline: "plazo vencido", drain: "drenado" };

let state;
let runPriority = new Map(); // prioridad por id de ejecución, para el historial
// `/api/state` trae solo lo más reciente. La página conserva lo que ya vio, por `seq`, y pide lo anterior con el
// cursor del servidor (`/api/history/…`). `older` es ese cursor: `null` cuando no queda nada más antiguo.
const seen = { events: new Map(), runs: new Map() };
const listed = { events: [], runs: [] };
const older = { events: undefined, runs: undefined };
let newestEvent = 0;
let limitEdited = false;
let policyEdited = false;
let resourcesEdited = false;
// El editor de la política vive en `politica.js`, compartido con Ciruela.
const policyEditor = PolicyEditor.create(byId("policy-form"), { onEdit: () => { policyEdited = true; } });
const resourcesForm = byId("resources-form");
let pollTimer;
let polling = false;
let refreshPending = false;

function label(value) {
  return labels.get(value.toLowerCase().replaceAll("-", "_")) ?? value;
}

// Nombre del evento con su dato propio: quién canceló, el cambio de prioridad o el reintento pendiente.
function eventLabel(event) {
  const detail = event.detail;
  const extra = !detail ? "" : detail.reason ? reasons[detail.reason] ?? detail.reason
    : detail.from !== undefined ? detail.from + " → " + detail.to
    : detail.attempt !== undefined ? "intento " + detail.attempt : "";
  return label(event.type) + (extra ? " · " + extra : "");
}

function renderChanged(key, data) {
  const signature = JSON.stringify(data);
  if (lastRender.get(key) === signature) return false;
  lastRender.set(key, signature);
  return true;
}

function renderQueue(queue) {
  if (!renderChanged("queue", queue)) return;
  byId("queue-count").textContent = queue.length;
  const content = byId("queue");
  if (!queue.length) {
    content.textContent = "Sin ejecuciones en cola.";
    return;
  }
  const list = element("ol", {}, queue.slice(0, queueShown).map((run) => element("li", {}, [
    element("span", { className: "chip" }, [element("span", { className: "sr-only", textContent: "Prioridad " }), run.priority]),
    run.id,
  ])));
  const rest = queue.length - queueShown;
  content.replaceChildren(list, ...(rest > 0 ? [element("p", { textContent: "y " + rest + " más" })] : []));
}

function renderResources(resources) {
  if (!renderChanged("resources", resources)) return;
  const { maxSlots, effectiveLimit, cpuPercent, availableMemoryMiB, limitedBy } = resources;
  byId("effective").textContent = effectiveLimit + " / " + maxSlots;
  byId("cpu-usage").textContent = cpuPercent === null ? "" : "CPU " + Math.round(cpuPercent) + " %";
  byId("memory-available").textContent = availableMemoryMiB === null
    ? "" : "Memoria disponible " + numberFormat.format(availableMemoryMiB) + " MiB";
  byId("limit-reason").textContent = effectiveLimit >= maxSlots
    ? "" : limitedBy === "cpu" ? "Reducido por CPU" : limitedBy === "memory" ? "Reducido por memoria" : "Ajustando";
}

function renderPage(view) {
  if (!state) return;
  const items = listed[view];
  const total = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.max(0, Math.min(pages[view], total - 1));
  pages[view] = page;
  const rows = items.slice(page * pageSize, (page + 1) * pageSize).map((item) => view === "events"
    ? [item.seq, timeFormat.format(item.time), item.id, runPriority.get(item.id) ?? "—", eventLabel(item), item.step]
    : [item.id, label(item.status), item.priority, item.model ?? (item.kind === "application" ? "Aplicación" : "Simulado"), item.step]);
  if (!renderChanged(view, [page, total, rows])) return;
  const body = document.createDocumentFragment();
  for (const cells of rows) {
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
  byId(view + "-older").hidden = older[view] == null;
}

// Suma a lo ya visto la lectura más reciente y deja las listas ordenadas: eventos del más nuevo al más antiguo y
// ejecuciones por orden de creación.
function accumulate(snapshot) {
  // Entre dos lecturas hubo más eventos que el tope: lo acumulado ya no es continuo y se parte de nuevo.
  if (newestEvent && snapshot.events.length && snapshot.events[0].seq > newestEvent + 1) {
    seen.events.clear();
    older.events = undefined;
  }
  newestEvent = snapshot.events.at(-1)?.seq ?? newestEvent;
  for (const view of ["events", "runs"]) {
    for (const item of snapshot[view]) seen[view].set(item.seq, item);
    if (older[view] === undefined) older[view] = snapshot.history[view].before;
  }
  listed.events = [...seen.events.values()].sort((a, b) => b.seq - a.seq);
  listed.runs = [...seen.runs.values()].sort((a, b) => a.seq - b.seq);
  runPriority = new Map(listed.runs.map((run) => [run.id, run.priority]));
}

async function loadOlder(view, button) {
  button.disabled = true;
  try {
    const page = await request("history/" + view + "?limit=200&before=" + older[view]);
    for (const item of page[view]) if (!seen[view].has(item.seq)) seen[view].set(item.seq, item);
    older[view] = page.next;
    if (state) renderState(state);
  } catch {
    // La próxima lectura del estado avisa si se perdió la conexión; el botón queda para reintentar.
  } finally {
    button.disabled = false;
  }
}

function renderState(snapshot) {
  state = snapshot;
  accumulate(snapshot);
  byId("occupied").textContent = state.occupied;
  byId("available").textContent = state.available;
  renderResources(state.resources);
  if (!limitEdited) byId("limit").value = state.limit;
  if (!resourcesEdited) {
    for (const name of targetNames) resourcesForm.elements[name].value = state.resources[name] ?? (name === "minSlots" ? 0 : "");
  }
  if (!policyEdited && renderChanged("policy", state.policy)) policyEditor.fill(state.policy);
  renderQueue(state.queue);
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
  return response.json();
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
    if (!policyEditor.recipes) policyEditor.loadRecipes((await request("policy")).recipes);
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
  const feedback = form.querySelector(":scope > .feedback");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    let data;
    try {
      data = payload(new FormData(form));
    } catch (error) {
      feedback.classList.add("error");
      feedback.textContent = error.message;
      return;
    }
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

resourcesForm.addEventListener("input", () => { resourcesEdited = true; });
// Omitir un objetivo lo desactiva: el formulario envía siempre los tres valores vigentes y nunca `maxSlots`.
bindForm("resources-form", "resources", (fields) => {
  const data = {};
  for (const name of targetNames) {
    if (fields.get(name) !== "") data[name] = Number(fields.get(name));
  }
  return data;
}, () => {
  resourcesEdited = false;
  return "Objetivos actualizados.";
});

const priorityInput = byId("priority");
const priorityShortcuts = byId("batch-form").querySelectorAll("[data-priority]");
function syncPriorityShortcuts() {
  for (const button of priorityShortcuts) button.setAttribute("aria-pressed", String(priorityInput.value === button.dataset.priority));
}
priorityInput.addEventListener("input", syncPriorityShortcuts);
for (const button of priorityShortcuts) {
  button.addEventListener("click", () => {
    priorityInput.value = button.dataset.priority;
    syncPriorityShortcuts();
  });
}

bindForm("batch-form", "batches", (fields) => {
  const data = { priority: Number(fields.get("priority")) };
  if (fields.get("model")) {
    if (!fields.get("prompt").trim()) {
      byId("prompt").focus();
      throw new Error("Escribe qué debe hacer el agente.");
    }
    data.model = fields.get("model");
    data.prompt = fields.get("prompt");
  }
  for (const name of ["quantity", "steps", "deadlineMs", "waitAfterStep", "waitMs", "stepMs"]) {
    const value = fields.get(name);
    if (value !== "") data[name] = Number(value);
  }
  return data;
}, (data) => {
  const n = data.quantity ?? 1;
  byId("prompt").value = "";
  return (n === 1 ? "Agente en cola" : n + " agentes en cola") + " con " + selected.nombre + " · " + selected.label + ".";
});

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
  byId(view + "-older").querySelector("button").addEventListener("click", (event) => loadOlder(view, event.currentTarget));
}

// ---------------------------------------------------------------------------------------------------------------
// Selector de modelo del compositor (con conexión de proveedores en el mismo menú)
// ---------------------------------------------------------------------------------------------------------------

const SIM = { provider: "", nombre: "Simulado", id: "sim-1", label: "sim-1" };
const credentialLabels = { api_key: "API key", oauth: "Suscripción", env: "Variable de entorno" };
let providers = [];
let login = null;
let selected = SIM;
let credentialTimer;
let selectAfterLogin = false;
let credentialReads = Promise.resolve();

function element(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function remember(value) {
  try { localStorage.setItem("modelo", value); } catch { /* sin almacenamiento */ }
}
function remembered() {
  try { return localStorage.getItem("modelo") ?? ""; } catch { return ""; }
}

function isReal() {
  return selected.provider !== "";
}

function select(choice, { focus = true } = {}) {
  selected = choice;
  byId("model-input").value = isReal() ? choice.provider + "/" + choice.id : "";
  byId("model-provider").textContent = choice.nombre;
  byId("model-label").textContent = choice.label;
  byId("prompt").placeholder = isReal()
    ? "Describe la tarea del agente…"
    : "Opcional: el modelo simulado sigue un guion de prueba y no lee la instrucción.";
  remember(byId("model-input").value);
  renderMenu();
  if (focus) {
    closeMenu();
    byId("prompt").focus();
  }
}

function restoreSelection() {
  const wanted = isReal() ? byId("model-input").value : remembered();
  if (!wanted) return;
  const [providerId, ...rest] = wanted.split("/");
  const provider = providers.find((p) => p.id === providerId);
  const model = provider?.modelos.find((m) => m.id === rest.join("/"));
  if (provider && model) select({ provider: provider.id, nombre: provider.nombre, id: model.id, label: model.nombre }, { focus: false });
  else if (isReal()) select(SIM, { focus: false });
}

async function credentialAction(path, data) {
  const feedback = byId("menu-feedback");
  feedback.classList.remove("error");
  feedback.textContent = "Enviando…";
  try {
    await request("credentials/" + path, data);
    if (path === "login") selectAfterLogin = true;
    feedback.textContent = "";
    return true;
  } catch (error) {
    feedback.classList.add("error");
    feedback.textContent = error.message;
    return false;
  } finally {
    refreshCredentials(path === "key" || path === "logout");
  }
}

function option(choice) {
  const current = selected.provider === choice.provider && selected.id === choice.id;
  const button = element("button", { type: "button", className: "model-option" + (current ? " current" : "") }, [
    element("span", { textContent: choice.label }),
    element("span", { className: "check", textContent: current ? "✓" : "" }),
  ]);
  button.dataset.option = "";
  button.setAttribute("aria-pressed", String(current));
  button.addEventListener("click", () => select(choice));
  return button;
}

function renderMenu() {
  const query = byId("model-search").value.trim().toLowerCase();
  const groups = [];
  for (const provider of [{ id: "", nombre: SIM.nombre, modelos: [{ id: SIM.id, nombre: SIM.label }] }, ...providers]) {
    const options = provider.modelos
      .filter(m => [provider.nombre, m.id, m.nombre].some(text => text.toLowerCase().includes(query)))
      .map(m => option({ provider: provider.id, nombre: provider.nombre, id: m.id, label: m.nombre }));
    if (options.length) groups.push(element("section", { className: "model-group" }, [
      element("header", { textContent: provider.nombre }), ...options
    ]));
  }
  byId("model-list").replaceChildren(...(groups.length ? groups : ["Ningún modelo coincide."]));
}

const providerSelect = byId("provider-select");
const keyForm = byId("provider-key");
const keyInput = keyForm.querySelector("input");

function renderProvider() {
  const provider = providers.find(p => p.id === providerSelect.value);
  const connected = Boolean(provider?.credencial);
  keyForm.hidden = !provider || connected;
  byId("provider-login").hidden = !provider || connected || provider.suscripcion !== "permitida";
  byId("provider-logout").hidden = !connected || provider.credencial === "env";
  byId("provider-status").textContent = connected ? credentialLabels[provider.credencial]
    : provider?.suscripcion === "prohibida" ? "Este proveedor admite solo API key." : "";
}

providerSelect.onchange = () => { keyInput.value = ""; renderProvider(); };
keyForm.onsubmit = async event => {
  event.preventDefault();
  if (await credentialAction("key", { provider: providerSelect.value, key: keyInput.value })) keyInput.value = "";
};
byId("provider-login").onclick = () => credentialAction("login", { provider: providerSelect.value });
byId("provider-logout").onclick = () => credentialAction("logout", { provider: providerSelect.value });
byId("manage-providers").onclick = () => {
  closeMenu();
  byId("providers-dialog").showModal();
  refreshCredentials();
};
byId("providers-close").onclick = () => byId("providers-dialog").close();
byId("providers-dialog").onclose = () => { keyInput.value = ""; byId("model-button").focus(); };

function openMenu() {
  byId("model-menu").hidden = false;
  byId("model-button").setAttribute("aria-expanded", "true");
  renderMenu();
  byId("model-search").focus();
  refreshCredentials();
}

function closeMenu() {
  byId("model-menu").hidden = true;
  byId("model-button").setAttribute("aria-expanded", "false");
  byId("model-search").value = "";
}

function link(url, text) {
  return element("a", { href: url, target: "_blank", rel: "noopener", textContent: text });
}

function renderLogin() {
  const panel = byId("login-panel");
  panel.hidden = !login;
  if (!login) return;
  const running = login.estado === "en_curso";
  const name = providers.find((p) => p.id === login.proveedor)?.nombre ?? login.proveedor;
  panel.classList.toggle("done", login.estado === "listo");
  panel.classList.toggle("failed", login.estado === "error");
  byId("login-title").textContent = (running ? "Iniciando sesión en " : login.estado === "listo" ? "Sesión iniciada en " : "No se pudo iniciar sesión en ") + name;
  const items = login.eventos.map((event) => {
    if (event.type === "auth_url") return element("li", {}, ["Abre ", link(event.url, "la página de autorización"), " y vuelve aquí al terminar."]);
    if (event.type === "device_code") {
      return element("li", {}, ["Ingresa el código ", element("span", { className: "code", textContent: event.userCode }), " en ", link(event.verificationUri, event.verificationUri)]);
    }
    return element("li", {}, [event.message, ...(event.links ?? []).flatMap((l) => [" ", link(l.url, l.label ?? l.url)])]);
  });
  if (login.error) items.push(element("li", { className: "feedback error", textContent: login.error }));
  byId("login-events").replaceChildren(...items);
  const question = login.pregunta;
  byId("login-answer").hidden = !question;
  if (question && byId("login-question").textContent !== question.mensaje) {
    byId("login-question").textContent = question.mensaje;
    const options = byId("login-options");
    const value = byId("login-value");
    options.hidden = question.tipo !== "select";
    value.hidden = question.tipo === "select";
    value.type = question.tipo === "secret" ? "password" : "text";
    value.value = "";
    options.replaceChildren(...(question.opciones ?? []).map((o) => element("option", { value: o.id, textContent: o.label })));
  }
  byId("login-cancel").hidden = !running;
  byId("login-close").hidden = running;
}

function refreshCredentials(catalog = true) {
  // Serializar las lecturas también cuando una acción coincide con el temporizador OAuth.
  credentialReads = credentialReads.then(async () => {
    clearTimeout(credentialTimer);
    try {
      if (!catalog) {
        login = await request("credentials/login");
        catalog = login?.estado === "listo";
      }
      if (catalog) {
        const data = await request("credentials");
        providers = data.proveedores;
        login = data.login;
        const previous = providerSelect.value;
        providerSelect.replaceChildren(...providers.map(p => element("option", { value: p.id, textContent: p.nombre })));
        if (providers.some(p => p.id === previous)) providerSelect.value = previous;
        renderProvider();
        restoreSelection();
        renderMenu();
        if (selectAfterLogin && login?.estado === "listo") {
          const provider = providers.find(p => p.id === login.proveedor);
          const model = provider?.modelos[0];
          if (model) select({ provider: provider.id, nombre: provider.nombre, id: model.id, label: model.nombre }, { focus: false });
          selectAfterLogin = false;
        }
      }
      if (renderChanged("login", login)) renderLogin();
    } catch (error) {
      byId("menu-feedback").textContent = error.message;
    } finally {
      if (login?.estado === "error") selectAfterLogin = false;
      if (login?.estado === "en_curso" || selectAfterLogin) credentialTimer = setTimeout(() => refreshCredentials(false), 1000);
    }
  });
  return credentialReads;
}

byId("model-button").addEventListener("click", () => (byId("model-menu").hidden ? openMenu() : closeMenu()));
byId("model-search").addEventListener("input", renderMenu);
byId("model-search").addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    byId("model-list").querySelector("[data-option]")?.click();
  }
});
byId("model-menu").addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeMenu();
    byId("model-button").focus();
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const items = [...byId("model-list").querySelectorAll("[data-option]")];
  if (!items.length) return;
  event.preventDefault();
  const index = items.indexOf(document.activeElement);
  const next = event.key === "ArrowDown" ? Math.min(items.length - 1, index + 1) : Math.max(0, index - 1);
  items[index === -1 ? 0 : next].focus();
});
document.addEventListener("pointerdown", (event) => {
  if (!byId("model-menu").hidden && !event.target.closest(".picker")) closeMenu();
});

byId("login-send").addEventListener("click", () => {
  const options = byId("login-options");
  credentialAction("answer", { value: options.hidden ? byId("login-value").value : options.value });
});
byId("login-value").addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    byId("login-send").click();
  }
});
byId("login-cancel").addEventListener("click", () => credentialAction("cancel", {}));
byId("login-close").addEventListener("click", () => { byId("login-panel").hidden = true; });

// Compositor: etiqueta del botón y atajo de teclado.
function updateLaunchLabel() {
  const n = Math.max(1, Number(byId("quantity").value) || 1);
  byId("launch-label").textContent = n === 1 ? "Lanzar agente" : "Lanzar " + n + " agentes";
}
byId("quantity").addEventListener("input", updateLaunchLabel);
byId("prompt").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    byId("batch-form").requestSubmit();
  }
});

refresh();

// ---------------------------------------------------------------------------------------------------------------
// Política de scheduling: el editor está en `politica.js`; aquí solo se envía y se compara
// ---------------------------------------------------------------------------------------------------------------

bindForm("policy-form", "policy", policyEditor.read, () => {
  policyEdited = false;
  lastRender.delete("policy"); // el próximo sondeo vuelve a cargar la política vigente
  return "Política actualizada.";
});

function scenarioMetrics(events, background, urgent) {
  const queued = new Map();
  const waits = [];
  const checkpoints = new Map();
  let maxWait = 0;
  const start = events.find(e => background.has(e.id) && e.type === "queued").time;
  for (const e of events) {
    if (!background.has(e.id) && !urgent.has(e.id)) continue;
    if (["queued", "yield", "wake"].includes(e.type)) queued.set(e.id, e.time);
    if (e.type === "step_start" && queued.has(e.id)) {
      const elapsed = e.time - queued.get(e.id);
      if (urgent.has(e.id)) waits.push(elapsed);
      else maxWait = Math.max(maxWait, elapsed);
      queued.delete(e.id);
    }
    if (background.has(e.id) && e.time <= start + 3000) {
      if (e.type === "step_start") checkpoints.set(e.id, e.step - 1);
      if (["yield", "finished"].includes(e.type)) checkpoints.set(e.id, e.step);
    }
  }
  waits.sort((a, b) => a - b);
  const steps = [...checkpoints.values()].reduce((a, b) => a + b, 0);
  return "P95 de espera urgente " + waits[Math.ceil(waits.length * 0.95) - 1] +
    " ms · Máxima espera de fondo " + maxWait + " ms · Pasos de fondo en 3 s " + steps;
}

byId("scenario").addEventListener("click", async event => {
  const button = event.currentTarget;
  const status = byId("scenario-status");
  button.disabled = true;
  try {
    const initial = await request("state");
    if (initial.runs.some(r => !["finished", "cancelled", "failed"].includes(r.status)))
      throw new Error("Espera a que terminen las ejecuciones existentes.");
    const key = JSON.stringify([initial.limit, initial.policy]);
    const previous = new Set(initial.runs.map(r => r.id));
    status.textContent = "Ejecutando escenario…";
    const submit = (quantity, priority, steps, deadlineMs) =>
      request("batches", {quantity, priority, steps, deadlineMs, stepMs: 450}).then(batch => batch.ids);
    const background = new Set(await submit(6, "background", 4, 60000));
    await new Promise(resolve => setTimeout(resolve, 200));
    const urgent = new Set([...await submit(2, "urgent", 1, 60000), ...await submit(2, "urgent", 1, 30000)]);
    const deadline = Date.now() + 65000;
    while (Date.now() < deadline) {
      const current = await request("state");
      if (JSON.stringify([current.limit, current.policy]) !== key ||
          current.runs.some(r => !previous.has(r.id) && !background.has(r.id) && !urgent.has(r.id)))
        throw new Error("La carga o la política cambió durante la prueba.");
      const runs = current.runs.filter(r => background.has(r.id) || urgent.has(r.id));
      if (runs.some(r => ["cancelled", "failed"].includes(r.status))) throw new Error("Una ejecución no completó el escenario.");
      if (runs.every(r => r.status === "finished")) {
        const item = document.createElement("li");
        item.textContent = [policyEditor.matchRecipe(current.policy)?.name ?? "Personalizada", current.limit + " cupos",
          scenarioMetrics(current.events, background, urgent)].join(" · ");
        byId("scenario-results").prepend(item);
        status.textContent = "Escenario completado.";
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error("Venció el plazo del escenario.");
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
refreshCredentials();
