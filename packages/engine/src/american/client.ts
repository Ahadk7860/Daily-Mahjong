// The American table as one seat sees it: built from a snapshot and kept up to
// date by events. Tiles are [public id, kind]; other players' concealed tiles
// are only a count.
import { sha256Hex } from '../rng.ts';
import type { Tile } from '../protocol.ts';
import { AM_TILES } from './tiles.ts';
import type { AmEvent, AmMeldView, AmOptions, AmResultView, AmView } from './protocol.ts';

export interface AmClientSeat { count: number; tiles: Tile[]; melds: AmMeldView[]; discards: Tile[] }

export class AmClientTable {
  seat: number;
  handCount = 0;
  phase: AmView['phase'] = 'idle';
  turn = 0;
  dealer = 0;
  scores = [0, 0, 0, 0];
  dice: number[] = [];
  wallCount = 0;
  seats: AmClientSeat[] = [0, 1, 2, 3].map(() => ({ count: 0, tiles: [], melds: [], discards: [] }));
  justDrew: number | null = null;
  lastDiscard: { p: number; tile: number } | null = null;
  claim: { from: number; tile: Tile } | null = null;
  charleston: AmView['charleston'] = null;
  lastPass: { step: number; got: Tile[] } | null = null;   // what the latest pass brought this seat
  options: AmOptions | null = null;
  result: AmResultView | null = null;
  seed: number | string | null = null;
  commit: string | null = null;
  dealChecked: boolean | null = null;
  discardCount = 0;

  constructor(seat: number) { this.seat = seat; }

  seatWind(p: number): number { return (p - this.dealer + 4) % 4; }

  private drop(p: number, pid: number): void {
    const s = this.seats[p];
    s.count--;
    const i = s.tiles.findIndex(t => t[0] === pid);
    if (i >= 0) s.tiles.splice(i, 1);
  }

  apply(ev: AmEvent): void {
    switch (ev.e) {
      case 'start':
        this.seats = [0, 1, 2, 3].map(() => ({ count: 0, tiles: [], melds: [], discards: [] }));
        this.handCount = ev.hand;
        this.dealer = ev.dealer;
        this.turn = ev.dealer;
        this.scores = ev.scores.slice();
        this.dice = ev.dice.slice();
        this.commit = ev.commit ?? null;
        this.wallCount = AM_TILES;
        this.justDrew = null; this.lastDiscard = null; this.claim = null; this.charleston = null; this.lastPass = null;
        this.options = null; this.result = null; this.seed = null; this.dealChecked = null; this.discardCount = 0;
        this.phase = 'deal';
        break;
      case 'deal':
        this.seats[ev.p].count += ev.n;
        this.wallCount -= ev.n;
        if (ev.tiles) this.seats[ev.p].tiles.push(...ev.tiles);
        break;
      case 'charleston':
        this.phase = 'charleston';
        this.charleston = { stage: ev.step === 6 ? 'courtesy' : 'pass', step: ev.step, dir: ev.dir, blind: ev.blind, waiting: [0, 1, 2, 3] };
        break;
      case 'ask':
        if (this.charleston) { this.charleston.stage = 'vote'; this.charleston.waiting = [0, 1, 2, 3]; }
        break;
      case 'waiting':
        if (this.charleston) this.charleston.waiting = ev.seats.slice();
        break;
      case 'voted':
        break;
      case 'passed': {
        const mine = ev.seats[this.seat];
        if (mine?.gave) {
          const s = this.seats[this.seat];
          const gone = new Set(mine.gave.map(t => t[0]));
          s.tiles = s.tiles.filter(t => !gone.has(t[0]));
          s.tiles.push(...(mine.got ?? []));
          this.lastPass = { step: ev.step, got: mine.got ?? [] };
        }
        break;
      }
      case 'play':
        this.turn = ev.p;
        this.justDrew = null;
        this.charleston = null;
        this.phase = 'discard';
        break;
      case 'draw':
        this.wallCount--;
        this.seats[ev.p].count++;
        if (ev.tile) { this.seats[ev.p].tiles.push(ev.tile); this.justDrew = ev.tile[0]; } else this.justDrew = null;
        this.turn = ev.p;
        this.claim = null;
        this.phase = 'discard';
        break;
      case 'discard':
        this.drop(ev.p, ev.tile[0]);
        this.seats[ev.p].discards.push(ev.tile);
        this.lastDiscard = { p: ev.p, tile: ev.tile[0] };
        this.claim = { from: ev.p, tile: ev.tile };
        this.justDrew = null;
        this.discardCount++;
        this.phase = 'claim';
        break;
      case 'expose':
        this.seats[ev.from].discards.pop();
        for (const t of ev.tiles) if (t[0] !== ev.claimed) this.drop(ev.p, t[0]);
        this.seats[ev.p].melds.push({ face: ev.face, tiles: ev.tiles.slice(), from: ev.from, claimed: ev.claimed });
        this.lastDiscard = null;
        this.claim = null;
        this.justDrew = null;
        this.turn = ev.p;
        this.phase = 'discard';
        break;
      case 'swap': {
        const m = this.seats[ev.seat].melds[ev.meld];
        const j = m.tiles.findIndex(t => t[0] === ev.joker[0]);
        if (j >= 0) m.tiles[j] = ev.tile;
        const s = this.seats[ev.p];
        const i = s.tiles.findIndex(t => t[0] === ev.tile[0]);
        if (i >= 0) s.tiles[i] = ev.joker;
        if (this.justDrew === ev.tile[0]) this.justDrew = null;
        break;
      }
      case 'end': {
        const r = ev.result;
        if (r.type === 'win' && !r.selfDraw && r.from != null) this.seats[r.from].discards.pop();
        ev.hands.forEach((tiles, q) => { this.seats[q].tiles = tiles.slice(); this.seats[q].count = tiles.length; });
        this.result = r;
        this.scores = ev.scores.slice();
        this.seed = ev.seed;
        this.dealChecked = this.commit ? sha256Hex(String(ev.seed)) === this.commit : null;
        this.claim = null;
        this.options = null;
        this.charleston = null;
        this.phase = 'over';
        break;
      }
    }
  }

  static fromView(v: AmView): AmClientTable {
    const t = new AmClientTable(v.seat);
    t.handCount = v.hand;
    t.phase = v.phase;
    t.turn = v.turn;
    t.dealer = v.dealer;
    t.scores = v.scores.slice();
    t.dice = v.dice.slice();
    t.wallCount = v.wall.count;
    t.seats = v.seats.map(s => ({ count: s.count, tiles: (s.tiles ?? []).slice(), melds: s.melds.map(m => ({ ...m, tiles: m.tiles.slice() })), discards: s.discards.slice() }));
    t.justDrew = v.justDrew;
    t.lastDiscard = v.lastDiscard;
    t.claim = v.claim;
    t.charleston = v.charleston ? { ...v.charleston, waiting: v.charleston.waiting.slice() } : null;
    t.options = v.options;
    t.result = v.result;
    t.commit = v.commit ?? null;
    if (v.seed !== undefined) { t.seed = v.seed; t.dealChecked = t.commit ? sha256Hex(String(v.seed)) === t.commit : null; }
    t.discardCount = v.seats.reduce((n, s) => n + s.discards.length, 0);
    return t;
  }
}
