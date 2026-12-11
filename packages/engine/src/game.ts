// Hong Kong Mahjong rules engine. No DOM, no rendering, no timers: the same
// class runs every table on the server and the offline practice table in the
// browser. A hand is its seed plus the ordered actions the players took.
import { countKinds, isBonus, kindOf } from './tiles.ts';
import { isWideSeed, seedStream, sha256Hex, step } from './rng.ts';
import { scoreHand, unitFor } from './scoring.ts';
import type { PayRule, Score, ScoreContext } from './scoring.ts';
import { breakWallFor, takeHead, takeTail, wallSlot } from './wall.ts';
import type { WallSlot } from './wall.ts';
import { ENGINE_VERSION } from './protocol.ts';
import type { Action, GameEvent, HandLog, HandSetup, MeldView, Options, PlayerView, ResultView, Tile } from './protocol.ts';

export class IllegalAction extends Error {}

export interface Meld {
  type: 'chow' | 'pung' | 'kong';
  kind: number;
  tiles: number[];
  concealed: boolean;
  from: number | null;
  claimed?: number;
  added?: number;
}

export interface ClaimOption { win?: Score; pung?: true; kong?: true; chows?: [number, number][] }
export interface Claim {
  kind: 'discard' | 'rob';
  from: number;
  uid: number;
  options: (ClaimOption | null)[];
  responses: (Action | null)[];
}

export interface Result {
  type: 'win' | 'draw';
  winner?: number;
  from?: number | null;
  selfDraw?: boolean;
  robbed?: boolean;
  tile?: number | null;
  faan?: number;
  parts?: [string, number][];
  unit?: number;
  deltas: number[];
}

export type Decision = { type: 'win' | 'kong' | 'pung' | 'pass' } | { type: 'chow'; kinds: [number, number] };
type Phase = PlayerView['phase'];
interface NextDeal { dealer: number; roundWind: number; dealerPasses: number; streak: number }

// Experimental rule flags for the skill experiment (packages/engine/test/skill/). All off by
// default: live tables never set them, so the live game is unchanged.
export interface Variant {
  flowers?: 'normal' | 'none' | 'big';   // none: 136 tiles; big: flowers worth more (see scoring.ts)
  pay?: PayRule;                          // payout table (see unitFor)
  luckyHand?: boolean;                    // one hand in ten, fixed by the seed, pays 5 times
  drawTwo?: boolean;                      // each wall draw shows 2 tiles; keep 1, the other goes to the far end of the wall
  pass3?: boolean;                        // after the deal everyone passes 3 tiles to the next seat
  charleston?: boolean;                   // after the deal, three rounds of passing 3 tiles: right, across, left
  doubleCharleston?: boolean;             // six rounds: right, across, left, then left, across, right
  drawTokens?: number;                    // tokens per player per hand: a wall draw may look at the next 3 tiles and take one
  draft?: boolean;                        // deal 10 each, then draft 3 each from 12 face-up tiles (snake order from the dealer)
  equalStart?: boolean;                   // dealer starts with 13 and draws on the first turn
  noLastTile?: boolean;                   // no faan for winning on the last tile or last discard
  visibleWall?: boolean;                  // the whole draw order is face up (information only; read by the simulation's bots)
  seatStreams?: boolean;                  // after the deal each seat owns every 4th wall tile, so a claim never shifts anyone's draws
  publicRow?: number;                     // this many wall tiles lie face up; a draw may take one of them instead of the blind wall tile
  openWallTop?: boolean;                  // the next wall tile is face up (information only)
}
// Decisions the variants add, answered synchronously by the simulation's bots.
export interface VariantHooks {
  keepDraw?: (g: Game, p: number, a: number, b: number) => number;
  pass?: (g: Game, p: number) => number[];
  pickRow?: (g: Game, p: number, row: number[]) => number;   // a row uid, or -1 to draw blind
  useToken?: (g: Game, p: number) => boolean;
  pickOf?: (g: Game, p: number, tiles: number[]) => number;
  draftPick?: (g: Game, p: number, pool: number[]) => number;
}

export interface GameOptions { seed?: number | string; minFaan?: number; dealer?: number; variant?: Variant; hooks?: VariantHooks }

export class Game {
  rngState: number;
  minFaan: number;
  dealer: number;
  roundWind = 0;
  dealerPasses = 0;            // how many times the deal has moved on
  streak = 0;                  // consecutive hands kept by the same dealer
  scores = [0, 0, 0, 0];
  phase: Phase = 'idle';
  handCount = 0;

