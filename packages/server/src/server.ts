// The game server: WebSocket connections in, rooms in memory, live state in
// the store, finished hands to the backend through an outbox.
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { PROTOCOL_VERSION } from '@daily-mahjong/engine';
import type { ClientMsg, HandSummary, ServerMsg, Standing, TableConfig } from '@daily-mahjong/engine';
import { handRecord } from './backend.ts';
import type { Backend, GameSpec, HandRecord, User } from './backend.ts';
import { TableRoom } from './room.ts';
import type { Conn, RoomHooks, RoomKind, SeatSpec } from './room.ts';
import type { Store } from './store.ts';

export interface ServerOptions {
  backend: Backend;
  store: Store;
  origins: string[];                       // allowed browser origins; ['*'] allows any (local development only)
  tableConfig?: Partial<TableConfig>;      // defaults for every table (tests shorten the clocks)
  helloMs?: number;                        // a socket must say hello within this long
  maxMessagesPerSecond?: number;
  maxMessageBytes?: number;
  outboxRetryMs?: number;
  idleCloseMs?: number;                    // a table nobody has touched for this long is closed
  finishedKeepMs?: number;                 // how long a finished table stays so players can read the result
  leaseMs?: number;
  resumeDelayMs?: number;                  // after a rebuild, wait this long for players before the clocks restart
  quiet?: boolean;
}

export interface NewRoom {
  id: string;                              // the room code
  kind: RoomKind;
  seats: SeatSpec[];
  host?: User | null;
  config?: Partial<TableConfig>;
  rules?: Record<string, unknown>;
  startAfterMs?: number;
  tournament?: { id: string; round: number; tableNo: number };
}

interface Socket extends Conn {
  ws: WebSocket;
  user: User | null;
  room: TableRoom | null;
  seat: number;
  tokens: number;                          // rate limit: messages left in this second's bucket
  refilled: number;
}

export class GameServer {
  readonly instance = randomUUID();
  readonly rooms = new Map<string, TableRoom>();
  draining = false;
  // Tournament play (and tests) listen here.
  onHandEnd: ((room: TableRoom, summary: HandSummary) => void) | null = null;
  onRoomOver: ((room: TableRoom, standings: Standing[]) => void) | null = null;
  private opts: Required<Omit<ServerOptions, 'backend' | 'store' | 'origins' | 'tableConfig' | 'quiet'>> & ServerOptions;
  private http: Server;
  private wss: WebSocketServer;
  private sockets = new Set<Socket>();
  private loading = new Map<string, Promise<TableRoom | null>>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private flushing: Promise<void> | null = null;
  private stats = { handsRecorded: 0, writeFailures: 0, rejected: 0 };

  constructor(opts: ServerOptions) {
    this.opts = { helloMs: 5000, maxMessagesPerSecond: 20, maxMessageBytes: 2048, outboxRetryMs: 30000, idleCloseMs: 30 * 60000,
      finishedKeepMs: 10 * 60000, leaseMs: 30000, resumeDelayMs: 5000, ...opts };
    this.http = createServer((req, res) => this.handleHttp(req, res));
    this.wss = new WebSocketServer({ noServer: true, maxPayload: this.opts.maxMessageBytes });
    this.http.on('upgrade', (req, socket, head) => {
      const path = (req.url ?? '').split('?')[0];
      if (path !== '/ws' || this.draining || !this.originAllowed(req.headers.origin)) {
        socket.write(`HTTP/1.1 ${this.draining ? '503 Service Unavailable' : path !== '/ws' ? '404 Not Found' : '403 Forbidden'}\r\nConnection: close\r\n\r\n`);
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, ws => this.accept(ws));
    });
  }

  log(level: 'info' | 'warn' | 'error', msg: string, data: Record<string, unknown> = {}): void {
    if (this.opts.quiet && level !== 'error') return;
    console[level === 'info' ? 'log' : level](JSON.stringify({ level, msg, ...data }));
  }

  // ---- Starting and stopping ----

