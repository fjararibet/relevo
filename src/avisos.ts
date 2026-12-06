/**
 * Avisos del servidor por Server-Sent Events. Las páginas y las aplicaciones se enteran de un cambio cuando ocurre,
 * sin preguntar con temporizador.
 *
 * - `GET /api/stream`: el estado completo (`state`) al conectar y tras cada cambio, y las lecturas de la máquina
 *   (`host`) cada dos segundos. Los cambios seguidos se juntan: sale como mucho un `state` cada `minIntervalMs`.
 * - `GET /api/runs/:id/events`: el registro de una ejecución de aplicación (`run`) al conectar y cada vez que cambia.
 *   La conexión se cierra cuando la ejecución termina.
 * - `GET /api/credentials/login/events`: el avance de una conexión con un proveedor (`login`), hasta que termina.
 *
 * Sin nadie conectado no se calcula nada.
 */
import type {ServerResponse} from 'node:http';

export interface AvisosOptions {
  /** Lo mismo que entrega `GET /api/state`. */
  state(): unknown;
  /** Lecturas de la máquina, que cambian sin que cambie ninguna ejecución. */
  host(): unknown;
  minIntervalMs?: number;
  hostIntervalMs?: number;
}

type Watcher = {res: ServerResponse; /** El cliente no ha leído lo enviado. */ blocked: boolean; /** Se le debe un estado. */ stale: boolean};

/** Un registro que se sigue hasta que termina: una ejecución o una conexión con un proveedor. */
export interface Seguido<T> {
  /** Nombre del evento con que se envía. */
  event: string;
  /** El registro vigente, o `undefined` si ya no existe. */
  read(): T | undefined;
  /** `true` cuando el registro no va a cambiar más: se envía y se cierra la conexión. */
  ended(record: T): boolean;
}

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
  #followers = new Map<ServerResponse, {source: Seguido<unknown>; last: string}>();
  #pending?: ReturnType<typeof setTimeout>;
  /** El cambio pendiente toca el estado del scheduler, no solo a los registros seguidos. */
  #stateChanged = false;
  #hostTimer?: ReturnType<typeof setInterval>;
  #aliveTimer?: ReturnType<typeof setInterval>;
  #sentAt = 0;
  #closed = false;

  constructor(options: AvisosOptions) {
    this.#options = options;
    this.#minIntervalMs = options.minIntervalMs ?? 250;
    this.#hostIntervalMs = options.hostIntervalMs ?? 2000;
  }

  /**
   * Algo cambió. Solo programa el aviso: lo que cambió se lee después, así que puede llamarse dentro de una
   * transacción. Con `state` en `false`, el cambio no toca el estado del scheduler: solo se revisan los registros seguidos.
   */
  changed(state = true): void {
    if (this.#closed || (!this.#watchers.size && !this.#followers.size)) return;
    this.#stateChanged ||= state;
    this.#pending ??= setTimeout(() => this.#flush(), Math.max(0, this.#sentAt + this.#minIntervalMs - Date.now()));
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

  /** Suscribe la respuesta a un registro hasta que termina. Devuelve `false`, sin responder, si no existe. */
  follow<T>(res: ServerResponse, source: Seguido<T>): boolean {
    const record = source.read();
    if (record === undefined) return false;
    open(res);
    const last = JSON.stringify(record);
    res.write(frame(source.event, last));
    if (source.ended(record)) {
      res.end();
      return true;
    }
    this.#followers.set(res, {source: source as Seguido<unknown>, last});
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
    if (this.#stateChanged && this.#watchers.size) {
      const text = frame('state', JSON.stringify(this.#options.state()));
      for (const watcher of this.#watchers) this.#send(watcher, text);
    }
    this.#stateChanged = false;
    for (const [res, follower] of this.#followers) {
      const {source} = follower;
      const record = source.read();
      const text = record === undefined ? undefined : JSON.stringify(record);
      if (text !== undefined && text !== follower.last) {
        follower.last = text;
        res.write(frame(source.event, text));
      }
      // Sin registro ya no existe (la retención borró la ejecución): no habrá más cambios que avisar.
      if (record === undefined || source.ended(record)) res.end();
    }
  }
}
