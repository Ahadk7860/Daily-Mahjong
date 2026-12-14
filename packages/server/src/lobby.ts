// A room with friends: the part that outlives any one game. It holds the
// code, the host, the rules and who sits where; when the host starts, it asks
// the server for a table and hands the seats over. After a session it is the
// lobby again, same seats, ready for another.
import { randomInt } from './random.ts';
import { ChatLimiter, DEFAULT_RULES, readChat } from '@daily-mahjong/engine';
import type { ChatIn, LobbyOp, LobbySeat, LobbyView, RoomRules, ServerMsg, Standing } from '@daily-mahjong/engine';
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
  ask?: boolean;               // the host approves each newcomer
  chatOff?: boolean;           // the host has turned the room's chat off
  removed?: string[];          // taken out or turned away by the host: they need the host's yes to sit again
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
  // During a game: give a bot's seat to a player and connect them to the table. False if the seat cannot be taken.
  takeSeat(lobby: Lobby, seat: number, user: User): boolean;
  // During a game: a bot plays the seat from now on and its player is disconnected from the table.
  dropSeat(lobby: Lobby, seat: number): void;
  renameSeat(lobby: Lobby, seat: number, name: string): void;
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
    botLevel: pick(r.botLevel, [0, 1, 2] as const, base.botLevel),
    tiles: typeof r.tiles === 'string' && /^[a-z0-9-]{1,20}$/.test(r.tiles) ? r.tiles : base.tiles,
    // The game is chosen when the room is made and stays: a later rules change keeps what the room has.
    ...((base === DEFAULT_RULES ? r.variant : base.variant) === 'american' ? { variant: 'american' as const } : {}),
  };
}

