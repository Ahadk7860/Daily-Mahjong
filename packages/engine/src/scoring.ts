// Faan scoring for Hong Kong Mahjong. Pure functions.
import { DRAGON_NAMES, WINDS, isDragon, isHonor, isSuited, isWind, suitOf } from './tiles.ts';

export interface SetShape { type: 'pung' | 'chow'; kind: number }
export interface Decomposition { pair: number; sets: SetShape[] }

// Every way to split `counts` into exactly `need` sets (pungs or chows) plus one pair.
export function decompose(counts: number[], need: number): Decomposition[] {
  const out: Decomposition[] = [];
  const sets: SetShape[] = [];
  const c = counts.slice();
  (function rec(i: number, pair: number) {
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
export function isThirteenOrphans(counts: number[]): boolean {
  let pair = false;
  for (const k of ORPHANS) { if (!counts[k]) return false; if (counts[k] === 2) pair = true; }
  let total = 0;
  for (let k = 0; k < 34; k++) total += counts[k];
  return pair && total === 14;
}

export const LIMIT = 13;
// Points for a win, by faan: the Hong Kong "half-spicy" scale up to the 13-faan limit.
// Discarder pays all (decided 6 Dec 2026): on a discard win the discarder pays 4 units and the
// other two pay nothing; on a self-drawn win all three pay 2 units. A win always collects 4 or 6 units.
export const PAY = [1, 2, 4, 8, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384];

// Experimental payout tables, used only by the skill experiment (packages/engine/test/skill/).
// 'hk' is the live table above; 'flat' pays the faan itself, capped at 8; 'spicy' doubles every faan with no cap.
export type PayRule = 'hk' | 'flat' | 'spicy';
export function unitFor(faan: number, rule: PayRule = 'hk'): number {
  if (rule === 'flat') return Math.min(faan, 8);
  if (rule === 'spicy') return 2 ** faan;
  return PAY[Math.min(faan, PAY.length - 1)];
}

export type FaanPart = [label: string, faan: number];
export interface Score { complete: boolean; faan: number; parts: FaanPart[] }

export interface ScoreMeld { type: 'chow' | 'pung' | 'kong'; kind: number; concealed?: boolean }
export interface ScoreContext {
  concealedCounts: number[];      // includes the winning tile
  melds: ScoreMeld[];
  flowers: number[];              // kinds
  seatWind: number;
  roundWind: number;
  selfDraw: boolean;
  winKind?: number;
  lastTile?: boolean;
  kongDraw?: boolean;
  robKong?: boolean;
  heavenly?: boolean;
  // Experimental (skill experiment only): 'none' = no flowers in the set, so no "No flowers" faan;
  // 'big' = every flower 1 faan, your own 2, all eight a limit hand.
  flowerRule?: 'normal' | 'none' | 'big';
}

export function scoreHand(ctx: ScoreContext): Score {
  const { concealedCounts, melds, flowers, seatWind, roundWind, selfDraw } = ctx;
  const need = 4 - melds.length;
  const bonusParts: FaanPart[] = [];
  if (selfDraw) bonusParts.push(['Self-draw', 1]);
  if (!melds.some(m => !m.concealed)) bonusParts.push(['Concealed hand', 1]);
  const flowerRule = ctx.flowerRule ?? 'normal';
  if (!flowers.length && flowerRule !== 'none') bonusParts.push(['No flowers', 1]);
  if (flowerRule === 'big') {
    if (flowers.length === 8) bonusParts.push(['All eight flowers', 13]);
    else for (const k of flowers) bonusParts.push((k - 34) % 4 === seatWind ? ['Seat flower', 2] : ['Flower', 1]);
  } else for (let set = 0; set < 2; set++) {
    const have = flowers.filter(k => k >= 34 + set * 4 && k < 38 + set * 4);
    if (have.length === 4) bonusParts.push([set ? 'All four seasons' : 'All four flowers', 2]);
    else if (have.includes(34 + set * 4 + seatWind)) bonusParts.push([set ? 'Seat season' : 'Seat flower', 1]);
  }
  if (ctx.lastTile) bonusParts.push([selfDraw ? 'Last tile of the wall' : 'Last discard', 1]);
  if (ctx.kongDraw) bonusParts.push(['Win on a kong replacement', 1]);
  if (ctx.robKong) bonusParts.push(['Robbing the kong', 1]);

  const finish = (parts: FaanPart[]): Score => {
    const sum = parts.reduce((n, [, f]) => n + f, 0);
    return { complete: true, faan: Math.min(LIMIT, sum), parts };
  };
  if (!melds.length && isThirteenOrphans(concealedCounts)) return finish([['Thirteen orphans', 13]]);

  let best: Score | null = null;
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
    const parts: FaanPart[] = [];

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
