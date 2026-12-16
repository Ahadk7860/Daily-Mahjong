// How a table view talks to a table. The view only ever receives ServerMsg and
// sends actions, so it cannot tell whether the table runs in this page
// (LocalDriver: offline practice against bots) or on the game server (NetDriver).
import { Table } from './table.ts';
import type { SeatSetup, TableConfig, TableState } from './table.ts';
import { mulberry32 } from './rng.ts';
import { PROTOCOL_VERSION } from './protocol.ts';
import type { Action, ClientMsg, LobbyOp, ServerMsg } from './protocol.ts';

export type DriverStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface Driver {
  onMessage: ((msg: ServerMsg) => void) | null;
  onStatus: ((status: DriverStatus) => void) | null;
  start(): void;
  act(action: Action): void;
  next(): void;
  resync(): void;              // ask for a fresh snapshot
  close(): void;
}

export interface LocalOptions {
  seat?: number;               // where the player sits
  names?: string[];
  skill?: number;              // bot level for the other three seats
  minFaan?: number;
  auto?: boolean;              // a bot plays the player's seat too (for tests and demos)
  speed?: number;              // 1 = normal, 0 = no waiting
  seed?: number;
  maxHands?: number;
  state?: TableState;          // carry on a table saved with save() (e.g. across a page reload)
}

// The same Table the server runs, in this page, with bots in the other seats.
export class LocalDriver implements Driver {
  onMessage: ((msg: ServerMsg) => void) | null = null;
  onStatus: ((status: DriverStatus) => void) | null = null;
  readonly seat: number;
  readonly table: Table;
  private closed = false;
  private readonly restored: boolean;

  constructor(opts: LocalOptions = {}) {
    const seat = this.seat = opts.seat ?? 1;
    const speed = opts.speed ?? 1;
    const names = opts.names ?? ['Jo', 'You', 'Leon', 'May'];
    const seed = (opts.seed ?? Math.floor(Math.random() * 2 ** 32)) >>> 0;
    const seeds = mulberry32(seed);
    const seats: SeatSetup[] = names.map((name, p) => ({ name, kind: p === seat && !opts.auto ? 'human' : 'bot', skill: p === seat ? 1 : opts.skill ?? 1 }));
    // Offline there is no clock on the player and nobody to hide a pause from; the view paces the hand.
    const config: Partial<TableConfig> = { minFaan: opts.minFaan ?? 3, maxHands: opts.maxHands ?? 0, turnMs: 0, claimMs: 0, minClaimMs: 0, timeBankMs: 0,
      firstTurnGraceMs: 0, botMs: [0, 0], nextMs: opts.auto ? 1 : 0, awayPolicy: 'bot' };
    const io = {
      send: (p: number, msg: ServerMsg) => { if (p === seat) queueMicrotask(() => { if (!this.closed) this.onMessage?.(msg); }); },
      now: () => Date.now(),
      setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms * speed),
      clearTimer: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>),
      seed: () => Math.floor(seeds() * 2 ** 32),
      random: Math.random,
    };
    this.restored = !!opts.state;
    this.table = opts.state ? Table.restore(opts.state, io) : new Table(seats, config, io);
  }

  start(): void {
    this.onStatus?.('open');
    const first = this.table.snapshot(this.seat);
    queueMicrotask(() => { if (!this.closed) this.onMessage?.(first); });
    if (this.restored) { this.table.setConnected(this.seat, true); this.table.resume(); }
    else this.table.start();
  }

  // Everything needed to carry on this table later with { state }.
  save(): TableState { return this.table.serialize(); }

  act(action: Action): void {
    const error = this.table.act(this.seat, action);
    if (error) queueMicrotask(() => this.onMessage?.({ t: 'error', code: 'illegal', message: error }));
  }

  next(): void { this.table.next(this.seat); }

  resync(): void {
    const snap = this.table.snapshot(this.seat);
    queueMicrotask(() => { if (!this.closed) this.onMessage?.(snap); });
  }

  close(): void {
    this.closed = true;
    this.table.stop();
    this.onStatus?.('closed');
  }
}

