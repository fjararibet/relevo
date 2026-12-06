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
const criterionLabels = {
  arrival: "Llegada", deadline: "Vencimiento más próximo", cache: "Caché que vence antes", leastSteps: "Menos pasos hechos",
};
const targetNames = ["targetCpuPercent", "minAvailableMemoryMiB", "minSlots"];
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
  canceled: "Cancelada", expired: "Plazo vencido", limit: "Límite de uso",
}));

let state;
let runPriority = new Map(); // prioridad por id de ejecución, para el historial
let recipes; // llegan del servidor con la primera respuesta
let limitEdited = false;
let policyEdited = false;
let resourcesEdited = false;
const policyForm = byId("policy-form");
const resourcesForm = byId("resources-form");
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
  const items = state[view];
  const total = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.max(0, Math.min(pages[view], total - 1));
  pages[view] = page;
  const rows = items.slice(page * pageSize, (page + 1) * pageSize).map((item) => view === "events"
    ? [item.seq, timeFormat.format(item.time), item.id, runPriority.get(item.id) ?? "—", label(item.type), item.step]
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
}

function renderState(snapshot) {
  snapshot.events.sort((a, b) => b.seq - a.seq);
  state = snapshot;
  runPriority = new Map(state.runs.map((run) => [run.id, run.priority]));
  byId("occupied").textContent = state.occupied;
  byId("available").textContent = state.available;
  renderResources(state.resources);
  if (!limitEdited) byId("limit").value = state.limit;
  if (!resourcesEdited) {
    for (const name of targetNames) resourcesForm.elements[name].value = state.resources[name] ?? (name === "minSlots" ? 0 : "");
  }
  if (!policyEdited && renderChanged("policy", state.policy)) fillPolicy(state.policy);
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
    if (!recipes) loadRecipes((await request("policy")).recipes);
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
let menuDirty = false;
let expanded = null; // proveedor sin conectar cuyo formulario está abierto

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
    feedback.textContent = "";
    return true;
  } catch (error) {
    feedback.classList.add("error");
    feedback.textContent = error.message;
    return false;
  } finally {
    await refreshCredentials();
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

function connectBlock(provider) {
  const block = element("div", { className: "connect" });
  const input = element("input", { type: "password", autocomplete: "off", placeholder: "Pegar API key" });
  input.setAttribute("aria-label", "API key de " + provider.nombre);
  const save = element("button", { type: "button", textContent: "Guardar" });
  const submit = async () => {
    if (!input.value.trim()) return input.focus();
    if (await credentialAction("key", { provider: provider.id, key: input.value })) input.value = "";
  };
  save.addEventListener("click", submit);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    }
  });
  block.append(element("div", { className: "inline" }, [input, save]));
  if (provider.suscripcion === "permitida") {
    const signIn = element("button", { type: "button", className: "link", textContent: "o iniciar sesión con tu suscripción" });
    signIn.addEventListener("click", () => credentialAction("login", { provider: provider.id }));
    block.append(signIn);
  } else if (provider.suscripcion === "prohibida") {
    block.append(element("p", { className: "menu-note", textContent: "Solo API key: el proveedor no permite usar la suscripción en herramientas de terceros." }));
  }
  return block;
}

function renderMenu() {
  const list = byId("model-list");
  // No pisar lo que se está escribiendo (búsqueda aparte) en una clave o en la respuesta del login.
  if (list.contains(document.activeElement) && document.activeElement.tagName === "INPUT") {
    menuDirty = true;
    return;
  }
  menuDirty = false;
  const query = byId("model-search").value.trim().toLowerCase();
  const matches = (...texts) => !query || texts.some((t) => t.toLowerCase().includes(query));
  const groups = [];
  if (matches("simulado", "sim-1")) {
    groups.push(element("section", { className: "model-group" }, [
      element("header", {}, [element("strong", { textContent: "Simulado" }), element("span", { className: "chip ok", textContent: "Sin credenciales" })]),
      option(SIM),
    ]));
  }
  // Primero lo que se puede usar; los proveedores sin conectar quedan al final, plegados.
  const ordered = [...providers].sort((a, b) => Number(a.credencial === null) - Number(b.credencial === null));
  for (const provider of ordered) {
    const models = provider.modelos.filter((m) => matches(provider.nombre, m.id, m.nombre));
    const connected = provider.credencial !== null;
    if (connected ? !models.length : !matches(provider.nombre)) continue;
    const header = element("header", {}, [
      element("strong", { textContent: provider.nombre }),
      element("span", { className: "chip" + (connected ? " ok" : ""), textContent: connected ? credentialLabels[provider.credencial] : "Sin conectar" }),
    ]);
    if (provider.credencial === "api_key" || provider.credencial === "oauth") {
      const remove = element("button", { type: "button", className: "link quiet", textContent: "Desconectar" });
      remove.addEventListener("click", () => credentialAction("logout", { provider: provider.id }));
      header.append(remove);
    }
    if (!connected && expanded !== provider.id) {
      const connect = element("button", { type: "button", className: "link", textContent: "Conectar" });
      connect.addEventListener("click", () => {
        expanded = provider.id;
        renderMenu();
        byId("model-list").querySelector(".connect input")?.focus();
      });
      header.append(connect);
    }
    const body = connected
      ? models.map((m) => option({ provider: provider.id, nombre: provider.nombre, id: m.id, label: m.nombre }))
      : expanded === provider.id ? [connectBlock(provider)] : [];
    groups.push(element("section", { className: "model-group" + (connected ? "" : " disconnected") }, [header, ...body]));
  }
  if (!groups.length) groups.push(element("p", { className: "empty", textContent: "Ningún modelo coincide." }));
  list.replaceChildren(...groups);
}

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