  async listen(port: number, host = '0.0.0.0'): Promise<number> {
    await new Promise<void>(resolve => this.http.listen(port, host, resolve));
    const { outboxRetryMs, leaseMs } = this.opts;
    this.timers.push(setInterval(() => void this.flushOutbox(), outboxRetryMs));
    this.timers.push(setInterval(() => void this.renewLeases(), leaseMs / 3));
    this.timers.push(setInterval(() => void this.sweep(), Math.min(60000, leaseMs)));
    void this.flushOutbox();
    void this.sweep();
    const addr = this.http.address();
    return typeof addr === 'object' && addr ? addr.port : port;
  }

  // Deploys: stop taking players, save every table and hang up. Clients reconnect to the
  // new process, which rebuilds each table from the store the moment someone asks for it.
  async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    for (const t of this.timers) clearInterval(t);
    await Promise.all([...this.rooms.values()].map(async room => {
      await room.suspend();
      await this.opts.store.release(`owner:${room.id}`, this.instance);
    }));
    this.rooms.clear();
    await this.flushOutbox();
    for (const s of this.sockets) s.close(1012, 'The server is restarting');
    await new Promise<void>(resolve => { this.wss.close(() => resolve()); });
    await new Promise<void>(resolve => { this.http.close(() => resolve()); this.http.closeAllConnections?.(); });
  }

  // Tests: stop as a crash would, with no saving and no goodbye.
  async kill(): Promise<void> {
    this.draining = true;
    for (const t of this.timers) clearInterval(t);
    for (const room of this.rooms.values()) { await room.flushed(); room.abandon(); }
    this.rooms.clear();
    for (const s of this.sockets) s.ws.terminate();
    await new Promise<void>(resolve => { this.wss.close(() => resolve()); });
    await new Promise<void>(resolve => { this.http.close(() => resolve()); this.http.closeAllConnections?.(); });
  }

  // ---- HTTP ----

  private originAllowed(origin: string | undefined): boolean {
    const { origins } = this.opts;
    return origins.includes('*') || (!!origin && origins.includes(origin));
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && (path === '/healthz' || path === '/')) {
      const outbox = await this.opts.store.smembers('outbox').then(k => k.length, () => -1);
      res.writeHead(this.draining ? 503 : 200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: !this.draining, protocol: PROTOCOL_VERSION, rooms: this.rooms.size, sockets: this.sockets.size, outbox, ...this.stats }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":"not_found"}');
  }

  // ---- Rooms ----

  private hooks(): RoomHooks {
    return {
      store: this.opts.store,
      now: Date.now,
      log: (level, msg, data) => this.log(level, msg, data),
      onHandEnd: (room, summary) => {
        void this.enqueueHand(handRecord(room.gameId, summary));
        this.onHandEnd?.(room, summary);
      },
      onOver: (room, standings) => {
        this.opts.backend.finishGame(room.gameId, 'finished').catch(err => this.log('error', 'finishGame failed', { room: room.id, error: String(err) }));
        this.onRoomOver?.(room, standings);
      },
    };
  }

  async createRoom(spec: NewRoom): Promise<TableRoom> {
    if (this.draining) throw new Error('The server is restarting');
    if (spec.seats.length !== 4) throw new Error('A table has four seats');
    if (this.rooms.has(spec.id) || await this.opts.store.get(`room:${spec.id}`)) throw new Error('That room code is taken');
    const game: GameSpec = {
      kind: spec.kind, roomCode: spec.kind === 'room' ? spec.id : null, rules: spec.rules ?? {}, hostId: spec.host?.id ?? null,
      seats: spec.seats.map(s => ({ userId: s.user?.id ?? null, botLevel: s.user ? null : Math.min(5, Math.max(1, Math.round((s.skill ?? 1) * 2) + 1)) })),
      tournamentId: spec.tournament?.id ?? null, round: spec.tournament?.round ?? null, tableNo: spec.tournament?.tableNo ?? null,
    };
    const gameId = await this.opts.backend.createGame(game);
    await this.opts.store.acquire(`owner:${spec.id}`, this.instance, this.opts.leaseMs);
    const room = TableRoom.create({ id: spec.id, gameId, kind: spec.kind, seats: spec.seats, config: { ...this.opts.tableConfig, ...spec.config }, startAfterMs: spec.startAfterMs }, this.hooks());
    this.rooms.set(room.id, room);
    this.log('info', 'room created', { room: room.id, game: gameId, kind: spec.kind });
    return room;
  }

  // The room in memory, or rebuilt from the store if this process may take it over.
  // 'busy' means another live process still runs it: the client should try again shortly.
  async findRoom(id: string): Promise<TableRoom | 'busy' | null> {
    const live = this.rooms.get(id);
    if (live) return live;
    if (this.draining) return 'busy';
    let pending = this.loading.get(id);
    if (!pending) {
      pending = this.takeOver(id).finally(() => this.loading.delete(id));
      this.loading.set(id, pending);
    }
    const room = await pending;
    if (room) return room;
    return await this.opts.store.get(`room:${id}`) ? 'busy' : null;
  }

  private async takeOver(id: string): Promise<TableRoom | null> {
    const { store, leaseMs, resumeDelayMs } = this.opts;
    if (!await store.get(`room:${id}`)) return null;
    if (!await store.acquire(`owner:${id}`, this.instance, leaseMs)) return null;
    const room = await TableRoom.load(id, this.hooks());
    if (!room) { await store.release(`owner:${id}`, this.instance); return null; }
    this.rooms.set(id, room);
    this.log('info', 'room rebuilt', { room: id, hand: room.table.game.handCount, phase: room.table.game.phase });
    // Give the players a moment to come back before their clocks run again.
    setTimeout(() => room.resume(), resumeDelayMs);
    return room;
  }

  private async renewLeases(): Promise<void> {
    for (const room of [...this.rooms.values()]) {
      try {
        if (!await this.opts.store.acquire(`owner:${room.id}`, this.instance, this.opts.leaseMs)) {
          this.log('warn', 'room taken over by another process', { room: room.id });
          this.rooms.delete(room.id);
          room.abandon();
        }
      } catch (err) { this.log('error', 'lease renewal failed', { room: room.id, error: String(err) }); }
    }
  }

  // Close finished and idle tables, and adopt saved tables that no process is running
  // (after a crash), so their clocks and bots carry on even if nobody has reconnected yet.
  private async sweep(): Promise<void> {
    if (this.draining) return;
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      const finished = room.overAt !== null && now - room.overAt > this.opts.finishedKeepMs;
      const idle = now - room.lastActive > this.opts.idleCloseMs;
      if (!finished && !idle) continue;
      this.rooms.delete(room.id);
      if (!finished) this.opts.backend.finishGame(room.gameId, 'abandoned').catch(err => this.log('error', 'finishGame failed', { room: room.id, error: String(err) }));
      await room.destroy(finished ? 'This table has finished' : 'This table was closed after 30 minutes without a move');
      await this.opts.store.release(`owner:${room.id}`, this.instance);
      this.log('info', 'room closed', { room: room.id, reason: finished ? 'finished' : 'idle' });
    }
    try {
      for (const id of await this.opts.store.smembers('rooms')) if (!this.rooms.has(id) && !this.draining) await this.findRoom(id);
    } catch (err) { this.log('error', 'sweep failed', { error: String(err) }); }
  }

  // ---- Finished hands ----

  // A finished hand waits in the store until the database confirms it, so an outage loses nothing.
  private async enqueueHand(hand: HandRecord): Promise<void> {
    const key = `outbox:${hand.p_game_id}:${hand.p_hand_no}`;
    try {
      await this.opts.store.set(key, JSON.stringify(hand));
      await this.opts.store.sadd('outbox', key);
    } catch (err) {
      // The store is down too: try the database directly rather than drop the hand.
      this.log('error', 'outbox save failed', { key, error: String(err) });
      try { await this.opts.backend.recordHand(hand); this.stats.handsRecorded++; } catch (e) { this.stats.writeFailures++; this.log('error', 'hand lost', { key, hand, error: String(e) }); }
      return;
    }
    await this.flushOutbox();
  }

  flushOutbox(): Promise<void> {
    this.flushing ??= this.flushOnce().finally(() => { this.flushing = null; });
    return this.flushing;
  }

  private async flushOnce(): Promise<void> {
    const { store, backend } = this.opts;
    let keys: string[];
    try { keys = (await store.smembers('outbox')).sort(); } catch (err) { this.log('error', 'outbox read failed', { error: String(err) }); return; }
    for (const key of keys) {
      try {
        const raw = await store.get(key);
        if (raw) { await backend.recordHand(JSON.parse(raw)); this.stats.handsRecorded++; }
        await store.del(key);
        await store.srem('outbox', key);
      } catch (err) {
        this.stats.writeFailures++;
        this.log('warn', 'hand not recorded yet, will retry', { key, error: String(err) });
        return;                              // keep order; the next tick tries again
      }
    }
  }

  // ---- Connections ----

  private accept(ws: WebSocket): void {
    const { maxMessagesPerSecond } = this.opts;
    const s: Socket = {
      ws, user: null, room: null, seat: -1, tokens: maxMessagesPerSecond, refilled: Date.now(),
      send: (msg: ServerMsg) => {
        if (ws.readyState !== 1) return;
        if (ws.bufferedAmount > 1 << 20) { ws.terminate(); return; }   // a reader this far behind is gone
        ws.send(JSON.stringify(msg));
      },
      close: (code: number, reason: string) => { try { ws.close(code, reason); } catch { ws.terminate(); } },
    };
    this.sockets.add(s);
    const helloTimer = setTimeout(() => { if (!s.room) this.reject(s, 4401, 'no_hello', 'No sign-in received'); }, this.opts.helloMs);
    let busy: Promise<void> = Promise.resolve();
    ws.on('message', (data, isBinary) => {
      const now = Date.now();
      if (now - s.refilled >= 1000) { s.tokens = maxMessagesPerSecond; s.refilled = now; }
      if (--s.tokens < 0) { this.reject(s, 4008, 'rate_limited', 'Too many messages'); return; }
      if (isBinary) { this.reject(s, 4400, 'bad_message', 'Text messages only'); return; }
      let msg: ClientMsg;
      try { msg = JSON.parse(String(data)); } catch { this.reject(s, 4400, 'bad_message', 'Not JSON'); return; }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') { this.reject(s, 4400, 'bad_message', 'Not a message'); return; }
      // One at a time per connection, so nothing overtakes the hello.
      busy = busy.then(() => this.handle(s, msg)).catch(err => this.log('error', 'message failed', { error: String(err) }));
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      this.sockets.delete(s);
      s.room?.detach(s.seat, s);
    });
    ws.on('error', () => ws.terminate());      // oversized frames arrive here; the close handler tidies up
  }

  private reject(s: Socket, code: number, error: string, message: string): void {
    this.stats.rejected++;
    s.send({ t: 'error', code: error, message });
    s.close(code, message);
  }

  private async handle(s: Socket, msg: ClientMsg): Promise<void> {
    if (msg.t === 'ping') { s.send({ t: 'pong' }); return; }
    if (msg.t === 'hello') {
      if (s.room || s.user) { this.reject(s, 4400, 'bad_message', 'Already signed in'); return; }
      if (msg.v !== PROTOCOL_VERSION) { s.send({ t: 'reload', v: PROTOCOL_VERSION }); s.close(4426, 'Reload for the latest version'); return; }
      if (typeof msg.token !== 'string' || typeof msg.room !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(msg.room)) { this.reject(s, 4400, 'bad_message', 'Bad hello'); return; }
      const user = await this.opts.backend.verify(msg.token).catch(() => null);
      if (!user) { this.reject(s, 4401, 'bad_token', 'Please sign in again'); return; }
      s.user = user;
      const room = await this.findRoom(msg.room.toUpperCase());
      if (s.ws.readyState !== 1) return;
      if (room === 'busy') { this.reject(s, 1013, 'moving', 'The table is moving. Reconnecting…'); return; }
      if (!room || room.closed) { this.reject(s, 4404, 'no_room', 'That table does not exist'); return; }
      const seat = room.seatOf(user.id);
      if (seat < 0) { this.reject(s, 4403, 'not_seated', 'You do not have a seat at this table'); return; }
      s.room = room;
      s.seat = seat;
      room.attach(seat, s, user.name);
      return;
    }
    const room = s.room;
    if (!room || room.closed) { this.reject(s, 4401, 'no_hello', 'Say hello first'); return; }
    if (msg.t === 'act') {
      const error = room.act(s.seat, msg.a);
      if (error) { this.stats.rejected++; s.send({ t: 'error', code: 'illegal', message: error }); }
    } else if (msg.t === 'next') room.next(s.seat);
    else if (msg.t === 'resync') room.resync(s.seat);
    else s.send({ t: 'error', code: 'bad_message', message: 'Unknown message' });
  }
}
