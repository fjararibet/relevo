"use strict";

/*
 * Conexión de proveedores de modelos, compartida por Ciruela (`configuracion.html`) y por el panel (`index.html`).
 *
 * `Proveedores.create(root, opciones)` construye dentro de `root` la búsqueda y la lista de proveedores. Al abrir uno
 * aparecen sus acciones: guardar una API key, conectar por preguntas, iniciar sesión con la cuenta (con sus eventos,
 * el enlace de autorización y la pregunta que hay que responder), cancelar, desconectar y volver a ofrecer los
 * modelos que el proveedor había rechazado. Cada página define el aspecto de las clases `prov-*`.
 *
 * El avance de una conexión en curso llega por avisos del servidor (`GET /api/credentials/login/events`).
 *
 * Opciones: `onChange({ providers, login })` con cada estado nuevo del servidor y `onLoginDone(provider)` cuando
 * termina bien un inicio de sesión hecho desde esta página.
 * Devuelve `{ refresh() }`, que vuelve a leer el estado y resuelve cuando ya está en pantalla.
 */
const Proveedores = (() => {
  let instances = 0;

  function element(tag, props = {}, children = []) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function link(url, text) {
    return element("a", { href: url, target: "_blank", rel: "noopener", textContent: text });
  }

  /** Para buscar sin distinguir mayúsculas ni tildes. */
  function plain(text) {
    return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  }

  function listed(names, shown) {
    const rest = names.length - shown;
    return names.slice(0, shown).join(", ") + (rest > 0 ? " y " + rest + " más" : "");
  }

  async function request(path, data) {
    const options = data === undefined
      ? { cache: "no-store" }
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
    // Guardar o quitar una credencial consulta el catálogo de la cuenta antes de responder: por eso el plazo largo.
    const response = await fetch("/api/credentials" + path, { ...options, signal: AbortSignal.timeout(data === undefined ? 10000 : 20000) });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "Error HTTP " + response.status);
    return body;
  }

  function reason(error) {
    if (error.name === "TimeoutError") return "Se agotó el tiempo de espera.";
    if (error instanceof TypeError) return "El servidor no responde.";
    return error.message;
  }

  function create(root, { onChange = () => {}, onLoginDone = () => {} } = {}) {
    const uid = "prov" + (++instances);
    let providers = [];
    let login = null;
    let loaded = false;
    let open = null;          // id del proveedor desplegado
    let watching = false;     // esta página vio en curso la conexión actual: solo entonces muestra cómo terminó
    let dismissed = false;    // la persona cerró el aviso de la conexión terminada
    let stream = null;
    let reads = Promise.resolve();
    const rows = new Map();   // id → { item, signature }

    // --- Esqueleto fijo ----------------------------------------------------------------------------------------

    const search = element("input", { type: "search", id: uid + "-search", placeholder: "Buscar proveedor…", autocomplete: "off" });
    const count = element("p", { className: "prov-count note" });
    count.setAttribute("role", "status");
    const flash = element("p", { className: "prov-flash" });
    flash.setAttribute("role", "status");
    const list = element("ul", { className: "prov-list" });
    list.setAttribute("role", "list");
    const empty = element("p", { className: "prov-empty note", hidden: true });
    root.classList.add("prov");
    root.replaceChildren(
      element("div", { className: "prov-tools" }, [
        element("label", { className: "sr-only", htmlFor: search.id, textContent: "Buscar proveedor" }), search, count,
      ]),
      flash, list, empty,
    );

    // Un solo bloque para la conexión en curso; se muestra dentro del proveedor al que pertenece.
    const loginTitle = element("p", { className: "prov-login-title" });
    const loginEvents = element("ul", { className: "prov-events" });
    loginEvents.setAttribute("aria-live", "polite");
    const question = element("label", { className: "prov-question" });
    const answerText = element("input", { id: uid + "-answer", autocomplete: "off" });
    const answerOptions = element("select", { id: uid + "-options", hidden: true });
    const send = element("button", { type: "button", className: "primary", textContent: "Enviar" });
    const answer = element("div", { className: "prov-answer", hidden: true }, [
      question, element("div", { className: "prov-inline" }, [answerText, answerOptions, send]),
    ]);
    const cancel = element("button", { type: "button", textContent: "Cancelar" });
    const done = element("button", { type: "button", textContent: "Listo", hidden: true });
    const loginBox = element("div", { className: "prov-login" }, [
      loginTitle, loginEvents, answer, element("div", { className: "prov-inline" }, [cancel, done]),
    ]);
    loginBox.setAttribute("role", "group");
    loginBox.setAttribute("aria-label", "Conexión en curso");
    for (const [node, role] of [[answerText, "answer"], [answerOptions, "options"], [send, "send"], [cancel, "cancel"], [done, "done"]]) {
      node.dataset.role = role;
    }

    function say(text, isError = false) {
      flash.classList.toggle("error", isError);
      flash.textContent = text;
    }

    const byId = (id) => providers.find((p) => p.id === id);
    const loginShown = () => login && (login.estado === "en_curso" || (watching && !dismissed));

    // --- Acciones ------------------------------------------------------------------------------------------------

    /** Envía una acción y vuelve a leer el estado. Devuelve si el servidor la aceptó. */
    async function act(path, data, success) {
      say("Enviando…");
      let accepted = false;
      try {
        await request(path, data);
        accepted = true;
        say(success ?? "");
      } catch (error) {
        say(reason(error), true);
      }
      await refresh();
      return accepted;
    }

    function startLogin(provider, type) {
      watching = true;
      dismissed = false;
      return act("/login", { provider: provider.id, type });
    }

    // --- Un proveedor ----------------------------------------------------------------------------------------------

    function stateChip(provider) {
      const running = login?.estado === "en_curso" && login.proveedor === provider.id;
      const text = running ? "Conectando…"
        : provider.incompleta ? "Incompleta"
        : provider.credencial === "api_key" ? "API key"
        : provider.credencial === "oauth" ? (provider.esSuscripcion ? "Suscripción" : "Sesión iniciada")
        : provider.credencial === "env" ? "Servidor"
        : "Sin conectar";
      const chip = element("span", { className: "prov-state chip", textContent: text });
      if (provider.incompleta) chip.classList.add("warn");
      else if (provider.credencial || running) chip.classList.add("on");
      return chip;
    }

    function disconnectButton(provider) {
      const button = element("button", { type: "button", textContent: "Desconectar" });
      button.dataset.role = "logout";
      const disarm = () => {
        delete button.dataset.armed;
        button.textContent = "Desconectar";
      };
      // Dos pasos: volver a iniciar sesión cuesta más que un clic de más.
      button.addEventListener("click", () => {
        if (button.dataset.armed) return void act("/logout", { provider: provider.id }, provider.nombre + " quedó desconectado.");
        button.dataset.armed = "1";
        button.textContent = "Confirmar: desconectar " + provider.nombre;
        say("Pulsa de nuevo para desconectar " + provider.nombre + ". Los agentes que lo usan fallarán en su próximo paso.");
      });
      button.addEventListener("blur", disarm);
      return button;
    }

    function connectedPanel(provider) {
      const how = provider.credencial === "api_key" ? "Conectado con una API key."
        : provider.credencial === "oauth" ? (provider.esSuscripcion ? "Sesión iniciada con la suscripción." : "Sesión iniciada con la cuenta.")
        : "Usa las credenciales del servidor" + (provider.origen ? " (" + provider.origen + ")" : "") + ". Se cambian en el servidor, no desde aquí.";
      const names = provider.modelos.map((m) => m.nombre);
      const parts = [
        element("p", { textContent: how }),
        element("p", { className: "note", textContent: !names.length ? "Esta cuenta no tiene modelos que se puedan usar."
          : (names.length === 1 ? "1 modelo disponible: " : names.length + " modelos disponibles: ") + listed(names, 6) + "." }),
      ];
      if (provider.rechazados.length) {
        const n = provider.rechazados.length;
        const again = element("button", { type: "button", className: "link", textContent: n === 1 ? "Volver a ofrecerlo" : "Volver a ofrecerlos" });
        again.dataset.role = "forget";
        again.addEventListener("click", () => act("/forget", { provider: provider.id }, "Los modelos de " + provider.nombre + " se vuelven a ofrecer."));
        parts.push(element("p", { className: "note" }, [
          (n === 1 ? "No se ofrece 1 modelo que el proveedor rechazó con esta cuenta: " : "No se ofrecen " + n + " modelos que el proveedor rechazó con esta cuenta: ")
            + listed(provider.rechazados, 6) + ". ", again,
        ]));
      }
      if (provider.credencial !== "env") parts.push(element("div", { className: "prov-inline" }, [disconnectButton(provider)]));
      return parts;
    }

    function disconnectedPanel(provider) {
      const parts = [];
      if (provider.conexion === "clave") {
        const input = element("input", { type: "password", id: uid + "-key-" + provider.id, autocomplete: "off", required: true });
        input.dataset.role = "key";
        const save = element("button", { type: "submit", className: "primary", textContent: "Guardar" });
        save.dataset.role = "save";
        const form = element("form", { className: "prov-key" }, [
          element("label", { htmlFor: input.id, textContent: "API key de " + provider.nombre }), input, save,
        ]);
        let sending = false; // sin `disabled`: el botón conserva el foco mientras se envía
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          if (sending) return;
          sending = true;
          const key = input.value;
          input.value = ""; // la clave no se queda en la página ni si el envío falla
          await act("/key", { provider: provider.id, key }, provider.nombre + " quedó conectado.");
          sending = false;
        });
        parts.push(form);
      } else {
        const wizard = element("button", { type: "button", className: "primary", textContent: "Conectar" });
        wizard.dataset.role = "wizard";
        wizard.addEventListener("click", () => startLogin(provider, "api_key"));
        parts.push(element("p", { className: "note", textContent: "La conexión pide varios datos, uno por pregunta." }),
          element("div", { className: "prov-inline" }, [wizard]));
      }
      if (provider.suscripcion === "permitida") {
        const signIn = element("button", { type: "button",
          textContent: provider.esSuscripcion ? "Iniciar sesión con la suscripción" : "Iniciar sesión con " + provider.nombre });
        signIn.dataset.role = "login";
        signIn.addEventListener("click", () => startLogin(provider, "oauth"));
        parts.push(element("div", { className: "prov-inline" }, [signIn]));
      } else if (provider.suscripcion === "prohibida") {
        parts.push(element("p", { className: "note",
          textContent: "La suscripción de este proveedor no se puede usar desde herramientas de terceros: se conecta solo con API key." }));
      }
      return parts;
    }

    function buildItem(provider) {
      const expanded = open === provider.id;
      const toggle = element("button", { type: "button", className: "prov-toggle" }, [
        element("span", { className: "prov-name", textContent: provider.nombre }), stateChip(provider),
        element("span", { className: "prov-caret", textContent: "▾" }),
      ]);
      toggle.lastElementChild.setAttribute("aria-hidden", "true");
      toggle.dataset.role = "toggle";
      toggle.setAttribute("aria-expanded", String(expanded));
      const panel = element("div", { className: "prov-panel", id: uid + "-panel-" + provider.id, hidden: !expanded });
      toggle.setAttribute("aria-controls", panel.id);
      toggle.addEventListener("click", () => {
        open = expanded ? null : provider.id;
        say("");
        render();
      });
      if (expanded) {
        const connecting = loginShown() && login.proveedor === provider.id;
        if (provider.incompleta) {
          panel.append(element("p", { textContent: "Hay una credencial guardada, pero le faltan datos o archivos en el servidor y no sirve para llamar al modelo. Desconéctala y vuelve a conectar." }),
            element("div", { className: "prov-inline" }, [disconnectButton(provider)]));
        } else if (provider.credencial) panel.append(...connectedPanel(provider));
        else if (!connecting || login.estado !== "en_curso") panel.append(...disconnectedPanel(provider));
        if (connecting) panel.append(loginBox);
      }
      const item = element("li", { className: "prov-item" }, [toggle, panel]);
      item.dataset.id = provider.id;
      return item;
    }

    // --- Pintado ---------------------------------------------------------------------------------------------------

    /** Devuelve el control de una pregunta recién llegada si le corresponde recibir el foco. */
    function renderLogin(focused) {
      if (!loginShown()) return null;
      let toFocus = null;
      const running = login.estado === "en_curso";
      const name = byId(login.proveedor)?.nombre ?? login.proveedor;
      const session = login.tipo === "oauth";
      loginBox.classList.toggle("done", login.estado === "listo");
      loginBox.classList.toggle("failed", login.estado === "error");
      loginTitle.textContent = running ? (session ? "Iniciando sesión en " : "Conectando ") + name
        : login.estado === "listo" ? (session ? "Sesión iniciada en " : "Conexión lista con ") + name
        : (session ? "No se pudo iniciar sesión en " : "No se pudo conectar ") + name;
      const signature = JSON.stringify([login.eventos, login.error]);
      if (loginEvents.dataset.signature !== signature) {
        loginEvents.dataset.signature = signature;
        const items = login.eventos.map((event) => {
          if (event.type === "auth_url") return element("li", {}, ["Abre ", link(event.url, "la página de autorización"), " y vuelve aquí al terminar."]);
          if (event.type === "device_code") {
            return element("li", {}, ["Ingresa el código ", element("span", { className: "prov-code", textContent: event.userCode }), " en ", link(event.verificationUri, event.verificationUri)]);
          }
          return element("li", {}, [event.message, ...(event.links ?? []).flatMap((l) => [" ", link(l.url, l.label ?? l.url)])]);
        });
        if (login.error) items.push(element("li", { className: "prov-error", textContent: login.error }));
        loginEvents.replaceChildren(...items);
        loginEvents.hidden = !items.length;
      }
      const ask = running ? login.pregunta : null;
      answer.hidden = !ask;
      const asked = ask ? JSON.stringify(ask) : "";
      if (ask && answer.dataset.signature !== asked) {
        const choose = ask.tipo === "select";
        question.textContent = ask.mensaje;
        question.htmlFor = choose ? answerOptions.id : answerText.id;
        answerOptions.hidden = !choose;
        answerText.hidden = choose;
        answerText.type = ask.tipo === "secret" ? "password" : "text";
        answerText.placeholder = ask.ejemplo ?? "";
        answerText.value = "";
        answerOptions.replaceChildren(...(ask.opciones ?? []).map((o) => element("option", { value: o.id, textContent: o.label })));
        // El siguiente dato de una conexión por preguntas recibe el foco si la persona venía de este proveedor. En un
        // inicio de sesión no: antes hay que abrir el enlace de autorización.
        if (ask.tipo !== "manual_code" && focused?.id === login.proveedor) toFocus = choose ? answerOptions : answerText;
      }
      answer.dataset.signature = asked;
      cancel.hidden = !running;
      done.hidden = running;
      done.textContent = login.estado === "error" ? "Cerrar" : "Listo";
      return toFocus;
    }

    function filter() {
      const query = plain(search.value.trim());
      let shown = 0;
      for (const provider of providers) {
        const match = !query || plain(provider.nombre).includes(query) || provider.id.includes(query);
        rows.get(provider.id).item.hidden = !match;
        if (match) shown++;
      }
      const connected = providers.filter((p) => p.credencial && !p.incompleta).length;
      count.textContent = !loaded ? "Cargando proveedores…" : query
        ? (shown === 1 ? "1 proveedor coincide" : shown + " proveedores coinciden") + " de " + providers.length
        : providers.length + " proveedores · " + (connected === 1 ? "1 conectado" : connected + " conectados");
      empty.hidden = !loaded || shown > 0;
      empty.textContent = "Ningún proveedor coincide con «" + search.value.trim() + "».";
    }

    function render() {
      // Recordar qué control tenía el foco: rehacer o mover su fila lo pierde.
      const active = document.activeElement;
      const focused = root.contains(active) && active.dataset?.role
        ? { id: active.closest(".prov-item")?.dataset.id, role: active.dataset.role } : null;
      // Conectados primero; dentro de cada grupo, por nombre (así llegan del servidor).
      const ordered = [...providers].sort((a, b) => Boolean(b.credencial) - Boolean(a.credencial));
      const shownLogin = loginShown() ? [login.proveedor, login.estado] : null;
      const items = ordered.map((provider) => {
        const signature = JSON.stringify([provider, open === provider.id, shownLogin?.[0] === provider.id ? shownLogin : null]);
        let row = rows.get(provider.id);
        if (row?.signature !== signature) {
          row = { item: buildItem(provider), signature };
          rows.set(provider.id, row);
        }
        return row.item;
      });
      for (const id of [...rows.keys()]) if (!byId(id)) rows.delete(id);
      if (items.length !== list.children.length || items.some((item, i) => list.children[i] !== item)) list.replaceChildren(...items);
      const asked = renderLogin(focused);
      filter();
      if (asked?.isConnected) asked.focus();
      else if (focused && !root.contains(document.activeElement)) {
        const item = rows.get(focused.id)?.item;
        const target = item?.querySelector('[data-role="' + focused.role + '"]:not([hidden])') ?? item?.querySelector(".prov-toggle");
        if (target && !item.hidden) {
          target.focus({ preventScroll: true });
          item.scrollIntoView({ block: "nearest" });
        }
      }
    }

    // --- Lectura del estado ------------------------------------------------------------------------------------------

    /**
     * Lee el estado completo, o solo el avance de la conexión (`full` en `false`) mientras está en curso. Las lecturas
     * van en fila para que una acción y el temporizador no se pisen.
     */
    function refresh(full = true, pushed) {
      reads = reads.then(async () => {
        const wasRunning = login?.estado === "en_curso";
        try {
          if (!full) {
            login = pushed;
            full = login?.estado !== "en_curso"; // terminó: hay que releer proveedores y modelos
          }
          if (full) {
            const data = await request("");
            providers = data.proveedores;
            login = data.login;
            loaded = true;
          }
          if (login?.estado === "en_curso") {
            watching = true;
            dismissed = false;
            open ??= login.proveedor;
          }
          if (loaded) {
            render();
            onChange({ providers, login });
            if (wasRunning && watching && login?.estado === "listo") {
              const provider = byId(login.proveedor);
              if (provider) onLoginDone(provider);
            }
          }
        } catch (error) {
          say("No se pudo leer el estado de los proveedores. " + reason(error), true);
        } finally {
          if (login?.estado === "en_curso") followLogin();
        }
      });
      return reads;
    }

    /** Mientras hay una conexión en curso, el servidor avisa cada avance: la página no lo consulta con temporizador. */
    function followLogin() {
      if (stream || document.hidden) return;
      const source = stream = new EventSource("/api/credentials/login/events");
      const stop = () => {
        source.close();
        if (stream === source) stream = null;
      };
      source.addEventListener("login", (event) => {
        const state = JSON.parse(event.data);
        // El servidor cierra al terminar. Se cierra también aquí para que el navegador no reconecte.
        if (state?.estado !== "en_curso") stop();
        refresh(false, state);
      });
      source.onerror = () => {
        if (source.readyState !== EventSource.CLOSED) return; // el navegador reconecta solo
        // El servidor rechazó la conexión (por ejemplo, falta la clave de acceso): se relee el estado más tarde.
        stop();
        setTimeout(refresh, 3000);
      };
    }

    // Una pestaña oculta suelta su conexión de avisos, como hace `estado.js`: el navegador admite pocas por servidor.
    // Quien inicia sesión suele pasar a otra pestaña para autorizar; al volver se relee el estado y se retoma.
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stream?.close();
        stream = null;
      } else if (login?.estado === "en_curso") refresh();
    });

    // --- Eventos del esqueleto ---------------------------------------------------------------------------------------

    search.addEventListener("input", filter);
    // Flechas: de la búsqueda a la lista y entre proveedores.
    root.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const fromSearch = event.target === search;
      if (!fromSearch && event.target.dataset?.role !== "toggle") return;
      const toggles = [...list.querySelectorAll(".prov-item:not([hidden]) > .prov-toggle")];
      const index = toggles.indexOf(event.target);
      const next = fromSearch ? (event.key === "ArrowDown" ? toggles[0] : null)
        : event.key === "ArrowDown" ? toggles[index + 1] : (toggles[index - 1] ?? search);
      if (!next) return;
      event.preventDefault();
      next.focus();
    });
    const submitAnswer = () => {
      if (answerOptions.hidden && answerText.type === "password" && !answerText.value.trim()) {
        say("Escribe un valor.", true);
        return answerText.focus();
      }
      return act("/answer", { value: answerOptions.hidden ? answerText.value : answerOptions.value });
    };
    send.addEventListener("click", submitAnswer);
    answerText.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submitAnswer();
      }
    });
    cancel.addEventListener("click", () => act("/cancel", {}));
    done.addEventListener("click", () => {
      dismissed = true;
      render();
      rows.get(login?.proveedor)?.item.querySelector(".prov-toggle")?.focus();
    });

    filter();
    return { refresh: () => refresh(true) };
  }

  return { create };
})();