  handSeed: number | string = 0;
  commit: string | null = null;   // SHA-256 of a wide seed, shown to players before the deal
  setup: HandSetup | null = null;
  log: [number, Action][] = [];
  dice: number[] = [];
  diceTotal = 0;
  breakWall = 0;
  wall: number[] = [];
  wallIndex: number[] = [];
  pid: number[] = [];          // uid -> public id for this hand
  uidOf: number[] = [];        // public id -> uid
  headTaken = 0;
  tailTaken = 0;
  hands: number[][] = [[], [], [], []];
  melds: Meld[][] = [[], [], [], []];
  flowers: number[][] = [[], [], [], []];
  discards: number[][] = [[], [], [], []];
  turn = 0;
  justDrew: { p: number; uid: number } | null = null;
  lastDiscard: { p: number; uid: number } | null = null;
  claim: Claim | null = null;
  result: Result | null = null;
  next: NextDeal | null = null;
  fromTail = false;
  afterKong = false;
  canSelfWin = false;
  canKong = false;
  firstTurn = true;
  discardCount = 0;
  drawCtx: { kongDraw: boolean; lastTile: boolean } | null = null;
  dealQueue: [number, number][] = [];
  disconnected: number[] = [];   // seats played by autoPlay(): tournament seats whose player has dropped
  variant?: Variant;
  lucky?: boolean;
  passed?: boolean;
  row?: number[];
  tokens?: number[];
  owner?: number[];                       // seatStreams: uid -> seat that draws it
  declare hooks?: VariantHooks;

  constructor(opts: GameOptions = {}) {
    this.rngState = (typeof opts.seed === 'number' ? opts.seed : Math.floor(Math.random() * 2 ** 32)) >>> 0;
    this.minFaan = opts.minFaan ?? 3;
    this.dealer = opts.dealer ?? 0;
    if (opts.variant) this.variant = opts.variant;
    // Kept off the enumerable fields so snapshots stay plain data.
    if (opts.hooks) Object.defineProperty(this, 'hooks', { value: opts.hooks, enumerable: false, writable: true });
  }

  private rand(): number {
    const r = step(this.rngState);
    this.rngState = r.state;
    return r.value;
  }

  seatWind(p: number): number { return (p - this.dealer + 4) % 4; }
  get handInRound(): number { return (this.dealerPasses % 4) + 1; }
  tile(uid: number): Tile { return [this.pid[uid], kindOf(uid)]; }

  // ---- Hand set-up ----

