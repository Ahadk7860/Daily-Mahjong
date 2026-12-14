// American mahjong rules engine. Same shape as the Hong Kong one (game.ts): no
// DOM, no timers, a hand is its seed plus the ordered actions the players took,
// and the same class runs on the server and in the browser.
//
// What is different about the game:
//  - 152 tiles: the 136 suit, wind and dragon tiles, 8 flowers and 8 jokers.
//  - East is dealt 14 tiles and the others 13; flowers stay in the hand.
//  - Before play, the Charleston: three passes (right, across, left), a second
//    three (left, across, right) if all four players want it, and a courtesy
//    pass across. Jokers are never passed.
//  - No chows. A discard may be called for a pung, kong, quint or sextet, by
//    anyone, with jokers from the hand filling in; or for Mahjong.
//  - A joker in anyone's exposure can be traded for the tile it stands for, on your turn.
//  - A hand wins only if it is on the card (card.ts).
import { isWideSeed, seedStream, sha256Hex, step } from '../rng.ts';
import type { Tile } from '../protocol.ts';
import { AM_TILES, JOKER, amKindOf, faceOf } from './tiles.ts';
import { callFits, findWin } from './card.ts';
import type { CardWin, Exposure } from './card.ts';
import { AM_ENGINE_VERSION } from './protocol.ts';
import type { AmAction, AmEvent, AmHandLog, AmHandSetup, AmOptions, AmResultView, AmView, Direction } from './protocol.ts';

export class IllegalAmAction extends Error {}

export interface AmMeld { face: number; tiles: number[]; from: number; claimed: number }

interface ClaimOption { win?: CardWin; calls?: { size: number; minJokers: number; maxJokers: number }[] }
interface AmClaim { from: number; uid: number; options: (ClaimOption | null)[]; responses: (AmAction | null)[] }
interface AmResult { type: 'win' | 'draw'; winner?: number; from?: number | null; selfDraw?: boolean; tile?: number | null;
  hand?: string; value?: number; jokerless?: boolean; parts?: [string, number][]; faan?: number; unit?: number; deltas: number[]; scoring?: 'tournament' }

interface Charleston {
  stage: 'pass' | 'vote' | 'courtesy';
  step: number;                              // 0-5, then 6 for the courtesy pass
  picks: (number[] | null)[];                // uids each seat has put forward
  votes: (boolean | null)[];
}

// The six passes: who each seat hands to (seats ahead in turn order), and whether tiles may be passed on unseen.
const STEPS: { dir: Direction; d: number; blind: boolean }[] = [
  { dir: 'right', d: 1, blind: false }, { dir: 'across', d: 2, blind: false }, { dir: 'left', d: 3, blind: true },
  { dir: 'left', d: 3, blind: false }, { dir: 'across', d: 2, blind: false }, { dir: 'right', d: 1, blind: true },
];
const COURTESY = 6;

export type AmScoring = 'table' | 'tournament';
export interface AmGameOptions { seed?: number | string; dealer?: number; charleston?: boolean; scoring?: AmScoring }

export class AmericanGame {
  readonly variant = 'american';
  rngState: number;
  minFaan = 0;                 // kept so code written for either game can read it
  roundWind = 0;
  dealer: number;
  charlestonOn: boolean;
  scoring: AmScoring;          // 'tournament': points for the event's standings instead of payments between players
  scores = [0, 0, 0, 0];
  phase: AmView['phase'] = 'idle';
  handCount = 0;

  handSeed: number | string = 0;
  commit: string | null = null;
  setup: AmHandSetup | null = null;
  log: [number, AmAction][] = [];
  dice: number[] = [];
  wall: number[] = [];
  pid: number[] = [];
  uidOf: number[] = [];
  hands: number[][] = [[], [], [], []];
  melds: AmMeld[][] = [[], [], [], []];
  discards: number[][] = [[], [], [], []];
  turn = 0;
  justDrew: { p: number; uid: number } | null = null;
  lastDiscard: { p: number; uid: number } | null = null;
  claim: AmClaim | null = null;
  ch: Charleston | null = null;
  result: AmResult | null = null;
  next: { dealer: number } | null = null;
  discardCount = 0;
  dealQueue: [number, number][] = [];
  disconnected: number[] = [];