async function refreshCredentials() {
  clearTimeout(credentialTimer);
  try {
    const data = await request("credentials");
    const finished = login?.estado === "en_curso" && data.login?.estado === "listo";
    providers = data.proveedores;
    login = data.login;
    if (renderChanged("providers", providers)) {
      restoreSelection();
      renderMenu();
    }
    if (renderChanged("login", login)) renderLogin();
    // Al terminar el login, el primer modelo del proveedor queda elegido.
    if (finished) {
      const provider = providers.find((p) => p.id === data.login.proveedor);
      const model = provider?.modelos[0];
      if (model) select({ provider: provider.id, nombre: provider.nombre, id: model.id, label: model.nombre }, { focus: false });
    }
  } catch {
    /* el indicador de conexión ya avisa */
  } finally {
    const active = login?.estado === "en_curso" || !byId("model-menu").hidden;
    credentialTimer = setTimeout(refreshCredentials, active ? 1000 : 10000);
  }
}

byId("model-button").addEventListener("click", () => (byId("model-menu").hidden ? openMenu() : closeMenu()));
byId("model-search").addEventListener("input", renderMenu);
byId("model-search").addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    byId("model-list").querySelector("[data-option]")?.click();
  }
});
byId("model-list").addEventListener("focusout", () => setTimeout(() => menuDirty && renderMenu()));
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
// Política de scheduling: recetas del servidor y un grupo de campos por decisión
// ---------------------------------------------------------------------------------------------------------------

const recipeSelect = byId("recipe");
const bandsEditor = byId("bands-editor");
const orderList = byId("order");
const orderItems = new Map();

/** Filas editables de números con texto intercalado: «[N] cupos solo para prioridad [X] o menor · Quitar». */
function rowEditor(container, addButton, parts) {
  function add(values = {}) {
    const row = element("div", { className: "row" });
    for (const part of parts) {
      if (typeof part === "string") {
        row.append(element("span", { textContent: part }));
        continue;
      }
      const input = element("input", { type: "number", min: part.min, max: part.max, step: 1, required: true, value: values[part.key] ?? "" });
      input.dataset.key = part.key;
      input.setAttribute("aria-label", part.label);
      row.append(input);
    }
    const remove = element("button", { type: "button", className: "link quiet", textContent: "Quitar" });
    remove.addEventListener("click", () => {
      const neighbour = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      (neighbour?.querySelector("input") ?? addButton).focus();
      policyChanged();
    });
    row.append(remove);
    container.append(row);
    return row;
  }
  addButton.addEventListener("click", () => {
    add().querySelector("input").focus();
    policyChanged();
  });
  return {
    set(list) {
      container.replaceChildren();
      list.forEach(add);
    },
    read: () => [...container.children].map((row) => Object.fromEntries(
      [...row.querySelectorAll("input")].map((input) => [input.dataset.key, numeric(input)]))),
  };
}

// Un campo vacío no es un 0: viaja como `null` y el servidor lo rechaza con su mensaje.
function numeric(input) {
  return input.value === "" ? NaN : Number(input.value);
}

const bands = rowEditor(byId("bands"), byId("add-band"), [
  "Hasta prioridad", { key: "upTo", label: "Hasta prioridad", min: 0, max: 100 },
  "con", { key: "turns", label: "Turnos por ciclo", min: 1, max: 1000 }, "turnos por ciclo",
]);
const reservations = rowEditor(byId("reservations"), byId("add-reservation"), [
  { key: "slots", label: "Cupos reservados", min: 1, max: 64 }, "cupos solo para prioridad",
  { key: "maxPriority", label: "Prioridad máxima de la reserva", min: 0, max: 99 }, "o menor",
]);

