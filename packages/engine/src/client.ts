// The table as one seat sees it. Built from a snapshot (`PlayerView`) and kept
// up to date by events; the offline table and the networked table both draw
// from this, so the client never needs the engine's hidden state.
//
// Tiles here have local ids: the wall position (0-143) each physical tile
// started at, which everyone at the table can see. A local id only gets a
// face once the server reveals that tile to this seat.
import { sha256Hex } from './rng.ts';
import { breakWallFor, takeHead, takeTail, wallSlot } from './wall.ts';
import type { WallSlot } from './wall.ts';
import type { GameEvent, Options, PlayerView, ResultView, Tile } from './protocol.ts';

export interface ClientMeld {
  type: 'chow' | 'pung' | 'kong';
  kind: number;
  concealed: boolean;
  from: number | null;
  tiles: number[];
  claimed?: number;
}

const IDENTITY = Array.from({ length: 144 }, (_, i) => i);

export class ClientTable {
  seat: number;
  handCount = 0;
  phase: PlayerView['phase'] = 'idle';
  turn = 0;
  dealer = 0;
  roundWind = 0;
  dealerPasses = 0;
  streak = 0;
  minFaan = 3;
  scores = [0, 0, 0, 0];
  dice: number[] = [];
  diceTotal = 0;
  breakWall = 0;
  wall: number[] = [];
  wallIndex = IDENTITY;
  hands: number[][] = [[], [], [], []];
  melds: ClientMeld[][] = [[], [], [], []];
  flowers: number[][] = [[], [], [], []];
  discards: number[][] = [[], [], [], []];
  justDrew: { p: number; uid: number } | null = null;
  lastDiscard: { p: number; uid: number } | null = null;
  claim: { kind: 'discard' | 'rob'; from: number; uid: number } | null = null;
  options: Options | null = null;
  result: (Omit<ResultView, 'tile'> & { tile: number | null }) | null = null;
  seed: number | string | null = null;
  commit: string | null = null;        // hash of the seed, shown before the deal
  dealChecked: boolean | null = null;  // once the hand is over: does the seed match the hash shown before it?
  discardCount = 0;

  private kinds: number[] = new Array(144).fill(-1);
  private pids: number[] = new Array(144).fill(-1);
  private local = new Map<number, number>();
  private random: () => number;

  constructor(seat: number, random: () => number = Math.random) {
    this.seat = seat;
    this.random = random;
  }

  kindOf(id: number): number { return this.kinds[id]; }
  pidOf(id: number): number { return this.pids[id]; }
  idOf(pid: number): number | undefined { return this.local.get(pid); }
  seatWind(p: number): number { return (p - this.dealer + 4) % 4; }
  get handInRound(): number { return (this.dealerPasses % 4) + 1; }
  wallSlot(id: number): WallSlot { return wallSlot(id, this.diceTotal, this.breakWall); }

  private bind(id: number, t: Tile): number {
    this.pids[id] = t[0];
    this.kinds[id] = t[1];
    this.local.set(t[0], id);
    return id;
  }

  // A tile in seat p's hand is shown. If this seat never saw it, any of p's
  // unknown tiles stands in for it: hands are private, so which one is not known.
  private reveal(p: number, t: Tile): number {
    const known = this.local.get(t[0]);
    if (known !== undefined) return known;
    const hidden = this.hands[p].filter(id => this.pids[id] < 0);
    if (!hidden.length) throw new Error('Out of step with the table');
    return this.bind(hidden[Math.floor(this.random() * hidden.length)], t);
  }

  private take(tail: boolean): number {
    return tail ? takeTail(this.wall, k => k) : takeHead(this.wall);
  }

  private fromHand(p: number, t: Tile): number {
    const id = this.reveal(p, t);
    this.hands[p].splice(this.hands[p].indexOf(id), 1);
    return id;
  }

