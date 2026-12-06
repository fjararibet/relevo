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
  canceled: "Cancelada", expired: "Plazo vencido", limit: "Límite de uso",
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
      : [item.id, label(item.status), priorities[item.priority] ?? item.priority, item.model ?? "Simulado", item.step];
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
  if (fields.get("model")) {
    data.model = fields.get("model");
    data.prompt = fields.get("prompt");
  }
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

// ---------------------------------------------------------------------------------------------------------------
// Modelos y credenciales
// ---------------------------------------------------------------------------------------------------------------

let credentialTimer;
let credentialsLoaded = false;

function element(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

async function credentialAction(path, data, feedback) {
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
    refreshCredentials();
  }
}

const credentialLabels = { api_key: "API key", oauth: "Suscripción", env: "Variable de entorno" };

function providerCard(provider) {
  const feedback = byId("models-feedback");
  const connected = provider.credencial !== null;
  const chip = element("span", { className: "chip" + (connected ? " ok" : ""), textContent: connected ? "Conectado · " + credentialLabels[provider.credencial] : "Sin credencial" });
  const actions = element("div", { className: "provider-actions" });

  const keyInput = element("input", { type: "password", name: "key", autocomplete: "off", required: true, placeholder: "Pegar API key" });
  keyInput.setAttribute("aria-label", "API key de " + provider.nombre);
  const keyForm = element("form", { hidden: true }, [element("div", { className: "inline" }, [keyInput, element("button", { type: "submit", textContent: "Guardar" })])]);
  const keyButton = element("button", { type: "button", textContent: provider.credencial === "api_key" ? "Cambiar API key" : "Agregar API key" });
  keyButton.addEventListener("click", () => {
    keyButton.hidden = true;
    keyForm.hidden = false;
    keyInput.focus();
  });
  keyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (await credentialAction("key", { provider: provider.id, key: keyInput.value }, feedback)) keyInput.value = "";
  });
  actions.append(keyButton, keyForm);

  if (provider.suscripcion === "permitida" && provider.credencial !== "oauth") {
    const login = element("button", { type: "button", textContent: "Iniciar sesión" });
    login.addEventListener("click", () => credentialAction("login", { provider: provider.id }, feedback));
    actions.append(login);
  }
  if (provider.credencial === "api_key" || provider.credencial === "oauth") {
    const logout = element("button", { type: "button", className: "quiet", textContent: "Quitar credencial" });
    logout.addEventListener("click", () => credentialAction("logout", { provider: provider.id }, feedback));
    actions.append(logout);
  }
  const card = element("article", { className: "provider" + (connected ? " connected" : "") }, [
    element("div", { className: "provider-name", textContent: provider.nombre }), chip, actions,
  ]);
  if (provider.suscripcion === "prohibida") {
    card.append(element("p", { className: "note", textContent: "Solo API key: el proveedor no permite usar la suscripción en herramientas de terceros." }));
  }
  return card;
}

function renderModels(providers) {
  const select = byId("model-select");
  const current = select.value;
  const groups = providers.filter((p) => p.modelos.length).map((p) =>
    element("optgroup", { label: p.nombre }, p.modelos.map((id) => element("option", { value: p.id + "/" + id, textContent: id }))));
  select.replaceChildren(element("option", { value: "", textContent: "Simulado (sin credenciales)" }), ...groups);
  select.value = [...select.options].some((o) => o.value === current) ? current : "";
  byId("prompt-field").hidden = !select.value;
}

function link(url, text) {
  return element("a", { href: url, target: "_blank", rel: "noopener", textContent: text });
}

function renderLogin(login) {
  const panel = byId("login-panel");
  panel.hidden = !login;
  if (!login) return;
  const running = login.estado === "en_curso";
  panel.classList.toggle("done", login.estado === "listo");
  panel.classList.toggle("failed", login.estado === "error");
  byId("login-title").textContent = (running ? "Iniciando sesión en " : login.estado === "listo" ? "Sesión iniciada en " : "No se pudo iniciar sesión en ") + login.proveedor;
  const items = login.eventos.map((event) => {
    if (event.type === "auth_url") return element("li", {}, ["Abre ", link(event.url, "la página de autorización"), event.instructions ? ". " + event.instructions : ""]);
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
  let running = false;
  try {
    const data = await request("credentials");
    credentialsLoaded = true;
    if (renderChanged("providers", data.proveedores)) {
      byId("providers").replaceChildren(...data.proveedores.map(providerCard));
      renderModels(data.proveedores);
    }
    if (renderChanged("login", data.login)) renderLogin(data.login);
    running = data.login?.estado === "en_curso";
  } catch {
    if (!credentialsLoaded) byId("models-feedback").textContent = "No se pudo leer el estado de las credenciales.";
  } finally {
    credentialTimer = setTimeout(refreshCredentials, running ? 1000 : 5000);
  }
}

byId("model-select").addEventListener("change", (event) => {
  byId("prompt-field").hidden = !event.target.value;
});
byId("login-answer").addEventListener("submit", (event) => {
  event.preventDefault();
  const select = byId("login-options");
  const value = select.hidden ? byId("login-value").value : select.value;
  credentialAction("answer", { value }, byId("login-panel").querySelector(".feedback"));
});
byId("login-cancel").addEventListener("click", () => credentialAction("cancel", {}, byId("login-panel").querySelector(".feedback")));
byId("login-close").addEventListener("click", () => { byId("login-panel").hidden = true; });

refresh();
refreshCredentials();
