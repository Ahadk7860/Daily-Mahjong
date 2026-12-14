// One table on the server: the engine's Table plus who sits where, their
// connections, and the saving that lets the table survive a restart.
//
// What is saved (see Store):
//   room:<id>            the room record: seats, clocks and the game as it stood when the current hand began
//   room:<id>:log:<n>    hand n's actions, appended one at a time as they happen
// Rebuilding = the record plus the hand's actions replayed through the engine.
import { randomHex } from './random.ts';
import { Game, Table } from '@daily-mahjong/engine';
import type { TableIO } from '@daily-mahjong/engine';
import type { Action, ChatPhrase, HandSummary, SeatSetup, ServerMsg, Standing, TableConfig, TableState } from '@daily-mahjong/engine';
import type { Store } from './store.ts';
import type { User } from './backend.ts';
import type { TableTalk } from './table-talk.ts';

// The games a room can run. Hong Kong is always here; another game is added by whoever starts the
// process or builds the page (see american.ts), so a page that only plays Hong Kong carries only that.
export interface TableEngine {
  create(seats: SeatSetup[], config: Partial<TableConfig>, io: TableIO): Table;
  restore(state: TableState, io: TableIO): Table;
  // A saved game, ready to have the hand's saved actions played into it again.
  game(data: Record<string, unknown>): { advance(): unknown; apply(p: number, a: Action): unknown; snapshot(): Record<string, unknown> };
}
export const ENGINES: Record<string, TableEngine> = {
  hk: { create: (seats, config, io) => new Table(seats, config, io), restore: (state, io) => Table.restore(state, io), game: data => Game.restore(data) },
};
function engineFor(variant: string | undefined): TableEngine {
  const engine = ENGINES[variant ?? 'hk'];
  if (!engine) throw new Error(`This server does not run ${variant} tables`);
  return engine;
}

export interface Conn {
  send(msg: ServerMsg): void;
  close(code: number, reason: string): void;
}

export interface SeatSpec { user: User | null; skill?: number; name?: string; rating?: string; turnMs?: number }   // no user = a bot; name: a named house player; rating: label shown at rated tables; turnMs: this player's own time to discard

export type RoomKind = 'room' | 'tournament' | 'quick';      // quick: a rated quick match table

export interface RoomRecord {
  id: string;
  gameId: string;
  kind: RoomKind;
  users: (string | null)[];
  table: TableState;           // `game` is the snapshot taken when hand `logHand` began (or between hands)
  logHand: number | null;      // the hand whose action list continues from that snapshot
  started: boolean;
  createdAt: number;
  overAt: number | null;
  leaveMs?: number;            // rooms: a player gone this long is covered by a bot until they return
  botSkill?: number;
  subs?: (string | null)[];    // seats a bot is covering, with the player's own name
}

export interface RoomHooks {
  store: Store;
  now(): number;
  log(level: 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>): void;
  onHandEnd(room: TableRoom, summary: HandSummary): void;
  onResponse?(room: TableRoom, seat: number, ms: number): void;
  onOver(room: TableRoom, standings: Standing[]): void;
}

const roomKey = (id: string) => `room:${id}`;
const logKey = (id: string, hand: number) => `room:${id}:log:${hand}`;

export class TableRoom {
  readonly id: string;
  readonly gameId: string;
  readonly kind: RoomKind;
  readonly users: (string | null)[];
  readonly createdAt: number;
  table!: Table;
  conns: (Conn | null)[] = [null, null, null, null];
  lastActive: number;
  started = false;
  overAt: number | null = null;
  closed = false;
  leaveMs = 0;
  botSkill = 1;
  subs: (string | null)[] = [null, null, null, null];
  talk: TableTalk | null = null;           // house players' chat at quick match and tournament tables (table-talk.ts)
  private leaveTimers: (ReturnType<typeof setTimeout> | null)[] = [null, null, null, null];
  private hooks: RoomHooks;
  private game0: Record<string, unknown> = {};
  private logHand: number | null = null;
  private writes: Promise<void> = Promise.resolve();
  private startTimer: ReturnType<typeof setTimeout> | null = null;

