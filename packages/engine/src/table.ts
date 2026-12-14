// One table: four seats, a game, bots for empty seats, and every timer. It
// knows nothing about sockets, storage or the DOM; the game server wraps it in
// a room, and the offline practice table runs the very same class in the
// browser. Players only ever get what `send` hands their seat.
import { Game, IllegalAction } from './game.ts';
import { botAction } from './bot.ts';
import type { Action, GameEvent, HandLog, PromptInfo, ResultView, SeatInfo, ServerMsg, Standing } from './protocol.ts';

export interface TableConfig {
  variant?: 'american';        // absent = Hong Kong. The room around the table picks the engine from this (see the server's room.ts).
  minFaan: number;
  maxHands: number;            // 0 = play until stopped
  turnMs: number;              // time to discard; 0 = no limit
  claimMs: number;             // time to answer a claim; 0 = no limit
  minClaimMs: number;          // every discard waits at least this long, so a pause never reveals a hand
  timeBankMs: number;          // extra time per player per hand
  firstTurnGraceMs: number;    // added to the dealer's first turn while the deal animates
  botMs: [number, number];     // bot thinking time, picked at random in this range
  botSlowX?: [number, number];  // now and then a bot takes longer, like a person thinking it over: this many times botMs's top
  botSlowChance?: number;      // how often (0-1); 0 or absent = never
  nextMs: number;              // wait for players to click Next after a hand; 0 = wait for everyone
  awayMs: number;              // how quickly an away seat acts
  awayPolicy: 'default' | 'bot';   // away seats: discard the drawn tile and pass (tournaments), or a casual bot (rooms)
}

export const DEFAULT_CONFIG: TableConfig = {
  minFaan: 3, maxHands: 0, turnMs: 20000, claimMs: 8000, minClaimMs: 1200, timeBankMs: 60000,
  firstTurnGraceMs: 6000, botMs: [800, 2500], nextMs: 15000, awayMs: 1500, awayPolicy: 'bot',
};

// rating: the label shown beside the name at rated tables ("1,234", "1,234?"); absent elsewhere.
// turnMs: this seat's own time to discard (rated tables give it by rating); absent = the table's turnMs.
export interface SeatSetup { name: string; kind: 'human' | 'bot'; skill?: number; rating?: string; turnMs?: number }

export interface HandSummary {
  handNo: number;
  log: HandLog;
  result: ResultView;
  deltas: number[];
  scores: number[];
  dealer: number;
  roundWind: number;
  startedAt: number;
  endedAt: number;
}

export interface TableIO {
  send(seat: number, msg: ServerMsg): void;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  seed(): number | string;     // a fresh seed for each hand; on the server a wide one (64 hex characters) from a secure source
  random(): number;            // bot thinking times and casual-bot choices; never the deal
  onAction?(handNo: number, index: number, p: number, action: Action): void;
  onResponse?(p: number, ms: number): void;   // how long a person took over a decision on their own turn
  onHandStart?(handNo: number, log: HandLog): void;
  onHandEnd?(summary: HandSummary): void;
  onOver?(standings: Standing[]): void;
}

interface Seat { name: string; kind: 'human' | 'bot'; skill: number; connected: boolean; away: boolean; ready: boolean; rating?: string; turnMs?: number }

export interface TableState {
  config: TableConfig;
  seats: Seat[];
  game: Record<string, unknown>;
  bank: number[];
  handsPlayed: number;
  startedAt: number;
  over: boolean;
  paused: boolean;
  hold?: boolean;
}

export class Table {
  config: TableConfig;
  game: Game;
  seats: Seat[];
  handsPlayed = 0;
  over = false;
  paused = false;
  hold = false;                // the host has asked for a break: finish the hand, then wait
  private io: TableIO;
  private seq = [0, 0, 0, 0];
  private bank = [0, 0, 0, 0];
  private timers = new Set<unknown>();
  private since = 0;           // when the current decision opened
  private allowed = 0;         // time allowed for it before the bank is used
  private minPassed = true;
  private startedAt = 0;
  private begun = false;