export interface NetOptions {
  url: string;                                   // wss://…/ws
  room: string;
  token: () => string | Promise<string>;         // a fresh session token for each connect; '' asks the server for a guest pass
  name?: () => string;                           // the name a guest plays under
  WebSocket?: typeof WebSocket;
  // Where to listen for the page coming back (phone unlocked, tab shown) and the network
  // returning. The browser's own window and document by default; null switches it off (tests, servers).
  wake?: { win?: EventTarget | null; doc?: (EventTarget & { hidden?: boolean }) | null };
}

const BACKOFF = [1000, 2000, 4000, 8000];
const PING_MS = 15000;
// Nothing heard (not even a pong) for this long means the socket is dead even if the browser
// still calls it open: a phone that slept, a lift, a train tunnel. Drop it and reconnect.
const SILENT_MS = 35000;
// Coming back to a page after this long, or after the network returns, checks the line at once.
const STALE_MS = 5000;
// Room closed, seat taken over by another window, no seat, no such room, page out of date.
const FINAL_CODES = [4000, 4001, 4403, 4404, 4426];

// A WebSocket to a room on the game server: says hello with the session token,
// keeps the connection alive, reconnects with backoff, and asks for a fresh
// snapshot whenever a message goes missing.
export class NetDriver implements Driver {
  onMessage: ((msg: ServerMsg) => void) | null = null;
  onStatus: ((status: DriverStatus) => void) | null = null;
  private opts: NetOptions;
  private ws: WebSocket | null = null;
  private seq = 0;
  private synced = false;
  private attempts = 0;
  private closed = false;
  private ping: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private heard = 0;                              // when anything last arrived on the socket
  private unwake: (() => void) | null = null;

  constructor(opts: NetOptions) { this.opts = opts; }

  start(): void { this.listen(); void this.connect(); }

  // A phone that locks or loses signal leaves a socket that looks open but is dead, and the
  // backoff may be sleeping for seconds. When the page is shown again or the network comes back,
  // check now: reconnect at once if the line is closed or has been quiet, else ping to prove it.
  private listen(): void {
    const g = globalThis as unknown as { addEventListener?: unknown; document?: EventTarget & { hidden?: boolean } };
    const win = this.opts.wake?.win !== undefined ? this.opts.wake.win : (typeof g.addEventListener === 'function' ? globalThis as unknown as EventTarget : null);
    const doc = this.opts.wake?.doc !== undefined ? this.opts.wake.doc : (g.document ?? null);
    const onShow = () => { if (!doc?.hidden) this.wake(); };
    const onOnline = () => this.wake(true);
    const onOffline = () => { if (!this.closed) this.onStatus?.('reconnecting'); };
    doc?.addEventListener('visibilitychange', onShow);
    win?.addEventListener('pageshow', onShow);
    win?.addEventListener('online', onOnline);
    win?.addEventListener('offline', onOffline);
    this.unwake = () => {
      doc?.removeEventListener('visibilitychange', onShow);
      win?.removeEventListener('pageshow', onShow);
      win?.removeEventListener('online', onOnline);
      win?.removeEventListener('offline', onOffline);
    };
  }

  /** Check the connection now (the page came back, or the network did); reconnects at once if it is gone. */
  wake(network = false): void {
    if (this.closed) return;
    const ws = this.ws;
    if (!ws) {
      // Waiting out a backoff: skip the wait.
      if (this.retry) { clearTimeout(this.retry); this.retry = null; this.attempts = 0; void this.connect(); }
      return;
    }
    if (ws.readyState !== 1) return;              // still connecting
    if (network || Date.now() - this.heard > STALE_MS) {
      // A quick ping: if no answer comes in a few seconds, the socket is dead.
      const asked = Date.now();
      this.send({ t: 'ping' });
      setTimeout(() => { if (this.ws === ws && this.heard < asked) this.drop(ws); }, 4000);
    }
  }