// A name typed by a player: one line of ordinary text, at most 20 characters.
export function cleanName(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input.normalize('NFKC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20).trim();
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
  ask = false;
  chatOn = true;
  private chatLimit = new ChatLimiter();
  removed: string[] = [];
  joined = false;                                // someone has opened this room since it was made or loaded
  requests: { key: number; user: User }[] = [];  // people asking the host for a seat (kept only while they are here)
  private admitted = new Set<string>();          // people the host has said yes to
  private nextKey = 1;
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
    this.ask = rec.ask === true;
    this.chatOn = rec.chatOff !== true;
    this.removed = rec.removed ?? [];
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
      session: this.session, standings: this.standings, createdAt: this.createdAt, ask: this.ask, removed: this.removed, ...(this.chatOn ? {} : { chatOff: true }) };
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
    const isHost = user.id === this.hostId;
    const seated = new Set(this.seats.map(s => s.kind === 'human' ? s.user.id : ''));
    const watching = new Set([...this.members.values()].map(u => u.id).filter(id => !seated.has(id))).size;
    return { code: this.code, state: this.state, you: this.seatOf(user.id), host: isHost, rules: this.rules, seats,
      paused: this.paused, session: this.session, standings: this.standings, name: user.name, ask: this.ask,
      pending: this.requests.some(r => r.user.id === user.id), requests: isHost ? this.requests.map(r => ({ key: r.key, name: r.user.name })) : [], watching, chat: this.chatOn };
  }

  // May this person sit without asking? The host always; otherwise anyone, unless the host approves newcomers or took them out.
  private allowed(userId: string): boolean {
    return userId === this.hostId || this.admitted.has(userId) || (!this.ask && !this.removed.includes(userId));
  }

  private request(user: User): void {
    if (this.requests.some(r => r.user.id === user.id) || this.requests.length >= 12) return;
    this.requests.push({ key: this.nextKey++, user });
  }

  // Seat a newcomer wherever there is room: an empty seat (then a bot's) in the lobby, a bot's seat mid-game.
  private place(user: User, want = -1): number {
    if (this.state === 'lobby') {
      let seat = want >= 0 ? want : this.seats.findIndex(s => s.kind === 'empty');
      if (seat < 0) seat = this.seats.findIndex(s => s.kind === 'bot');
      if (seat < 0 || this.seats[seat].kind === 'human') return -1;
      this.seats[seat] = { kind: 'human', user, ready: false };
      return seat;
    }
    if (this.state !== 'playing' || this.busy) return -1;
    const seat = want >= 0 ? want : this.seats.findIndex(s => s.kind === 'bot');
    if (seat < 0 || this.seats[seat].kind !== 'bot') return -1;
    this.seats[seat] = { kind: 'human', user, ready: true };
    if (!this.host.takeSeat(this, seat, user)) { this.seats[seat] = { kind: 'bot' }; return -1; }
    return seat;
  }

  private tell(userId: string, message: string): void {
    for (const [conn, u] of this.members) if (u.id === userId) conn.send({ t: 'error', code: 'lobby', message });
  }

  // Something said in the room: passed to everyone here, seated or watching, and kept nowhere.
  // Returns an error message, or null.
  say(conn: Conn, msg: ChatIn): string | null {
    const user = this.members.get(conn);
    if (!user || this.closed) return 'You are not in this room';
    if (!this.chatOn) return 'The host has turned chat off';
    const body = readChat(msg, true);
    if (typeof body === 'string') return body;
    const now = this.host.now();
    if (!this.chatLimit.allow(user.id, now)) return 'Slow down a little';
    const seat = this.seatOf(user.id);
    for (const [c, u] of this.members) c.send({ t: 'chat', name: user.name, seat, you: u.id === user.id, at: now, ...body });
    return null;
  }

  broadcast(): void {
    for (const [conn, user] of this.members) conn.send({ t: 'lobby', room: this.view(user) } as ServerMsg);
  }

  // A connection arrives. Returns the player's seat, or -1 if they are waiting for one.
  join(conn: Conn, user: User): number {
    this.lastActive = this.host.now();
    this.joined = true;
    this.members.set(conn, user);
    const timer = this.leaving.get(user.id);
    if (timer) { clearTimeout(timer); this.leaving.delete(user.id); }
    let seat = this.seatOf(user.id);
    if (seat >= 0) {
      const s = this.seats[seat] as Extract<SeatRec, { kind: 'human' }>;
      if (s.user.name !== user.name && this.state === 'playing') this.host.renameSeat(this, seat, user.name);
      s.user = user;                               // pick up a changed display name
    } else if (!this.allowed(user.id)) this.request(user);
    else seat = this.place(user);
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
    if (!this.here(user.id)) {
      this.requests = this.requests.filter(r => r.user.id !== user.id);
      // In the lobby a seat is held for a moment in case it was a refresh. A host who stays away mid-game hands the room on.
      if (this.seatOf(user.id) >= 0 && (this.state === 'lobby' || user.id === this.hostId)) {
        this.leaving.set(user.id, setTimeout(() => {
          this.leaving.delete(user.id);
          if (this.here(user.id)) return;
          if (this.state === 'lobby') this.vacate(user.id);
          else if (user.id === this.hostId && this.passHost(true)) { this.save(); this.broadcast(); }
        }, this.host.seatLeftMs));
      }
    }
    this.broadcast();
  }

  // The room passes to a seated player who is still here (or, in the lobby, to anyone seated).
  private passHost(onlyHere = false): boolean {
    const others = this.seats.filter((s): s is Extract<SeatRec, { kind: 'human' }> => s.kind === 'human' && s.user.id !== this.hostId);
    const next = others.find(s => this.here(s.user.id)) ?? (onlyHere ? undefined : others[0]);
    if (!next) return false;
    this.hostId = next.user.id;
    return true;
  }

  // Give up a seat: empty in the lobby, a bot's during a game.
  private vacate(userId: string): void {
    const seat = this.seatOf(userId);
    if (seat < 0) return;
    if (this.state === 'playing') { this.seats[seat] = { kind: 'bot' }; this.host.dropSeat(this, seat); }
    else this.seats[seat] = this.state === 'finished' ? { kind: 'bot' } : { kind: 'empty' };
    if (userId === this.hostId) this.passHost();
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
        if (!validSeat(op.seat)) return 'No such seat';
        if (this.seats[op.seat].kind === 'human') return 'That seat is taken';
        if (seat < 0) {
          // A newcomer: straight in, or a request the host answers.
          if (!this.allowed(user.id)) { this.request(user); break; }
          if (this.state === 'finished') return 'Seats open again when the host starts another game';
          if (this.place(user, op.seat) < 0) return this.state === 'playing' ? 'Only a bot\'s seat can be taken during a game' : 'That seat is taken';
          break;
        }
        if (!inLobby) return 'Seats are fixed once the game starts';
        const mine = this.seats[seat];
        this.seats[seat] = { kind: 'empty' };
        this.seats[op.seat] = mine;
        break;
      }
      case 'name': {
        const name = cleanName(op.name);
        if (!name) return 'Type a name first';
        if (!user.guest) return 'Change your name on your account page';
        for (const u of this.members.values()) if (u.id === user.id) u.name = name;
        for (const r of this.requests) if (r.user.id === user.id) r.user.name = name;
        if (seat >= 0) {
          (this.seats[seat] as Extract<SeatRec, { kind: 'human' }>).user.name = name;
          if (this.state === 'playing') this.host.renameSeat(this, seat, name);
        }
        break;
      }
      case 'chat': {
        if (!isHost) return 'Only the host can do that';
        this.chatOn = op.on === true;
        break;
      }
      case 'ask': {
        if (!isHost) return 'Only the host can change who may join';
        this.ask = op.on === true;
        if (!this.ask) {
          // The door is open again: everyone waiting comes in, except people the host took out.
          for (const r of [...this.requests]) {
            if (this.removed.includes(r.user.id)) continue;
            this.requests = this.requests.filter(x => x !== r);
            this.place(r.user);
          }
        }
        break;
      }
      case 'admit': {
        if (!isHost) return 'Only the host can let players in';
        const r = this.requests.find(x => x.key === op.key);
        if (!r) return 'That request has gone';
        this.requests = this.requests.filter(x => x !== r);
        if (op.ok === true) {
          this.admitted.add(r.user.id);
          this.removed = this.removed.filter(id => id !== r.user.id);
          if (this.place(r.user) < 0) this.tell(r.user.id, this.state === 'finished' ? 'You are in. You get a seat when the host starts another game.' : 'You are in. Take a seat when one opens.');
        } else {
          if (!this.removed.includes(r.user.id)) this.removed = [...this.removed, r.user.id].slice(-50);
          this.tell(r.user.id, 'The host did not let you in.');
        }
        break;
      }
      case 'kick': {
        if (!isHost) return 'Only the host can remove players';
        if (!validSeat(op.seat)) return 'No such seat';
        const s = this.seats[op.seat];
        if (s.kind !== 'human' || s.user.id === user.id) return 'No player to remove in that seat';
        const gone = s.user.id;
        this.admitted.delete(gone);
        if (!this.removed.includes(gone)) this.removed = [...this.removed, gone].slice(-50);
        this.vacate(gone);
        this.tell(gone, 'The host removed you from the table.');
        return null;
      }
      case 'host': {
        if (!isHost) return 'Only the host can hand the room over';
        if (!validSeat(op.seat)) return 'No such seat';
        const s = this.seats[op.seat];
        if (s.kind !== 'human' || s.user.id === user.id) return 'Pick another player to be host';
        this.hostId = s.user.id;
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
      case 'again':
      case 'stop': {
        if (!isHost) return op.op === 'stop' ? 'Only the host can end the game' : 'Only the host can start another game';
        if (op.op === 'again' && this.state !== 'finished') return 'The game is not over yet';
        if (op.op === 'stop' && this.state !== 'playing') return 'No game is running';
        this.busy = true;
        try { await this.host.closeTable(this); } finally { this.busy = false; }
        this.state = 'lobby';
        this.paused = false;
        for (const s of this.seats) if (s.kind === 'human') s.ready = false;
        // Anyone who was waiting for a seat gets a bot's place.
        for (const u of new Set(this.members.values())) {
          if (this.seatOf(u.id) >= 0 || !this.allowed(u.id)) continue;
          const free = this.seats.findIndex(s => s.kind === 'bot');
          if (free >= 0) this.seats[free] = { kind: 'human', user: u, ready: false };
        }
        break;
      }
      case 'leave': {
        this.requests = this.requests.filter(r => r.user.id !== user.id);
        if (seat >= 0) this.vacate(user.id); else { this.save(); this.broadcast(); }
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