  constructor(seats: SeatSetup[], config: Partial<TableConfig>, io: TableIO) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.io = io;
    this.seats = seats.map(s => ({ name: s.name, kind: s.kind, skill: s.skill ?? 1, connected: s.kind === 'human', away: false, ready: false, ...(s.rating ? { rating: s.rating } : {}), ...(s.turnMs ? { turnMs: s.turnMs } : {}) }));
    this.game = new Game({ seed: io.seed(), minFaan: this.config.minFaan });
  }

  // ---- Timers ----

  private after(ms: number, fn: () => void): void {
    const handle = this.io.setTimer(() => { this.timers.delete(handle); if (!this.paused) fn(); }, Math.max(0, ms));
    this.timers.add(handle);
  }

  private clearTimers(): void {
    for (const h of this.timers) this.io.clearTimer(h);
    this.timers.clear();
  }

  private botDelay(): number {
    const { botSlowChance: slow = 0, botSlowX, botMs } = this.config;
    const [lo, hi] = slow > 0 && botSlowX && this.io.random() < slow ? [botMs[1] * botSlowX[0], botMs[1] * botSlowX[1]] : botMs;
    return lo + this.io.random() * (hi - lo);
  }

  // ---- Sending ----

  private emit(events: GameEvent[]): void {
    for (const ev of events) for (let p = 0; p < 4; p++) this.io.send(p, { t: 'event', seq: ++this.seq[p], ev: this.game.redact(ev, p) });
  }

  seatInfo(): SeatInfo[] {
    return this.seats.map(s => ({ name: s.name, kind: s.kind, connected: s.connected, away: s.away, ready: s.ready, ...(s.rating ? { rating: s.rating } : {}) }));
  }

  private sendSeats(): void {
    const seats = this.seatInfo();
    for (let p = 0; p < 4; p++) this.io.send(p, { t: 'seats', seq: ++this.seq[p], seats });
  }

  private promptFor(p: number): PromptInfo | null {
    const options = this.game.legalActions(p);
    if (!options) return null;
    const limit = this.game.phase === 'claim' ? this.config.claimMs : this.allowed;
    const ms = limit ? Math.max(0, limit - (this.io.now() - this.since)) : 0;
    return { options, ms, bank: this.game.phase === 'claim' ? 0 : this.bank[p] };
  }

  private prompt(p: number): void {
    const info = this.promptFor(p);
    if (info) this.io.send(p, { t: 'prompt', seq: ++this.seq[p], ...info });
  }

  standings(): Standing[] {
    const order = [0, 1, 2, 3].sort((a, b) => this.game.scores[b] - this.game.scores[a] || a - b);
    return order.map((seat, i) => {
      const tiedWith = order.findIndex(s => this.game.scores[s] === this.game.scores[seat]);
      return { seat, name: this.seats[seat].name, points: this.game.scores[seat], place: Math.min(i, tiedWith) + 1 };
    });
  }

  // Everything a seat needs to draw the table from nothing: sent on joining and after a missed message.
  snapshot(p: number): ServerMsg {
    return { t: 'snapshot', seq: this.seq[p], view: this.game.view(p), seats: this.seatInfo(), prompt: this.over ? null : this.promptFor(p),
      handsPlayed: this.handsPlayed, maxHands: this.config.maxHands, over: this.over ? this.standings() : null };
  }

  // ---- Running a hand ----

  start(): void {
    if (this.begun) return;
    this.begun = true;
    this.startHand();
  }

  private startHand(): void {
    this.clearTimers();
    const seed = this.io.seed();
    const ev = this.game.handCount ? this.game.nextHand(seed) : this.game.startHand(seed);
    this.bank = [0, 0, 0, 0].map(() => this.config.timeBankMs);
    for (const s of this.seats) s.ready = false;
    this.startedAt = this.io.now();
    this.io.onHandStart?.(this.game.handCount, this.game.handLog());
    this.emit([ev]);
    this.advance();
  }

  private advance(): void {
    this.emit(this.game.advance());
    this.enter();
  }

  // Arm the timers and prompts for whatever the game is now waiting on.
  private enter(): void {
    this.clearTimers();
    const g = this.game, cfg = this.config;
    if (g.phase === 'over') { this.handOver(); return; }
    this.since = this.io.now();
    if (g.phase === 'discard') {
      const p = g.turn, seat = this.seats[p];
      const grace = g.discardCount === 0 && g.melds.every(m => !m.length) ? cfg.firstTurnGraceMs : 0;
      // A seat's own clock (rated tables) never runs longer than the table's.
      const turnMs = cfg.turnMs && seat.turnMs ? Math.min(seat.turnMs, cfg.turnMs) : cfg.turnMs;
      this.allowed = turnMs ? turnMs + grace : 0;
      if (seat.kind === 'bot') { this.after(this.botDelay() + grace, () => this.auto(p, botAction(g, p, seat.skill, this.io.random))); return; }
      this.prompt(p);
      if (seat.away) this.after(cfg.awayMs + grace, () => this.auto(p, this.awayAction(p)));
      else if (turnMs) this.after(this.allowed + this.bank[p], () => this.timeout(p));
    } else if (g.phase === 'claim') {
      this.minPassed = cfg.minClaimMs <= 0;
      for (const p of g.waitingOn()) {
        const seat = this.seats[p];
        // Answers stay secret until the window closes, so bots may answer at once.
        if (seat.kind === 'bot') { g.apply(p, botAction(g, p, seat.skill, this.io.random)!); this.io.onAction?.(g.handCount, g.log.length - 1, p, g.log[g.log.length - 1][1]); }
        else {
          this.prompt(p);
          if (seat.away) this.after(Math.min(cfg.awayMs, cfg.claimMs || cfg.awayMs), () => this.auto(p, this.awayAction(p)));
        }
      }
      if (cfg.claimMs) this.after(cfg.claimMs, () => this.closeClaims());
      if (!this.minPassed) this.after(cfg.minClaimMs, () => { this.minPassed = true; this.settle(); });
      this.settle();
    }
  }

  private awayAction(p: number): Action | null {
    if (this.config.awayPolicy === 'bot') return botAction(this.game, p, 0, this.io.random);
    return this.game.defaultAction(p);
  }

  private auto(p: number, action: Action | null): void {
    if (action && this.game.legalActions(p)) this.perform(p, action);
  }

  // Out of time: play the default move. A seat that times out while disconnected is treated as away.
  private timeout(p: number): void {
    const seat = this.seats[p];
    this.bank[p] = 0;
    if (!seat.connected && !seat.away) { seat.away = true; this.sendSeats(); }
    this.auto(p, this.game.defaultAction(p));
  }

  private closeClaims(): void {
    for (const p of this.game.waitingOn()) {
      const seat = this.seats[p];
      if (!seat.connected && !seat.away) { seat.away = true; this.sendSeats(); }
      this.game.apply(p, { type: 'pass' });
      this.io.onAction?.(this.game.handCount, this.game.log.length - 1, p, { type: 'pass' });
    }
    this.minPassed = true;
    this.settle();
  }

  private settle(): void {
    if (this.game.phase === 'claim' && this.minPassed && !this.game.waitingOn().length) this.advance();
  }

  // Apply one action and move the table on. Throws IllegalAction for anything not allowed.
  private perform(p: number, action: Action): void {
    const g = this.game;
    const wasClaim = g.phase === 'claim';
    const events = g.apply(p, action);
    if (!wasClaim && this.allowed) {
      const over = this.io.now() - this.since - this.allowed;
      if (over > 0) this.bank[p] = Math.max(0, this.bank[p] - over);
    }
    this.io.onAction?.(g.handCount, g.log.length - 1, p, g.log[g.log.length - 1][1]);
    this.emit(events);
    if (wasClaim) { this.settle(); return; }
    if (g.phase === 'claim') { this.enter(); return; }
    // An added kong that nobody can rob still waits out the window, so it looks the same as one that can be.
    if (events.some(e => e.e === 'addkong') && this.config.minClaimMs > 0) {
      this.clearTimers();
      this.after(this.config.minClaimMs, () => this.advance());
      return;
    }
    this.advance();
  }

  private handOver(): void {
    const g = this.game;
    this.handsPlayed++;
    const view = g.view(-1);
    this.io.onHandEnd?.({ handNo: g.handCount, log: g.handLog(), result: view.result!, deltas: g.result!.deltas.slice(), scores: g.scores.slice(),
      dealer: g.dealer, roundWind: g.roundWind, startedAt: this.startedAt, endedAt: this.io.now() });
    if (this.config.maxHands && this.handsPlayed >= this.config.maxHands) {
      this.finish();
      return;
    }
    for (const s of this.seats) s.ready = s.kind === 'bot';
    this.armNext();
    this.maybeNext();
  }

  private armNext(): void {
    if (this.config.nextMs && !this.hold) this.after(this.config.nextMs, () => { if (!this.hold) this.startHand(); });
  }

  private maybeNext(): void {
    if (this.over || this.hold || this.game.phase !== 'over') return;
    const humans = this.seats.filter(s => s.kind === 'human' && s.connected && !s.away);
    if (humans.length ? humans.every(s => s.ready) : !this.config.nextMs) this.startHand();
  }

  // ---- What players (and the room around them) may do ----

  // A player's action. Returns an error message for the client, or null when it was accepted.
  act(p: number, action: Action): string | null {
    if (this.over || this.paused || !this.begun) return 'The table is not running';
    if (this.seats[p]?.kind !== 'human') return 'Not a player seat';
    if (!this.game.legalActions(p)) return 'Not your move';
    const ownTurn = this.game.phase !== 'claim', took = this.io.now() - this.since;
    try { this.perform(p, action); } catch (e) {
      if (e instanceof IllegalAction) return e.message;
      throw e;
    }
    if (ownTurn) this.io.onResponse?.(p, took);
    return null;
  }

  // Ready for the next hand.
  next(p: number): void {
    if (this.game.phase !== 'over' || this.over || this.seats[p]?.kind !== 'human') return;
    this.seats[p].ready = true;
    this.sendSeats();
    this.maybeNext();
  }

  setConnected(p: number, connected: boolean): void {
    const seat = this.seats[p];
    if (!seat || seat.kind !== 'human') return;
    const wasAway = seat.away;
    seat.connected = connected;
    if (connected) seat.away = false;
    this.sendSeats();
    if (!this.begun || this.over || this.paused) return;
    // A returning player gets their own clock back for the decision in front of them.
    if (connected && wasAway && this.game.phase === 'discard' && this.game.turn === p) this.enter();
    if (!connected) this.maybeNext();
  }

  // A player who is not here when their table starts (a tournament no-show) is played for from the first move,
  // rather than holding the table for a full clock.
  markAway(p: number): void {
    const seat = this.seats[p];
    if (!seat || seat.kind !== 'human' || seat.connected || seat.away) return;
    seat.away = true;
    this.sendSeats();
    if (!this.begun || this.over || this.paused) return;
    if (this.game.phase === 'discard' && this.game.turn === p) this.enter();
    else if (this.game.phase === 'claim' && this.game.legalActions(p)) this.after(this.config.awayMs, () => this.auto(p, this.awayAction(p)));
    else this.maybeNext();
  }

  // Hand a seat to a bot or back to a person (rooms: a player who left for good, or reclaimed their seat).
  setSeat(p: number, setup: SeatSetup): void {
    const s = this.seats[p];
    Object.assign(s, { name: setup.name, kind: setup.kind, skill: setup.skill ?? 1, connected: setup.kind === 'human', away: false });
    this.sendSeats();
    if (!this.begun || this.over || this.paused) return;
    if (this.game.phase === 'over') { s.ready = s.kind === 'bot'; this.maybeNext(); }
    else if (this.game.phase === 'claim') {
      if (s.kind === 'bot' && this.game.legalActions(p)) {
        this.game.apply(p, botAction(this.game, p, s.skill, this.io.random)!);
        this.io.onAction?.(this.game.handCount, this.game.log.length - 1, p, this.game.log[this.game.log.length - 1][1]);
        this.settle();
      }
      else this.prompt(p);
    } else if (this.game.turn === p) this.enter();
  }

  // A break between hands: the hand in play finishes, the next one waits until the hold is lifted.
  setHold(hold: boolean): void {
    if (this.hold === hold) return;
    this.hold = hold;
    if (!this.begun || this.over || this.paused || this.game.phase !== 'over') return;
    if (hold) this.clearTimers();
    else { this.armNext(); this.maybeNext(); }
  }

  // Tournament round cap: the hand in play is the last one. Between hands, the session ends now.
  endAfterHand(): void {
    if (this.over || !this.begun) return;
    this.config = { ...this.config, maxHands: Math.max(1, this.handsPlayed + (this.game.phase === 'over' ? 0 : 1)) };
    if (this.game.phase !== 'over') return;
    this.clearTimers();
    this.finish();
  }

  private finish(): void {
    this.over = true;
    const standings = this.standings();
    for (let p = 0; p < 4; p++) this.io.send(p, { t: 'over', seq: ++this.seq[p], standings });
    this.io.onOver?.(standings);
  }

  pause(): void { this.paused = true; this.clearTimers(); }
  resume(): void {
    if (!this.paused && this.timers.size) return;
    this.paused = false;
    if (!this.begun || this.over) return;
    if (this.game.phase === 'over') { this.armNext(); this.maybeNext(); }
    else if (this.game.phase === 'claim' || this.game.phase === 'discard') this.enter();
    else this.advance();
  }

  stop(): void { this.over = true; this.clearTimers(); }

  // ---- Surviving a restart ----

  // Pass `game` to save the table around a snapshot taken earlier (the server saves the hand's start plus its actions).
  serialize(game: Record<string, unknown> = this.game.snapshot()): TableState {
    return { config: this.config, seats: structuredClone(this.seats), game, bank: this.bank.slice(),
      handsPlayed: this.handsPlayed, startedAt: this.startedAt, over: this.over, paused: this.paused, hold: this.hold };
  }

  // Rebuild a table saved with serialize(). Call resume() to restart its clocks;
  // everyone is sent a snapshot when they reconnect.
  static restore(state: TableState, io: TableIO): Table {
    const t = new Table(state.seats, state.config, { ...io, seed: () => 0 });
    t.io = io;
    t.seats = structuredClone(state.seats).map(s => ({ ...s, connected: false }));
    t.game = Game.restore(state.game);
    t.bank = state.bank.slice();
    t.handsPlayed = state.handsPlayed;
    t.startedAt = state.startedAt;
    t.over = state.over;
    t.hold = !!state.hold;
    t.begun = true;
    t.paused = true;
    return t;
  }
}