  private resetHand(): void {
    this.kinds = new Array(144).fill(-1);
    this.pids = new Array(144).fill(-1);
    this.local = new Map();
    this.hands = [[], [], [], []];
    this.melds = [[], [], [], []];
    this.flowers = [[], [], [], []];
    this.discards = [[], [], [], []];
    this.justDrew = null;
    this.lastDiscard = null;
    this.claim = null;
    this.options = null;
    this.result = null;
    this.seed = null;
    this.commit = null;
    this.dealChecked = null;
    this.discardCount = 0;
  }

  private setDice(dice: number[]): void {
    this.dice = dice.slice();
    this.diceTotal = dice.reduce((a, b) => a + b, 0);
    this.breakWall = breakWallFor(this.dealer, this.diceTotal);
  }

  apply(ev: GameEvent): void {
    switch (ev.e) {
      case 'start':
        this.resetHand();
        this.commit = ev.commit ?? null;
        this.handCount = ev.hand;
        this.dealer = ev.dealer;
        this.roundWind = ev.roundWind;
        this.dealerPasses = ev.dealerPasses;
        this.streak = ev.streak;
        this.minFaan = ev.minFaan;
        this.scores = ev.scores.slice();
        this.setDice(ev.dice);
        this.wall = IDENTITY.slice();
        this.turn = ev.dealer;
        this.phase = 'deal';
        break;
      case 'deal':
        for (let i = 0; i < ev.n; i++) {
          const id = this.take(false);
          this.hands[ev.p].push(id);
          if (ev.tiles) this.bind(id, ev.tiles[i]);
        }
        break;
      case 'flower':
        if (ev.src === 'hand') { this.phase = 'flowers'; this.flowers[ev.p].push(this.fromHand(ev.p, ev.tile)); }
        else this.flowers[ev.p].push(this.bind(this.take(ev.src === 'tail'), ev.tile));
        break;
      case 'draw': {
        const id = this.take(ev.tail);
        this.hands[ev.p].push(id);
        if (ev.tile) this.bind(id, ev.tile);
        if (!ev.replacement) { this.justDrew = { p: ev.p, uid: id }; this.turn = ev.p; this.phase = 'discard'; }
        break;
      }
      case 'play':
        this.turn = ev.p;
        this.justDrew = null;
        this.phase = 'discard';
        break;
      case 'discard': {
        const id = this.fromHand(ev.p, ev.tile);
        this.discards[ev.p].push(id);
        this.lastDiscard = { p: ev.p, uid: id };
        this.claim = { kind: 'discard', from: ev.p, uid: id };
        this.justDrew = null;
        this.discardCount++;
        this.phase = 'claim';
        break;
      }
      case 'claim': {
        const claimed = this.local.get(ev.claimed)!;
        this.discards[ev.from].pop();
        const tiles = ev.tiles.map(t => (t[0] === ev.claimed ? claimed : this.fromHand(ev.p, t)));
        this.melds[ev.p].push({ type: ev.type, kind: ev.tiles[0][1], concealed: false, from: ev.from, tiles, claimed });
        this.lastDiscard = null;
        this.claim = null;
        this.justDrew = null;
        this.turn = ev.p;
        this.phase = ev.type === 'kong' ? 'draw' : 'discard';
        break;
      }
      case 'kong':
        this.melds[ev.p].push({ type: 'kong', kind: ev.kind, concealed: true, from: null, tiles: ev.tiles.map(t => this.fromHand(ev.p, t)) });
        this.justDrew = null;
        this.phase = 'draw';
        break;
      case 'addkong': {
        const id = this.fromHand(ev.p, ev.tile);
        const meld = this.melds[ev.p].find(m => m.type === 'pung' && m.kind === ev.kind)!;
        meld.type = 'kong';
        meld.tiles.push(id);
        this.justDrew = null;
        this.phase = 'draw';
        break;
      }
      case 'end': {
        const r = ev.result;
        let tileId: number | null = null;
        if (r.type === 'win' && r.tile) {
          if (!r.selfDraw) {
            // The winning tile leaves the discards (or the robbed kong) for the winner's hand.
            tileId = this.local.get(r.tile[0])!;
            if (r.robbed) {
              const meld = this.melds[r.from!].find(m => m.tiles.includes(tileId!))!;
              meld.type = 'pung';
              meld.tiles.splice(meld.tiles.indexOf(tileId), 1);
            } else this.discards[r.from!].pop();
            this.hands[r.winner!].push(tileId);
          }
        }
        ev.hands.forEach((tiles, q) => { for (const t of tiles) this.reveal(q, t); });
        if (r.type === 'win' && r.tile) tileId = this.local.get(r.tile[0])!;
        this.result = { ...r, tile: tileId };
        this.scores = ev.scores.slice();
        this.seed = ev.seed;
        this.dealChecked = this.commit ? sha256Hex(String(ev.seed)) === this.commit : null;
        this.claim = null;
        this.options = null;
        this.phase = 'over';
        break;
      }
    }
  }

