import { basename } from "node:path";

// Una instancia de la extensión por sesión de Pi. Ningún prompt ni credencial del modelo sale hacia Relevo.
export function coordinarTurnos(pi, api, onStatus) {
  let session;
  let current;
  let closing = false;

  const path = (id, action) => "sessions/" + id + "/" + action;
  const active = view => view.status === "running" || view.status === "cancelling";
  const warn = (ctx, error) => ctx.ui.notify("Relevo: " + error.message, "error");

  const priorityEntry = "relevo-priority";
  const savedPriority = ctx => ctx.sessionManager.getEntries()
    .findLast(e => e.type === "custom" && e.customType === priorityEntry)?.data ?? 50;
  // Serializar el registro y los cambios evita perder una edición durante el primer turno.
  let pending = Promise.resolve();
  let replaceSession;
  function inOrder(action) {
    const result = pending.then(action);
    pending = result.catch(() => {});
    return result;
  }

  pi.registerCommand("priority", {
    description: "Elegir la prioridad de este chat en Relevo (0–100)",
    async handler(args, ctx) {
      if (ctx.mode !== "tui") return;
      let raw = args.trim();
      if (!raw) {
        raw = await ctx.ui.input("Prioridad del chat · 0 más urgente, 100 menos urgente", String(savedPriority(ctx)));
        if (raw === undefined) return;
      }
      raw = raw.trim();
      if (!/^\d{1,3}$/.test(raw) || Number(raw) > 100) {
        return ctx.ui.notify("Elige un número entero entre 0 y 100.", "warning");
      }
      const priority = Number(raw);
      try {
        await inOrder(async () => {
          if (session) {
            const id = session.id;
            try {
              await api("runs/" + id + "/priority", { priority });
              replaceSession = undefined;
            } catch (error) {
              // Los servidores anteriores sólo aceptan la prioridad al registrar la sesión.
              if (error.status !== 404 && error.status !== 409) throw error;
              replaceSession = id;
            }
          }
          pi.appendEntry(priorityEntry, priority);
          ctx.ui.notify("Prioridad " + priority + (replaceSession ? " desde el próximo turno." : " para este chat."), "info");
        });
      } catch (error) { warn(ctx, error); }
    },
  });

  async function request(ctx, signal) {
    if (worker(ctx) && process.env.RELEVO_DEMO_SESSION) {
      const id = process.env.RELEVO_DEMO_SESSION;
      const turn = Number(process.env.RELEVO_DEMO_TURN);
      session = await api(path(id, "heartbeat"), { turn });
      if (session.turn !== turn || session.status !== "running") throw Error("El cupo de la demo caducó.");
      return session;
    }
    if (session && replaceSession === session.id) {
      try { await api(path(session.id, "cancel"), {}); }
      catch (error) { if (error.status !== 404 && !(error.status === 409 && ["cancelled", "finished", "failed"].includes(error.view?.status))) throw error; }
      session = undefined;
      replaceSession = undefined;
    }
    if (session) {
      try {
        return await api(path(session.id, "turn"), { turn: session.turn });
      } catch (error) {
        // Una sesión inactiva caduca en diez minutos; el historial de Pi sigue siendo el mismo.
        if (error.status !== 404 && !(error.status === 409 && error.view?.status === "cancelled")) throw error;
        session = undefined;
      }
    }
    // Registrar primero en espera permite recuperar el número antes de solicitar capacidad.
    const id = ctx.sessionManager.getSessionId();
    const suffix = id.length <= 110 ? " · #" + id : "";
    const demoTitle = process.env.RELEVO_DEMO_INDEX !== undefined && ctx.sessionManager.getSessionName();
    const label = (demoTitle || "Pi · " + basename(ctx.cwd)).slice(0, 120 - suffix.length) + suffix;
    session = await api("sessions", { client: "pi", label, priority: savedPriority(ctx) });
    signal.throwIfAborted();
    return api(path(session.id, "turn"), { turn: session.turn });
  }

  async function finish(slot, ctx, outcome) {
    clearTimeout(slot.pulse);
    try {
      if (!session) return;
      const { id, turn } = session;
      if (!slot.granted) {
        try {
          session = await api(path(id, "cancel"), { turn });
          return;
        } catch (error) {
          // La cola puede haber concedido el turno mientras la persona pulsaba Esc.
          if (error.status !== 409 || error.view?.turn !== turn) throw error;
          if (error.view.status === "waiting") { session = error.view; return; }
          if (!active(error.view)) throw error;
        }
      }
      session = await api(path(id, "release"), { turn, ...(outcome ?? { next: closing ? "done" : "idle" }) });
    } catch (error) {
      session = undefined;
      if (!closing) warn(ctx, error);
    } finally {
      if (!closing) ctx.ui.setStatus("relevo", undefined);
    }
  }

  function keepAlive(slot, ctx, view) {
    slot.pulse = setTimeout(async () => {
      try {
        const next = await api(path(view.id, "heartbeat"), { turn: view.turn });
        if (current !== slot || closing) return;
        if (next.status !== "running" || next.turn !== view.turn) throw Error("El permiso ya no está activo.");
        keepAlive(slot, ctx, next);
      } catch (error) {
        if (current !== slot || closing) return;
        ctx.abort();
        if (!closing) warn(ctx, error);
      }
    }, view.heartbeatMs);
  }

  const worker = ctx => ctx.mode === "print" && onStatus &&
    ctx.sessionManager.getSessionId() === process.env.RELEVO_LIVE_ID;
  let workerFailure;
  async function admit(ctx) {
    if (closing) { ctx.abort(); return; }
    const slot = { stop: new AbortController(), granted: false };
    current = slot;
    const signal = ctx.signal ? AbortSignal.any([ctx.signal, slot.stop.signal]) : slot.stop.signal;
    try {
      signal.throwIfAborted();
      let view = await inOrder(() => request(ctx, signal));
      const turn = session.turn;
      if (view.status === "queued") await onStatus?.(ctx, "queued");
      while (view.status === "queued" && view.turn === turn) {
        ctx.ui.setStatus("relevo", "Relevo · esperando cupo");
        view = await api("sessions/" + view.id + "?wait=10000", undefined, { signal, timeout: 15000 });
      }
      signal.throwIfAborted();
      if (view.turn !== turn || view.status !== "running" || view.leaseExpiresAt <= Date.now()) {
        throw Error("El turno no tiene un cupo vigente.");
      }
      slot.granted = true;
      ctx.ui.setStatus("relevo", "Relevo · cupo activo");
      keepAlive(slot, ctx, view);
      await onStatus?.(ctx, "running");
    } catch (error) {
      // Pi registra los errores de extensiones y continúa. Abortar explícitamente impide enviar el prompt.
      if (!signal.aborted) { ctx.abort(); warn(ctx, error); }
    }
  }
  pi.on("turn_start", async (_event, ctx) => {
    if (worker(ctx)) return endTurn(ctx);
    if (ctx.mode === "tui") await admit(ctx);
  });
  // Pi ya guardó el encargo cuando prepara el contexto para el modelo. Así un
  // hijo en su primera espera aparece en /resume antes de recibir el primer cupo.
  pi.on("context", async (_event, ctx) => {
    if (worker(ctx) && !current) await admit(ctx);
  });

  async function endTurn(ctx, outcome) {
    const slot = current;
    if (!slot) return;
    current = undefined;
    await finish(slot, ctx, outcome);
  }
  pi.on("turn_end", async (event, ctx) => {
    if (!worker(ctx)) return endTurn(ctx);
    workerFailure = event.outcome === "completed" ? undefined : event.message.errorMessage || event.outcome;
  });
  pi.on("agent_end", (_event, ctx) => worker(ctx) ? undefined : endTurn(ctx));
  pi.on("agent_settled", (event, ctx) => {
    if (!worker(ctx)) return;
    const error = workerFailure || (event.aborted ? "Turno interrumpido" : undefined);
    const fleet = Boolean(process.env.RELEVO_DEMO_SESSION);
    return endTurn(ctx, error ? {next: "failed", error} : {next: fleet ? "idle" : "done"})
      .finally(() => { if (fleet) session = undefined; });
  });
  pi.on("session_shutdown", async (_event, ctx) => {
    closing = true;
    if (current) {
      ctx.abort();
      current.stop.abort();
    }
    if (current?.granted) {
      // Si Pi cierra con herramientas en curso, conservar el cupo hasta el punto seguro o la caducidad.
      clearTimeout(current.pulse);
      return;
    }
    if (session) {
      try { await api(path(session.id, "cancel"), {}); }
      catch (error) {
        if (error.status === 409 && error.view?.turn === session?.turn && active(error.view)) {
          await api(path(session.id, "release"), { turn: error.view.turn, next: "done" });
        }
      }
    }
  });
}
