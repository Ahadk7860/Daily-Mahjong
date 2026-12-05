// Hong Kong Mahjong rules engine. No DOM, no rendering: the same module runs in
// the browser (table3d/) and in Node (rules/test/). The engine owns every deal,
// claim and score so it can move behind a server later without changes.

export const SUITS = ['dots', 'bamboo', 'characters'];
export const KINDS = [];
for (const s of SUITS) for (let n = 1; n <= 9; n++) KINDS.push(`${s}-${n}`);
KINDS.push('winds-east', 'winds-south', 'winds-west', 'winds-north', 'dragons-red', 'dragons-green', 'dragons-white');
// Flower and season numbers 1-4 (as printed on the tile art) match seats East, South, West, North.
export const BONUS = ['flowers-plum', 'flowers-orchid', 'flowers-bamboo', 'flowers-chrysanthemum',
  'seasons-spring', 'seasons-summer', 'seasons-autumn', 'seasons-winter'];
export const ALL_KINDS = [...KINDS, ...BONUS];
export const WINDS = ['East', 'South', 'West', 'North'];
export const WIND_CHARS = ['東', '南', '西', '北'];

// 144 physical tiles: uid 0-135 are four copies of the 34 suit and honor kinds,
// uid 136-143 are the eight flowers and seasons.
export const kindOf = uid => (uid < 136 ? uid >> 2 : 34 + (uid - 136));
export const isBonus = k => k >= 34;
export const isSuited = k => k < 27;
export const isHonor = k => k >= 27 && k < 34;
export const isWind = k => k >= 27 && k <= 30;
export const isDragon = k => k >= 31 && k <= 33;
export const suitOf = k => (k < 27 ? Math.floor(k / 9) : -1);

