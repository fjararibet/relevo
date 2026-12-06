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
 * Devuelve `refresh()`, que lee el estado una vez para mostrar de inmediato el efecto de un cambio propio;
 * `reconnect()`, y `close()`.
 */
function seguirEstado({ onState, onStatus = () => {} }) {
  let source;
  let state = null;
  let retry;

  function connect() {
    clearTimeout(retry);
    source = new EventSource("/api/stream");
    source.onopen = () => onStatus(true);
    source.addEventListener("state", (event) => {
      state = JSON.parse(event.data);
      onState(state);
    });
    source.addEventListener("host", (event) => {
      if (!state) return;
      Object.assign(state, JSON.parse(event.data));
      onState(state);
    });
    source.onerror = () => {
      onStatus(false);
      // El navegador reintenta mientras la conexión no quede cerrada. La cierra si el servidor responde con un error,
      // por ejemplo cuando falta la clave de acceso: ese caso se reintenta aquí.
      if (source.readyState === EventSource.CLOSED) retry = setTimeout(connect, 3000);
    };
  }

  connect();
  return {
    async refresh() {
      const response = await fetch("/api/state", { cache: "no-store", signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      state = await response.json();
      onState(state);
    },
    reconnect() {
      source.close();
      connect();
    },
    close() {
      clearTimeout(retry);
      source.close();
    },
  };
}
