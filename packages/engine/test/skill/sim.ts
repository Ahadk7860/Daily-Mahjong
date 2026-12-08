// Skill experiment: players, rule arms and one simulated hand.
// See docs/research/skill-experiment/README.md for the design (it mirrors the PRD).
import { Game, botAction, chooseDiscard, countKinds, kindOf, mulberry32, planValue, shanten } from '../../src/index.ts';
import type { Action, Variant, VariantHooks } from '../../src/index.ts';

// ---- The 10-level ladder (stage 1). Level 1 is Random; the rest are an existing
// bot (0 Beginner, 1 Medium, 2 Master) plus a mistake rate: on each discard, with that
// chance, the bot throws a random tile from those nearly as good as its best. ----
export interface Level { name: string; base: number; mistake: number }
export const LEVELS: Level[] = [
  // Calibrated 8 Dec 2026 (normal rules, 3,000 deals per pair): every level beats the one below by z >= 3.7.
  { name: 'L1 Random', base: -1, mistake: 1 },
  { name: 'L2 Beginner 50%', base: 0, mistake: 0.5 },
  { name: 'L3 Beginner 25%', base: 0, mistake: 0.25 },
  { name: 'L4 Beginner', base: 0, mistake: 0 },
  { name: 'L5 Medium 20%', base: 1, mistake: 0.2 },
  { name: 'L6 Medium 8%', base: 1, mistake: 0.08 },
  { name: 'L7 Medium', base: 1, mistake: 0 },
  { name: 'L8 Master 5%', base: 2, mistake: 0.05 },
  { name: 'L9 Master 2%', base: 2, mistake: 0.02 },
  { name: 'L10 Master', base: 2, mistake: 0 },
];
// Mistake rates can be overridden from the command line after calibration: --mistakes 1,0.5,...
const BASE_NAMES = ['Beginner', 'Medium', 'Master'];
export function setMistakes(list: number[]): void {
  list.forEach((m, i) => {
    const lv = LEVELS[i];
    if (!lv || Number.isNaN(m)) return;
    lv.mistake = m;
    if (lv.base >= 0) lv.name = `L${i + 1} ${BASE_NAMES[lv.base]}${m ? ` ${Math.round(m * 100)}%` : ''}`;
  });
}

// ---- Arms ----
export interface Arm { id: string; label: string; group: 'A' | 'B' | 'C+' | 'C-' | 'combo'; variant?: Variant; minFaan?: number; scoring?: 'raw' | 'rotate' | 'field' }
export const ARMS: Arm[] = [
  { id: 'normal', label: 'A. Normal (today)', group: 'A' },
  { id: 'dup-rotate', label: 'B1. Duplicate, seats rotated', group: 'B', scoring: 'rotate' },
  { id: 'dup-field', label: 'B2. Duplicate, Same Wall (field)', group: 'B', scoring: 'field' },
  { id: 'flatPay', label: 'C+ Flat pay (faan, cap 8)', group: 'C+', variant: { pay: 'flat' } },
  { id: 'noFlowers', label: 'C+ No flowers', group: 'C+', variant: { flowers: 'none' } },
  { id: 'drawTwo', label: 'C+ Draw 2 keep 1', group: 'C+', variant: { drawTwo: true } },
  { id: 'pass3', label: 'C+ Pass 3 after deal', group: 'C+', variant: { pass3: true } },
  { id: 'charleston', label: 'C+ Charleston (3 passes: right, across, left)', group: 'C+', variant: { charleston: true } },
  { id: 'publicPick', label: 'C+ Public pick (3 face-up tiles)', group: 'C+', variant: { publicRow: 3 } },
  { id: 'charleston+publicPick', label: 'Combo: Charleston + public pick', group: 'combo', variant: { charleston: true, publicRow: 3 } },
  { id: 'openWallTop', label: 'C+ Open top wall tile', group: 'C+', variant: { openWallTop: true } },
  { id: 'minFaan1', label: 'C+ 1-faan minimum', group: 'C+', minFaan: 1 },
  { id: 'spicyPay', label: 'C- Uncapped doubling', group: 'C-', variant: { pay: 'spicy' } },
  { id: 'bigFlowers', label: 'C- Big flowers', group: 'C-', variant: { flowers: 'big' } },
  { id: 'luckyHand', label: 'C- Lucky hand (1 in 10 pays 5x)', group: 'C-', variant: { luckyHand: true } },
  { id: 'flat+noFlowers', label: 'Combo: flat pay + no flowers', group: 'combo', variant: { pay: 'flat', flowers: 'none' } },
  { id: 'flat+noFlowers+drawTwo', label: 'Combo: flat + no flowers + draw 2', group: 'combo', variant: { pay: 'flat', flowers: 'none', drawTwo: true } },
  { id: 'dup-field+flat+noFlowers', label: 'Combo: Same Wall + flat + no flowers', group: 'combo', variant: { pay: 'flat', flowers: 'none' }, scoring: 'field' },
];
export const armById = (id: string): Arm => { const a = ARMS.find(x => x.id === id); if (!a) throw new Error(`unknown arm ${id}`); return a; };

// ---- Playing ----
type Rand = () => number;

function randomPick<T>(xs: T[], rand: Rand): T { return xs[Math.floor(rand() * xs.length)]; }

// The best plan value reachable from a 14-tile hand (after its best discard).
function bestAfterDiscard(g: Game, p: number, counts: number[], skill: number, melds: { type: string; kind: number; concealed?: boolean }[] = g.melds[p]): number {
  let best = Infinity;
  for (let k = 0; k < 34; k++) {
    if (!counts[k]) continue;
    counts[k]--;
    const v = planValue(g, p, counts, melds, skill);
    counts[k]++;
    if (v < best) best = v;
  }
  return best;
}

