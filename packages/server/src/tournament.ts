// The tournament coordinator: seats players, starts a table per four, collects
// each table's result, keeps the standings and moves the event from round to
// round to the final. Tables report one small summary per finished hand.
//
// Scoring: placement points per table round (1st 4, 2nd 2, 3rd 1, 4th 0).
// Ties in the standings: total raw points, then fewest points lost, then the
// largest single hand in faan, then the earliest registration.
import { randomInt } from 'node:crypto';
import type { HandSummary, ServerMsg, Standing, TournamentRow, TournamentView } from '@daily-mahjong/engine';
import type { Conn } from './room.ts';
import type { Store } from './store.ts';
import type { User } from './backend.ts';
import { eventFlags, newWatch, seatingFlags, watchAddress, watchHand, watchResponse } from './integrity.ts';
import type { EventWatch, Flag, PastSeating } from './integrity.ts';

export interface TournamentFormat {
  rounds: number;              // qualifying rounds
  handsPerRound: number;
  roundCapMs: number;          // a round ends after this long, finishing the hand in play; 0 = no cap
  finalHands: number;
  carryOverPct: number;        // share of qualifying points taken into the final, 0-100
  breakMs: number;             // between rounds
  smallFieldHands: number;     // fewer than 8 players: one round of this many hands, no final
  minFaan: number;
}

export const DEFAULT_FORMAT: TournamentFormat = {
  rounds: 3, handsPerRound: 8, roundCapMs: 25 * 60000, finalHands: 8, carryOverPct: 50, breakMs: 2 * 60000, smallFieldHands: 16, minFaan: 3,
};

export const MAX_TABLES = 64;
export const PLACE_POINTS = [4, 2, 1, 0];

export interface TournamentSpec {
  id: string;                  // the database id
  name: string;
  minPlayers: number;
  maxPlayers: number;
  format: Partial<TournamentFormat>;
}

export interface Entrant { userId: string; entryId: string | null; name: string; registeredAt: number }

export interface PlayerRow {
  id: string;                  // user id, or "bot:n" for a house bot
  entryId: string | null;
  name: string;
  bot: boolean;
  registeredAt: number;
  points: number;              // qualifying placement points
  raw: number;                 // total raw points, every round
  lost: number;                // points paid out, as a positive number
  bestFaan: number;            // largest single winning hand
  finalPoints: number | null;  // placement points at the final table
  finalRaw: number | null;
  place: number | null;        // final place, once known
  prize?: number;              // prize owed in cents, once the event is settled
}

export interface TableSlot {
  code: string;                // the room id
  no: number;
  players: string[];           // player ids by seat
  done: boolean;
  live: number[];              // raw scores at this table so far this round
}

export interface TournamentRecord {
  spec: TournamentSpec;
  code: string;
  format: TournamentFormat;
  state: TournamentView['state'];
  round: number;
  small: boolean;
  players: PlayerRow[];
  tables: TableSlot[];
  finalists: string[];
  roundEndsAt: number | null;
  breakEndsAt: number | null;
  doneAt: number | null;
  watch?: EventWatch;
}

export interface TournamentResult { entryId: string; userId: string; place: number; points: number }

export interface TournamentHost {
  store: Store;
  now(): number;
  log(level: 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>): void;
  // Start a table for these seats (null = house bot) and attach whoever is connected.
  openTable(t: Tournament, slot: TableSlot, seats: (User | null)[], hands: number): Promise<void>;
  // Put a finished table away, keeping its players connected.
  closeTable(code: string): Promise<void>;
  // Round cap reached: the hand in play at this table is its last.
  capTable(code: string): void;
  // The table's result if it finished while nobody was listening (after a restart); undefined if it is still playing; null if it is gone.
  tableResult(code: string): Promise<Standing[] | null | undefined>;
  setStatus(id: string, status: 'running' | 'final_table' | 'completed' | 'cancelled'): Promise<void>;
  saveResults(id: string, results: TournamentResult[]): Promise<void>;
  // Works out the prizes and records them in the ledger. Returns cents by user id; empty for an event with no money.
  settle(id: string, finishers: { userId: string; place: number; tieOrder: number }[]): Promise<Map<string, number>>;
  // Earlier first rounds, for the seating check, and where review flags are kept.
  seatingHistory(): Promise<PastSeating[]>;
  saveFlags(flags: Flag[]): Promise<void>;
}