  private drop(ws: WebSocket): void {
    if (ws !== this.ws) return;
    this.ws = null;
    this.stopPing();
    try { ws.close(); } catch { /* already closed */ }
    this.attempts = 0;
    this.schedule();
  }

  private async connect(): Promise<void> {
    if (this.closed) return;
    this.onStatus?.(this.attempts ? 'reconnecting' : 'connecting');
    let token: string;
    try { token = await this.opts.token(); } catch { this.schedule(); return; }
    if (this.closed) return;
    const WS = this.opts.WebSocket ?? WebSocket;
    const ws = this.ws = new WS(this.opts.url);
    ws.onopen = () => {
      // The token travels in the first message, never in the URL, so it stays out of logs.
      const name = this.opts.name?.();
      this.send({ t: 'hello', v: PROTOCOL_VERSION, token, room: this.opts.room, seq: this.seq, ...(name ? { name } : {}) });
      this.heard = Date.now();
      this.ping = setInterval(() => {
        if (Date.now() - this.heard > SILENT_MS) { this.drop(ws); return; }
        this.send({ t: 'ping' });
      }, PING_MS);
    };
    ws.onmessage = e => { if (ws === this.ws) { this.heard = Date.now(); this.receive(String(e.data)); } };
    ws.onclose = e => {
      if (ws !== this.ws) return;
      this.ws = null;
      this.stopPing();
      // The server said why and will say the same again: do not keep knocking.
      if (FINAL_CODES.includes(e.code)) { this.closed = true; this.onStatus?.('closed'); } else this.schedule();
    };
    ws.onerror = () => { try { ws.close(); } catch { /* already closed */ } };
  }

  private receive(text: string): void {
    let msg: ServerMsg;
    try { msg = JSON.parse(text); } catch { return; }
    if (msg.t === 'pong') return;
    if (msg.t === 'reload') { this.close(); this.onMessage?.(msg); return; }
    if (msg.t === 'snapshot') {
      this.seq = msg.seq;
      this.synced = true;
      this.attempts = 0;
      this.onStatus?.('open');
    } else if ('seq' in msg) {
      if (!this.synced) return;                  // waiting for the snapshot that follows a gap
      if (msg.seq !== this.seq + 1) { this.synced = false; this.send({ t: 'resync' }); return; }
      this.seq = msg.seq;
    }
    this.onMessage?.(msg);
  }

  private send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  private stopPing(): void { if (this.ping) clearInterval(this.ping); this.ping = null; }

  private schedule(): void {
    if (this.closed) return;
    this.synced = false;
    this.onStatus?.('reconnecting');
    const wait = BACKOFF[this.attempts] ?? 10000;
    this.attempts++;
    this.retry = setTimeout(() => { this.retry = null; void this.connect(); }, wait);
  }

  // Quick match: once seated, a reconnect says hello to the table rather than to the queue.
  moveTo(room: string): void { this.opts = { ...this.opts, room }; }
  act(action: Action): void { this.send({ t: 'act', a: action }); }
  next(): void { this.send({ t: 'next' }); }
  resync(): void { this.synced = false; this.send({ t: 'resync' }); }
  lobby(op: LobbyOp): void { this.send({ t: 'lobby', ...op }); }
  // Say something at the table: typed text (rooms with friends) or a quick phrase id.
  chat(body: { text?: string; q?: string }): void { this.send({ t: 'chat', ...body }); }

  close(): void {
    this.closed = true;
    this.stopPing();
    this.unwake?.(); this.unwake = null;
    if (this.retry) clearTimeout(this.retry);
    const ws = this.ws;
    this.ws = null;
    try { ws?.close(); } catch { /* already closed */ }
    this.onStatus?.('closed');
  }
}