export function levelAction(g: Game, p: number, lv: Level, rand: Rand): Action {
  if (lv.base < 0) {                      // Random
    if (g.phase === 'discard') {
      if (g.selfOptions(p).win) return { type: 'win' };
      return { type: 'discard', tile: g.pid[randomPick(g.hands[p], rand)] };
    }
    return g.claim?.options[p]?.win ? { type: 'win' } : { type: 'pass' };
  }
  let a = botAction(g, p, lv.base, rand)!;
  if (a.type === 'discard' && lv.mistake > 0 && rand() < lv.mistake) {
    // A slip: any tile that keeps the plan within one step of the best.
    const counts = countKinds(g.hands[p]);
    const kinds = [...new Set(g.hands[p].map(kindOf))];
    const vals = kinds.map(k => { counts[k]--; const v = planValue(g, p, counts, g.melds[p], lv.base); counts[k]++; return v; });
    const best = Math.min(...vals);
    const near = kinds.filter((_, i) => vals[i] <= best + 1 + 1e-9);
    const k = randomPick(near, rand);
    a = { type: 'discard', tile: g.pid[g.hands[p].find(u => kindOf(u) === k)!] };
  }
  // openWallTop: the seat that draws next knows its draw, and skips a pung/chow that leaves it no
  // better off than simply drawing that tile. 
  if (g.variant?.openWallTop && g.phase === 'claim' && g.claim && (a.type === 'pung' || a.type === 'chow') && lv.base >= 1
      && p === (g.claim.from + 1) % 4 && g.wall.length) {
    const counts = countKinds(g.hands[p]);
    const c = counts.slice();
    const kind = kindOf(g.claim.uid);
    if (a.type === 'pung') c[kind] -= 2; else { c[a.kinds[0]]--; c[a.kinds[1]]--; }
    const meld = { type: a.type, kind: a.type === 'pung' ? kind : Math.min(kind, a.kinds[0]), concealed: false };
    const claimed = bestAfterDiscard(g, p, c, lv.base, [...g.melds[p], meld]);
    counts[kindOf(g.wall[0])]++;
    if (bestAfterDiscard(g, p, counts, lv.base) <= claimed) a = { type: 'pass' };
  }
  return a;
}

export function hooksFor(levels: Level[], rand: Rand): VariantHooks {
  return {
    keepDraw(g, p, a, b) {
      const lv = levels[p];
      if (lv.base < 0 || rand() < lv.mistake) return rand() < 0.5 ? a : b;
      const counts = countKinds(g.hands[p]);
      const score = (u: number) => {
        counts[kindOf(u)]++;
        const done = shanten(counts, g.melds[p].length) < 0 ? -10 : 0;
        const v = done + bestAfterDiscard(g, p, counts, lv.base);
        counts[kindOf(u)]--;
        return v;
      };
      return score(a) <= score(b) ? a : b;
    },
    pickRow(g, p, row) {
      const lv = levels[p];
      if (lv.base < 0 || rand() < lv.mistake) return rand() < 0.5 ? -1 : row[Math.floor(rand() * row.length)];
      // Take the face-up tile that helps most, if it brings the hand nearer than it is now; else draw blind.
      const counts = countKinds(g.hands[p]);
      const now = planValue(g, p, counts, g.melds[p], lv.base);
      let best = -1, bestV = now - 1e-9;
      for (const u of row) {
        counts[kindOf(u)]++;
        const v = (shanten(counts, g.melds[p].length) < 0 ? -10 : 0) + bestAfterDiscard(g, p, counts, lv.base);
        counts[kindOf(u)]--;
        if (v < bestV) { bestV = v; best = u; }
      }
      return best;
    },
    pass(g, p) {
      const lv = levels[p];
      const hand = g.hands[p].slice();
      if (lv.base < 0) { const out: number[] = []; const h = hand.slice(); for (let i = 0; i < 3; i++) out.push(h.splice(Math.floor(rand() * h.length), 1)[0]); return out; }
      const out: number[] = [];
      try {
        for (let i = 0; i < 3; i++) {
          const u = chooseDiscard(g, p, lv.base, rand);
          out.push(u);
          g.hands[p].splice(g.hands[p].indexOf(u), 1);
        }
      } finally { g.hands[p] = hand; }
      return out;
    },
  };
}

export interface HandOut { deltas: number[]; winner: number | null; faan: number; discards: number; ms: number }

// One hand. seatLevels[s] = the level sitting in seat s.
export function playHand(arm: Arm, seed: number, dealer: number, seatLevels: Level[], botSeed: number): HandOut {
  const t0 = performance.now();
  const rand = mulberry32(botSeed);
  const g = new Game({ minFaan: arm.minFaan ?? 3, dealer, variant: arm.variant, hooks: arm.variant ? hooksFor(seatLevels, rand) : undefined });
  g.startHand(seed);
  g.advance();
  let guard = 0;
  while (g.phase !== 'over') {
    if (++guard > 4000) throw new Error(`deal ${seed} did not finish`);
    for (const p of g.waitingOn()) g.apply(p, levelAction(g, p, seatLevels[p], rand));
    g.advance();
  }
  const r = g.result!;
  return { deltas: g.scores.slice(), winner: r.type === 'win' ? r.winner! : null, faan: r.faan ?? 0, discards: g.discardCount, ms: performance.now() - t0 };
}

// Deterministic seeds so every arm sees the same deals.
export const dealSeed = (stream: number, i: number): number => (Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(stream + 7, 0x85ebca6b)) >>> 0;
