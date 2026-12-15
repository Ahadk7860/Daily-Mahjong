// The tournament coordinator: seats players, starts a table per four, collects
// each table's result, keeps the standings and moves the event from round to
// round to the final. Tables report one small summary per finished hand.
//
// Scoring: placement points per table round (1st 4, 2nd 2, 3rd 1, 4th 0).
// Ties in the standings: total raw points, then fewest points lost, then the
// largest single hand in faan, then the earliest registration.
import { randomInt } from 'node:crypto';
import type { HandSummary, ServerMsg, Standing, TournamentRow, TournamentView } from '@daily-mahjong/engine';
import { turnMsForRating } from '@daily-mahjong/engine';
import type { Conn } from './room.ts';
import type { Store } from './store.ts';
import type { PlayerRating, RatingChange, RatingVariant, User } from './backend.ts';
import { rateMatch, ratingLabel } from './rating.ts';
import { houseCount, houseMatchResults, houseRating, houseRatingLabel, houseRoster, playHouseMatch, strengthOfRating, tableLevel } from './house.ts';
import type { HouseMatch, HouseResult } from './house.ts';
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
  variant?: 'american';        // the game every table of the event plays; absent = Hong Kong
  // Arena (the Nightly 7): no rounds. Players are seated at a new short match as soon as they finish one.
  kind: 'rounds' | 'arena';
  arenaMs: number;             // how long the event is billed to run
  joinMs: number;              // players may join, and new matches start, until this long after the start
  matchHands: number;
  botFillMs: number;           // waiting this long with fewer than four ready: house bots take the empty seats
  houseFillMs: number;         // the same wait when named house players are free to sit down
  restMs: number;              // a pause between a player's matches, to read the result
  minMatches: number;          // fewer finished matches than this: ranked after everyone who has them
  tickMs: number;              // how often the arena looks for players to seat
  entrantPollMs: number;       // how often it looks for players who entered after the start
}

export const DEFAULT_FORMAT: TournamentFormat = {
  rounds: 3, handsPerRound: 8, roundCapMs: 25 * 60000, finalHands: 8, carryOverPct: 50, breakMs: 2 * 60000, smallFieldHands: 16, minFaan: 3,
  kind: 'rounds', arenaMs: 60 * 60000, joinMs: 40 * 60000, matchHands: 4, botFillMs: 30000, houseFillMs: 4000, restMs: 12000, minMatches: 3, tickMs: 2000, entrantPollMs: 15000,
};

// The most tables one event seats. One process was measured at 500 tables (2,000 players) with room to spare.
export const MAX_TABLES = 500;
export const PLACE_POINTS = [4, 2, 1, 0];

export interface TournamentSpec {
  id: string;                  // the database id
  name: string;
  minPlayers: number;
  maxPlayers: number;
  format: Partial<TournamentFormat>;
  // Official events: house players enter over time (see house.ts). Absent = none.
  house?: { seed: number; startAt: number } | null;
}

// level: the bot strength that suits this player (0 Beginner, 1 Medium, 2 Master); absent = unknown, treated as new.
export interface Entrant { userId: string; entryId: string | null; name: string; registeredAt: number; level?: number }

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
  matches?: number;            // arena: matches finished
  streak?: number;             // arena: first places in a row
  freeAt?: number;             // arena: when the player may be seated again
  last?: string[];             // arena: who they played last
  house?: boolean;             // a house player: a named bot that is part of the field (never places, never paid)
  level?: number;              // bot strength: a house player's own, or the one that suits a real player
  rating?: number;             // real players: rating and rd for this game type, read when they join the arena
  rd?: number;
  ratedAt?: number | null;
  showRating?: boolean;        // false: the player hides their rating from others
  ratingChange?: number;       // the change from their last rated match here
}

// A match between house players only, already played; its result is released at `doneAt`.
// wins and the rest are missing on records saved before house profiles (their matches are then not recorded).
export interface HouseMatchRecord extends Partial<Omit<HouseMatch, 'scores' | 'lost' | 'bestFaan'>> { players: string[]; scores: number[]; lost: number[]; bestFaan: number[]; doneAt: number; key?: string }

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
  startedAt?: number | null;
  matchNo?: number;
  houseMatches?: HouseMatchRecord[];
}

export interface TournamentResult { entryId: string; userId: string; place: number; points: number }