  // Shuffle and build the walls. With a seed the hand is fully determined by it;
  // without one the generator simply carries on from the previous hand.
  // A number is a small seed for solo play and tests. A string is a wide seed
  // from the server: unguessable, and committed to by its hash (see rng.ts).
  startHand(seed?: number | string): GameEvent {
    let rand: () => number;
    if (typeof seed === 'string') {
      if (!isWideSeed(seed)) throw new Error('a text seed must be 32 to 128 lowercase hex characters');
      this.handSeed = seed;
      this.commit = sha256Hex(seed);
      rand = seedStream(seed);
    } else {
      if (seed !== undefined) this.rngState = seed >>> 0;
      this.handSeed = this.rngState;
      this.commit = null;
      rand = () => this.rand();
    }
    this.setup = { minFaan: this.minFaan, dealer: this.dealer, roundWind: this.roundWind, dealerPasses: this.dealerPasses,
      streak: this.streak, scores: this.scores.slice(), handCount: this.handCount };
    this.log = [];
    const order = Array.from({ length: 144 }, (_, i) => i);
    for (let i = 143; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    this.dice = [0, 0, 0].map(() => 1 + Math.floor(rand() * 6));
    this.diceTotal = this.dice[0] + this.dice[1] + this.dice[2];
    this.breakWall = breakWallFor(this.dealer, this.diceTotal);
    // A fresh public id for every tile, so an id says nothing about the face.
    const ids = Array.from({ length: 144 }, (_, i) => i);
    for (let i = 143; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    this.pid = ids;
    this.uidOf = new Array(144);
    ids.forEach((id, uid) => { this.uidOf[id] = uid; });
    this.wall = this.variant?.flowers === 'none' ? order.filter(u => u < 136) : order;
    if (this.variant?.luckyHand) this.lucky = step((Number(this.handSeed) ^ 0x2545f491) >>> 0).value < 0.1;
    if (this.variant?.pass3 || this.variant?.charleston || this.variant?.doubleCharleston || this.variant?.draft) this.passed = false;
    if (this.variant?.seatStreams) this.owner = undefined;
    if (this.variant?.drawTokens) this.tokens = [0, 1, 2, 3].map(() => this.variant!.drawTokens!);
    if (this.variant?.publicRow) this.row = [];
    this.wallIndex = new Array(144);
    this.wall.forEach((uid, k) => { this.wallIndex[uid] = k; });
    this.headTaken = 0;
    this.tailTaken = 0;
    this.hands = [[], [], [], []];
    this.melds = [[], [], [], []];
    this.flowers = [[], [], [], []];
    this.discards = [[], [], [], []];
    this.turn = this.dealer;
    this.justDrew = null;
    this.lastDiscard = null;
    this.claim = null;
    this.result = null;
    this.next = null;
    this.fromTail = false;
    this.afterKong = false;
    this.canSelfWin = false;
    this.canKong = false;
    this.firstTurn = true;
    this.discardCount = 0;
    this.drawCtx = null;
    this.handCount++;
    this.phase = 'deal';
    this.dealQueue = [];
    if (this.variant?.draft) {
      for (let round = 0; round < 2; round++) for (let i = 0; i < 4; i++) this.dealQueue.push([(this.dealer + i) % 4, 4]);
      for (let i = 0; i < 4; i++) this.dealQueue.push([(this.dealer + i) % 4, 2]);
    } else {
      for (let round = 0; round < 3; round++) for (let i = 0; i < 4; i++) this.dealQueue.push([(this.dealer + i) % 4, 4]);
      for (let i = 0; i < 4; i++) this.dealQueue.push([(this.dealer + i) % 4, 1]);
    }
    if (!this.variant?.equalStart) this.dealQueue.push([this.dealer, 1]);
    return { e: 'start', hand: this.handCount, dealer: this.dealer, roundWind: this.roundWind, dealerPasses: this.dealerPasses,
      streak: this.streak, dice: this.dice.slice(), scores: this.scores.slice(), minFaan: this.minFaan, ...(this.commit ? { commit: this.commit } : {}) };
  }

  nextHand(seed?: number | string): GameEvent {
    if (this.next) Object.assign(this, this.next);
    this.next = null;
    return this.startHand(seed);
  }

  wallSlot(uid: number): WallSlot { return wallSlot(this.wallIndex[uid], this.diceTotal, this.breakWall); }

  private takeHead(): number { this.headTaken++; return takeHead(this.wall); }
  private takeTail(): number { this.tailTaken++; return takeTail(this.wall, u => this.wallIndex[u]); }

  // ---- Low-level steps (the automatic parts of a hand) ----

  dealStep(): { p: number; tiles: number[] } | null {
    if (this.phase !== 'deal') return null;
    const [p, n] = this.dealQueue.shift()!;
    const tiles: number[] = [];
    for (let i = 0; i < n; i++) { const u = this.takeHead(); this.hands[p].push(u); tiles.push(u); }
    if (!this.dealQueue.length) this.phase = 'flowers';
    return { p, tiles };
  }

  // Replace one flower from the dealt hands; returns null once nobody holds one.
  flowerStep(): { p: number; flower: number; replacement: number } | null {
    if (this.phase !== 'flowers') return null;
    for (let i = 0; i < 4; i++) {
      const p = (this.dealer + i) % 4;
      const idx = this.hands[p].findIndex(u => isBonus(kindOf(u)));
      if (idx < 0) continue;
      const [flower] = this.hands[p].splice(idx, 1);
      this.flowers[p].push(flower);
      const replacement = this.takeTail();
      this.hands[p].push(replacement);
      return { p, flower, replacement };
    }
    if (!this.passed && this.variant && this.hooks) {
      this.passed = true;
      if (this.variant.draft && this.hooks.draftPick) this.draftTiles();
      if ((this.variant.pass3 || this.variant.charleston || this.variant.doubleCharleston) && this.hooks.pass) this.passTiles();
    }
    if (this.variant?.publicRow && this.row) this.fillRow();
    this.turn = this.dealer;
    if (this.variant?.equalStart) { this.phase = 'draw'; return null; }
    this.phase = 'discard';
    this.canSelfWin = true;
    this.canKong = true;
    this.justDrew = null;
    return null;
  }

  // pass3 / charleston variants: everyone picks 3 tiles at once, then each set moves on
  // (pass3: one round to the next seat; charleston: right, across, left).
  private passTiles(): void {
    const v = this.variant!;
    for (const offset of v.doubleCharleston ? [1, 2, 3, 3, 2, 1] : v.charleston ? [1, 2, 3] : [1]) {
      const out = [0, 1, 2, 3].map(p => this.hooks!.pass!(this, p).slice(0, 3));
      for (let p = 0; p < 4; p++) {
        for (const u of out[p]) { const i = this.hands[p].indexOf(u); if (i < 0) throw new Error('pass: tile not in hand'); this.hands[p].splice(i, 1); }
      }
      for (let p = 0; p < 4; p++) this.hands[(p + offset) % 4].push(...out[p]);
    }
  }

  // draft variant: 12 tiles face up, picked 3 each in snake order starting with the dealer.
  private draftTiles(): void {
    const pool: number[] = [];
    let guard = 0;
    while (pool.length < 12 && this.wall.length > 0 && guard++ < 40) {
      const u = this.takeHead();
      if (isBonus(kindOf(u))) this.wall.push(u); else pool.push(u);
    }
    const seats = [0, 1, 2, 3].map(i => (this.dealer + i) % 4);
    const order = [...seats, ...[...seats].reverse(), ...seats];
    for (const p of order) {
      if (!pool.length) break;
      let u = this.hooks!.draftPick!(this, p, pool.slice());
      if (!pool.includes(u)) u = pool[0];
      pool.splice(pool.indexOf(u), 1);
      this.hands[p].push(u);
    }
  }

  // publicRow variant: keep the face-up row full from the head of the wall. A flower turned up
  // goes to the far end of the wall instead.
  private fillRow(): void {
    let guard = 0;
    while (this.row!.length < this.variant!.publicRow! && this.wall.length > 0 && guard++ < 16) {
      const u = this.takeHead();
      if (isBonus(kindOf(u))) this.wall.push(u); else this.row!.push(u);
    }
  }

  drawStep(): { type: 'exhausted' } | { type: 'flower' | 'draw'; p: number; uid: number; tail: boolean } | null {
    if (this.phase !== 'draw') return null;
    const p = this.turn;
    if (!this.wall.length) { this.finishDraw(); return { type: 'exhausted' }; }
    const tail = this.fromTail;
    let uid: number;
    if (this.variant?.seatStreams && !tail) {
      // Each seat draws its own next tile; if it has none left the hand is a draw.
      if (!this.owner) { this.owner = []; this.wall.forEach((u, i) => { this.owner![u] = (this.dealer + 1 + i) % 4; }); }
      const i = this.wall.findIndex(u => this.owner![u] === p);
      if (i < 0) { this.finishDraw(); return { type: 'exhausted' }; }
      uid = this.wall.splice(i, 1)[0];
      this.headTaken++;
      return this.afterDraw(p, uid, tail);
    }
    const pick = !tail && this.row && this.row.length && this.hooks?.pickRow ? this.hooks.pickRow(this, p, this.row.slice()) : -1;
    if (pick >= 0 && this.row!.includes(pick)) { uid = pick; this.row!.splice(this.row!.indexOf(pick), 1); this.fillRow(); }
    else if (!tail && this.tokens && this.tokens[p] > 0 && this.hooks?.useToken && this.hooks.pickOf && this.wall.length > 1 && this.hooks.useToken(this, p)) {
      // drawTokens variant: look at the next 3 wall tiles, take one; the rest keep their order.
      this.tokens[p]--;
      const look = this.wall.slice(0, 3).filter(u => !isBonus(kindOf(u)));
      const chosen = look.length ? this.hooks.pickOf(this, p, look) : -1;
      if (look.includes(chosen)) { this.wall.splice(this.wall.indexOf(chosen), 1); this.headTaken++; uid = chosen; }
      else uid = this.takeHead();
    } else uid = tail ? this.takeTail() : this.takeHead();
    // drawTwo variant: a plain wall draw shows the next tile too; the player keeps one.
    if (this.variant?.drawTwo && this.hooks?.keepDraw && !tail && !isBonus(kindOf(uid)) && this.wall.length > 0 && !isBonus(kindOf(this.wall[0]))) {
      const other = this.takeHead();
      const keep = this.hooks.keepDraw(this, p, uid, other);
      this.wall.push(keep === uid ? other : uid);
      uid = keep === uid ? uid : other;
    }
    return this.afterDraw(p, uid, tail);
  }

  private afterDraw(p: number, uid: number, tail: boolean): { type: 'flower' | 'draw'; p: number; uid: number; tail: boolean } {
    this.firstTurn = false;
    if (isBonus(kindOf(uid))) {
      this.flowers[p].push(uid);
      this.fromTail = true;
      return { type: 'flower', p, uid, tail };
    }
    this.hands[p].push(uid);
    this.justDrew = { p, uid };
    this.drawCtx = { kongDraw: this.afterKong, lastTile: this.wall.length === 0 };
    this.fromTail = false;
    this.afterKong = false;
    this.canSelfWin = true;
    this.canKong = true;
    this.phase = 'discard';
    return { type: 'draw', p, uid, tail };
  }

  private scoreFor(p: number, extraUid: number | null, extra: Partial<ScoreContext> & { selfDraw: boolean }): Score {
    const uids = extraUid == null ? this.hands[p] : [...this.hands[p], extraUid];
    return scoreHand({
      concealedCounts: countKinds(uids),
      melds: this.melds[p],
      flowers: this.flowers[p].map(kindOf),
      seatWind: this.seatWind(p),
      roundWind: this.roundWind,
      ...(this.variant?.flowers ? { flowerRule: this.variant.flowers } : {}),
      ...extra,
      ...(this.variant?.noLastTile ? { lastTile: false } : {}),
    });
  }

  // What the player to move may do besides discarding.
  selfOptions(p: number): { win: Score | null; complete: Score | null; kongs: { type: 'concealed' | 'add'; kind: number }[] } {
    const out: ReturnType<Game['selfOptions']> = { win: null, complete: null, kongs: [] };
    if (this.phase !== 'discard' || this.turn !== p) return out;
    if (this.canSelfWin && this.hands[p].length % 3 === 2) {
      const ctx = this.drawCtx;
      const heavenly = this.firstTurn && p === this.dealer && !this.justDrew;
      const s = this.scoreFor(p, null, { selfDraw: true, winKind: this.justDrew ? kindOf(this.justDrew.uid) : -1,
        lastTile: !!ctx?.lastTile, kongDraw: !!ctx?.kongDraw, heavenly });
      if (s.complete) { out.complete = s; if (s.faan >= this.minFaan) out.win = s; }
    }
    if (this.canKong && this.wall.length > 0) {
      const counts = countKinds(this.hands[p]);
      for (let k = 0; k < 34; k++) {
        if (counts[k] === 4) out.kongs.push({ type: 'concealed', kind: k });
        else if (counts[k] === 1 && this.melds[p].some(m => m.type === 'pung' && m.kind === k)) out.kongs.push({ type: 'add', kind: k });
      }
    }
    return out;
  }

  declareSelfWin(p: number): Result {
    const win = this.selfOptions(p).win;
    if (!win) throw new IllegalAction('No self-drawn win available');
    this.finishWin(p, win, null, this.justDrew ? this.justDrew.uid : null);
    return this.result!;
  }

  declareKong(p: number, kind: number): { type: 'concealed' | 'add'; rob: boolean; tiles: number[] } {
    const opt = this.selfOptions(p).kongs.find(k => k.kind === kind);
    if (!opt) throw new IllegalAction('Kong not available');
    const hand = this.hands[p];
    this.justDrew = null;
    if (opt.type === 'concealed') {
      const tiles = hand.filter(u => kindOf(u) === kind);
      this.hands[p] = hand.filter(u => kindOf(u) !== kind);
      this.melds[p].push({ type: 'kong', kind, tiles, concealed: true, from: null });
      this.kongDraw(p);
      return { type: 'concealed', rob: false, tiles };
    }
    const uid = hand.find(u => kindOf(u) === kind)!;
    hand.splice(hand.indexOf(uid), 1);
    const meld = this.melds[p].find(m => m.type === 'pung' && m.kind === kind)!;
    meld.type = 'kong';
    meld.tiles.push(uid);
    meld.added = uid;
    // Other players may rob the added tile to win.
    const options = [0, 1, 2, 3].map(q => {
      if (q === p) return null;
      const s = this.scoreFor(q, uid, { selfDraw: false, winKind: kind, robKong: true });
      return s.complete && s.faan >= this.minFaan ? { win: s } : null;
    });
    if (options.some(Boolean)) {
      this.claim = { kind: 'rob', from: p, uid, options, responses: [null, null, null, null] };
      this.phase = 'claim';
      return { type: 'add', rob: true, tiles: [uid] };
    }
    this.kongDraw(p);
    return { type: 'add', rob: false, tiles: [uid] };
  }

  private kongDraw(p: number): void {
    this.turn = p;
    this.fromTail = true;
    this.afterKong = true;
    this.phase = 'draw';
  }

  discard(p: number, uid: number): Claim {
    if (this.phase !== 'discard' || this.turn !== p) throw new IllegalAction('Not this player\'s discard');
    const i = this.hands[p].indexOf(uid);
    if (i < 0) throw new IllegalAction('Tile not in hand');
    this.hands[p].splice(i, 1);
    this.discards[p].push(uid);
    this.lastDiscard = { p, uid };
    this.justDrew = null;
    this.firstTurn = false;
    this.discardCount++;
    const kind = kindOf(uid);
    const lastTile = this.wall.length === 0;
    const options = [0, 1, 2, 3].map(q => {
      if (q === p) return null;
      const o: ClaimOption = {};
      const counts = countKinds(this.hands[q]);
      const s = this.scoreFor(q, uid, { selfDraw: false, winKind: kind, lastTile });
      if (s.complete && s.faan >= this.minFaan) o.win = s;
      if (!lastTile) {
        if (counts[kind] >= 2) o.pung = true;
        if (counts[kind] >= 3) o.kong = true;
        if (q === (p + 1) % 4 && kind < 27) {
          const r = kind % 9;
          const chows: [number, number][] = [];
          for (const [a, b] of [[-2, -1], [-1, 1], [1, 2]]) {
            if (r + a < 0 || r + b > 8) continue;
            if (counts[kind + a] && counts[kind + b]) chows.push([kind + a, kind + b]);
          }
          if (chows.length) o.chows = chows;
        }
      }
      return Object.keys(o).length ? o : null;
    });
    this.claim = { kind: 'discard', from: p, uid, options, responses: [null, null, null, null] };
    this.phase = 'claim';
    return this.claim;
  }

  // decisions[q]: what seat q answered; a missing answer is a pass. Win beats pung
  // and kong, which beat chow; between equal claims the nearest seat after the
  // discarder wins.
  resolveClaims(decisions: (Decision | Action | null | undefined)[] = []): { type: 'none' | 'exhausted' } | { type: 'win' | 'kong' | 'pung' | 'chow'; q: number } {
    if (this.phase !== 'claim' || !this.claim) throw new IllegalAction('No claim to resolve');
    const { kind: claimKind, from, uid, options } = this.claim;
    const tileKind = kindOf(uid);
    const rank = { win: 3, kong: 2, pung: 2, chow: 1 };
    let chosen: { q: number; type: 'win' | 'kong' | 'pung' | 'chow'; kinds?: [number, number] } | null = null;
    for (let s = 1; s <= 3; s++) {
      const q = (from + s) % 4;
      const d = decisions[q];
      const o = options[q];
      if (!d || !o || d.type === 'pass' || d.type === 'discard') continue;
      const ok = (d.type === 'win' && o.win) || (d.type === 'pung' && o.pung) || (d.type === 'kong' && o.kong)
        || (d.type === 'chow' && o.chows && o.chows.some(c => c[0] === d.kinds[0] && c[1] === d.kinds[1]));
      if (!ok) continue;
      if (!chosen || rank[d.type] > rank[chosen.type]) chosen = { q, type: d.type, kinds: d.type === 'chow' ? d.kinds : undefined };
    }
    this.claim = null;
    if (!chosen) {
      if (claimKind === 'rob') { this.kongDraw(from); return { type: 'none' }; }
      if (!this.wall.length) { this.finishDraw(); return { type: 'exhausted' }; }
      this.turn = (from + 1) % 4;
      this.phase = 'draw';
      return { type: 'none' };
    }
    const q = chosen.q;
    if (chosen.type === 'win') {
      if (claimKind === 'rob') {
        const meld = this.melds[from].find(m => m.added === uid)!;
        meld.type = 'pung'; meld.tiles.splice(meld.tiles.indexOf(uid), 1); delete meld.added;
      } else this.discards[from].pop();
      this.hands[q].push(uid);
      this.finishWin(q, options[q]!.win!, from, uid, claimKind === 'rob');
      return { type: 'win', q };
    }
    this.discards[from].pop();
    this.lastDiscard = null;
    const take = (k: number): number => { const u = this.hands[q].find(x => kindOf(x) === k)!; this.hands[q].splice(this.hands[q].indexOf(u), 1); return u; };
    this.turn = q;
    this.justDrew = null;
    if (chosen.type === 'chow') {
      const tiles = [take(chosen.kinds![0]), take(chosen.kinds![1]), uid].sort((a, b) => kindOf(a) - kindOf(b));
      this.melds[q].push({ type: 'chow', kind: kindOf(tiles[0]), tiles, concealed: false, from, claimed: uid });
    } else {
      const n = chosen.type === 'kong' ? 3 : 2;
      const tiles: number[] = [];
      for (let i = 0; i < n; i++) tiles.push(take(tileKind));
      tiles.push(uid);
      this.melds[q].push({ type: chosen.type, kind: tileKind, tiles, concealed: false, from, claimed: uid });
    }
    if (chosen.type === 'kong') { this.kongDraw(q); return { type: 'kong', q }; }
    this.phase = 'discard';
    this.canSelfWin = false;
    this.canKong = false;
    return { type: chosen.type, q };
  }

  private finishDraw(): void {
    this.phase = 'over';
    this.result = { type: 'draw', deltas: [0, 0, 0, 0] };
    this.nextDealer(null);
  }

  private finishWin(winner: number, score: Score, from: number | null, uid: number | null, robbed = false): void {
    const unit = unitFor(score.faan, this.variant?.pay) * (this.lucky ? 5 : 1);
    const deltas = [0, 0, 0, 0];
    for (let q = 0; q < 4; q++) {
      if (q === winner) continue;
      // Discarder pays all: the discarder pays four units and the other two nothing; a self-draw takes two from each.
      const pay = from === null ? unit * 2 : q === from ? unit * 4 : 0;
      if (!pay) continue;
      deltas[q] -= pay; deltas[winner] += pay;
    }
    for (let q = 0; q < 4; q++) this.scores[q] += deltas[q];
    this.phase = 'over';
    this.result = { type: 'win', winner, from, selfDraw: from === null, robbed, tile: uid, faan: score.faan, parts: score.parts, deltas, unit };
    this.nextDealer(winner);
  }

  // The dealer keeps the deal after winning or a drawn hand; otherwise it passes to the right.
  private nextDealer(winner: number | null): void {
    this.next = { dealer: this.dealer, roundWind: this.roundWind, dealerPasses: this.dealerPasses, streak: this.streak + 1 };
    if (winner !== null && winner !== this.dealer) {
      const passes = this.dealerPasses + 1;
      this.next = { dealer: (this.dealer + 1) % 4, dealerPasses: passes, roundWind: Math.floor(passes / 4) % 4, streak: 0 };
    }
  }

  // Tiles a player can see: own hand, every discard, every meld and flower.
  seenCounts(p: number): number[] {
    const c = countKinds(this.hands[p]);
    for (let q = 0; q < 4; q++) {
      for (const u of this.discards[q]) c[kindOf(u)]++;
      for (const m of this.melds[q]) for (const u of m.tiles) c[kindOf(u)]++;
    }
    return c;
  }

  // ---- Actions: the only way players change the game ----

  // What seat p may do now, or null when it is not their move.
  legalActions(p: number): Options | null {
    if (this.phase === 'discard' && this.turn === p) {
      const s = this.selfOptions(p);
      const o: Options = { discard: this.hands[p].map(u => this.pid[u]) };
      if (s.win) o.win = s.win.faan;
      else if (s.complete) o.complete = s.complete.faan;
      if (s.kongs.length) o.kongs = s.kongs;
      return o;
    }
    if (this.phase === 'claim' && this.claim) {
      const c = this.claim.options[p];
      if (!c || this.claim.responses[p]) return null;
      const o: Options = { pass: true };
      if (c.win) o.win = c.win.faan;
      if (c.pung) o.pung = true;
      if (c.kong) o.kong = true;
      if (c.chows) o.chows = c.chows;
      return o;
    }
    return null;
  }

  // The move made for a player who runs out of time: discard the drawn tile, pass on claims.
  defaultAction(p: number): Action | null {
    if (this.phase === 'discard' && this.turn === p) {
      const hand = this.hands[p];
      const uid = this.justDrew && this.justDrew.p === p ? this.justDrew.uid : hand[hand.length - 1];
      return { type: 'discard', tile: this.pid[uid] };
    }
    if (this.legalActions(p)) return { type: 'pass' };
    return null;
  }

  // Play for every disconnected seat that owes a move: it discards the tile it
  // drew and passes every claim, even a winning one, so it can never win a hand.
  // Settles the claim once nobody else is left to answer.
  autoPlay(): GameEvent[] {
    const out: GameEvent[] = [];
    const answering = this.phase === 'claim';
    for (const p of this.waitingOn()) {
      if (!this.disconnected.includes(p)) continue;
      out.push(...this.apply(p, this.defaultAction(p)!));
    }
    if (answering && this.claim && !this.waitingOn().length) this.resolveClaims(this.claim.responses);
    return out;
  }

  // Seats that still owe an answer.
  waitingOn(): number[] {
    if (this.phase === 'discard') return [this.turn];
    if (this.phase === 'claim' && this.claim) return [0, 1, 2, 3].filter(q => this.claim!.options[q] && !this.claim!.responses[q]);
    return [];
  }

  // Validate and apply one player action. Anything not in legalActions(p) throws.
  // A claim answer is only recorded; advance() settles the claim once every seat
  // that could claim has answered.
  apply(p: number, a: Action): GameEvent[] {
    const o = this.legalActions(p);
    if (!o || !a || typeof a !== 'object') throw new IllegalAction('Not your move');
    let events: GameEvent[];
    let clean: Action;
    if (this.phase === 'discard') {
      if (a.type === 'discard') {
        if (!Number.isInteger(a.tile) || !o.discard!.includes(a.tile)) throw new IllegalAction('Tile not in hand');
        clean = { type: 'discard', tile: a.tile };
        const uid = this.uidOf[a.tile];
        this.discard(p, uid);
        events = [{ e: 'discard', p, tile: this.tile(uid) }];
      } else if (a.type === 'win') {
        if (o.win === undefined) throw new IllegalAction('No win available');
        clean = { type: 'win' };
        this.declareSelfWin(p);
        events = [this.endEvent()];
      } else if (a.type === 'kong') {
        const k = o.kongs?.find(x => x.kind === a.kind);
        if (!k) throw new IllegalAction('Kong not available');
        clean = { type: 'kong', kind: k.kind };
        const r = this.declareKong(p, k.kind);
        events = r.type === 'concealed'
          ? [{ e: 'kong', p, kind: k.kind, tiles: r.tiles.map(u => this.tile(u)) }]
          : [{ e: 'addkong', p, kind: k.kind, tile: this.tile(r.tiles[0]) }];
      } else throw new IllegalAction('Not allowed now');
    } else {
      if (a.type === 'pass') clean = { type: 'pass' };
      else if (a.type === 'win' && o.win !== undefined) clean = { type: 'win' };
      else if (a.type === 'pung' && o.pung) clean = { type: 'pung' };
      else if (a.type === 'kong' && o.kong) clean = { type: 'kong' };
      else if (a.type === 'chow' && Array.isArray(a.kinds) && o.chows?.some(c => c[0] === a.kinds[0] && c[1] === a.kinds[1])) clean = { type: 'chow', kinds: [a.kinds[0], a.kinds[1]] };
      else throw new IllegalAction('Claim not available');
      this.claim!.responses[p] = clean;
      events = [];
    }
    this.log.push([p, clean]);
    return events;
  }

  // Run every automatic step (deal, flowers, draws, settling a fully answered
  // claim) until a player has to decide something or the hand is over.
  advance(): GameEvent[] {
    const out: GameEvent[] = [];
    for (;;) {
      if (this.phase === 'deal') {
        const d = this.dealStep()!;
        out.push({ e: 'deal', p: d.p, n: d.tiles.length, tiles: d.tiles.map(u => this.tile(u)) });
      } else if (this.phase === 'flowers') {
        const f = this.flowerStep();
        if (f) {
          out.push({ e: 'flower', p: f.p, tile: this.tile(f.flower), src: 'hand' });
          out.push({ e: 'draw', p: f.p, tail: true, replacement: true, tile: this.tile(f.replacement) });
        } else out.push({ e: 'play', p: this.turn });
      } else if (this.phase === 'draw') {
        const d = this.drawStep()!;
        if (d.type === 'exhausted') out.push(this.endEvent());
        else if (d.type === 'flower') out.push({ e: 'flower', p: d.p, tile: this.tile(d.uid), src: d.tail ? 'tail' : 'head' });
        else out.push({ e: 'draw', p: d.p, tail: d.tail, last: this.wall.length === 0 || undefined, tile: this.tile(d.uid) });
      } else if (this.phase === 'claim' && !this.waitingOn().length) {
        const { from, uid, responses } = this.claim!;
        const r = this.resolveClaims(responses);
        if (r.type === 'win' || r.type === 'exhausted') out.push(this.endEvent());
        else if ('q' in r) {
          const m = this.melds[r.q][this.melds[r.q].length - 1];
          out.push({ e: 'claim', p: r.q, type: m.type, from, tiles: m.tiles.map(u => this.tile(u)), claimed: this.pid[uid] });
        }
      } else break;
    }
    return out;
  }

  private resultView(): ResultView | null {
    const r = this.result;
    if (!r) return null;
    return { ...r, tile: r.tile == null ? null : this.tile(r.tile) };
  }

  private endEvent(): GameEvent {
    return { e: 'end', result: this.resultView()!, scores: this.scores.slice(), hands: this.hands.map(h => h.map(u => this.tile(u))),
      seed: this.handSeed, next: { ...this.next! } };
  }

  // ---- What a seat may see ----

  // Strip an engine event down to what seat p may know. Only dealt and drawn
  // tiles are private; everything else happens face-up on the table.
  redact(ev: GameEvent, p: number): GameEvent {
    if ((ev.e === 'deal' || ev.e === 'draw') && ev.p !== p) { const { tiles: _t, tile: _u, ...rest } = ev as GameEvent & { tiles?: Tile[]; tile?: Tile }; return rest as GameEvent; }
    return ev;
  }

  private meldView(m: Meld): MeldView {
    const v: MeldView = { type: m.type, kind: m.kind, concealed: m.concealed, from: m.from, tiles: m.tiles.map(u => this.tile(u)) };
    if (m.claimed !== undefined) v.claimed = this.pid[m.claimed];
    return v;
  }

  // Everything seat p may see, and nothing else: other players' concealed tiles
  // are a count, the wall is a count. Pass p = -1 for a spectator's view.
  // What seat p may see. `all` shows every hand: for replays of finished hands only, never sent to a player mid-hand.
  view(p: number, all = false): PlayerView {
    const over = this.phase === 'over' || all;
    return {
      seat: p,
      hand: this.handCount,
      phase: this.phase,
      turn: this.turn,
      dealer: this.dealer,
      roundWind: this.roundWind,
      dealerPasses: this.dealerPasses,
      streak: this.streak,
      minFaan: this.minFaan,
      scores: this.scores.slice(),
      dice: this.dice.slice(),
      wall: { head: this.headTaken, tail: this.tailTaken, count: this.wall.length },
      seats: [0, 1, 2, 3].map(q => ({
        count: this.hands[q].length,
        ...(q === p || over ? { tiles: this.hands[q].map(u => this.tile(u)) } : {}),
        melds: this.melds[q].map(m => this.meldView(m)),
        flowers: this.flowers[q].map(u => this.tile(u)),
        discards: this.discards[q].map(u => this.tile(u)),
      })),
      justDrew: this.justDrew && this.justDrew.p === p ? this.pid[this.justDrew.uid] : null,
      lastDiscard: this.lastDiscard ? { p: this.lastDiscard.p, tile: this.pid[this.lastDiscard.uid] } : null,
      claim: this.claim ? { kind: this.claim.kind, from: this.claim.from, tile: this.tile(this.claim.uid) } : null,
      options: p >= 0 ? this.legalActions(p) : null,
      result: this.resultView(),
      commit: this.commit,
      ...(this.phase === 'over' ? { seed: this.handSeed } : {}),
    };
  }

  // ---- Saving, restoring and replaying ----

  handLog(): HandLog {
    return { v: ENGINE_VERSION, seed: this.handSeed, setup: structuredClone(this.setup!), actions: structuredClone(this.log) };
  }

  // Rebuild a hand exactly from its seed and the actions taken.
  static fromLog(log: HandLog): Game {
    const g = new Game({ seed: log.seed, minFaan: log.setup.minFaan, dealer: log.setup.dealer });
    g.roundWind = log.setup.roundWind;
    g.dealerPasses = log.setup.dealerPasses;
    g.streak = log.setup.streak;
    g.scores = log.setup.scores.slice();
    g.handCount = log.setup.handCount;
    g.startHand(log.seed);
    g.advance();
    for (const [p, a] of log.actions) { g.apply(p, a); g.advance(); }
    return g;
  }

  // The whole game as plain data, safe to JSON.stringify mid-hand.
  snapshot(): Record<string, unknown> {
    return structuredClone({ ...this }) as Record<string, unknown>;
  }

  static restore(data: Record<string, unknown>): Game {
    return Object.assign(new Game({ seed: 0 }), structuredClone(data));
  }
}
