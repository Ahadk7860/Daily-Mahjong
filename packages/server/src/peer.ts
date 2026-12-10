// A room with friends with no game server: the lobby and the table run in the
// host's browser, and the other players reach it through a relay (see
// play/relay.js). It is the same Lobby and TableRoom the server runs, speaking
// the same messages, so the table page cannot tell the difference.
//
// What is different from the server:
//  - The host's browser deals and referees. Each player still gets only their own
//    tiles, and every deal is still committed to before it is dealt, but the
//    host's machine holds the whole table. Fine among friends; tournaments stay on the server.
//  - Nothing is written to the database.
//  - The table lives in the host's browser storage: a refresh picks it up again,
//    and it stops while the host's page is closed.
// Nothing here may import Node-only modules: this file is bundled into play/host.js.
import { DEFAULT_RULES, PROTOCOL_VERSION, TURN_MS } from '@daily-mahjong/engine';
import type { ClientMsg, LobbyOp, RoomRules, ServerMsg, TableConfig } from '@daily-mahjong/engine';
import { Lobby, cleanName, cleanRules } from './lobby.ts';
import type { LobbyHost } from './lobby.ts';
import { TableRoom } from './room.ts';
import type { Conn, RoomHooks } from './room.ts';
import type { Store } from './store.ts';
import type { User } from './backend.ts';

// One player's connection, whatever carries it. `id` is who they are: the relay has already proved it.
export interface PeerSocket {
  id: string;
  send(text: string): void;
  close(code: number, reason: string): void;
  onmessage: ((text: string) => void) | null;
  onclose: (() => void) | null;
}

export interface PeerOptions {
  code: string;
  store: Store;
  owner: string;                           // the host's own id
  rules?: Partial<RoomRules>;
  tableConfig?: Partial<TableConfig>;
  roomLeaveMs?: number;                    // a player gone this long is covered by a bot
  resumeDelayMs?: number;                  // after a reload, wait this long for players before the clocks restart
  maxConnections?: number;
  maxMessagesPerSecond?: number;
  log?: (level: 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>) => void;
}

interface Peer extends Conn { sock: PeerSocket; user: User | null; room: TableRoom | null; seat: number; tokens: number; refilled: number }

// What a guest who has not typed a name is called: the same every time for the same person.
function placeholderName(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `Guest ${100 + h % 900}`;
}

export class PeerServer {
  readonly code: string;
  lobby!: Lobby;
  room: TableRoom | null = null;
  closed = false;
  private opts: Required<Omit<PeerOptions, 'rules' | 'tableConfig' | 'log'>> & PeerOptions;
  private peers = new Set<Peer>();
  private resumeTimer: ReturnType<typeof setTimeout> | null = null;

  private constructor(opts: PeerOptions) {
    this.opts = { roomLeaveMs: 60000, resumeDelayMs: 3000, maxConnections: 24, maxMessagesPerSecond: 20, ...opts };
    this.code = opts.code.toUpperCase();
  }

  // Pick the room up from storage (the host refreshed), or make it.
  static async open(opts: PeerOptions): Promise<PeerServer> {
    const server = new PeerServer(opts);
    const lobby = await Lobby.load(server.code, server.lobbyHost());
    if (lobby) {
      server.lobby = lobby;
      server.room = await TableRoom.load(server.code, server.hooks());
      if (server.room) server.resumeTimer = setTimeout(() => server.room?.resume(), server.opts.resumeDelayMs);
      else lobby.tableGone();
    } else {
      server.lobby = Lobby.create(server.code, { id: opts.owner, name: placeholderName(opts.owner), guest: true }, cleanRules(opts.rules ?? {}, DEFAULT_RULES), server.lobbyHost());
    }
    return server;
  }

  private log(level: 'info' | 'warn' | 'error', msg: string, data: Record<string, unknown> = {}): void {
    if (this.opts.log) this.opts.log(level, msg, data);
    else if (level === 'error') console.error(msg, data);
  }

