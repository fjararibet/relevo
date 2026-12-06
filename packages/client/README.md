# relevo-ai

Cliente para pedir un cupo al servidor Relevo antes de ejecutar trabajo. Requiere Node.js 20 o posterior. Instala el paquete con `npm install relevo-ai`. Define `RELEVO_URL` si el servidor usa otra dirección que `http://127.0.0.1:3000` y `RELEVO_TOKEN` si requiere autenticación.

## Terminal

```sh
npx relevo-ai run --client prueba --label "Trabajo local" -- sleep 5
```

El comando espera su turno, hereda la terminal y devuelve el código del proceso hijo. Ctrl+C interrumpe la espera o reenvía la señal al hijo.

## Biblioteca

```js
import {openSession, withTurn, cancel} from 'relevo-ai';

const session = await openSession({client: 'script', label: 'Trabajo local'});
try {
  const data = await withTurn(session, async signal => {
    const res = await fetch('https://example.org', {signal});
    return res.text();
  });
  console.log(data);
} finally {
  await cancel(session);
}
```

Usa la sesión en serie. Cada llamada a `withTurn` espera el cupo, mantiene el latido y devuelve el turno al terminar. El callback recibe una señal de aborto para detener su trabajo si pierde el permiso. Entre turnos puedes reutilizar la sesión. `cancel` la cierra.