const SUIT_NAMES = ['dots', 'bamboo', 'characters'];
const DRAGON_NAMES = ['Red dragon', 'Green dragon', 'White dragon'];
const BONUS_NAMES = ['Plum', 'Orchid', 'Bamboo', 'Chrysanthemum', 'Spring', 'Summer', 'Autumn', 'Winter'];
export function kindName(k) {
  if (k < 27) return `${(k % 9) + 1} of ${SUIT_NAMES[Math.floor(k / 9)]}`;
  if (k < 31) return `${WINDS[k - 27]} wind`;
  if (k < 34) return DRAGON_NAMES[k - 31];
  return BONUS_NAMES[k - 34];
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function countKinds(uids) {
  const c = new Array(34).fill(0);
  for (const u of uids) { const k = kindOf(u); if (k < 34) c[k]++; }
  return c;
}

// Every way to split `counts` into exactly `need` sets (pungs or chows) plus one pair.
export function decompose(counts, need) {
  const out = [];
  const sets = [];
  const c = counts.slice();
  (function rec(i, pair) {
    while (i < 34 && c[i] === 0) i++;
    if (i === 34) {
      if (pair >= 0 && sets.length === need) out.push({ pair, sets: sets.map(s => ({ ...s })) });
      return;
    }
    if (pair < 0 && c[i] >= 2) { c[i] -= 2; rec(i, i); c[i] += 2; }
    if (sets.length < need) {
      if (c[i] >= 3) { c[i] -= 3; sets.push({ type: 'pung', kind: i }); rec(i, pair); sets.pop(); c[i] += 3; }
      if (i < 27 && i % 9 <= 6 && c[i + 1] && c[i + 2]) {
        c[i]--; c[i + 1]--; c[i + 2]--;
        sets.push({ type: 'chow', kind: i }); rec(i, pair); sets.pop();
        c[i]++; c[i + 1]++; c[i + 2]++;
      }
    }
  })(0, -1);
  return out;
}

const ORPHANS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
export function isThirteenOrphans(counts) {
  let pair = false;
  for (const k of ORPHANS) { if (!counts[k]) return false; if (counts[k] === 2) pair = true; }
  let total = 0;
  for (let k = 0; k < 34; k++) total += counts[k];
  return pair && total === 14;
}

export const LIMIT = 13;
// Points for a win, by faan. A discard win: the discarder pays double, the other two pay single.
// A self-drawn win: all three pay double.
export const PAY = [1, 2, 4, 8, 16, 24, 32, 48, 64, 96, 128, 128, 128, 128];

// Score a complete hand. `ctx`: { concealedCounts (incl. winning tile), melds, flowers (kinds),
// seatWind, roundWind, selfDraw, winKind, lastTile, kongDraw, robKong, heavenly }.
export function scoreHand(ctx) {
  const { concealedCounts, melds, flowers, seatWind, roundWind, selfDraw } = ctx;
  const need = 4 - melds.length;
  const bonusParts = [];
  if (selfDraw) bonusParts.push(['Self-draw', 1]);
  if (!melds.some(m => !m.concealed)) bonusParts.push(['Concealed hand', 1]);
  if (!flowers.length) bonusParts.push(['No flowers', 1]);
  for (let set = 0; set < 2; set++) {
    const have = flowers.filter(k => k >= 34 + set * 4 && k < 38 + set * 4);
    if (have.length === 4) bonusParts.push([set ? 'All four seasons' : 'All four flowers', 2]);
    else if (have.includes(34 + set * 4 + seatWind)) bonusParts.push([set ? 'Seat season' : 'Seat flower', 1]);
  }
  if (ctx.lastTile) bonusParts.push([selfDraw ? 'Last tile of the wall' : 'Last discard', 1]);
  if (ctx.kongDraw) bonusParts.push(['Win on a kong replacement', 1]);
  if (ctx.robKong) bonusParts.push(['Robbing the kong', 1]);

  const finish = parts => {
    const sum = parts.reduce((n, [, f]) => n + f, 0);
    return { complete: true, faan: Math.min(LIMIT, sum), parts };
  };
  if (!melds.length && isThirteenOrphans(concealedCounts)) return finish([['Thirteen orphans', 13]]);

  let best = null;
  for (const d of decompose(concealedCounts, need)) {
    const sets = [
      ...melds.map(m => ({ type: m.type === 'chow' ? 'chow' : 'pung', kind: m.kind, kong: m.type === 'kong', concealed: !!m.concealed })),
      ...d.sets.map(s => ({ ...s, kong: false,
        // A pung finished by someone else's discard is not a concealed pung.
        concealed: s.type === 'pung' ? (selfDraw || ctx.winKind !== s.kind || concealedCounts[s.kind] === 4) : true })),
    ];
    const pungs = sets.filter(s => s.type === 'pung');
    const kinds = [d.pair, ...sets.flatMap(s => (s.type === 'chow' ? [s.kind, s.kind + 1, s.kind + 2] : [s.kind]))];
    const suits = new Set(kinds.filter(isSuited).map(suitOf));
    const honors = kinds.some(isHonor);
    const dragonPungs = pungs.filter(s => isDragon(s.kind));
    const windPungs = pungs.filter(s => isWind(s.kind));
    const parts = [];

    if (ctx.heavenly) parts.push(['Heavenly hand', 13]);
    if (windPungs.length === 4) parts.push(['Big four winds', 13]);
    else if (windPungs.length === 3 && isWind(d.pair)) parts.push(['Small four winds', 6]);
    if (dragonPungs.length === 3) parts.push(['Big three dragons', 8]);
    else if (dragonPungs.length === 2 && isDragon(d.pair)) parts.push(['Small three dragons', 5]);
    else for (const s of dragonPungs) parts.push([`${DRAGON_NAMES[s.kind - 31]} pung`, 1]);
    if (pungs.some(s => s.kind === 27 + seatWind)) parts.push([`Seat wind (${WINDS[seatWind]}) pung`, 1]);
    if (pungs.some(s => s.kind === 27 + roundWind)) parts.push([`Round wind (${WINDS[roundWind]}) pung`, 1]);

    if (sets.filter(s => s.kong).length === 4) parts.push(['All kongs', 13]);
    if (pungs.length === 4) {
      const terminalsOnly = kinds.every(k => k < 27 && (k % 9 === 0 || k % 9 === 8));
      if (terminalsOnly) parts.push(['All terminals', 10]);
      else if (pungs.every(s => s.concealed)) parts.push(['Four concealed pungs', 8]);
      else parts.push(['All pungs', 3]);
    } else if (!pungs.length) parts.push(['Common hand (all chows)', 1]);

    if (!suits.size) parts.push(['All honors', 10]);
    else if (suits.size === 1) parts.push(honors ? ['Half flush', 3] : ['Full flush', 7]);

    const scored = finish([...parts, ...bonusParts]);
    if (!best || scored.faan > best.faan) best = scored;
  }
  return best || { complete: false, faan: 0, parts: [] };
}

export class Game {
  constructor(opts = {}) {
    this.rng = opts.rng || Math.random;
    this.minFaan = opts.minFaan ?? 3;
    this.dealer = opts.dealer ?? 0;
    this.roundWind = 0;
    this.dealerPasses = 0;      // how many times the deal has moved on
    this.streak = 0;            // consecutive hands kept by the same dealer
    this.scores = [0, 0, 0, 0];
    this.phase = 'idle';
    this.handCount = 0;
  }

  seatWind(p) { return (p - this.dealer + 4) % 4; }
  get handInRound() { return (this.dealerPasses % 4) + 1; }

  startHand() {
    const order = Array.from({ length: 144 }, (_, i) => i);
    for (let i = 143; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    this.dice = [0, 0, 0].map(() => 1 + Math.floor(this.rng() * 6));
    this.diceTotal = this.dice[0] + this.dice[1] + this.dice[2];
    // Count the dice total counter-clockwise from the dealer to find the wall to break.
    this.breakWall = (this.dealer + this.diceTotal - 1) % 4;
    this.wall = order;
    this.wallIndex = new Array(144);
    order.forEach((uid, k) => { this.wallIndex[uid] = k; });
    this.hands = [[], [], [], []];
    this.melds = [[], [], [], []];
    this.flowers = [[], [], [], []];
    this.discards = [[], [], [], []];
    this.turn = this.dealer;
    this.justDrew = null;
    this.lastDiscard = null;
    this.claim = null;
    this.result = null;
    this.fromTail = false;
    this.afterKong = false;
    this.canSelfWin = false;
    this.canKong = false;
    this.firstTurn = true;
    this.discardCount = 0;
    this.handCount++;
    this.phase = 'deal';
    this.dealQueue = [];
    for (let round = 0; round < 3; round++) for (let i = 0; i < 4; i++) this.dealQueue.push([(this.dealer + i) % 4, 4]);
    for (let i = 0; i < 4; i++) this.dealQueue.push([(this.dealer + i) % 4, 1]);
    this.dealQueue.push([this.dealer, 1]);
  }

  // Where a tile sits in the square of walls: whose wall, which stack from that
  // player's right (0-17), and which layer (1 = top).
  wallSlot(uid) {
    const k = this.wallIndex[uid];
    const pos = this.diceTotal + (k >> 1);
    const wallNo = Math.floor(pos / 18) % 4;
    return { player: (this.breakWall - wallNo + 4) % 4, stack: pos % 18, layer: k & 1 ? 0 : 1 };
  }

  _takeHead() { return this.wall.shift(); }
  _takeTail() {
    const n = this.wall.length;
    // Replacement tiles come off the far end, top tile of the last stack first.
    if (n >= 2 && this.wallIndex[this.wall[n - 2]] >> 1 === this.wallIndex[this.wall[n - 1]] >> 1) return this.wall.splice(n - 2, 1)[0];
    return this.wall.pop();
  }

  dealStep() {
    if (this.phase !== 'deal') return null;
    const [p, n] = this.dealQueue.shift();
    const tiles = [];
    for (let i = 0; i < n; i++) { const u = this._takeHead(); this.hands[p].push(u); tiles.push(u); }
    if (!this.dealQueue.length) this.phase = 'flowers';
    return { p, tiles };
  }

  // Replace one flower from the dealt hands; returns null once nobody holds one.
  flowerStep() {
    if (this.phase !== 'flowers') return null;
    for (let i = 0; i < 4; i++) {
      const p = (this.dealer + i) % 4;
      const idx = this.hands[p].findIndex(u => isBonus(kindOf(u)));
      if (idx < 0) continue;
      const [flower] = this.hands[p].splice(idx, 1);
      this.flowers[p].push(flower);
      const replacement = this._takeTail();
      this.hands[p].push(replacement);
      return { p, flower, replacement };
    }
    this.turn = this.dealer;
    this.phase = 'discard';
    this.canSelfWin = true;
    this.canKong = true;
    this.justDrew = null;
    return null;
  }

  drawStep() {
    if (this.phase !== 'draw') return null;
    const p = this.turn;
    if (!this.wall.length) { this._finishDraw(); return { type: 'exhausted' }; }
    const uid = this.fromTail ? this._takeTail() : this._takeHead();
    this.firstTurn = false;
    if (isBonus(kindOf(uid))) {
      this.flowers[p].push(uid);
      this.fromTail = true;
      return { type: 'flower', p, uid };
    }
    this.hands[p].push(uid);
    this.justDrew = { p, uid };
    this.drawCtx = { kongDraw: this.afterKong, lastTile: this.wall.length === 0 };
    this.fromTail = false;
    this.afterKong = false;
    this.canSelfWin = true;
    this.canKong = true;
    this.phase = 'discard';
    return { type: 'draw', p, uid };
  }

  _scoreFor(p, extraUid, extra) {
    const uids = extraUid == null ? this.hands[p] : [...this.hands[p], extraUid];
    return scoreHand({
      concealedCounts: countKinds(uids),
      melds: this.melds[p],
      flowers: this.flowers[p].map(kindOf),
      seatWind: this.seatWind(p),
      roundWind: this.roundWind,
      ...extra,
    });
  }

  // What the player to move may do besides discarding.
  selfOptions(p) {
    const out = { win: null, complete: null, kongs: [] };
    if (this.phase !== 'discard' || this.turn !== p) return out;
    if (this.canSelfWin && this.hands[p].length % 3 === 2) {
      const ctx = this.drawCtx || {};
      const heavenly = this.firstTurn && p === this.dealer && !this.justDrew;
      const s = this._scoreFor(p, null, { selfDraw: true, winKind: this.justDrew ? kindOf(this.justDrew.uid) : -1,
        lastTile: !!ctx.lastTile, kongDraw: !!ctx.kongDraw, heavenly });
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

  declareSelfWin(p) {
    const win = this.selfOptions(p).win;
    if (!win) throw new Error('No self-drawn win available');
    this._finishWin(p, win, null, this.justDrew ? this.justDrew.uid : null);
    return this.result;
  }

  declareKong(p, kind) {
    const opt = this.selfOptions(p).kongs.find(k => k.kind === kind);
    if (!opt) throw new Error('Kong not available');
    const hand = this.hands[p];
    this.justDrew = null;
    if (opt.type === 'concealed') {
      const tiles = hand.filter(u => kindOf(u) === kind);
      this.hands[p] = hand.filter(u => kindOf(u) !== kind);
      this.melds[p].push({ type: 'kong', kind, tiles, concealed: true, from: null });
      this._kongDraw(p);
      return { type: 'concealed', rob: false };
    }
    const uid = hand.find(u => kindOf(u) === kind);
    hand.splice(hand.indexOf(uid), 1);
    const meld = this.melds[p].find(m => m.type === 'pung' && m.kind === kind);
    meld.type = 'kong';
    meld.tiles.push(uid);
    meld.added = uid;
    // Other players may rob the added tile to win.
    const options = [0, 1, 2, 3].map(q => {
      if (q === p) return null;
      const s = this._scoreFor(q, uid, { selfDraw: false, winKind: kind, robKong: true });
      return s.complete && s.faan >= this.minFaan ? { win: s } : null;
    });
    if (options.some(Boolean)) {
      this.claim = { kind: 'rob', from: p, uid, options };
      this.phase = 'claim';
      return { type: 'add', rob: true };
    }
    this._kongDraw(p);
    return { type: 'add', rob: false };
  }

  _kongDraw(p) {
    this.turn = p;
    this.fromTail = true;
    this.afterKong = true;
    this.phase = 'draw';
  }

  discard(p, uid) {
    if (this.phase !== 'discard' || this.turn !== p) throw new Error('Not this player\'s discard');
    const i = this.hands[p].indexOf(uid);
    if (i < 0) throw new Error('Tile not in hand');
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
      const o = {};
      const counts = countKinds(this.hands[q]);
      const s = this._scoreFor(q, uid, { selfDraw: false, winKind: kind, lastTile });
      if (s.complete && s.faan >= this.minFaan) o.win = s;
      if (!lastTile) {
        if (counts[kind] >= 2) o.pung = true;
        if (counts[kind] >= 3) o.kong = true;
        if (q === (p + 1) % 4 && kind < 27) {
          const r = kind % 9;
          const chows = [];
          for (const [a, b] of [[-2, -1], [-1, 1], [1, 2]]) {
            if (r + a < 0 || r + b > 8) continue;
            if (counts[kind + a] && counts[kind + b]) chows.push([kind + a, kind + b]);
          }
          if (chows.length) o.chows = chows;
        }
      }
      return Object.keys(o).length ? o : null;
    });
    this.claim = { kind: 'discard', from: p, uid, options };
    this.phase = 'claim';
    return this.claim;
  }

  // decisions[q]: { type: 'win' | 'kong' | 'pung' | 'chow' | 'pass', kinds?: [a, b] } or undefined.
  resolveClaims(decisions = []) {
    if (this.phase !== 'claim') throw new Error('No claim to resolve');
    const { kind: claimKind, from, uid, options } = this.claim;
    const tileKind = kindOf(uid);
    const rank = { win: 3, kong: 2, pung: 2, chow: 1 };
    let chosen = null;
    for (let step = 1; step <= 3; step++) {
      const q = (from + step) % 4;
      const d = decisions[q];
      const o = options[q];
      if (!d || !o || d.type === 'pass') continue;
      const ok = (d.type === 'win' && o.win) || (d.type === 'pung' && o.pung) || (d.type === 'kong' && o.kong)
        || (d.type === 'chow' && o.chows && o.chows.some(c => c[0] === d.kinds[0] && c[1] === d.kinds[1]));
      if (!ok) continue;
      if (!chosen || rank[d.type] > rank[chosen.type]) chosen = { q, ...d };
    }
    this.claim = null;
    if (!chosen) {
      if (claimKind === 'rob') { this._kongDraw(from); return { type: 'none' }; }
      if (!this.wall.length) { this._finishDraw(); return { type: 'exhausted' }; }
      this.turn = (from + 1) % 4;
      this.phase = 'draw';
      return { type: 'none' };
    }
    const q = chosen.q;
    if (chosen.type === 'win') {
      if (claimKind === 'rob') {
        const meld = this.melds[from].find(m => m.added === uid);
        meld.type = 'pung'; meld.tiles.splice(meld.tiles.indexOf(uid), 1); delete meld.added;
      } else this.discards[from].pop();
      this.hands[q].push(uid);
      this._finishWin(q, options[q].win, from, uid);
      return { type: 'win', q };
    }
    this.discards[from].pop();
    this.lastDiscard = null;
    const take = k => { const u = this.hands[q].find(x => kindOf(x) === k); this.hands[q].splice(this.hands[q].indexOf(u), 1); return u; };
    this.turn = q;
    this.justDrew = null;
    if (chosen.type === 'chow') {
      const tiles = [take(chosen.kinds[0]), take(chosen.kinds[1]), uid].sort((a, b) => kindOf(a) - kindOf(b));
      this.melds[q].push({ type: 'chow', kind: kindOf(tiles[0]), tiles, concealed: false, from, claimed: uid });
    } else {
      const n = chosen.type === 'kong' ? 3 : 2;
      const tiles = [];
      for (let i = 0; i < n; i++) tiles.push(take(tileKind));
      tiles.push(uid);
      this.melds[q].push({ type: chosen.type, kind: tileKind, tiles, concealed: false, from, claimed: uid });
    }
    if (chosen.type === 'kong') { this._kongDraw(q); return { type: 'kong', q }; }
    this.phase = 'discard';
    this.canSelfWin = false;
    this.canKong = false;
    return { type: chosen.type, q };
  }

  _finishDraw() {
    this.phase = 'over';
    this.result = { type: 'draw', deltas: [0, 0, 0, 0] };
    this._nextDealer(null);
  }

  _finishWin(winner, score, from, uid) {
    const unit = PAY[score.faan];
    const deltas = [0, 0, 0, 0];
    for (let q = 0; q < 4; q++) {
      if (q === winner) continue;
      const pay = from === null || q === from ? unit * 2 : unit;
      deltas[q] -= pay; deltas[winner] += pay;
    }
    for (let q = 0; q < 4; q++) this.scores[q] += deltas[q];
    this.phase = 'over';
    this.result = { type: 'win', winner, from, selfDraw: from === null, tile: uid, faan: score.faan, parts: score.parts, deltas, unit };
    this._nextDealer(winner);
  }

  // The dealer keeps the deal after winning or a drawn hand; otherwise it passes to the right.
  _nextDealer(winner) {
    this.next = { dealer: this.dealer, roundWind: this.roundWind, dealerPasses: this.dealerPasses, streak: this.streak + 1 };
    if (winner !== null && winner !== this.dealer) {
      const passes = this.dealerPasses + 1;
      this.next = { dealer: (this.dealer + 1) % 4, dealerPasses: passes, roundWind: Math.floor(passes / 4) % 4, streak: 0 };
    }
  }

  nextHand() {
    if (this.next) Object.assign(this, this.next);
    this.next = null;
    this.startHand();
  }

  // Tiles a player can see: own hand, every discard, every meld and flower.
  seenCounts(p) {
    const c = countKinds(this.hands[p]);
    for (let q = 0; q < 4; q++) {
      for (const u of this.discards[q]) c[kindOf(u)]++;
      for (const m of this.melds[q]) for (const u of m.tiles) c[kindOf(u)]++;
    }
    return c;
  }
}