  private hooks(): RoomHooks {
    return {
      store: this.opts.store,
      now: Date.now,
      log: (level, msg, data) => this.log(level, msg, data),
      onHandEnd: () => { /* nothing is recorded without a server */ },
      onOver: (_room, standings) => this.lobby.finished(standings),
    };
  }

  private lobbyHost(): LobbyHost {
    return {
      store: this.opts.store,
      now: Date.now,
      log: (level, msg, data) => this.log(level, msg, data),
      seatLeftMs: this.opts.roomLeaveMs,
      startTable: async lobby => {
        const r = lobby.rules;
        const room = this.room = TableRoom.create({
          id: this.code, gameId: globalThis.crypto.randomUUID(), kind: 'room', startAfterMs: 0, leaveMs: this.opts.roomLeaveMs, botSkill: r.botLevel,
          seats: lobby.seats.map(s => s.kind === 'human' ? { user: s.user } : { user: null, skill: r.botLevel }),
          config: { ...this.opts.tableConfig, minFaan: r.minFaan, maxHands: r.hands, turnMs: TURN_MS[r.speed], ...(r.variant ? { variant: r.variant } : {}) },
        }, this.hooks());
        for (const p of this.peers) {
          if (!p.user) continue;
          const seat = lobby.seatOf(p.user.id);
          if (seat < 0) continue;
          p.room = room;
          p.seat = seat;
          room.attach(seat, p, p.user.name);
        }
        room.start();
      },
      closeTable: async () => {
        const room = this.room;
        if (!room) return;
        this.room = null;
        for (const p of this.peers) if (p.room === room) { p.room = null; p.seat = -1; }
        await room.destroy('', false);
      },
      setHold: (_lobby, hold) => this.room?.setHold(hold),
      takeSeat: (_lobby, seat, user) => {
        const room = this.room;
        if (!room || !room.takeSeat(seat, user)) return false;
        for (const p of this.peers) {
          if (p.user?.id !== user.id || p.room) continue;
          p.room = room;
          p.seat = seat;
          room.attach(seat, p, user.name);
        }
        return true;
      },
      dropSeat: (_lobby, seat) => {
        const room = this.room;
        if (!room) return;
        room.releaseSeat(seat);
        for (const p of this.peers) if (p.room === room && p.seat === seat) { p.room = null; p.seat = -1; }
      },
      renameSeat: (_lobby, seat, name) => this.room?.rename(seat, name),
    };
  }

  // ---- Connections ----

  accept(sock: PeerSocket): void {
    if (this.closed) { sock.close(1012, 'The table is closing'); return; }
    const p: Peer = {
      sock, user: null, room: null, seat: -1, tokens: this.opts.maxMessagesPerSecond, refilled: Date.now(),
      send: (msg: ServerMsg) => { try { sock.send(JSON.stringify(msg)); } catch { /* the relay has gone; its close follows */ } },
      close: (code: number, reason: string) => sock.close(code, reason),
    };
    if (this.peers.size >= this.opts.maxConnections) { p.send({ t: 'error', code: 'full', message: 'This room is full' }); sock.close(4000, 'This room is full'); return; }
    this.peers.add(p);
    let busy: Promise<void> = Promise.resolve();
    sock.onmessage = text => {
      const now = Date.now();
      if (now - p.refilled >= 1000) { p.tokens = this.opts.maxMessagesPerSecond; p.refilled = now; }
      if (--p.tokens < 0 || text.length > 2048) { this.reject(p, 4008, 'rate_limited', 'Too many messages'); return; }
      let msg: ClientMsg;
      try { msg = JSON.parse(text); } catch { this.reject(p, 4400, 'bad_message', 'Not JSON'); return; }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') { this.reject(p, 4400, 'bad_message', 'Not a message'); return; }
      busy = busy.then(() => this.handle(p, msg)).catch(err => this.log('error', 'message failed', { error: String(err) }));
    };
    sock.onclose = () => {
      if (!this.peers.delete(p)) return;
      p.room?.detach(p.seat, p);
      this.lobby.leave(p);
    };
  }