  // Rebuild the table from a snapshot, on joining or after missing an event.
  static fromView(v: PlayerView, random: () => number = Math.random): ClientTable {
    const t = new ClientTable(v.seat, random);
    t.handCount = v.hand;
    t.phase = v.phase;
    t.turn = v.turn;
    t.dealer = v.dealer;
    t.roundWind = v.roundWind;
    t.dealerPasses = v.dealerPasses;
    t.streak = v.streak;
    t.minFaan = v.minFaan;
    t.scores = v.scores.slice();
    if (v.dice.length) t.setDice(v.dice);
    t.commit = v.commit ?? null;
    if (v.seed !== undefined) { t.seed = v.seed; t.dealChecked = t.commit ? sha256Hex(String(v.seed)) === t.commit : null; }
    // Which wall positions are left follows from how many tiles came off each end.
    const wall = IDENTITY.slice();
    for (let i = 0; i < v.wall.tail; i++) takeTail(wall, k => k);
    wall.splice(0, v.wall.head);
    t.wall = v.phase === 'idle' ? [] : wall;
    const left = new Set(t.wall);
    const pool = IDENTITY.filter(k => !left.has(k));
    const place = (tile?: Tile): number => { const id = pool.shift()!; if (tile) t.bind(id, tile); return id; };
    v.seats.forEach((s, q) => {
      t.flowers[q] = s.flowers.map(place);
      t.discards[q] = s.discards.map(place);
      t.melds[q] = s.melds.map(m => {
        const tiles = m.tiles.map(place);
        return { type: m.type, kind: m.kind, concealed: m.concealed, from: m.from, tiles,
          ...(m.claimed !== undefined ? { claimed: t.local.get(m.claimed) } : {}) };
      });
      t.hands[q] = s.tiles ? s.tiles.map(place) : Array.from({ length: s.count }, () => place());
      t.discardCount += s.discards.length;
    });
    if (v.justDrew !== null) t.justDrew = { p: v.seat, uid: t.local.get(v.justDrew)! };
    else if (v.phase === 'discard' && v.turn !== v.seat && t.hands[v.turn].length % 3 === 2) {
      // Another player holds a drawn tile; which one is not known, so show the last.
      t.justDrew = { p: v.turn, uid: t.hands[v.turn][t.hands[v.turn].length - 1] };
    }
    if (v.lastDiscard) t.lastDiscard = { p: v.lastDiscard.p, uid: t.local.get(v.lastDiscard.tile)! };
    if (v.claim) t.claim = { kind: v.claim.kind, from: v.claim.from, uid: t.local.get(v.claim.tile[0])! };
    t.options = v.options;
    if (v.result) t.result = { ...v.result, tile: v.result.tile ? t.local.get(v.result.tile[0]) ?? null : null };
    return t;
  }
}
