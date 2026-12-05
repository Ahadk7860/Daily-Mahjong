// A room with friends: the part that outlives any one game. It holds the
// code, the host, the rules and who sits where; when the host starts, it asks
// the server for a table and hands the seats over. After a session it is the
// lobby again, same seats, ready for another.
import { randomInt } from 'node:crypto';
import { DEFAULT_RULES } from '@daily-mahjong/engine';
import type { LobbyOp, LobbySeat, LobbyView, RoomRules, ServerMsg, Standing } from '@daily-mahjong/engine';
import type { Conn } from './room.ts';
import type { Store } from './store.ts';
import type { User } from './backend.ts';

type SeatRec = { kind: 'empty' } | { kind: 'bot' } | { kind: 'human'; user: User; ready: boolean };

export interface LobbyRecord {
  code: string;
  hostId: string;
  rules: RoomRules;
  seats: SeatRec[];
  state: LobbyView['state'];
  paused: boolean;
  session: number;
  standings: Standing[] | null;
  createdAt: number;
}

export interface LobbyHost {
  store: Store;
  now(): number;
  log(level: 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>): void;
  // Create the table for this lobby's seats and attach everyone who is here.
  startTable(lobby: Lobby): Promise<void>;
  // Put the table away (after a session, or before another).
  closeTable(lobby: Lobby): Promise<void>;
  setHold(lobby: Lobby, hold: boolean): void;
  seatLeftMs: number;          // in the lobby, a seat whose player has gone is freed after this long
}

// No I, O, 0 or 1: codes are read aloud and typed on phones.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newRoomCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

// Keep only known rule values; anything else falls back to what was there.
export function cleanRules(input: unknown, base: RoomRules = DEFAULT_RULES): RoomRules {
  const r = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const pick = <T,>(value: unknown, allowed: readonly T[], fallback: T): T => allowed.includes(value as T) ? value as T : fallback;
  return {
    minFaan: pick(r.minFaan, [0, 1, 3] as const, base.minFaan),
    hands: pick(r.hands, [4, 8, 16] as const, base.hands),
    speed: pick(r.speed, ['fast', 'normal', 'slow'] as const, base.speed),
    botLevel: pick(r.botLevel, [0, 1] as const, base.botLevel),
    tiles: typeof r.tiles === 'string' && /^[a-z0-9-]{1,20}$/.test(r.tiles) ? r.tiles : base.tiles,
  };
}

const key = (code: string) => `lobby:${code}`;

export class Lobby {
  readonly code: string;
  readonly createdAt: number;
  hostId: string;
  rules: RoomRules;
  seats: SeatRec[];
  state: LobbyView['state'] = 'lobby';
  paused = false;
  session = 0;
  standings: Standing[] | null = null;
  lastActive: number;
  closed = false;
  members = new Map<Conn, User>();               // everyone connected to this room, seated or waiting
  private host: LobbyHost;
  private writes: Promise<void> = Promise.resolve();
  private leaving = new Map<string, ReturnType<typeof setTimeout>>();
  private busy = false;                          // a start or close is in flight

  private constructor(rec: LobbyRecord, host: LobbyHost) {
    this.code = rec.code;
    this.createdAt = rec.createdAt;
    this.hostId = rec.hostId;
    this.rules = rec.rules;
    this.seats = rec.seats;
    this.state = rec.state;
    this.paused = rec.paused;
    this.session = rec.session;
    this.standings = rec.standings;
    this.host = host;
    this.lastActive = host.now();
  }

  static create(code: string, creator: User, rules: RoomRules, host: LobbyHost): Lobby {
    const lobby = new Lobby({ code, hostId: creator.id, rules, seats: [{ kind: 'empty' }, { kind: 'empty' }, { kind: 'empty' }, { kind: 'empty' }],
      state: 'lobby', paused: false, session: 0, standings: null, createdAt: host.now() }, host);
    lobby.save();
    lobby.queue(() => host.store.sadd('lobbies', code));
    return lobby;
  }

  static async load(code: string, host: LobbyHost): Promise<Lobby | null> {
    const raw = await host.store.get(key(code));
    return raw ? new Lobby(JSON.parse(raw) as LobbyRecord, host) : null;
  }

  // ---- Saving ----

  private queue(fn: () => Promise<unknown>): void {
    this.writes = this.writes.then(fn).then(() => undefined, err => this.host.log('error', 'lobby save failed', { room: this.code, error: String(err) }));
  }

  flushed(): Promise<void> { return this.writes; }