// ---- The arithmetic, kept apart so it can be tested on its own ----

// Places 1-4 from a table's raw scores. A tie goes to the seat nearer the first dealer (East, South, West, North).
export function tablePlaces(scores: number[]): number[] {
  const order = [0, 1, 2, 3].sort((a, b) => scores[b] - scores[a] || a - b);
  const places = [0, 0, 0, 0];
  order.forEach((seat, i) => { places[seat] = i + 1; });
  return places;
}

// Standings order: points, then raw points, then fewest points lost, then biggest hand, then earliest registration.
export function compareRows(a: PlayerRow, b: PlayerRow): number {
  return b.points - a.points || b.raw - a.raw || a.lost - b.lost || b.bestFaan - a.bestFaan || a.registeredAt - b.registeredAt || (a.id < b.id ? -1 : 1);
}

// The final table: carried-over qualifying points plus the final's own placement points, then the same tie-breaks.
export function finalScore(row: PlayerRow, carryOverPct: number): number {
  return row.points * carryOverPct / 100 + (row.finalPoints ?? 0);
}

// Tables of four in the given order. Within a table the seats turn by one each round, so winds rotate.
export function seatTables(order: string[], round: number): string[][] {
  const tables: string[][] = [];
  for (let i = 0; i < order.length; i += 4) {
    const four = order.slice(i, i + 4);
    const seats: string[] = [];
    four.forEach((id, j) => { seats[(j + round - 1) % 4] = id; });
    tables.push(seats);
  }
  return tables;
}

export function shuffled<T>(items: T[], rand: (n: number) => number = randomInt): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export const tournamentCode = (id: string) => 'EV' + id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();
const key = (code: string) => `tour:${code}`;

export class Tournament {
  readonly spec: TournamentSpec;
  readonly code: string;
  readonly format: TournamentFormat;
  state: TournamentView['state'] = 'round';
  round = 0;
  small = false;
  players: PlayerRow[] = [];
  tables: TableSlot[] = [];
  finalists: string[] = [];
  roundEndsAt: number | null = null;
  breakEndsAt: number | null = null;
  doneAt: number | null = null;
  watch: EventWatch = newWatch();   // what the integrity checks have seen so far
  closed = false;
  members = new Map<Conn, User>();
  private host: TournamentHost;
  private byId = new Map<string, PlayerRow>();
  private writes: Promise<void> = Promise.resolve();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private pendingBroadcast: ReturnType<typeof setTimeout> | null = null;
  private lastBroadcast = 0;
  private advancing = false;
  broadcastEveryMs = 5000;

  private constructor(rec: Pick<TournamentRecord, 'spec' | 'code' | 'format'>, host: TournamentHost) {
    this.spec = rec.spec;
    this.code = rec.code;
    this.format = rec.format;
    this.host = host;
  }

  // ---- Starting and rebuilding ----