  private constructor(rec: Pick<RoomRecord, 'id' | 'gameId' | 'kind' | 'users' | 'createdAt'>, hooks: RoomHooks) {
    this.id = rec.id;
    this.gameId = rec.gameId;
    this.kind = rec.kind;
    this.users = rec.users;
    this.createdAt = rec.createdAt;
    this.hooks = hooks;
    this.lastActive = hooks.now();
  }

  // ---- Making and rebuilding ----

  static create(opts: { id: string; gameId: string; kind: RoomKind; seats: SeatSpec[]; config?: Partial<TableConfig>; startAfterMs?: number; leaveMs?: number; botSkill?: number }, hooks: RoomHooks): TableRoom {
    const room = new TableRoom({ id: opts.id, gameId: opts.gameId, kind: opts.kind, users: opts.seats.map(s => s.user?.id ?? null), createdAt: hooks.now() }, hooks);
    const seats: SeatSetup[] = opts.seats.map((s, i) => ({ ...(s.user ? { name: s.user.name, kind: 'human' as const } : { name: s.name ? s.name : BOT_NAMES[i], kind: 'bot' as const, skill: s.skill ?? 1 }),
      ...(s.rating ? { rating: s.rating } : {}), ...(s.user && s.turnMs ? { turnMs: s.turnMs } : {}) }));
    // Tournament seats that lose their player never decide a hand; in a friendly room a gentle bot keeps the game moving.
    room.table = engineFor(opts.config?.variant).create(seats, { awayPolicy: opts.kind === 'room' ? 'bot' : 'default', ...opts.config }, room.io());
    room.leaveMs = opts.leaveMs ?? 0;
    room.botSkill = opts.botSkill ?? 1;
    for (let p = 0; p < 4; p++) room.table.setConnected(p, false);
    room.game0 = room.table.game.snapshot();
    room.save();
    room.queue(() => hooks.store.sadd('rooms', room.id));
    // Start when every player has arrived, or after a short wait so one missing player cannot hold the table.
    if (opts.startAfterMs !== 0) room.startTimer = setTimeout(() => room.start(), opts.startAfterMs ?? 30000);
    return room;
  }

  static async load(id: string, hooks: RoomHooks): Promise<TableRoom | null> {
    const raw = await hooks.store.get(roomKey(id));
    if (!raw) return null;
    const rec = JSON.parse(raw) as RoomRecord;
    const room = new TableRoom(rec, hooks);
    room.started = rec.started;
    room.overAt = rec.overAt;
    room.leaveMs = rec.leaveMs ?? 0;
    room.botSkill = rec.botSkill ?? 1;
    room.subs = rec.subs ?? [null, null, null, null];
    room.game0 = rec.table.game;
    room.logHand = rec.logHand;
    let game = rec.table.game;
    const engine = engineFor(rec.table.config.variant);
    if (rec.logHand !== null) {
      const g = engine.game(rec.table.game);
      const actions = (await hooks.store.lrange(logKey(id, rec.logHand))).map(s => JSON.parse(s) as [number, Action]);
      let applied = 0;
      try {
        g.advance();
        for (const [p, a] of actions) { g.apply(p, a); g.advance(); applied++; }
      } catch (err) {
        // A gap in the saved actions: carry on from the last move that replays cleanly.
        hooks.log('error', 'room replay stopped early', { room: id, hand: rec.logHand, applied, saved: actions.length, error: String(err) });
      }
      game = g.snapshot();
    }
    room.table = engine.restore({ ...rec.table, game }, room.io());
    return room;
  }