function orderItem(criterion) {
  let item = orderItems.get(criterion);
  if (item) return item;
  const name = criterionLabels[criterion] ?? criterion;
  const buttons = [["Subir ", "↑", -1], ["Bajar ", "↓", 1]].map(([action, text, offset]) => {
    const button = element("button", { type: "button", textContent: text });
    button.setAttribute("aria-label", action + name);
    button.addEventListener("click", () => {
      // Se mueve el vecino, no esta fila: así el botón pulsado conserva el foco.
      if (offset < 0) item.after(item.previousElementSibling);
      else item.before(item.nextElementSibling);
      policyChanged();
      if (button.disabled) buttons.find((other) => !other.disabled)?.focus();
      const position = [...orderList.children].indexOf(item) + 1;
      byId("order-status").textContent = name + ": posición " + position + " de " + orderList.children.length + ".";
    });
    return button;
  });
  item = element("li", {}, [
    element("label", { className: "toggle" }, [element("input", { type: "checkbox", value: criterion }), name]),
    ...buttons,
  ]);
  orderItems.set(criterion, item);
  return item;
}

function readPolicy() {
  const fields = policyForm.elements;
  return {
    priority: fields.priority.value,
    bands: fields.priority.value === "weighted" ? bands.read() : [],
    agingSeconds: numeric(fields.agingSeconds),
    order: [...orderList.querySelectorAll("input:checked")].map((input) => input.value),
    preempt: fields.preempt.checked,
    quantum: numeric(fields.quantum),
    maxPreemptions: numeric(fields.maxPreemptions),
    resume: fields.resume.value,
    reservations: reservations.read(),
  };
}

/** Receta equivalente a la política: ignora lo que no rige (tramos sin reparto ponderado, criterios tras la llegada). */
function matchRecipe(policy) {
  const key = (p) => {
    const arrival = p.order.indexOf("arrival");
    return JSON.stringify([
      p.priority, p.priority === "weighted" ? p.bands.map((band) => [band.upTo, band.turns]) : [], p.agingSeconds,
      arrival === -1 ? p.order : p.order.slice(0, arrival), p.preempt, p.quantum, p.maxPreemptions, p.resume,
      p.reservations.map((reservation) => [reservation.slots, reservation.maxPriority]),
    ]);
  };
  const wanted = key(policy);
  return (recipes ?? []).find((recipe) => key(recipe.policy) === wanted);
}

/** Ajusta lo que depende de los campos: tramos visibles, campos sin efecto, botones del orden y receta mostrada. */
function syncPolicy() {
  const fields = policyForm.elements;
  bandsEditor.hidden = bandsEditor.disabled = fields.priority.value !== "weighted";
  fields.quantum.disabled = fields.maxPreemptions.disabled = !fields.preempt.checked;
  let applies = true;
  const items = [...orderList.children];
  items.forEach((item, index) => {
    const box = item.querySelector("input");
    item.classList.toggle("unused", !(box.checked && applies));
    if (box.checked && box.value === "arrival") applies = false;
    const [up, down] = item.querySelectorAll("button");
    up.disabled = index === 0;
    down.disabled = index === items.length - 1;
  });
  const recipe = matchRecipe(readPolicy());
  recipeSelect.value = recipe?.id ?? "";
  byId("recipe-description").textContent = recipe?.description ?? "Combinación propia: no coincide con ninguna receta.";
}

function fillPolicy(policy) {
  const fields = policyForm.elements;
  for (const name of ["priority", "agingSeconds", "quantum", "maxPreemptions", "resume"]) fields[name].value = policy[name];
  fields.preempt.checked = policy.preempt;
  bands.set(policy.bands);
  reservations.set(policy.reservations);
  // Primero los criterios incluidos, en su orden; después el resto, sin marcar.
  for (const criterion of [...policy.order, ...Object.keys(criterionLabels).filter((c) => !policy.order.includes(c))]) {
    const item = orderItem(criterion);
    item.querySelector("input").checked = policy.order.includes(criterion);
    orderList.append(item);
  }
  syncPolicy();
}

function policyChanged() {
  policyEdited = true;
  syncPolicy();
}

function loadRecipes(list) {
  recipes = list;
  recipeSelect.append(...recipes.map((recipe) => element("option", { value: recipe.id, textContent: recipe.name })));
}

policyForm.addEventListener("input", (event) => {
  if (event.target === recipeSelect) {
    policyEdited = true;
    fillPolicy(recipes.find((recipe) => recipe.id === recipeSelect.value).policy);
    return;
  }
  // Al pasar a ponderada sin tramos, parte de los de la receta ponderada del servidor.
  if (event.target === policyForm.elements.priority && event.target.value === "weighted" && !byId("bands").children.length) {
    bands.set(recipes.find((recipe) => recipe.policy.priority === "weighted")?.policy.bands ?? []);
  }
  policyChanged();
});
bindForm("policy-form", "policy", readPolicy, () => {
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
        item.textContent = [matchRecipe(current.policy)?.name ?? "Personalizada", current.limit + " cupos",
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
