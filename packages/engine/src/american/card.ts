// The Cloud Mahjong card: the list of hands that win in our American game.
//
// This card is our own. American mahjong is played from a card of hands that
// changes every year; the well-known ones are published and sold by the leagues
// that write them, so we do not copy any of them. The hands below were written
// for this site. They follow the same grammar every American card uses (pairs,
// pungs, kongs, quints, flowers, winds, dragons, the year, three suits), so
// anyone who plays American mahjong can read them at once.
//
// How a hand is written here: groups separated by spaces, each a tile and a count.
//   F flower   N E W S winds   V any one wind   Z the white dragon used as a zero
//   2a         the 2 of suit "a". Suits a, b, c are any three different suits.
//   pa qa ra…  any run of numbers: p is the first, q the next, and so on (p to v)
//   Da         the dragon that belongs to suit a (dots: white, bams: green, craks: red)
//   Dx Dy Dz   any dragon; different letters are different dragons
// The last digit is how many: "2a3" is a pung of twos in suit a.
// Jokers may stand in for any tile in a group of three or more, never in a pair or a single.
import { DRAGON_OF_SUIT, FLOWER, WHITE } from './tiles.ts';

export const CARD_NAME = 'Cloud Mahjong Card';
export const CARD_EDITION = '2026 test edition';

export interface CardHand {
  id: string;
  section: string;
  groups: string[];            // one or more ways to make it (alternatives)
  value: number;               // points
  concealed: boolean;          // true: no calls except the winning tile
  note?: string;
}

const X = false, C = true;
const hand = (id: string, section: string, value: number, concealed: boolean, groups: string | string[], note?: string): CardHand =>
  ({ id, section, groups: Array.isArray(groups) ? groups : [groups], value, concealed, ...(note ? { note } : {}) });

export const SECTIONS = ['2026', 'Evens', 'Odds', 'Twins', 'Ladders', 'Threes', 'Winds and Dragons', 'Fives', 'Tens', 'Pairs and Singles'];