  static async start(spec: TournamentSpec, entrants: Entrant[], host: TournamentHost): Promise<Tournament> {
    const t = new Tournament({ spec, code: tournamentCode(spec.id), format: { ...DEFAULT_FORMAT, ...spec.format } }, host);
    const field = entrants.slice().sort((a, b) => a.registeredAt - b.registeredAt).slice(0, Math.min(spec.maxPlayers, MAX_TABLES * 4));
    if (field.length < Math.max(4, spec.minPlayers)) {
      // Too small a field: the event is called off and every paid entry is refunded (the payout flow handles the money).
      t.state = 'cancelled';
      t.doneAt = host.now();
      t.save();
      t.queue(() => host.store.sadd('tours', t.code));
      await host.setStatus(spec.id, 'cancelled').catch(err => host.log('error', 'tournament status not saved', { tournament: spec.id, error: String(err) }));
      host.log('info', 'tournament cancelled', { tournament: spec.id, players: field.length, needed: spec.minPlayers });
      return t;
    }
    t.players = field.map(e => ({ id: e.userId, entryId: e.entryId, name: e.name, bot: false, registeredAt: e.registeredAt,
      points: 0, raw: 0, lost: 0, bestFaan: 0, finalPoints: null, finalRaw: null, place: null }));
    // House bots make the field up to a multiple of four. They score but never place.
    for (let n = 1; t.players.length % 4; n++) {
      t.players.push({ id: `bot:${n}`, entryId: null, name: `House Bot ${n}`, bot: true, registeredAt: Number.MAX_SAFE_INTEGER,
        points: 0, raw: 0, lost: 0, bestFaan: 0, finalPoints: null, finalRaw: null, place: null });
    }
    t.index();
    t.small = field.length < 8;
    t.queue(() => host.store.sadd('tours', t.code));
    await host.setStatus(spec.id, 'running').catch(err => host.log('error', 'tournament status not saved', { tournament: spec.id, error: String(err) }));
    host.log('info', 'tournament started', { tournament: spec.id, code: t.code, players: field.length, tables: t.players.length / 4 });
    await t.beginRound(1);
    return t;
  }

  static async load(code: string, host: TournamentHost): Promise<Tournament | null> {
    const raw = await host.store.get(key(code));
    if (!raw) return null;
    const rec = JSON.parse(raw) as TournamentRecord;
    const t = new Tournament(rec, host);
    Object.assign(t, { state: rec.state, round: rec.round, small: rec.small, players: rec.players, tables: rec.tables, finalists: rec.finalists,
      roundEndsAt: rec.roundEndsAt, breakEndsAt: rec.breakEndsAt, doneAt: rec.doneAt, watch: rec.watch ?? newWatch() });
    t.index();
    return t;
  }

  // After a rebuild: restart the clocks and pick up any table that finished while nobody was listening.
  async resume(): Promise<void> {
    const now = this.host.now();
    if (this.state === 'break' && this.breakEndsAt !== null) this.after(this.breakEndsAt - now, () => void this.beginRound(this.round + 1));
    if ((this.state === 'round' || this.state === 'final') && this.roundEndsAt !== null) this.after(this.roundEndsAt - now, () => this.capRound());
    if (this.state !== 'round' && this.state !== 'final') return;
    for (const slot of this.tables.filter(s => !s.done)) {
      const result = await this.host.tableResult(slot.code);
      if (result === undefined) continue;
      if (result === null) this.host.log('error', 'tournament table lost; scored as it stood', { tournament: this.spec.id, table: slot.code });
      await this.tableOver(slot.code, result ?? slot.live.map((points, seat) => ({ seat, name: '', points, place: 0 })));
    }
    // Stopped between the last table finishing and the round being closed.
    if (this.tables.length && this.tables.every(s => s.done) && (this.state === 'round' || this.state === 'final')) await this.endRound();
  }

  private index(): void {
    this.byId = new Map(this.players.map(p => [p.id, p]));
  }

  // ---- Saving ----

  private queue(fn: () => Promise<unknown>): void {
    this.writes = this.writes.then(fn).then(() => undefined, err => this.host.log('error', 'tournament save failed', { tournament: this.spec.id, error: String(err) }));
  }

  flushed(): Promise<void> { return this.writes; }

  save(): void {
    if (this.closed) return;
    const rec: TournamentRecord = { spec: this.spec, code: this.code, format: this.format, state: this.state, round: this.round, small: this.small,
      players: this.players, tables: this.tables, finalists: this.finalists, roundEndsAt: this.roundEndsAt, breakEndsAt: this.breakEndsAt, doneAt: this.doneAt, watch: this.watch };
    const json = JSON.stringify(rec);
    this.queue(() => this.host.store.set(key(this.code), json));
  }

