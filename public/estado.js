"use strict";
// Estado del scheduler por avisos del servidor (Server-Sent Events), compartido por las páginas. Ninguna consulta con
// temporizador: el servidor envía el estado completo al conectar y cada vez que cambia, y las lecturas de la máquina
// cada dos segundos.

/**
 * Sigue `GET /api/stream`.
 *
 * - `onState(state)`: el estado, igual al de `GET /api/state`. Se llama al conectar, tras cada cambio y con cada
 *   lectura de la máquina, que se integra en el mismo objeto.
 * - `onStatus(connected)`: la conexión se estableció o se perdió. El navegador reconecta solo.
 *
 * Una pestaña oculta cierra su conexión y la reabre al volver: el navegador admite pocas conexiones abiertas por
 * servidor, y con una por pestaña las demás solicitudes dejarían de salir. Al volver llega el estado vigente.
 *
 * Devuelve:
 * - `refresh()`: lee el estado una vez, para mostrar de inmediato el efecto de un cambio propio.
 * - `pin()`: mantiene la conexión aunque la pestaña quede oculta, hasta llamar a la función que devuelve. Para quien
 *   espera un cambio que debe llegar igual, como el fin de una prueba.
 * - `reconnect()` y `close()`.
 */
function seguirEstado({ onState, onStatus = () => {} }) {
  let source = null;
  let state = null;
  let retry;
  let pins = 0;
  let closed = false;

  function disconnect() {
    clearTimeout(retry);
    source?.close();
    source = null;
  }

  function connect() {
    disconnect();
    const opened = source = new EventSource("/api/stream");
    opened.onopen = () => onStatus(true);
    opened.addEventListener("state", (event) => {
      state = JSON.parse(event.data);
      onState(state);
    });
    opened.addEventListener("host", (event) => {
      if (!state) return;
      Object.assign(state, JSON.parse(event.data));
      onState(state);
    });
    opened.onerror = () => {
      onStatus(false);
      // El navegador reintenta mientras la conexión no quede cerrada. La cierra si el servidor responde con un error,
      // por ejemplo cuando falta la clave de acceso: ese caso se reintenta aquí.
      if (opened.readyState === EventSource.CLOSED) retry = setTimeout(() => { if (source === opened) connect(); }, 3000);
    };
  }

  /** Conecta o desconecta según haga falta: con la pestaña visible o con alguien esperando un cambio. */
  function settle() {
    if (closed) return;
    const wanted = !document.hidden || pins > 0;
    if (wanted && !source) connect();
    else if (!wanted && source) disconnect();
  }

  document.addEventListener("visibilitychange", settle);
  settle();
  return {
    async refresh() {
      const response = await fetch("/api/state", { cache: "no-store", signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      state = await response.json();
      onState(state);
    },
    pin() {
      pins++;
      settle();
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        pins--;
        settle();
      };
    },
    reconnect() {
      if (closed) return;
      if (source) connect();
      else settle();
    },
    close() {
      closed = true;
      document.removeEventListener("visibilitychange", settle);
      disconnect();
    },
  };
}