export const CARD: CardHand[] = [
  hand('Y1', '2026', 25, X, 'F4 2a1 Z1 2a1 6a1 2b3 6c3', 'Any three suits. The zero is a white dragon.'),
  hand('Y2', '2026', 30, X, '2a3 Z4 2b3 6b4', 'Any two suits'),
  hand('Y3', '2026', 30, X, 'N3 S3 2a1 Z1 2a1 6a1 E2 W2', 'Any one suit'),
  hand('Y4', '2026', 75, C, 'F2 2a1 Z1 2a1 6a1 2b1 Z1 2b1 6b1 2c1 Z1 2c1 6c1', 'The year in all three suits'),

  hand('E1', 'Evens', 25, X, 'F4 2a2 4a3 6a2 8a3', 'Any one suit'),
  hand('E2', 'Evens', 25, X, '2a4 4b4 6c3 8c3', 'Any three suits'),
  hand('E3', 'Evens', 30, X, 'F2 2a4 4b2 6b2 8c4', 'Any three suits'),
  hand('E4', 'Evens', 30, X, '2a3 4a3 6b3 8b3 Dc2', 'Two suits, dragons of the third'),
  hand('E5', 'Evens', 50, C, '2a2 4a2 6a2 8a2 2b2 4b2 6b2', 'Any two suits'),

  hand('O1', 'Odds', 25, X, '1a2 3a3 5a2 7a3 9a4', 'Any one suit'),
  hand('O2', 'Odds', 25, X, '1a3 3a3 5b4 9c4', 'Any three suits'),
  hand('O3', 'Odds', 30, X, 'F2 1a4 5b4 9c4', 'Any three suits'),
  hand('O4', 'Odds', 30, X, '1a3 3a2 5a3 7a2 Da4', 'One suit and its own dragon'),
  hand('O5', 'Odds', 40, C, 'F4 1a2 3a2 5a2 7a2 9a2', 'Any one suit'),

  hand('L1', 'Twins', 25, X, 'F2 pa4 pb4 pc4', 'Any one number in all three suits'),
  hand('L2', 'Twins', 30, X, 'pa3 pb3 pc4 Dc4', 'Any one number; the dragon matches the kong'),
  hand('L3', 'Twins', 50, C, 'pa2 pb2 pc2 N2 E2 W2 S2', 'Any one number in all three suits'),

  hand('R1', 'Ladders', 30, X, 'pa2 qa3 ra4 sa3 ta2', 'Any five numbers in a row, one suit'),
  hand('R2', 'Ladders', 25, X, 'pa3 qa3 rb4 sb4', 'Any four numbers in a row, two suits'),
  hand('R3', 'Ladders', 25, X, 'F4 pa3 qa3 ra4', 'Any three numbers in a row, one suit'),
  hand('R4', 'Ladders', 30, X, 'pa3 qa3 ra3 Db3 Dc2', 'Three in a row in one suit, dragons of the other two'),
  hand('R5', 'Ladders', 60, C, 'pa2 qa2 ra2 sa2 ta2 ua2 va2', 'Any seven numbers in a row, one suit'),
  hand('R6', 'Ladders', 30, X, 'F2 pa4 qb4 rc4', 'Three in a row, one in each suit'),

  hand('T1', 'Threes', 25, X, 'F4 3a3 6a3 9a4', 'Any one suit'),
  hand('T2', 'Threes', 30, X, 'F2 3a4 6b4 9c4', 'Any three suits'),
  hand('T3', 'Threes', 35, X, 'F5 3a3 6b3 9c3', 'Any three suits'),
  hand('T4', 'Threes', 50, C, '3a2 6a2 9a2 3b2 6b2 9b2 Dc2', 'Two suits, dragons of the third'),

  hand('W1', 'Winds and Dragons', 25, X, 'N4 E3 W3 S4'),
  hand('W2', 'Winds and Dragons', 30, X, 'N2 E2 W2 S2 Dx3 Dy3', 'Any two dragons'),
  hand('W3', 'Winds and Dragons', 25, X, ['F4 N3 S3 Dx4', 'F4 E3 W3 Dx4'], 'North and South, or East and West. Any dragon.'),
  hand('W4', 'Winds and Dragons', 35, X, 'F2 Dx4 Dy4 Dz4', 'All three dragons'),
  hand('W5', 'Winds and Dragons', 30, X, 'N3 E3 W3 S3 Dx2', 'Any dragon'),

  hand('Q1', 'Fives', 40, X, 'pa5 qa4 ra5', 'Any three numbers in a row, one suit'),
  hand('Q2', 'Fives', 40, X, 'F5 pa5 Da4', 'Any number and its own dragon'),
  hand('Q3', 'Fives', 45, X, 'V5 pa4 pb5', 'Any wind; any one number in two suits'),
  hand('Q4', 'Fives', 40, X, 'F4 pa5 pb5', 'Any one number in two suits'),

  hand('S1', 'Tens', 25, X, '1a3 9a3 1b4 9b4', 'Ones and nines, any two suits'),
  hand('S2', 'Tens', 30, X, '2a2 8a2 2b3 8b3 Dc4', 'Twos and eights in two suits, dragons of the third'),
  hand('S3', 'Tens', 30, X, 'F2 3a4 7a4 5b4', 'Threes and sevens in one suit, fives in another'),
  hand('S4', 'Tens', 50, C, '4a2 6a2 4b2 6b2 4c2 6c2 5a2', 'Fours and sixes in all three suits'),

  hand('P1', 'Pairs and Singles', 50, C, 'F2 1a2 2a2 3a2 7b2 8b2 9b2', 'Any two suits'),
  hand('P2', 'Pairs and Singles', 75, C, 'N2 E2 W2 S2 Dx2 Dy2 Dz2'),
  hand('P3', 'Pairs and Singles', 60, C, 'F2 1a1 2a1 3a1 4a1 5a1 6a1 7a1 8a1 9a1 Da3', 'One to nine in one suit and its own dragon'),
];

