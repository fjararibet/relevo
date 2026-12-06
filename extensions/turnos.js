import { basename } from "node:path";

// Una instancia de la extensión por sesión de Pi. Ningún prompt ni credencial del modelo sale hacia Relevo.
export function coordinarTurnos(pi, api, onStatus) {
  let session;
  let current;
  let closing = false;

  const path = (id, action) => "sessions/" + id + "/" + action;
  const active = view => view.status === "running" || view.status === "cancelling";
  const warn = (ctx, error) => ctx.ui.notify("Relevo: " + error.message, "error");

  async function request(ctx, signal) {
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
    const label = ("Pi · " + basename(ctx.cwd)).slice(0, 120 - suffix.length) + suffix;
    session = await api("sessions", { client: "pi", label });
    signal.throwIfAborted();
    return api(path(session.id, "turn"), { turn: session.turn });
  }

  async function finish(slot, ctx) {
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
      session = await api(path(id, "release"), { turn, next: closing ? "done" : "idle" });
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

  pi.on("turn_start", async (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    if (closing) { ctx.abort(); return; }
    const slot = { stop: new AbortController(), granted: false };
    current = slot;
    const signal = ctx.signal ? AbortSignal.any([ctx.signal, slot.stop.signal]) : slot.stop.signal;
    try {
      signal.throwIfAborted();
      let view = await request(ctx, signal);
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
  });

  async function endTurn(_event, ctx) {
    const slot = current;
    if (!slot) return;
    current = undefined;
    await finish(slot, ctx);
  }
  pi.on("turn_end", endTurn);
  pi.on("agent_end", endTurn);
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