  save(): void {
    if (this.closed) return;
    const rec: LobbyRecord = { code: this.code, hostId: this.hostId, rules: this.rules, seats: this.seats, state: this.state, paused: this.paused,
      session: this.session, standings: this.standings, createdAt: this.createdAt };
    const json = JSON.stringify(rec);
    this.queue(() => this.host.store.set(key(this.code), json));
  }

  // ---- Who is where ----

  seatOf(userId: string): number { return this.seats.findIndex(s => s.kind === 'human' && s.user.id === userId); }

  private here(userId: string): boolean {
    for (const u of this.members.values()) if (u.id === userId) return true;
    return false;
  }

  view(user: User): LobbyView {
    const seats: LobbySeat[] = this.seats.map((s, i) => s.kind === 'human'
      ? { kind: 'human', name: s.user.name, ready: s.ready, connected: this.here(s.user.id), host: s.user.id === this.hostId }
      : { kind: s.kind, name: s.kind === 'bot' ? BOT_NAMES[i] : '', ready: s.kind === 'bot', connected: s.kind === 'bot', host: false });
    return { code: this.code, state: this.state, you: this.seatOf(user.id), host: user.id === this.hostId, rules: this.rules, seats,
      paused: this.paused, session: this.session, standings: this.standings };
  }

  broadcast(): void {
    for (const [conn, user] of this.members) conn.send({ t: 'lobby', room: this.view(user) } as ServerMsg);
  }

  // A connection arrives. Returns the player's seat, or -1 if they are waiting for one.
  join(conn: Conn, user: User): number {
    this.lastActive = this.host.now();
    this.members.set(conn, user);
    const timer = this.leaving.get(user.id);
    if (timer) { clearTimeout(timer); this.leaving.delete(user.id); }
    let seat = this.seatOf(user.id);
    if (seat >= 0) {
      const s = this.seats[seat] as Extract<SeatRec, { kind: 'human' }>;
      s.user = user;                               // pick up a changed display name
    } else if (this.state === 'lobby') {
      seat = this.seats.findIndex(s => s.kind === 'empty');
      if (seat < 0) seat = this.seats.findIndex(s => s.kind === 'bot');
      if (seat >= 0) this.seats[seat] = { kind: 'human', user, ready: false };
    }
    this.save();
    this.broadcast();
    return seat;
  }

  // A connection goes. In the lobby the seat is kept for a moment in case it was a refresh.
  leave(conn: Conn): void {
    const user = this.members.get(conn);
    if (!user) return;
    this.members.delete(conn);
    if (this.closed) return;
    if (this.state === 'lobby' && !this.here(user.id) && this.seatOf(user.id) >= 0) {
      this.leaving.set(user.id, setTimeout(() => { this.leaving.delete(user.id); if (this.state === 'lobby' && !this.here(user.id)) this.vacate(user.id); }, this.host.seatLeftMs));
    }
    this.broadcast();
  }

  private vacate(userId: string): void {
    const seat = this.seatOf(userId);
    if (seat < 0) return;
    this.seats[seat] = { kind: 'empty' };
    if (userId === this.hostId) {
      // The room passes to whoever is still here.
      const next = this.seats.find(s => s.kind === 'human' && this.here(s.user.id)) ?? this.seats.find(s => s.kind === 'human');
      if (next && next.kind === 'human') this.hostId = next.user.id;
    }
    this.save();
    this.broadcast();
  }

  // ---- What players ask for. Returns an error message, or null. ----