// ---- Every concrete way to make each hand ----

export interface Variant {
  hand: number;                // index into CARD
  groups: [face: number, n: number][];
  need: number[];              // tiles wanted of each face (0-34)
  fixed: number[];             // of those, how many sit in pairs and singles (no jokers)
  faces: number[];             // the faces this variant uses
  jokerable: boolean;          // has at least one group of three or more
}

const TOKEN = /^(F|N|E|W|S|Z|V|D[abcxyz]|[1-9p-v][abc])([1-6])$/;
const WIND = { E: 27, S: 28, W: 29, N: 30 } as Record<string, number>;
const PERMS3 = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

export interface Token { tile: string; n: number }
export function parseGroups(text: string): Token[] {
  return text.split(/\s+/).filter(Boolean).map(t => {
    const m = TOKEN.exec(t);
    if (!m) throw new Error(`Bad card group "${t}"`);
    return { tile: m[1], n: Number(m[2]) };
  });
}

function expand(handIndex: number, text: string, out: Map<string, Variant>): void {
  const tokens = parseGroups(text);
  const total = tokens.reduce((s, t) => s + t.n, 0);
  if (total !== 14) throw new Error(`Card hand ${CARD[handIndex].id} has ${total} tiles`);
  let maxOffset = -1;
  let anyWind = false;
  for (const t of tokens) {
    if (t.tile === 'V') anyWind = true;
    const c = t.tile[0];
    if (c >= 'p' && c <= 'v') maxOffset = Math.max(maxOffset, c.charCodeAt(0) - 112);
  }
  const firsts = maxOffset < 0 ? [0] : Array.from({ length: 9 - maxOffset }, (_, i) => i);
  const winds = anyWind ? [27, 28, 29, 30] : [0];
  for (const suits of PERMS3) for (const drags of PERMS3) for (const first of firsts) for (const wind of winds) {
    const groups: [number, number][] = tokens.map(({ tile, n }) => {
      const c = tile[0];
      let face: number;
      if (c === 'F') face = FLOWER;
      else if (c === 'Z') face = WHITE;
      else if (c === 'V') face = wind;
      else if (c === 'D') {
        const v = tile[1];
        face = v <= 'c' ? DRAGON_OF_SUIT[suits[v.charCodeAt(0) - 97]] : 31 + drags[v.charCodeAt(0) - 120];
      } else if (WIND[c] !== undefined) face = WIND[c];
      else {
        const suit = suits[tile.charCodeAt(1) - 97];
        const num = c >= 'p' ? first + c.charCodeAt(0) - 112 : Number(c) - 1;
        face = suit * 9 + num;
      }
      return [face, n];
    });
    const key = handIndex + ':' + groups.map(g => g[0] * 8 + g[1]).sort((a, b) => a - b).join(',');
    if (out.has(key)) continue;
    const need = new Array<number>(35).fill(0), fixed = new Array<number>(35).fill(0);
    for (const [f, n] of groups) { need[f] += n; if (n < 3) fixed[f] += n; }
    // A variant that asks for more copies of a tile than the set holds can never be made.
    if (need.some((n, f) => fixed[f] > (f === FLOWER ? 8 : 4))) continue;
    out.set(key, { hand: handIndex, groups, need, fixed, faces: need.map((n, f) => (n ? f : -1)).filter(f => f >= 0), jokerable: groups.some(g => g[1] >= 3) });
  }
}

let cache: Variant[] | null = null;
export function variants(): Variant[] {
  if (cache) return cache;
  const out = new Map<string, Variant>();
  CARD.forEach((h, i) => { for (const g of h.groups) expand(i, g, out); });
  return cache = [...out.values()];
}

// ---- Reading a hand against the card ----

export interface Exposure { face: number; n: number }