export interface TournamentHost {
  store: Store;
  now(): number;
  log(level: 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>): void;
  // Start a table for these seats (null = bot) and attach whoever is connected. bots: the bots' strength, and a name per seat for named house players.
  // ratings: the label to show beside each seat's name (null = none; a filler bot gets its house name's).
  openTable(t: Tournament, slot: TableSlot, seats: (User | null)[], hands: number, bots?: { skill: number; names: (string | null)[]; ratings?: (string | null)[]; turnMs?: (number | null)[] }): Promise<void>;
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
  // Arena: everyone entered right now, so players who join after the start get a seat.
  entrants?(id: string): Promise<Entrant[]>;
  // Earlier first rounds, for the seating check, and where review flags are kept.
  seatingHistory(): Promise<PastSeating[]>;
  saveFlags(flags: Flag[]): Promise<void>;
  // Ratings (arena matches are rated). Absent: nothing is rated.
  ratings?(userIds: string[], variant: RatingVariant): Promise<PlayerRating[]>;
  saveRatings?(matchKey: string, variant: RatingVariant, rows: RatingChange[]): Promise<void>;
  saveHouseResults?(rows: HouseResult[]): Promise<void>;   // house players' matches, for their profiles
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

// Arena points for one match: placement points, doubled for a first place that extends a streak of two or more.
export function arenaPoints(place: number, streakBefore: number): number {
  return PLACE_POINTS[place - 1] * (place === 1 && streakBefore >= 2 ? 2 : 1);
}

// Who sits together next: the longest-waiting player, then up to three more from the front of the queue,
// passing over (when there is a choice) anyone the first player met in their last match.
export function pickTable(queue: string[], lastOf: (id: string) => string[]): string[] {
  const [first, ...rest] = queue;
  if (!first) return [];
  const met = new Set(lastOf(first));
  const window = rest.slice(0, 7);
  const fresh = window.filter(id => !met.has(id));
  const others = [...fresh, ...window.filter(id => met.has(id))].slice(0, 3);
  return [first, ...others];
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
  startedAt: number | null = null;
  matchNo = 0;
  houseMatches: HouseMatchRecord[] = [];
  private waiting = new Map<string, number>();   // arena: free players who are connected, and since when
  private lastEntrantPoll = 0;
  private ticking = false;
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
    if (t.format.kind === 'arena') return t.startArena(entrants);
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
      roundEndsAt: rec.roundEndsAt, breakEndsAt: rec.breakEndsAt, doneAt: rec.doneAt, watch: rec.watch ?? newWatch(),
      startedAt: rec.startedAt ?? null, matchNo: rec.matchNo ?? 0, houseMatches: rec.houseMatches ?? [] });
    t.index();
    return t;
  }

  // After a rebuild: restart the clocks and pick up any table that finished while nobody was listening.
  async resume(): Promise<void> {
    const now = this.host.now();
    if (this.state === 'arena') {
      for (const slot of this.tables.filter(s => !s.done)) {
        const result = await this.host.tableResult(slot.code);
        if (result === undefined) continue;
        if (result === null) this.host.log('error', 'tournament table lost; scored as it stood', { tournament: this.spec.id, table: slot.code });
        await this.tableOver(slot.code, result ?? slot.live.map((points, seat) => ({ seat, name: '', points, place: 0 })));
      }
      this.armArena();
      return;
    }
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
      players: this.players, tables: this.tables, finalists: this.finalists, roundEndsAt: this.roundEndsAt, breakEndsAt: this.breakEndsAt, doneAt: this.doneAt, watch: this.watch,
      startedAt: this.startedAt, matchNo: this.matchNo, houseMatches: this.houseMatches };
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

  // ---- Arena ----

  private newRow(e: Entrant): PlayerRow {
    return { id: e.userId, entryId: e.entryId, name: e.name, bot: false, registeredAt: e.registeredAt,
      points: 0, raw: 0, lost: 0, bestFaan: 0, finalPoints: null, finalRaw: null, place: null, matches: 0, streak: 0, freeAt: 0, last: [],
      ...(e.level !== undefined ? { level: e.level } : {}) };
  }

  // House players who have entered by now and are not in the field yet. Arena only.
  private addHouse(): number {
    const h = this.spec.house;
    if (!h || this.format.kind !== 'arena') return 0;
    let added = 0;
    for (const hp of houseRoster(h.seed, houseCount(h.seed, h.startAt, this.host.now()))) {
      if (this.byId.has(hp.id)) continue;
      const row: PlayerRow = { id: hp.id, entryId: null, name: hp.name, bot: true, house: true, level: hp.level, registeredAt: Number.MAX_SAFE_INTEGER,
        points: 0, raw: 0, lost: 0, bestFaan: 0, finalPoints: null, finalRaw: null, place: null, matches: 0, streak: 0, freeAt: 0, last: [] };
      this.players.push(row);
      this.byId.set(row.id, row);
      added++;
    }
    return added;
  }

  private async startArena(entrants: Entrant[]): Promise<Tournament> {
    const { host, spec } = this;
    this.state = 'arena';
    this.round = 1;
    this.startedAt = host.now();
    this.lastEntrantPoll = this.startedAt;
    this.players = entrants.slice().sort((a, b) => a.registeredAt - b.registeredAt).slice(0, spec.maxPlayers).map(e => this.newRow(e));
    this.index();
    this.addHouse();
    await this.loadRatings(this.players.filter(p => !p.bot));
    this.save();
    this.queue(() => host.store.sadd('tours', this.code));
    await host.setStatus(spec.id, 'running').catch(err => host.log('error', 'tournament status not saved', { tournament: spec.id, error: String(err) }));
    host.log('info', 'arena started', { tournament: spec.id, code: this.code, players: this.players.filter(p => !p.bot).length, house: this.players.filter(p => p.house).length });
    this.armArena();
    return this;
  }

  get joinClosesAt(): number { return (this.startedAt ?? 0) + this.format.joinMs; }

  private armArena(): void {
    this.after(this.format.tickMs, () => void this.arenaTick());
    // A match that somehow outlives the hour by a long way ends after the hand in play.
    const hardStop = (this.startedAt ?? this.host.now()) + this.format.arenaMs + 15 * 60000;
    this.after(hardStop - this.host.now(), () => this.capRound());
  }

  // Add anyone who entered since the last look. Called on a slow clock, and at once when a stranger connects.
  async admit(force = false): Promise<void> {
    const now = this.host.now();
    if (this.state !== 'arena' || !this.host.entrants || now >= this.joinClosesAt) return;
    if (now - this.lastEntrantPoll < (force ? Math.min(3000, this.format.entrantPollMs) : this.format.entrantPollMs)) return;
    this.lastEntrantPoll = now;
    try {
      const added: PlayerRow[] = [];
      for (const e of await this.host.entrants(this.spec.id)) {
        if (this.byId.has(e.userId) || this.players.filter(p => !p.bot).length >= this.spec.maxPlayers) continue;
        const row = this.newRow(e);
        this.players.push(row);
        this.byId.set(row.id, row);
        added.push(row);
      }
      if (added.length) { await this.loadRatings(added); this.save(); this.broadcast(true); }
    } catch (err) { this.host.log('error', 'arena entrants not read', { tournament: this.spec.id, error: String(err) }); }
  }

  private busyIds(): Set<string> {
    return new Set([...this.tables.filter(s => !s.done).flatMap(s => s.players), ...this.houseMatches.flatMap(m => m.players)]);
  }

  // House players who could sit down now.
  private idleHouse(now: number, busy: Set<string>): PlayerRow[] {
    return this.players.filter(p => p.house && !busy.has(p.id) && (p.freeAt ?? 0) <= now)
      .sort((a, b) => (a.freeAt ?? 0) - (b.freeAt ?? 0) || (a.id < b.id ? -1 : 1));
  }

  // Release the results of house-only matches whose time has come (all of them once `all` is set).
  private settleHouse(now: number, all = false): boolean {
    const due = this.houseMatches.filter(m => all || m.doneAt <= now);
    if (!due.length) return false;
    this.houseMatches = this.houseMatches.filter(m => !due.includes(m));
    for (const m of due) this.score(m.players, m.scores, now, m.lost, m.bestFaan);
    // Each house player's match goes on their profile, dated when its result is released.
    if (this.host.saveHouseResults) {
      const rows = due.flatMap(m => m.wins ? houseMatchResults(m.players.map(id => this.byId.get(id)?.name ?? ''), m as HouseMatch, this.format.matchHands, 'tournament',
        `${this.spec.id}:house:${m.key ?? m.players.join(',')}`, Math.min(now, m.doneAt)) : []);
      if (rows.length) void this.host.saveHouseResults(rows).catch(err => this.host.log('warn', 'house results not saved', { tournament: this.spec.id, error: String(err) }));
    }
    return true;
  }

  // Four idle house players at a time play a whole match now; the result shows after a normal match length (6 to 9 minutes).
  // Three stay free, so a real player who sits down next is joined by named house players at once.
  static readonly HOUSE_RESERVE = 3;
  private startHouseMatches(now: number, busy: Set<string>): number {
    let made = 0;
    for (let idle = this.idleHouse(now, busy).slice(Tournament.HOUSE_RESERVE); idle.length >= 4; idle = idle.slice(4)) {
      const four = shuffled(idle.slice(0, 4));
      const seed = randomInt(2 ** 31);
      const r = playHouseMatch(four.map(p => { const rt = houseRating(p.name); return rt === undefined ? p.level ?? 1 : strengthOfRating(rt); }), this.format.matchHands, this.format.minFaan, seed);
      this.houseMatches.push({ players: four.map(p => p.id), ...r, key: `${seed}`, doneAt: now + 6 * 60000 + randomInt(3 * 60000) });
      for (const p of four) busy.add(p.id);
      made++;
    }
    return made;
  }

  // One turn of the arena clock: let late entrants in, seat whoever is ready, and finish when the last table is done.
  private async arenaTick(): Promise<void> {
    if (this.closed || this.state !== 'arena' || this.ticking) return;
    this.ticking = true;
    try {
      const now = this.host.now();
      await this.admit();
      let changed = this.settleHouse(now);
      if (now >= this.joinClosesAt) {
        this.waiting.clear();
        if (this.tables.every(s => s.done)) { this.settleHouse(now, true); await this.finish(); return; }
        if (changed) { this.save(); this.broadcast(); }
      } else {
        if (this.addHouse()) changed = true;
        const busy = this.busyIds();
        const here = new Set([...this.members.values()].map(u => u.id));
        for (const id of [...this.waiting.keys()]) if (!here.has(id) || busy.has(id)) this.waiting.delete(id);
        for (const id of here) {
          const p = this.byId.get(id);
          if (p && !busy.has(id) && !this.waiting.has(id) && (p.freeAt ?? 0) <= now) this.waiting.set(id, now);
        }
        const before = this.matchNo;
        for (;;) {
          const queue = [...this.waiting].sort((a, b) => a[1] - b[1]).map(([id]) => id);
          if (!queue.length) break;
          const full = queue.length >= 4;
          // House players free to sit down cut the wait to a few seconds.
          const fill = this.idleHouse(now, this.busyIds()).length >= 4 - Math.min(queue.length, 4) ? Math.min(this.format.botFillMs, this.format.houseFillMs) : this.format.botFillMs;
          if (!full && now - this.waiting.get(queue[0])! < fill) break;
          const four = pickTable(queue, id => this.byId.get(id)?.last ?? []);
          for (const id of four) this.waiting.delete(id);
          await this.openMatch(four);
        }
        // Whoever is left of the house plays among themselves.
        if (this.startHouseMatches(now, this.busyIds())) changed = true;
        if (changed) this.save();
        if (this.matchNo !== before || changed) this.broadcast(true);
      }
    } catch (err) { this.host.log('error', 'arena tick failed', { tournament: this.spec.id, error: String(err) }); }
    finally {
      this.ticking = false;
      if (!this.closed && this.state === 'arena') this.after(this.format.tickMs, () => void this.arenaTick());
    }
  }

  // A new match for up to four players, in random seats. Free house players take the empty seats first, then unnamed bots.
  // Every bot at the table plays at the level that suits the least experienced real player there.
  private async openMatch(ids: string[]): Promise<void> {
    const no = ++this.matchNo;
    const now = this.host.now();
    const house = this.idleHouse(now, this.busyIds()).slice(0, 4 - ids.length).map(p => p.id);
    const bots = Array.from({ length: 4 - ids.length - house.length }, (_, i) => `bot:${no}:${i + 1}`);
    const players = shuffled([...ids, ...house, ...bots]);
    const slot: TableSlot = { code: `${this.code}-R1-T${no}`, no, players, done: false, live: [0, 0, 0, 0] };
    this.tables.push(slot);
    this.save();
    const skill = tableLevel(ids.map(id => this.byId.get(id)?.level));
    const seats = players.map(id => { const p = this.byId.get(id); return p && !p.bot ? { id: p.id, name: p.name, guest: false } : null; });
    const names = players.map(id => { const p = this.byId.get(id); return p?.house ? p.name : null; });
    const ratings = this.host.saveRatings ? players.map(id => { const p = this.byId.get(id); return p ? this.ratingLabelOf(p) : null; }) : undefined;
    // Each player's time to discard follows their rating, shown or not (rated tables only).
    const turnMs = ratings ? players.map(id => { const p = this.byId.get(id); return p && !p.house && !p.bot && p.rating !== undefined ? turnMsForRating(p.rating) : null; }) : undefined;
    await this.host.openTable(this, slot, seats, this.format.matchHands, { skill, names, ...(ratings ? { ratings, turnMs } : {}) });
    this.host.log('info', 'arena match started', { tournament: this.spec.id, table: slot.code, humans: ids.length, house: house.length, skill });
  }

  // Points for one finished match. lost/bestFaan are given for house-only matches; at a real table the hand summaries keep them.
  private score(ids: string[], scores: number[], now: number, lost?: number[], bestFaan?: number[]): void {
    const humans = ids.filter(id => this.byId.has(id));
    tablePlaces(scores).forEach((place, seat) => {
      const p = this.byId.get(ids[seat]);
      if (!p) return;
      p.points += arenaPoints(place, p.streak ?? 0);
      p.streak = place === 1 ? (p.streak ?? 0) + 1 : 0;
      p.matches = (p.matches ?? 0) + 1;
      p.freeAt = now + this.format.restMs;
      p.last = humans.filter(id => id !== p.id);
      if (lost) { p.raw += scores[seat]; p.lost += lost[seat]; p.bestFaan = Math.max(p.bestFaan, bestFaan?.[seat] ?? 0); }
    });
  }

  private async matchOver(slot: TableSlot, scores: number[]): Promise<void> {
    this.score(slot.players, scores, this.host.now());
    this.rate(slot, scores);
    this.tables = this.tables.filter(s => s !== slot);
    this.save();
    this.broadcast(true);
    // The players keep the result on screen; the table itself is put away at once so a restart leaves nothing behind.
    await this.host.closeTable(slot.code);
  }

  // ---- Ratings ----

  private get ratingVariant(): RatingVariant { return this.format.variant === 'american' ? 'american' : 'hk'; }

  // Reads the ratings of real players who just joined. Without them a player is simply not rated yet.
  private async loadRatings(rows: PlayerRow[]): Promise<void> {
    if (!this.host.ratings || !rows.length) return;
    try {
      const by = new Map((await this.host.ratings(rows.map(r => r.id), this.ratingVariant)).map(r => [r.userId, r]));
      for (const row of rows) {
        const r = by.get(row.id);
        if (r) Object.assign(row, { rating: r.rating, rd: r.rd, ratedAt: r.lastAt, showRating: r.show });
      }
    } catch (err) { this.host.log('error', 'ratings not read', { tournament: this.spec.id, error: String(err) }); }
  }

  // The label shown for a player: house players their fixed rating, real players theirs unless they hide it.
  ratingLabelOf(p: PlayerRow): string | null {
    if (p.house) return houseRatingLabel(p.name);
    if (p.bot || p.rating === undefined || p.showRating === false) return null;
    return ratingLabel({ rating: p.rating, rd: p.rd ?? 350 });
  }

  // Each real player at the table is rated against the other three. House players count at their own rating,
  // unnamed bots at their level's; neither changes. The save is keyed by table, so a retry does nothing twice.
  private rate(slot: TableSlot, scores: number[]): void {
    if (!this.host.saveRatings) return;
    const now = this.host.now();
    const BOT_RATING = [800, 1250, 1650, 1900];
    const humans = slot.players.filter(id => { const p = this.byId.get(id); return p && !p.bot && p.rating !== undefined; });
    if (!humans.length) return;
    const skill = tableLevel(slot.players.map(id => this.byId.get(id)).filter(p => p && !p.bot).map(p => p!.level));
    const field = slot.players.map(id => {
      const p = this.byId.get(id);
      if (p && !p.bot && p.rating !== undefined) return { rating: p.rating, rd: p.rd ?? 350, lastAt: p.ratedAt ?? null };
      const house = p?.house ? houseRating(p.name) : undefined;
      return { rating: house ?? BOT_RATING[skill] ?? 1250, rd: 60 };
    });
    const next = rateMatch(field, scores, now);
    const rows: RatingChange[] = [];
    slot.players.forEach((id, seat) => {
      const p = this.byId.get(id);
      if (!p || !humans.includes(id)) return;
      rows.push({ userId: id, before: p.rating!, rating: next[seat].rating, rd: next[seat].rd });
      p.ratingChange = next[seat].rating - p.rating!;
      Object.assign(p, { rating: next[seat].rating, rd: next[seat].rd, ratedAt: now });
    });
    const key = `${this.spec.id}:${slot.code}`;
    void this.host.saveRatings(key, this.ratingVariant, rows).catch(err => this.host.log('error', 'ratings not saved', { tournament: this.spec.id, key, error: String(err) }));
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
    if (this.state !== 'round' && this.state !== 'final' && this.state !== 'arena') return null;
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
    if (this.state === 'arena') { await this.matchOver(slot, scores); return; }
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
    // Arena: someone who entered but never finished a match has no place.
    const humans = this.players.filter(p => !p.bot && (this.format.kind !== 'arena' || (p.matches ?? 0) > 0));
    const finalists = humans.filter(p => p.finalPoints !== null)
      .sort((a, b) => finalScore(b, this.format.carryOverPct) - finalScore(a, this.format.carryOverPct) || (b.finalRaw ?? 0) - (a.finalRaw ?? 0) || compareRows(a, b));
    // Arena: players short of the minimum number of matches come after everyone who has it.
    const short = (p: PlayerRow) => Number(this.format.kind === 'arena' && (p.matches ?? 0) < this.format.minMatches);
    const rest = humans.filter(p => p.finalPoints === null).sort((a, b) => short(a) - short(b) || compareRows(a, b));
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
    if (!results.length) { this.host.log('info', 'tournament finished with no players', { tournament: this.spec.id }); return; }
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

  // Arena standings show house players among everyone else, tagged as bots. Places count real players only: a bot has place 0.
  standings(): (TournamentRow & { id: string; bot: boolean })[] {
    const done = this.state === 'done';
    let order = done ? this.finalOrder() : this.ranked().filter(p => !p.bot);
    const house = this.players.filter(p => p.house);
    if (this.format.kind === 'arena' && house.length) {
      const short = (p: PlayerRow) => Number((p.matches ?? 0) < this.format.minMatches);
      order = [...order, ...house.filter(p => !done || (p.matches ?? 0) > 0)].sort((a, b) => short(a) - short(b) || compareRows(a, b));
    }
    let place = 0;
    return order.map(p => ({ id: p.id, bot: p.bot, place: p.house ? 0 : ++place, name: p.name, points: done ? this.pointsOf(p) : p.points, raw: p.raw, you: false, ...(p.prize ? { prize: p.prize } : {}),
      ...(p.house ? { house: true } : {}),
      ...(this.format.kind === 'arena' && this.ratingLabelOf(p) ? { rating: this.ratingLabelOf(p)! } : {}),
      ...(this.format.kind === 'arena' ? { matches: p.matches ?? 0, fire: (p.streak ?? 0) >= 2 } : {}) }));
  }

  view(user: User, rows = this.standings()): TournamentView {
    const at = this.placeOf(user.id);
    const mine = rows.find(r => r.id === user.id);
    const strip = (r: TournamentRow & { id: string; bot: boolean }): TournamentRow => ({ place: r.place, name: r.name, points: r.points, raw: r.raw, you: r.id === user.id, ...(r.prize ? { prize: r.prize } : {}),
      ...(r.house ? { house: true } : {}),
      ...(r.rating ? { rating: r.rating } : {}),
      ...(r.matches !== undefined ? { matches: r.matches, fire: r.fire } : {}) });
    const now = this.host.now();
    const me = this.byId.get(user.id);
    return {
      code: this.code, name: this.spec.name, state: this.state, round: this.round, rounds: this.small ? 1 : this.format.rounds,
      players: this.players.filter(p => !p.bot || p.house).length, table: at?.slot.no ?? null, seat: at?.seat ?? null,
      nextInMs: this.state === 'break' && this.breakEndsAt !== null ? Math.max(0, this.breakEndsAt - this.host.now()) : null,
      top: rows.slice(0, 20).map(strip), you: mine ? strip(mine) : null,
      ...(this.format.kind === 'arena' ? { arena: {
        joinInMs: Math.max(0, this.joinClosesAt - now), endsInMs: Math.max(0, (this.startedAt ?? now) + this.format.arenaMs - now),
        entered: !!me, minMatches: this.format.minMatches, matchHands: this.format.matchHands,
        nextInMs: me && !at && now < this.joinClosesAt ? Math.max(0, (me.freeAt ?? 0) - now) : null,
      } } : {}),
      ...(me && !me.bot && me.rating !== undefined && this.host.saveRatings
        ? { myRating: { label: ratingLabel({ rating: me.rating, rd: me.rd ?? 350 }), change: me.ratingChange ?? null } } : {}),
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
    // Arena: someone who entered after the start is let in as soon as they arrive.
    if (this.state === 'arena' && !this.byId.has(user.id)) void this.admit(true);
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