  async apply(conn: Conn, op: LobbyOp): Promise<string | null> {
    const user = this.members.get(conn);
    if (!user || this.closed) return 'You are not in this room';
    this.lastActive = this.host.now();
    const isHost = user.id === this.hostId;
    const seat = this.seatOf(user.id);
    const inLobby = this.state === 'lobby';
    const validSeat = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < 4;
    if (this.busy) return 'One moment…';

    switch (op.op) {
      case 'ready': {
        if (!inLobby || seat < 0) return 'Nothing to be ready for yet';
        (this.seats[seat] as Extract<SeatRec, { kind: 'human' }>).ready = op.ready === true;
        break;
      }
      case 'sit': {
        if (!inLobby) return 'The game has already started';
        if (!validSeat(op.seat)) return 'No such seat';
        if (this.seats[op.seat].kind === 'human') return 'That seat is taken';
        const mine: SeatRec = seat >= 0 ? this.seats[seat] : { kind: 'human', user, ready: false };
        if (seat >= 0) this.seats[seat] = { kind: 'empty' };
        this.seats[op.seat] = mine;
        break;
      }
      case 'move': {
        if (!isHost) return 'Only the host can move players';
        if (!inLobby) return 'Seats are fixed once the game starts';
        if (!validSeat(op.from) || !validSeat(op.to) || op.from === op.to) return 'No such seat';
        [this.seats[op.from], this.seats[op.to]] = [this.seats[op.to], this.seats[op.from]];
        break;
      }
      case 'bot': {
        if (!isHost) return 'Only the host can add or remove bots';
        if (!inLobby) return 'Seats are fixed once the game starts';
        if (!validSeat(op.seat)) return 'No such seat';
        const s = this.seats[op.seat];
        if (op.add === true) { if (s.kind !== 'empty') return 'That seat is taken'; this.seats[op.seat] = { kind: 'bot' }; }
        else { if (s.kind !== 'bot') return 'No bot in that seat'; this.seats[op.seat] = { kind: 'empty' }; }
        break;
      }
      case 'rules': {
        if (!isHost) return 'Only the host can change the rules';
        if (!inLobby) return 'Rules are fixed once the game starts';
        this.rules = cleanRules({ ...this.rules, ...(op.rules && typeof op.rules === 'object' ? op.rules : {}) }, this.rules);
        break;
      }
      case 'start': {
        if (!isHost) return 'Only the host can start the game';
        if (!inLobby) return 'The game has already started';
        if (seat < 0) return 'Take a seat first';
        // Starting is the host saying they are ready; bots take whatever is empty.
        this.seats = this.seats.map(s => s.kind === 'empty' ? { kind: 'bot' } : s.kind === 'human' ? { ...s, ready: true } : s);
        this.busy = true;
        try {
          this.state = 'playing';
          this.paused = false;
          this.standings = null;
          this.session++;
          await this.host.startTable(this);
        } catch (err) {
          this.state = 'lobby';
          this.session--;
          this.host.log('error', 'could not start table', { room: this.code, error: String(err) });
          return 'The game could not start. Try again in a moment.';
        } finally { this.busy = false; }
        break;
      }
      case 'pause': {
        if (!isHost) return 'Only the host can pause';
        if (this.state !== 'playing') return 'Nothing to pause';
        this.paused = op.paused === true;
        this.host.setHold(this, this.paused);
        break;
      }
      case 'again': {
        if (!isHost) return 'Only the host can start another game';
        if (this.state !== 'finished') return 'The game is not over yet';
        this.busy = true;
        try { await this.host.closeTable(this); } finally { this.busy = false; }
        this.state = 'lobby';
        this.paused = false;
        for (const s of this.seats) if (s.kind === 'human') s.ready = false;
        // Anyone who was waiting for a seat gets a bot's place.
        for (const u of new Set(this.members.values())) {
          if (this.seatOf(u.id) >= 0) continue;
          const free = this.seats.findIndex(s => s.kind === 'bot');
          if (free >= 0) this.seats[free] = { kind: 'human', user: u, ready: false };
        }
        break;
      }
      case 'leave': {
        if (!inLobby) return 'Close the page to leave; a bot will cover your seat';
        this.vacate(user.id);
        return null;
      }
      default:
        return 'Unknown request';
    }
    this.save();
    this.broadcast();
    return null;
  }

  // The table's session is over.
  finished(standings: Standing[]): void {
    this.state = 'finished';
    this.paused = false;
    this.standings = standings;
    this.save();
    this.broadcast();
  }

  // The table was closed for being idle: nothing left to return to.
  tableGone(): void {
    if (this.state !== 'playing') return;
    this.state = 'finished';
    this.save();
    this.broadcast();
  }

  // ---- Leaving memory ----

  private stopTimers(): void {
    for (const t of this.leaving.values()) clearTimeout(t);
    this.leaving.clear();
  }

  // Save and hang up, leaving the record for another process.
  async suspend(): Promise<void> {
    this.stopTimers();
    this.save();
    this.closed = true;
    await this.writes;
    for (const conn of [...this.members.keys()]) conn.close(1012, 'The server is restarting');
    this.members.clear();
  }

  async destroy(reason: string): Promise<void> {
    this.stopTimers();
    this.closed = true;
    this.queue(async () => { await this.host.store.del(key(this.code)); await this.host.store.srem('lobbies', this.code); });
    await this.writes;
    for (const conn of [...this.members.keys()]) conn.close(4000, reason);
    this.members.clear();
  }

  abandon(): void {
    this.stopTimers();
    this.closed = true;
    for (const conn of [...this.members.keys()]) conn.close(1012, 'The room moved');
    this.members.clear();
  }
}

export const BOT_NAMES = ['East Bot', 'South Bot', 'West Bot', 'North Bot'];