  constructor(opts: AmGameOptions = {}) {
    this.rngState = (typeof opts.seed === 'number' ? opts.seed : Math.floor(Math.random() * 2 ** 32)) >>> 0;
    this.dealer = opts.dealer ?? 0;
    this.charlestonOn = opts.charleston ?? true;
    this.scoring = opts.scoring ?? 'table';
  }

  private rand(): number {
    const r = step(this.rngState);
    this.rngState = r.state;
    return r.value;
  }

  tile(uid: number): Tile { return [this.pid[uid], amKindOf(uid)]; }
  private face(uid: number): number { return faceOf(amKindOf(uid)); }

  // The concealed tiles of seat p by what they mean; jokers are counted under JOKER.
  counts(p: number, extraUid: number | null = null): number[] {
    const c = new Array<number>(36).fill(0);
    for (const u of this.hands[p]) c[this.face(u)]++;
    if (extraUid !== null) c[this.face(extraUid)]++;
    return c;
  }

  exposures(p: number): Exposure[] { return this.melds[p].map(m => ({ face: m.face, n: m.tiles.length })); }

  // ---- Hand set-up ----

  startHand(seed?: number | string): AmEvent {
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
    this.setup = { dealer: this.dealer, scores: this.scores.slice(), handCount: this.handCount, ...(this.charlestonOn ? {} : { charleston: false }), ...(this.scoring === 'tournament' ? { scoring: 'tournament' as const } : {}) };
    this.log = [];
    const shuffled = (): number[] => {
      const a = Array.from({ length: AM_TILES }, (_, i) => i);
      for (let i = AM_TILES - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    this.wall = shuffled();
    this.dice = [0, 0].map(() => 1 + Math.floor(rand() * 6));
    // A fresh public id for every tile, so an id says nothing about the face.
    this.pid = shuffled();
    this.uidOf = new Array(AM_TILES);
    this.pid.forEach((id, uid) => { this.uidOf[id] = uid; });
    this.hands = [[], [], [], []];
    this.melds = [[], [], [], []];
    this.discards = [[], [], [], []];
    this.turn = this.dealer;
    this.justDrew = null;
    this.lastDiscard = null;
    this.claim = null;
    this.ch = null;
    this.result = null;
    this.next = null;
    this.discardCount = 0;
    this.handCount++;
    this.phase = 'deal';
    this.dealQueue = [];
    for (let round = 0; round < 3; round++) for (let i = 0; i < 4; i++) this.dealQueue.push([(this.dealer + i) % 4, 4]);
    for (let i = 0; i < 4; i++) this.dealQueue.push([(this.dealer + i) % 4, 1]);
    this.dealQueue.push([this.dealer, 1]);
    return { e: 'start', variant: 'american', hand: this.handCount, dealer: this.dealer, dice: this.dice.slice(), scores: this.scores.slice(),
      ...(this.commit ? { commit: this.commit } : {}) };
  }

  nextHand(seed?: number | string): AmEvent {
    if (this.next) this.dealer = this.next.dealer;
    this.next = null;
    return this.startHand(seed);
  }

  // ---- The Charleston ----

  private openStep(stepNo: number): AmEvent {
    this.ch = { stage: stepNo === COURTESY ? 'courtesy' : 'pass', step: stepNo, picks: [null, null, null, null], votes: [null, null, null, null] };
    this.phase = 'charleston';
    const s = STEPS[stepNo];
    return { e: 'charleston', step: stepNo, dir: s ? s.dir : 'across', blind: s ? s.blind : false };
  }

  // Move the tiles of a finished pass. A blind pass forwards tiles unseen: every packet is as large
  // as the largest pick at the table, and a seat that picked fewer makes its packet up from the top
  // of the packet handed to it.
  private resolvePass(): AmEvent {
    const ch = this.ch!;
    const picks = ch.picks.map(x => x ?? []);
    const gave: number[][] = [[], [], [], []], got: number[][] = [[], [], [], []];
    if (ch.stage === 'courtesy') {
      for (const p of [0, 1]) {
        const q = p + 2, n = Math.min(picks[p].length, picks[q].length);
        gave[p] = picks[p].slice(0, n); got[q] = gave[p];
        gave[q] = picks[q].slice(0, n); got[p] = gave[q];
      }
    } else {
      const { d } = STEPS[ch.step];
      const size = Math.max(...picks.map(x => x.length));
      const done = new Set<number>();
      for (let start = 0; start < 4; start++) {
        if (done.has(start)) continue;
        // Walk each ring of seats from a seat that filled its own packet.
        const ring: number[] = [];
        for (let p = start; !ring.includes(p); p = (p + d) % 4) ring.push(p);
        const lead = ring.findIndex(p => picks[p].length === size);
        let packet: number[] = [];
        for (let i = 0; i < ring.length; i++) {
          const p = ring[(lead + i) % ring.length];
          const forward = i === 0 ? [] : packet.slice(0, size - picks[p].length);
          if (i > 0) got[p] = packet.slice(forward.length);
          gave[p] = picks[p].slice();
          packet = [...picks[p], ...forward];
          done.add(p);
        }
        got[ring[lead % ring.length]] = packet.slice();
        // The seat that led receives the last packet whole: it passed only its own tiles.
      }
    }
    for (let p = 0; p < 4; p++) {
      this.hands[p] = this.hands[p].filter(u => !gave[p].includes(u));
      this.hands[p].push(...got[p]);
    }
    const s = STEPS[ch.step];
    return { e: 'passed', step: ch.step, dir: s ? s.dir : 'across',
      seats: [0, 1, 2, 3].map(p => ({ gave: gave[p].map(u => this.tile(u)), got: got[p].map(u => this.tile(u)), n: got[p].length })) };
  }

  private beginPlay(): AmEvent {
    this.ch = null;
    this.turn = this.dealer;
    this.phase = 'discard';
    this.justDrew = null;
    return { e: 'play', p: this.turn };
  }

  // ---- Play ----

  private winFor(p: number, extraUid: number | null): CardWin | null {
    return findWin(this.counts(p, extraUid), this.exposures(p));
  }

  private discard(p: number, uid: number): void {
    this.hands[p].splice(this.hands[p].indexOf(uid), 1);
    this.discards[p].push(uid);
    this.lastDiscard = { p, uid };
    this.justDrew = null;
    this.discardCount++;
    const face = this.face(uid);
    const options: (ClaimOption | null)[] = [0, 1, 2, 3].map(q => {
      if (q === p || face === JOKER) return null;          // a discarded joker is dead: nobody may take it
      const o: ClaimOption = {};
      const win = this.winFor(q, uid);
      if (win) o.win = win;
      if (this.wall.length) {
        const c = this.counts(q), ex = this.exposures(q);
        const calls: NonNullable<ClaimOption['calls']> = [];
        for (let size = 3; size <= 6; size++) {
          const fromHand = size - 1;
          if (c[face] + c[JOKER] < fromHand) continue;
          if (!callFits(face, size, ex)) continue;
          calls.push({ size, minJokers: Math.max(0, fromHand - c[face]), maxJokers: Math.min(c[JOKER], fromHand) });
        }
        if (calls.length) o.calls = calls;
      }
      return o.win || o.calls ? o : null;
    });
    this.claim = { from: p, uid, options, responses: [null, null, null, null] };
    this.phase = 'claim';
  }

  // Mahjong beats a call; between equal claims the seat next in turn after the discarder wins.
  private resolveClaims(): AmEvent | null {
    const { from, uid, options, responses } = this.claim!;
    let chosen: { q: number; a: AmAction } | null = null;
    for (let s = 1; s <= 3; s++) {
      const q = (from + s) % 4, a = responses[q];
      if (!a || !options[q] || a.type === 'pass') continue;
      if (a.type === 'win' && (!chosen || chosen.a.type !== 'win')) chosen = { q, a };
      else if (a.type === 'call' && !chosen) chosen = { q, a };
    }
    this.claim = null;
    if (!chosen) {
      this.turn = (from + 1) % 4;
      this.phase = 'draw';
      return null;
    }
    const q = chosen.q;
    this.discards[from].pop();
    this.lastDiscard = null;
    if (chosen.a.type === 'win') {
      this.hands[q].push(uid);
      this.finishWin(q, options[q]!.win!, from, uid);
      return this.endEvent();
    }
    const a = chosen.a as Extract<AmAction, { type: 'call' }>;
    const face = this.face(uid);
    const take = (f: number): number => { const i = this.hands[q].findIndex(u => this.face(u) === f); return this.hands[q].splice(i, 1)[0]; };
    const tiles: number[] = [uid];
    for (let i = 0; i < a.size - 1 - a.jokers; i++) tiles.push(take(face));
    for (let i = 0; i < a.jokers; i++) tiles.push(take(JOKER));
    this.melds[q].push({ face, tiles, from, claimed: uid });
    this.turn = q;
    this.justDrew = null;
    this.phase = 'discard';
    return { e: 'expose', p: q, from, face, tiles: tiles.map(u => this.tile(u)), claimed: this.pid[uid] };
  }

  private finishDraw(): void {
    this.phase = 'over';
    // Tournament scoring: a wall game gives every player 10 points.
    const deltas = this.scoring === 'tournament' ? [10, 10, 10, 10] : [0, 0, 0, 0];
    for (let q = 0; q < 4; q++) this.scores[q] += deltas[q];
    this.result = { type: 'draw', deltas, ...(this.scoring === 'tournament' ? { scoring: 'tournament' as const } : {}) };
    this.next = { dealer: (this.dealer + 1) % 4 };
  }

  // The card gives the hand's points. On a discard the discarder pays double and the others
  // single; a self-picked hand is paid double by everyone. A hand made with no jokers at all
  // doubles again, unless it is a pairs-and-singles hand, which can never hold one.
  private finishWin(winner: number, win: CardWin, from: number | null, uid: number | null): void {
    const jokerless = win.variant.jokerable && ![...this.hands[winner], ...this.melds[winner].flatMap(m => m.tiles)].some(u => this.face(u) === JOKER);
    const unit = win.hand.value * (jokerless ? 2 : 1);
    const deltas = [0, 0, 0, 0];
    const parts: [string, number][] = [[`${win.hand.section} ${win.hand.id}`, win.hand.value]];
    if (this.scoring === 'tournament') {
      // Tournament scoring, as American tournaments are run: the winner scores the hand's value,
      // plus 10 for a self-picked hand and 20 for one with no jokers (pairs-and-singles hands aside).
      // Nobody pays; the thrower alone loses points, more the more the winner had already shown:
      // 10 against no or one exposure, 20 against two, 25 against three or more.
      deltas[winner] = win.hand.value + (from === null ? 10 : 0) + (jokerless ? 20 : 0);
      if (from === null) parts.push(['Self-picked', 10]);
      if (jokerless) parts.push(['No jokers', 20]);
      if (from !== null) {
        const shown = this.melds[winner].length;
        deltas[from] = -(shown >= 3 ? 25 : shown === 2 ? 20 : 10);
      }
    } else {
      for (let q = 0; q < 4; q++) {
        if (q === winner) continue;
        const pay = unit * (from === null || q === from ? 2 : 1);
        deltas[q] -= pay; deltas[winner] += pay;
      }
      if (jokerless) parts.push(['No jokers: doubled', win.hand.value]);
    }
    for (let q = 0; q < 4; q++) this.scores[q] += deltas[q];
    this.phase = 'over';
    this.result = { type: 'win', winner, from, selfDraw: from === null, tile: uid, hand: win.hand.id, value: win.hand.value, jokerless, parts, faan: unit, unit, deltas, ...(this.scoring === 'tournament' ? { scoring: 'tournament' as const } : {}) };
    this.next = { dealer: (this.dealer + 1) % 4 };
  }

  // ---- Actions ----

  legalActions(p: number): AmOptions | null {
    if (this.phase === 'charleston' && this.ch) {
      const ch = this.ch;
      if (ch.stage === 'vote') return ch.votes[p] === null ? { vote: true } : null;
      if (ch.picks[p]) return null;
      const s = STEPS[ch.step];
      const tiles = this.hands[p].filter(u => this.face(u) !== JOKER).map(u => this.pid[u]);
      const loose = ch.stage === 'courtesy' || s.blind;
      return { charleston: { step: ch.step, dir: s ? s.dir : 'across', min: loose ? 0 : 3, max: 3, blind: !!s?.blind, tiles } };
    }
    if (this.phase === 'discard' && this.turn === p) {
      const o: AmOptions = { discard: this.hands[p].map(u => this.pid[u]) };
      const win = this.winFor(p, null);
      if (win) { o.win = win.hand.value; o.hand = win.hand.id; }
      const swaps: NonNullable<AmOptions['swaps']> = [];
      const seen = new Set<number>();
      for (const u of this.hands[p]) {
        const f = this.face(u);
        if (f === JOKER || seen.has(f)) continue;
        seen.add(f);
        for (let seat = 0; seat < 4; seat++) this.melds[seat].forEach((m, meld) => {
          if (m.face === f && m.tiles.some(t => this.face(t) === JOKER)) swaps.push({ tile: this.pid[u], seat, meld });
        });
      }
      if (swaps.length) o.swaps = swaps;
      return o;
    }
    if (this.phase === 'claim' && this.claim) {
      const c = this.claim.options[p];
      if (!c || this.claim.responses[p]) return null;
      const o: AmOptions = { pass: true };
      if (c.win) { o.win = c.win.hand.value; o.hand = c.win.hand.id; }
      if (c.calls) o.calls = c.calls;
      return o;
    }
    return null;
  }

  // The move made for a player who runs out of time.
  defaultAction(p: number): AmAction | null {
    const o = this.legalActions(p);
    if (!o) return null;
    if (o.vote) return { type: 'vote', go: false };
    if (o.charleston) return { type: 'pass3', tiles: o.charleston.min ? o.charleston.tiles.slice(-3) : [] };
    if (o.discard) {
      const hand = this.hands[p];
      const drawn = this.justDrew && this.justDrew.p === p ? this.justDrew.uid : hand[hand.length - 1];
      // Never throw a joker away for someone who is not looking.
      const uid = this.face(drawn) !== JOKER ? drawn : hand.find(u => this.face(u) !== JOKER) ?? drawn;
      return { type: 'discard', tile: this.pid[uid] };
    }
    return { type: 'pass' };
  }

  waitingOn(): number[] {
    if (this.phase === 'discard') return [this.turn];
    if (this.phase === 'charleston' || this.phase === 'claim') return [0, 1, 2, 3].filter(q => this.legalActions(q));
    return [];
  }

  autoPlay(): AmEvent[] {
    const out: AmEvent[] = [];
    for (const p of this.waitingOn()) {
      if (!this.disconnected.includes(p)) continue;
      out.push(...this.apply(p, this.defaultAction(p)!));
    }
    return out;
  }

  // Validate and apply one action. Anything not in legalActions(p) throws.
  apply(p: number, a: AmAction): AmEvent[] {
    const o = this.legalActions(p);
    if (!o || !a || typeof a !== 'object') throw new IllegalAmAction('Not your move');
    let events: AmEvent[] = [];
    let clean: AmAction;
    if (o.vote) {
      if (a.type !== 'vote') throw new IllegalAmAction('Answer the vote first');
      clean = { type: 'vote', go: !!a.go };
      this.ch!.votes[p] = clean.go;
    } else if (o.charleston) {
      const c = o.charleston;
      if (a.type !== 'pass3' || !Array.isArray(a.tiles)) throw new IllegalAmAction('Choose tiles to pass');
      const tiles = [...new Set(a.tiles)];
      if (tiles.length !== a.tiles.length || tiles.length < c.min || tiles.length > c.max || tiles.some(t => !c.tiles.includes(t))) throw new IllegalAmAction('Those tiles cannot be passed');
      clean = { type: 'pass3', tiles };
      this.ch!.picks[p] = tiles.map(t => this.uidOf[t]);
    } else if (this.phase === 'discard') {
      if (a.type === 'discard') {
        if (!Number.isInteger(a.tile) || !o.discard!.includes(a.tile)) throw new IllegalAmAction('Tile not in hand');
        clean = { type: 'discard', tile: a.tile };
        const uid = this.uidOf[a.tile];
        this.discard(p, uid);
        events = [{ e: 'discard', p, tile: this.tile(uid) }];
      } else if (a.type === 'win') {
        const win = this.winFor(p, null);
        if (!win) throw new IllegalAmAction('That hand is not on the card');
        clean = { type: 'win' };
        this.finishWin(p, win, null, this.justDrew ? this.justDrew.uid : null);
        events = [this.endEvent()];
      } else if (a.type === 'swap') {
        const s = o.swaps?.find(x => x.tile === a.tile && x.seat === a.seat && x.meld === a.meld);
        if (!s) throw new IllegalAmAction('No joker to trade there');
        clean = { type: 'swap', tile: s.tile, seat: s.seat, meld: s.meld };
        const uid = this.uidOf[s.tile];
        const m = this.melds[s.seat][s.meld];
        const j = m.tiles.findIndex(t => this.face(t) === JOKER);
        const joker = m.tiles[j];
        m.tiles[j] = uid;
        this.hands[p][this.hands[p].indexOf(uid)] = joker;
        if (this.justDrew?.uid === uid) this.justDrew = null;
        events = [{ e: 'swap', p, seat: s.seat, meld: s.meld, tile: this.tile(uid), joker: this.tile(joker) }];
      } else throw new IllegalAmAction('Not allowed now');
    } else {
      const c = this.claim!.options[p]!;
      if (a.type === 'pass') clean = { type: 'pass' };
      else if (a.type === 'win' && c.win) clean = { type: 'win' };
      else if (a.type === 'call' && c.calls?.some(x => x.size === a.size && Number.isInteger(a.jokers) && a.jokers >= x.minJokers && a.jokers <= x.maxJokers)) clean = { type: 'call', size: a.size, jokers: a.jokers };
      else throw new IllegalAmAction('Claim not available');
      this.claim!.responses[p] = clean;
    }
    this.log.push([p, clean]);
    return events;
  }

  // Run every automatic step until a player has to decide something or the hand is over.
  advance(): AmEvent[] {
    const out: AmEvent[] = [];
    for (;;) {
      if (this.phase === 'deal') {
        const [p, n] = this.dealQueue.shift()!;
        const tiles = this.wall.splice(0, n);
        this.hands[p].push(...tiles);
        out.push({ e: 'deal', p, n, tiles: tiles.map(u => this.tile(u)) });
        if (!this.dealQueue.length) out.push(this.charlestonOn ? this.openStep(0) : this.beginPlay());
      } else if (this.phase === 'charleston' && !this.waitingOn().length) {
        const ch = this.ch!;
        if (ch.stage === 'vote') {
          const go = ch.votes.every(Boolean);
          out.push({ e: 'voted', go });
          out.push(this.openStep(go ? 3 : COURTESY));
        } else {
          out.push(this.resolvePass());
          if (ch.step === 2) { ch.stage = 'vote'; out.push({ e: 'ask' }); }
          else if (ch.step === COURTESY) out.push(this.beginPlay());
          else out.push(this.openStep(ch.step === 5 ? COURTESY : ch.step + 1));
        }
      } else if (this.phase === 'draw') {
        if (!this.wall.length) { this.finishDraw(); out.push(this.endEvent()); continue; }
        const uid = this.wall.shift()!;
        const p = this.turn;
        this.hands[p].push(uid);
        this.justDrew = { p, uid };
        this.phase = 'discard';
        out.push({ e: 'draw', p, tile: this.tile(uid) });
      } else if (this.phase === 'claim' && !this.waitingOn().length) {
        const ev = this.resolveClaims();
        if (ev) out.push(ev);
      } else break;
    }
    return out;
  }

  private resultView(): AmResultView | null {
    const r = this.result;
    if (!r) return null;
    return { ...r, tile: r.tile == null ? null : this.tile(r.tile) };
  }

  private endEvent(): AmEvent {
    return { e: 'end', result: this.resultView()!, scores: this.scores.slice(), hands: this.hands.map(h => h.map(u => this.tile(u))),
      seed: this.handSeed, next: { ...this.next! } };
  }

  // ---- What a seat may see ----

  redact(ev: AmEvent, p: number): AmEvent {
    if ((ev.e === 'deal' || ev.e === 'draw') && ev.p !== p) { const { tiles: _t, tile: _u, ...rest } = ev as AmEvent & { tiles?: Tile[]; tile?: Tile }; return rest as AmEvent; }
    if (ev.e === 'passed') return { ...ev, seats: ev.seats.map((s, q) => (q === p ? s : { n: s.n })) };
    return ev;
  }

  view(p: number, all = false): AmView {
    const over = this.phase === 'over' || all;
    const ch = this.ch;
    const s = ch ? STEPS[ch.step] : null;
    return {
      variant: 'american',
      seat: p,
      hand: this.handCount,
      phase: this.phase,
      turn: this.turn,
      dealer: this.dealer,
      scores: this.scores.slice(),
      dice: this.dice.slice(),
      wall: { count: this.wall.length },
      seats: [0, 1, 2, 3].map(q => ({
        count: this.hands[q].length,
        ...(q === p || over ? { tiles: this.hands[q].map(u => this.tile(u)) } : {}),
        melds: this.melds[q].map(m => ({ face: m.face, tiles: m.tiles.map(u => this.tile(u)), from: m.from, claimed: this.pid[m.claimed] })),
        discards: this.discards[q].map(u => this.tile(u)),
      })),
      justDrew: this.justDrew && this.justDrew.p === p ? this.pid[this.justDrew.uid] : null,
      lastDiscard: this.lastDiscard ? { p: this.lastDiscard.p, tile: this.pid[this.lastDiscard.uid] } : null,
      claim: this.claim ? { from: this.claim.from, tile: this.tile(this.claim.uid) } : null,
      charleston: ch && this.phase === 'charleston' ? { stage: ch.stage, step: ch.step, dir: s ? s.dir : 'across', blind: !!s?.blind, waiting: this.waitingOn() } : null,
      options: p >= 0 ? this.legalActions(p) : null,
      result: this.resultView(),
      commit: this.commit,
      ...(this.phase === 'over' ? { seed: this.handSeed } : {}),
    };
  }

  // Tiles seat p can see, by face: its own hand, every discard and every exposure.
  seenCounts(p: number): number[] {
    const c = this.counts(p);
    for (let q = 0; q < 4; q++) {
      for (const u of this.discards[q]) c[this.face(u)]++;
      for (const m of this.melds[q]) for (const u of m.tiles) c[this.face(u)]++;
    }
    return c;
  }

  // ---- Saving, restoring and replaying ----

  handLog(): AmHandLog {
    return { v: AM_ENGINE_VERSION, variant: 'american', seed: this.handSeed, setup: structuredClone(this.setup!), actions: structuredClone(this.log) };
  }

  static fromLog(log: AmHandLog): AmericanGame {
    const g = new AmericanGame({ seed: log.seed, dealer: log.setup.dealer, charleston: log.setup.charleston !== false, scoring: log.setup.scoring ?? 'table' });
    g.scores = log.setup.scores.slice();
    g.handCount = log.setup.handCount;
    g.startHand(log.seed);
    g.advance();
    for (const [p, a] of log.actions) { g.apply(p, a); g.advance(); }
    return g;
  }

  snapshot(): Record<string, unknown> {
    return structuredClone({ ...this }) as Record<string, unknown>;
  }

  static restore(data: Record<string, unknown>): AmericanGame {
    return Object.assign(new AmericanGame({ seed: 0 }), structuredClone(data));
  }
}