  private reject(p: Peer, code: number, error: string, message: string): void {
    p.send({ t: 'error', code: error, message });
    p.close(code, message);
  }

  private async handle(p: Peer, msg: ClientMsg): Promise<void> {
    if (msg.t === 'ping') { p.send({ t: 'pong' }); return; }
    if (msg.t === 'hello') {
      if (p.user) { this.reject(p, 4400, 'bad_message', 'Already signed in'); return; }
      if (msg.v !== PROTOCOL_VERSION) { p.send({ t: 'reload', v: PROTOCOL_VERSION }); p.close(4426, 'Reload for the latest version'); return; }
      if (typeof msg.room !== 'string' || msg.room.toUpperCase() !== this.code || this.lobby.closed) { this.reject(p, 4404, 'no_room', 'That table does not exist'); return; }
      const user: User = { id: p.sock.id, name: cleanName(msg.name) || placeholderName(p.sock.id), guest: true };
      p.user = user;
      const seat = this.lobby.join(p, user);
      const table = this.room;
      if (table && !table.closed && seat >= 0 && !p.room) { p.room = table; p.seat = seat; table.attach(seat, p, user.name); }
      return;
    }
    if (!p.user) { this.reject(p, 4401, 'no_hello', 'Say hello first'); return; }
    if (msg.t === 'lobby') {
      const error = await this.lobby.apply(p, msg as unknown as LobbyOp);
      if (error) p.send({ t: 'error', code: 'lobby', message: error });
      return;
    }
    if (msg.t === 'chat') {
      const error = this.lobby.say(p, msg);
      if (error) p.send({ t: 'error', code: 'chat', message: error });
      return;
    }
    const room = p.room;
    if (!room || room.closed) { p.send({ t: 'error', code: 'no_table', message: 'No game is running' }); return; }
    if (msg.t === 'act') {
      const error = room.act(p.seat, msg.a);
      if (error) p.send({ t: 'error', code: 'illegal', message: error });
    } else if (msg.t === 'next') room.next(p.seat);
    else if (msg.t === 'resync') room.resync(p.seat);
    else p.send({ t: 'error', code: 'bad_message', message: 'Unknown message' });
  }

  // The host's page is going away: stop the clocks and leave everything saved for the next load.
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    const peers = [...this.peers];
    this.peers.clear();
    await this.room?.suspend('The host left');
    await this.lobby.suspend();
    for (const p of peers) p.close(1012, 'The host left');
  }
}

// Keeps a hosted room in the browser's own storage (or any object with the same three methods).
export interface KeyValue { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

export class StorageStore implements Store {
  private kv: KeyValue;
  private prefix: string;
  constructor(kv: KeyValue, prefix: string) { this.kv = kv; this.prefix = prefix; }
  private k(key: string) { return this.prefix + key; }
  private list(key: string): string[] { try { return JSON.parse(this.kv.getItem(this.k(key)) ?? '[]') as string[]; } catch { return []; } }
  async get(key: string) { return this.kv.getItem(this.k(key)); }
  async set(key: string, value: string) { this.kv.setItem(this.k(key), value); }
  async del(...keys: string[]) { for (const key of keys) this.kv.removeItem(this.k(key)); }
  async rpush(key: string, value: string) { this.kv.setItem(this.k(key), JSON.stringify([...this.list(key), value])); }
  async lrange(key: string) { return this.list(key); }
  async sadd(key: string, member: string) { const l = this.list(key); if (!l.includes(member)) this.kv.setItem(this.k(key), JSON.stringify([...l, member])); }
  async srem(key: string, member: string) { this.kv.setItem(this.k(key), JSON.stringify(this.list(key).filter(m => m !== member))); }
  async smembers(key: string) { return this.list(key); }
  async acquire() { return true; }
  async release() { /* one page, one owner */ }
  async close() { /* nothing to close */ }
}