  private after(ms: number, fn: () => void): void {
    const timer = setTimeout(() => { this.timers.delete(timer); if (!this.closed) fn(); }, Math.max(0, ms));
    this.timers.add(timer);
  }

  private clearTimers(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  // ---- Rounds ----

  get isFinal(): boolean { return this.state === 'final'; }

  // Humans in standings order, then house bots: so bots gather at the last table.
  ranked(): PlayerRow[] {
    return this.players.slice().sort((a, b) => Number(a.bot) - Number(b.bot) || compareRows(a, b));
  }

  private async beginRound(round: number): Promise<void> {
    if (this.closed || this.advancing) return;
    this.advancing = true;
    try {
      this.clearTimers();
      const final = !this.small && round > this.format.rounds;
      let order: string[];
      if (final) order = this.finalists.slice();
      else if (round === 1) order = [...shuffled(this.players.filter(p => !p.bot)), ...this.players.filter(p => p.bot)].map(p => p.id);
      else order = this.ranked().map(p => p.id);                 // top four together, next four together…
      const hands = final ? this.format.finalHands : this.small ? this.format.smallFieldHands : this.format.handsPerRound;
      this.round = round;
      this.state = final ? 'final' : 'round';
      this.breakEndsAt = null;
      this.roundEndsAt = this.format.roundCapMs ? this.host.now() + this.format.roundCapMs : null;
      this.tables = seatTables(order, round).map((players, i) => ({ code: `${this.code}-R${round}-T${i + 1}`, no: i + 1, players, done: false, live: [0, 0, 0, 0] }));
      this.save();
      if (final) await this.host.setStatus(this.spec.id, 'final_table').catch(err => this.host.log('error', 'tournament status not saved', { tournament: this.spec.id, error: String(err) }));
      // Opening a table is a database call and a few store calls. Eight at a time, so a full field of 64 tables
      // is seated in about a second rather than one table after another.
      const waiting = this.tables.slice();
      await Promise.all(Array.from({ length: Math.min(8, waiting.length) }, async () => {
        for (let slot = waiting.shift(); slot; slot = waiting.shift()) {
          const seats = slot.players.map(id => { const p = this.byId.get(id)!; return p.bot ? null : { id: p.id, name: p.name, guest: false }; });
          await this.host.openTable(this, slot, seats, hands);
        }
      }));
      if (this.roundEndsAt !== null) this.after(this.format.roundCapMs, () => this.capRound());
      this.host.log('info', 'tournament round started', { tournament: this.spec.id, round, final, tables: this.tables.length });
      this.broadcast(true);
    } finally { this.advancing = false; }
  }

  private capRound(): void {
    for (const slot of this.tables) if (!slot.done) this.host.capTable(slot.code);
  }

  slotOf(code: string): TableSlot | undefined { return this.tables.find(s => s.code === code); }

  // Where a player sits this round.
  placeOf(userId: string): { slot: TableSlot; seat: number } | null {
    if (this.state !== 'round' && this.state !== 'final') return null;
    for (const slot of this.tables) {
      const seat = slot.players.indexOf(userId);
      if (seat >= 0) return slot.done ? null : { slot, seat };
    }
    return null;
  }

  // One finished hand at one table: enough to keep the standings moving.
  handEnded(code: string, summary: HandSummary): void {
    const slot = this.slotOf(code);
    if (!slot || slot.done) return;
    slot.live = summary.scores.slice();
    watchHand(this.watch, slot.players, summary);
    summary.deltas.forEach((d, seat) => {
      const p = this.byId.get(slot.players[seat]);
      if (!p) return;
      p.raw += d;
      if (d < 0) p.lost -= d;
      if (summary.result.type === 'win' && summary.result.winner === seat) p.bestFaan = Math.max(p.bestFaan, summary.result.faan ?? 0);
    });
    this.save();
    this.broadcast();
  }

  // A person's decision time at a table, and the address a player connected from: kept for the integrity checks.
  responded(code: string, seat: number, ms: number): void {
    const id = this.slotOf(code)?.players[seat];
    if (id) watchResponse(this.watch, id, ms);
  }

  seen(userId: string, fingerprint: string): void {
    if (this.byId.has(userId) && this.state !== 'done') watchAddress(this.watch, userId, fingerprint);
  }

  // A table has played its hands (or hit the cap).
  async tableOver(code: string, standings: Standing[]): Promise<void> {
    const slot = this.slotOf(code);
    if (!slot || slot.done) return;
    slot.done = true;
    const scores = [0, 1, 2, 3].map(seat => standings.find(s => s.seat === seat)?.points ?? 0);
    slot.live = scores;
    tablePlaces(scores).forEach((place, seat) => {
      const p = this.byId.get(slot.players[seat]);
      if (!p) return;
      if (this.isFinal) { p.finalPoints = PLACE_POINTS[place - 1]; p.finalRaw = scores[seat]; }
      else p.points += PLACE_POINTS[place - 1];
    });
    this.save();
    this.broadcast(true);
    if (this.tables.every(s => s.done)) await this.endRound();
  }

  private async endRound(): Promise<void> {
    this.clearTimers();
    this.roundEndsAt = null;
    for (const slot of this.tables) await this.host.closeTable(slot.code);
    if (this.small || this.isFinal) { await this.finish(); return; }
    if (this.round >= this.format.rounds) this.finalists = this.ranked().filter(p => !p.bot).slice(0, 4).map(p => p.id);
    this.state = 'break';
    this.breakEndsAt = this.host.now() + this.format.breakMs;
    this.save();
    this.after(this.format.breakMs, () => void this.beginRound(this.round + 1));
    this.host.log('info', 'tournament round finished', { tournament: this.spec.id, round: this.round });
    this.broadcast(true);
  }

  // Final places: 1-4 from the final table, the rest from the qualifying standings. Bots never place.
  finalOrder(): PlayerRow[] {
    const humans = this.players.filter(p => !p.bot);
    const finalists = humans.filter(p => p.finalPoints !== null)
      .sort((a, b) => finalScore(b, this.format.carryOverPct) - finalScore(a, this.format.carryOverPct) || (b.finalRaw ?? 0) - (a.finalRaw ?? 0) || compareRows(a, b));
    const rest = humans.filter(p => p.finalPoints === null).sort(compareRows);
    return [...finalists, ...rest];
  }

  private async finish(): Promise<void> {
    const order = this.finalOrder();
    order.forEach((p, i) => { p.place = i + 1; });
    this.state = 'done';
    this.doneAt = this.host.now();
    this.tables = [];
    this.save();
    this.broadcast(true);
    const results = order.filter(p => p.entryId).map(p => ({ entryId: p.entryId!, userId: p.id, place: p.place!, points: this.pointsOf(p) }));
    try {
      await this.host.saveResults(this.spec.id, results);
      await this.host.setStatus(this.spec.id, 'completed');
    } catch (err) { this.host.log('error', 'tournament results not saved', { tournament: this.spec.id, results, error: String(err) }); }
    // Prizes come after the results are safe: a problem with the money never loses the placings.
    try {
      const prizes = await this.host.settle(this.spec.id, order.filter(p => p.entryId).map((p, i) => ({ userId: p.id, place: p.place!, tieOrder: i })));
      if (prizes.size) {
        for (const p of order) { const cents = prizes.get(p.id); if (cents) p.prize = cents; }
        this.save();
        this.broadcast(true);
      }
    } catch (err) { this.host.log('error', 'tournament not settled: settle it from the admin console', { tournament: this.spec.id, error: String(err) }); }
    // Patterns worth a person's look. Never a ban, and never in the way of the result.
    try {
      const flags = eventFlags(this.spec.id, this.watch);
      const history = await this.host.seatingHistory().catch(() => []);
      flags.push(...seatingFlags(this.spec.id, order.map(p => p.id), history));
      if (flags.length) await this.host.saveFlags(flags);
      this.host.log('info', 'integrity checks done', { tournament: this.spec.id, flags: flags.map(f => f.kind) });
    } catch (err) { this.host.log('error', 'integrity flags not saved', { tournament: this.spec.id, error: String(err) }); }
    this.host.log('info', 'tournament finished', { tournament: this.spec.id, winner: order[0]?.name });
  }

  // The points shown and stored for a player: qualifying points, or for finalists the carried share plus the final's.
  pointsOf(p: PlayerRow): number {
    return p.finalPoints === null ? p.points : Math.round(finalScore(p, this.format.carryOverPct));
  }

  // ---- What players see ----

  standings(): (TournamentRow & { id: string; bot: boolean })[] {
    const done = this.state === 'done';
    const order = done ? this.finalOrder() : this.ranked().filter(p => !p.bot);
    return order.map((p, i) => ({ id: p.id, bot: p.bot, place: i + 1, name: p.name, points: done ? this.pointsOf(p) : p.points, raw: p.raw, you: false, ...(p.prize ? { prize: p.prize } : {}) }));
  }

  view(user: User, rows = this.standings()): TournamentView {
    const at = this.placeOf(user.id);
    const mine = rows.find(r => r.id === user.id);
    const strip = (r: TournamentRow & { id: string; bot: boolean }): TournamentRow => ({ place: r.place, name: r.name, points: r.points, raw: r.raw, you: r.id === user.id, ...(r.prize ? { prize: r.prize } : {}) });
    return {
      code: this.code, name: this.spec.name, state: this.state, round: this.round, rounds: this.small ? 1 : this.format.rounds,
      players: this.players.filter(p => !p.bot).length, table: at?.slot.no ?? null, seat: at?.seat ?? null,
      nextInMs: this.state === 'break' && this.breakEndsAt !== null ? Math.max(0, this.breakEndsAt - this.host.now()) : null,
      top: rows.slice(0, 20).map(strip), you: mine ? strip(mine) : null,
    };
  }

  // Standings go out at most every few seconds; round changes go out at once.
  broadcast(now = false): void {
    if (this.closed) return;
    const wait = this.broadcastEveryMs - (this.host.now() - this.lastBroadcast);
    if (!now && wait > 0) {
      this.pendingBroadcast ??= setTimeout(() => { this.pendingBroadcast = null; this.broadcast(true); }, wait);
      return;
    }
    if (this.pendingBroadcast) { clearTimeout(this.pendingBroadcast); this.pendingBroadcast = null; }
    this.lastBroadcast = this.host.now();
    const rows = this.standings();
    for (const [conn, user] of this.members) conn.send({ t: 'tournament', tour: this.view(user, rows) } as ServerMsg);
  }

  join(conn: Conn, user: User): void {
    this.members.set(conn, user);
    conn.send({ t: 'tournament', tour: this.view(user) } as ServerMsg);
  }

  leave(conn: Conn): void { this.members.delete(conn); }

  // ---- Leaving memory ----

  private stop(): void {
    this.clearTimers();
    if (this.pendingBroadcast) clearTimeout(this.pendingBroadcast);
    this.pendingBroadcast = null;
  }

  async suspend(): Promise<void> {
    this.stop();
    this.save();
    this.closed = true;
    await this.writes;
    for (const conn of [...this.members.keys()]) conn.close(1012, 'The server is restarting');
    this.members.clear();
  }

  async destroy(): Promise<void> {
    this.stop();
    this.closed = true;
    this.queue(async () => { await this.host.store.del(key(this.code)); await this.host.store.srem('tours', this.code); });
    await this.writes;
    for (const conn of [...this.members.keys()]) conn.close(4000, 'This tournament has finished');
    this.members.clear();
  }

  abandon(): void {
    this.stop();
    this.closed = true;
    for (const conn of [...this.members.keys()]) conn.close(1012, 'The tournament moved');
    this.members.clear();
  }
}