// The variant's groups left to fill from the concealed tiles once every exposure has taken its
// group. null when an exposure has no group to sit in (or the hand must stay concealed).
function remaining(v: Variant, exposures: Exposure[]): { need: number[]; fixed: number[] } | null {
  if (!exposures.length) return v;
  if (CARD[v.hand].concealed) return null;
  const need = v.need.slice(), fixed = v.fixed;
  const used = new Array<boolean>(v.groups.length).fill(false);
  for (const e of exposures) {
    const i = v.groups.findIndex((g, j) => !used[j] && g[0] === e.face && g[1] === e.n);
    if (i < 0) return null;
    used[i] = true;
    need[e.face] -= e.n;
  }
  return { need, fixed };
}

// How many tiles away this variant is: 0 = complete. Infinity when it cannot be made around the
// exposures. `counts` are the concealed tiles by face, with the jokers under JOKER (35).
export function tilesAway(v: Variant, counts: number[], exposures: Exposure[]): number {
  const r = remaining(v, exposures);
  if (!r) return Infinity;
  let hard = 0, soft = 0;
  for (const f of v.faces) {
    const need = r.need[f];
    if (!need) continue;
    const have = Math.min(counts[f], need);
    const fixedShort = Math.max(0, r.fixed[f] - counts[f]);
    hard += fixedShort;
    soft += need - have - fixedShort;
  }
  return hard + Math.max(0, soft - counts[35]);
}

// Does this exact set of tiles make the variant? Every concealed tile must be used.
export function completes(v: Variant, counts: number[], exposures: Exposure[]): boolean {
  const r = remaining(v, exposures);
  if (!r) return false;
  let jokers = 0;
  for (let f = 0; f < 35; f++) {
    const need = r.need[f], have = counts[f];
    if (have > need || have < Math.min(need, r.fixed[f])) return false;
    jokers += need - have;
  }
  return jokers === counts[35];
}

export interface CardWin { hand: CardHand; variant: Variant }

// The best hand on the card these tiles make, or null.
export function findWin(counts: number[], exposures: Exposure[]): CardWin | null {
  let best: CardWin | null = null;
  for (const v of variants()) {
    if (best && CARD[v.hand].value <= best.hand.value) continue;
    if (completes(v, counts, exposures)) best = { hand: CARD[v.hand], variant: v };
  }
  return best;
}

// Could a group of `n` of `face` still belong to some hand, given what is already exposed?
// The table only offers a call that keeps a hand on the card open.
export function callFits(face: number, n: number, exposures: Exposure[]): boolean {
  const after = [...exposures, { face, n }];
  for (const v of variants()) if (!CARD[v.hand].concealed && remaining(v, after)) return true;
  return false;
}

// ---- Showing the card ----

export interface ShownGroup { text: string; suit: 'a' | 'b' | 'c' | null }

// The first way of making a hand, as text a player reads: letters for honors and flowers, numbers
// for suits, with the suit letter telling the page which of three colors to print them in.
export function showHand(h: CardHand, which = 0): ShownGroup[] {
  const out: ShownGroup[] = [];
  let single: ShownGroup | null = null;       // singles of one suit in a row read as one word ("2026")
  for (const { tile, n } of parseGroups(h.groups[which])) {
    const c = tile[0];
    const suit = (c === 'D' ? (tile[1] <= 'c' ? tile[1] : null) : /[1-9p-v]/.test(c) ? tile[1] : null) as ShownGroup['suit'];
    const ch = c === 'Z' ? '0' : c === 'V' ? 'N' : c >= 'p' && c <= 'v' ? String(c.charCodeAt(0) - 111) : c;
    if (n === 1 && (suit || c === 'Z') && single && (single.suit === suit || c === 'Z')) { single.text += ch; continue; }
    const g: ShownGroup = { text: ch.repeat(n), suit };
    out.push(g);
    single = n === 1 && (suit || c === 'Z') ? g : null;
  }
  return out;
}