  private io() {
    const { hooks } = this;
    return {
      send: (seat: number, msg: ServerMsg) => this.conns[seat]?.send(msg),
      now: hooks.now,
      setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms),
      clearTimer: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>),
      seed: () => randomHex(32),             // 256 bits from the operating system's secure source: nobody can work the wall out from their own tiles
      random: Math.random,                                     // bot timing and casual-bot choices only
      onHandStart: (handNo: number) => {
        const previous = this.logHand;
        this.logHand = handNo;
        this.game0 = this.table.game.snapshot();
        this.save();
        if (previous !== null && previous !== handNo) this.queue(() => hooks.store.del(logKey(this.id, previous)));
        this.talk?.handStart();
      },
      onAction: (handNo: number, _index: number, p: number, action: Action) => {
        this.talk?.action(p, action);
        this.queue(() => hooks.store.rpush(logKey(this.id, handNo), JSON.stringify([p, action])));
      },
      onResponse: (p: number, ms: number) => hooks.onResponse?.(this, p, ms),
      onHandEnd: (summary: HandSummary) => {
        const hand = this.logHand;
        this.logHand = null;
        this.game0 = this.table.game.snapshot();
        this.save();
        if (hand !== null) this.queue(() => hooks.store.del(logKey(this.id, hand)));
        hooks.onHandEnd(this, summary);
        this.talk?.handEnd(summary);
      },
      onOver: (standings: Standing[]) => {
        this.overAt = hooks.now();
        this.save();
        hooks.onOver(this, standings);
        this.talk?.over(standings);
      },
    };
  }

  // ---- Saving ----

  private queue(fn: () => Promise<unknown>): void {
    this.writes = this.writes.then(fn).then(() => undefined, err => this.hooks.log('error', 'room save failed', { room: this.id, error: String(err) }));
  }

  // Resolves once everything queued so far has reached the store.
  flushed(): Promise<void> { return this.writes; }

  save(): void {
    if (this.closed) return;
    const rec: RoomRecord = { id: this.id, gameId: this.gameId, kind: this.kind, users: this.users, table: this.table.serialize(this.game0),
      logHand: this.logHand, started: this.started, createdAt: this.createdAt, overAt: this.overAt,
      leaveMs: this.leaveMs, botSkill: this.botSkill, subs: this.subs };
    const json = JSON.stringify(rec);
    this.queue(() => this.hooks.store.set(roomKey(this.id), json));
  }

  // ---- Players ----

  seatOf(userId: string): number { return this.users.indexOf(userId); }

  get connected(): number { return this.conns.filter(Boolean).length; }

  start(): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    if (this.started || this.closed) return;
    this.started = true;
    // Anyone not here yet is played for until they arrive.
    for (let p = 0; p < 4; p++) if (this.users[p] !== null && !this.conns[p]) this.table.markAway(p);
    this.table.start();
  }

  attach(seat: number, conn: Conn, name?: string): void {
    const old = this.conns[seat];
    this.conns[seat] = null;
    old?.close(4001, 'Signed in from another window');
    this.lastActive = this.hooks.now();
    this.clearLeave(seat);
    if (this.subs[seat] !== null) {
      // Their bot steps aside.
      this.table.setSeat(seat, { name: name ?? this.subs[seat]!, kind: 'human' });
      this.subs[seat] = null;
    }
    if (name && this.table.seats[seat].name !== name) this.table.seats[seat].name = name;
    // Everyone else hears that the seat is back; the newcomer starts from a snapshot that already says so.
    this.table.setConnected(seat, true);
    this.conns[seat] = conn;
    conn.send(this.table.snapshot(seat));
    this.save();
    const allHere = this.users.every((u, p) => u === null || this.conns[p]);
    if (!this.started && allHere) this.start();
    else if (this.table.paused && allHere) this.resume();        // rebuilt after a restart: no need to wait once everyone is back
  }

  detach(seat: number, conn: Conn): void {
    if (this.conns[seat] !== conn) return;
    this.conns[seat] = null;
    if (this.closed) return;
    this.table.setConnected(seat, false);
    this.save();
    this.armLeave(seat);
  }

  private clearLeave(seat: number): void {
    const t = this.leaveTimers[seat];
    if (t) clearTimeout(t);
    this.leaveTimers[seat] = null;
  }

  // Rooms with friends: a player gone for a minute is covered by a bot, and takes the seat back on return.
  private armLeave(seat: number): void {
    this.clearLeave(seat);
    if (!this.leaveMs || this.closed || this.overAt !== null || this.users[seat] === null || this.subs[seat] !== null) return;
    this.leaveTimers[seat] = setTimeout(() => {
      this.leaveTimers[seat] = null;
      if (this.closed || this.conns[seat] || this.table.over || this.table.seats[seat].kind !== 'human') return;
      const name = this.table.seats[seat].name;
      this.subs[seat] = name;
      this.table.setSeat(seat, { name: `${name} (away)`, kind: 'bot', skill: this.botSkill });
      this.save();
    }, this.leaveMs);
  }

  // Rooms with friends: someone arriving mid-game takes over a bot's seat, hand and all.
  takeSeat(seat: number, user: User): boolean {
    if (this.closed || this.table.over || this.users[seat] !== null) return false;
    this.users[seat] = user.id;
    this.subs[seat] = null;
    this.table.setSeat(seat, { name: user.name, kind: 'human' });
    this.table.setConnected(seat, false);                     // until their connection is attached
    this.save();
    return true;
  }

  // The reverse: a player leaves for good (or the host removes them) and a bot plays on. Returns their connection, if any.
  releaseSeat(seat: number): Conn | null {
    if (this.closed || this.users[seat] === null) return null;
    this.clearLeave(seat);
    const conn = this.conns[seat];
    this.conns[seat] = null;
    this.users[seat] = null;
    this.subs[seat] = null;
    if (!this.table.over) this.table.setSeat(seat, { name: BOT_NAMES[seat], kind: 'bot', skill: this.botSkill });
    this.save();
    return conn;
  }

  rename(seat: number, name: string): void {
    if (this.closed || this.users[seat] === null) return;
    if (this.subs[seat] !== null) { this.subs[seat] = name; this.table.seats[seat].name = `${name} (away)`; }
    else this.table.seats[seat].name = name;
    this.table.setConnected(seat, !!this.conns[seat]);        // tells every seat the new name
    this.save();
  }

  // Returns an error message for the player, or null.
  act(seat: number, action: Action): string | null {
    this.lastActive = this.hooks.now();
    try { return this.table.act(seat, action); } catch (err) {
      this.hooks.log('error', 'action failed', { room: this.id, seat, error: String(err) });
      return 'That move could not be played';
    }
  }

  next(seat: number): void { this.lastActive = this.hooks.now(); this.table.next(seat); }

  // A quick phrase from one seat to the whole table. Nothing is kept. House players at the table may answer.
  say(seat: number, q: ChatPhrase, at: number): void {
    if (this.closed) return;
    const name = this.table.seats[seat]?.name ?? '';
    for (let p = 0; p < 4; p++) this.conns[p]?.send({ t: 'chat', name, seat, you: p === seat, at, q });
    this.talk?.heard(seat, q);
  }

  resync(seat: number): void { this.conns[seat]?.send(this.table.snapshot(seat)); }

  // After a rebuild: restart the clocks.
  resume(): void {
    if (!this.started || this.closed) return;
    this.table.resume();
    for (let p = 0; p < 4; p++) if (!this.conns[p] && !this.leaveTimers[p]) this.armLeave(p);
  }

  setHold(hold: boolean): void { this.table.setHold(hold); this.save(); }

  private stopTimers(): void {
    this.talk?.stop();
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    for (let p = 0; p < 4; p++) this.clearLeave(p);
  }

  // ---- Leaving memory ----

  // Stop the clocks, save, and hang up, leaving the saved table for another process to pick up.
  async suspend(reason = 'The server is restarting'): Promise<void> {
    if (this.closed) return;
    this.stopTimers();
    this.table.pause();
    this.save();
    this.closed = true;
    await this.writes;
    this.hangUp(1012, reason);
  }

  // The table is finished or abandoned: remove it for good.
  // `hangUp: false` when the players stay connected to the room's lobby.
  async destroy(reason = 'This table has closed', hangUp = true): Promise<void> {
    this.stopTimers();
    this.closed = true;
    this.table.stop();
    const hand = this.logHand;
    this.queue(async () => {
      await this.hooks.store.del(roomKey(this.id), ...(hand !== null ? [logKey(this.id, hand)] : []));
      await this.hooks.store.srem('rooms', this.id);
    });
    await this.writes;
    if (hangUp) this.hangUp(4000, reason); else this.conns = [null, null, null, null];
  }

  // Another process now runs this table: let go without touching what is saved.
  abandon(): void {
    this.stopTimers();
    this.closed = true;
    this.table.stop();
    this.hangUp(1012, 'The table moved');
  }

  private hangUp(code: number, reason: string): void {
    for (let p = 0; p < 4; p++) { const c = this.conns[p]; this.conns[p] = null; c?.close(code, reason); }
  }
}

const BOT_NAMES = ['East Bot', 'South Bot', 'West Bot', 'North Bot'];
