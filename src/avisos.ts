/**
 * Avisos del servidor por Server-Sent Events. Las páginas y las aplicaciones se enteran de un cambio cuando ocurre,
 * sin preguntar con temporizador.
 *
 * - `GET /api/stream`: el estado completo (`state`) al conectar y tras cada cambio, y las lecturas de la máquina
 *   (`host`) cada dos segundos. Los cambios seguidos se juntan: sale como mucho un `state` cada `minIntervalMs`.
 * - `GET /api/runs/:id/events`: el registro de una ejecución de aplicación (`run`) al conectar y cada vez que cambia.
 *   La conexión se cierra cuando la ejecución termina.
 *
 * Sin nadie conectado no se calcula nada.
 */
import type {ServerResponse} from 'node:http';

export interface AvisosOptions {
  /** Lo mismo que entrega `GET /api/state`. */
  state(): unknown;
  /** Lecturas de la máquina, que cambian sin que cambie ninguna ejecución. */
  host(): unknown;
  /** Lo mismo que entrega `GET /api/runs/:id`, o `undefined` si la ejecución no existe. */
  run(id: string): {status: string} | undefined;
  minIntervalMs?: number;
  hostIntervalMs?: number;
}

type Watcher = {res: ServerResponse; /** El cliente no ha leído lo enviado. */ blocked: boolean; /** Se le debe un estado. */ stale: boolean};

const ended = new Set(['finished', 'failed', 'cancelled']);
const frame = (event: string, data: string) => 'event: ' + event + '\ndata: ' + data + '\n\n';
/** Comentario que mantiene viva la conexión ante intermediarios que cortan las inactivas. */
const keepAlive = ': sigue\n\n';

function open(res: ServerResponse) {
  // `x-accel-buffering` evita que un proxy inverso retenga los avisos.
  res.writeHead(200, {'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no'});
  res.write('retry: 2000\n\n');
}

export class Avisos {
  #options: AvisosOptions;
  #minIntervalMs: number;
  #hostIntervalMs: number;
  #watchers = new Set<Watcher>();
  #followers = new Map<ServerResponse, {id: string; last: string}>();
  #pending?: ReturnType<typeof setTimeout>;
  #hostTimer?: ReturnType<typeof setInterval>;
  #aliveTimer?: ReturnType<typeof setInterval>;
  #sentAt = 0;
  #closed = false;

  constructor(options: AvisosOptions) {
    this.#options = options;
    this.#minIntervalMs = options.minIntervalMs ?? 250;
    this.#hostIntervalMs = options.hostIntervalMs ?? 2000;
  }

  /** Algo cambió. Solo programa el aviso: el estado se lee después, así que puede llamarse dentro de una transacción. */
  changed(): void {
    if (this.#pending || this.#closed || (!this.#watchers.size && !this.#followers.size)) return;
    this.#pending = setTimeout(() => this.#flush(), Math.max(0, this.#sentAt + this.#minIntervalMs - Date.now()));
  }

  /** Suscribe la respuesta al estado del scheduler. */
  watch(res: ServerResponse): void {
    open(res);
    const watcher: Watcher = {res, blocked: false, stale: false};
    this.#watchers.add(watcher);
    res.on('drain', () => {
      watcher.blocked = false;
      if (watcher.stale) this.#send(watcher, frame('state', JSON.stringify(this.#options.state())));
    });
    res.on('close', () => {
      this.#watchers.delete(watcher);
      if (!this.#watchers.size) {
        clearInterval(this.#hostTimer);
        this.#hostTimer = undefined;
      }
    });
    this.#send(watcher, frame('state', JSON.stringify(this.#options.state())));
    this.#hostTimer ??= setInterval(() => {
      const text = frame('host', JSON.stringify(this.#options.host()));
      // Una lectura atrasada no sirve: quien no alcanza a leer se salta esta.
      for (const each of this.#watchers) if (!each.blocked) each.blocked = !each.res.write(text);
    }, this.#hostIntervalMs);
  }

  /** Suscribe la respuesta a una ejecución de aplicación. Devuelve `false`, sin responder, si no existe. */
  follow(id: string, res: ServerResponse): boolean {
    const record = this.#options.run(id);
    if (!record) return false;
    open(res);
    const last = JSON.stringify(record);
    res.write(frame('run', last));
    if (ended.has(record.status)) {
      res.end();
      return true;
    }
    this.#followers.set(res, {id, last});
    res.on('close', () => {
      this.#followers.delete(res);
      if (!this.#followers.size) {
        clearInterval(this.#aliveTimer);
        this.#aliveTimer = undefined;
      }
    });
    this.#aliveTimer ??= setInterval(() => {
      for (const each of this.#followers.keys()) each.write(keepAlive);
    }, 15_000);
    return true;
  }

  close(): void {
    this.#closed = true;
    clearTimeout(this.#pending);
    clearInterval(this.#hostTimer);
    clearInterval(this.#aliveTimer);
    for (const {res} of this.#watchers) res.end();
    for (const res of this.#followers.keys()) res.end();
  }

  /** Un estado reemplaza al anterior: a quien no alcanza a leer se le envía el más reciente cuando se desocupa. */
  #send(watcher: Watcher, text: string) {
    watcher.stale = watcher.blocked;
    if (!watcher.blocked) watcher.blocked = !watcher.res.write(text);
  }

  #flush() {
    this.#pending = undefined;
    if (this.#closed) return;
    this.#sentAt = Date.now();
    if (this.#watchers.size) {
      const text = frame('state', JSON.stringify(this.#options.state()));
      for (const watcher of this.#watchers) this.#send(watcher, text);
    }
    for (const [res, follower] of this.#followers) {
      const record = this.#options.run(follower.id);
      const text = record && JSON.stringify(record);
      if (text && text !== follower.last) {
        follower.last = text;
        res.write(frame('run', text));
      }
      // Sin registro, la retención ya la borró: no habrá más cambios que avisar.
      if (!record || ended.has(record.status)) res.end();
    }
  }
}
