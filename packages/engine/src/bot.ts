// Bot players for the Hong Kong engine, at four levels. A bot picks a goal that
// can reach the table's faan minimum (a flush, all pungs, or the fastest hand)
// and plays the discard that keeps it closest to that goal. A bot only reads what
// its own seat could see: its hand, the table, and its own options.
//
//   0 Beginner  any hand will do; sometimes throws a slightly worse tile or lets a claim go
//   1 Medium    plans for the faan minimum, counts useful tiles; plays safe once an
//               opponent is clearly close and its own hand is far off
//   2 Master    plays for payout, not just the minimum: chases flushes and all-pungs
//               hands, picks the wait that pays most, keeps a concealed hand unless a
//               claim brings it close, and folds a little when far off. (Under these
//               rules everyone pays the winner, so heavy defence loses points: the
//               ladder test showed it.)
//   3 Sensei    reserved: simulation-based play arrives with the coach's evaluator;
//               until then it plays as Master
import { countKinds, isDragon, kindOf } from './tiles.ts';
import { PAY, scoreHand } from './scoring.ts';
import type { Game } from './game.ts';
import type { Action } from './protocol.ts';

export const BOT_LEVELS = ['Beginner', 'Medium', 'Master', 'Sensei'] as const;
export type BotLevel = 0 | 1 | 2 | 3;
export const BEGINNER = 0, MEDIUM = 1, MASTER = 2, SENSEI = 3;
// Levels a player can pick today. Sensei joins when it plays differently from Master.
export const PLAYABLE_BOT_LEVELS: readonly BotLevel[] = [0, 1, 2];
// The database stores bot levels 1-5 (game_seats.bot_level): Beginner is 1.
export const botLevelForDb = (skill: number): number => Math.min(5, Math.max(1, Math.round(skill) + 1));

export type Goal = 'any' | 'pungs' | number;
export interface MeldShape { type: string; kind: number; concealed?: boolean }

// ---- Shanten (how many tiles away from a complete hand) ----
const memo = new Map<number, Int8Array[]>();
function groupTable(a: number[], n: number, runs: boolean): Int8Array[] {
  let key = runs ? 1 : 0;
  for (let i = 0; i < n; i++) key = key * 5 + a[i];
  let t = memo.get(key);
  if (t) return t;
  t = [new Int8Array(5).fill(-1), new Int8Array(5).fill(-1)];
  const table = t;
  const c = a.slice(0, n);
  (function rec(i: number, sets: number, parts: number, pair: number) {
    while (i < n && c[i] === 0) i++;
    if (i >= n) { if (sets <= 4 && parts > table[pair][sets]) table[pair][sets] = parts; return; }
    if (c[i] >= 3) { c[i] -= 3; rec(i, sets + 1, parts, pair); c[i] += 3; }
    if (runs && i + 2 < n && c[i + 1] && c[i + 2]) {
      c[i]--; c[i + 1]--; c[i + 2]--; rec(i, sets + 1, parts, pair); c[i]++; c[i + 1]++; c[i + 2]++;
    }
    if (c[i] >= 2) { c[i] -= 2; if (!pair) rec(i, sets, parts, 1); rec(i, sets, parts + 1, pair); c[i] += 2; }
    if (runs) {
      if (i + 1 < n && c[i + 1]) { c[i]--; c[i + 1]--; rec(i, sets, parts + 1, pair); c[i]++; c[i + 1]++; }
      if (i + 2 < n && c[i + 2]) { c[i]--; c[i + 2]--; rec(i, sets, parts + 1, pair); c[i]++; c[i + 2]++; }
    }
    c[i]--; rec(i, sets, parts, pair); c[i]++;
  })(0, 0, 0, 0);
  memo.set(key, t);
  return t;
}

// Standard shanten for `counts` with `m` melds already exposed. -1 = complete.
// `onlySuit` (0-2) ignores the other two suits, for flush goals.
export function shanten(counts: number[], m: number, onlySuit = -1): number {
  let dp = [new Int8Array(5).fill(-1), new Int8Array(5).fill(-1)];
  dp[0][0] = 0;
  for (let g = 0; g < 4; g++) {
    if (g < 3 && onlySuit >= 0 && g !== onlySuit) continue;
    const t = g < 3 ? groupTable(counts.slice(g * 9, g * 9 + 9), 9, true) : groupTable(counts.slice(27, 34), 7, false);
    const nd = [new Int8Array(5).fill(-1), new Int8Array(5).fill(-1)];
    for (let p1 = 0; p1 < 2; p1++) for (let s1 = 0; s1 < 5; s1++) {
      if (dp[p1][s1] < 0) continue;
      for (let p2 = 0; p2 < 2 - p1; p2++) for (let s2 = 0; s1 + s2 < 5; s2++) {
        if (t[p2][s2] < 0) continue;
        const v = dp[p1][s1] + t[p2][s2];
        if (v > nd[p1 + p2][s1 + s2]) nd[p1 + p2][s1 + s2] = v;
      }
    }
    dp = nd;
  }
  let best = 8;
  for (let pair = 0; pair < 2; pair++) for (let S = 0; S < 5; S++) {
    if (dp[pair][S] < 0) continue;
    const s = S + m;
    if (s > 4) continue;
    const p = Math.min(dp[pair][S], 4 - s);
    best = Math.min(best, 8 - 2 * s - p - pair);
  }
  return best;
}

// Shanten for an all-pungs hand.
export function pungShanten(counts: number[], m: number): number {
  let trip = m, pairs = 0;
  for (let k = 0; k < 34; k++) { if (counts[k] >= 3) trip++; else if (counts[k] === 2) pairs++; }
  trip = Math.min(trip, 4);
  return 2 * (4 - trip) + 1 - Math.min(pairs, 5 - trip) - 1;
}

function goalShanten(goal: Goal, counts: number[], m: number): number {
  if (goal === 'any') return shanten(counts, m);
  if (goal === 'pungs') return pungShanten(counts, m);
  return shanten(counts, m, goal);            // flush in suit 0-2
}

// Goals still open given the exposed melds, each with a penalty for how far it
// is from guaranteeing the faan minimum.
function goalsFor(game: Game, p: number, counts: number[], melds: MeldShape[], skill: number): [Goal, number][] {
  if (game.minFaan <= 0 || skill < 1) return [['any', 0]];
  const seat = game.seatWind(p);
  const scoring = (k: number) => isDragon(k) || k === 27 + seat || k === 27 + game.roundWind;
  let sure = 0;
  for (const m of melds) if (m.type !== 'chow' && scoring(m.kind)) sure++;
  for (let k = 27; k < 34; k++) if (counts[k] >= 3 && scoring(k)) sure++;
  const flowers = game.flowers[p].map(kindOf);
  if (!flowers.length) sure++;
  sure += flowers.filter(k => (k - 34) % 4 === seat).length;
  if (!melds.some(m => !m.concealed)) sure++;
  // One more faan usually arrives from a self-draw or an all-chow hand.
  const goals: [Goal, number][] = [['any', Math.max(0, game.minFaan - sure - 1) * 1.2]];
  const extra = Math.max(0, game.minFaan - 3 - sure) * 1.2;
  // Master values the bigger payout of a flush or all-pungs hand, not just reaching the minimum.
  const big = skill >= MASTER ? MASTER_TUNING.bigHand : 0;
  if (!melds.some(m => m.type === 'chow')) goals.push(['pungs', 0.3 + extra - big]);
  for (let s = 0; s < 3; s++) {
    if (melds.every(m => m.kind >= 27 || Math.floor(m.kind / 9) === s)) goals.push([s, 0.3 + extra - big]);
  }
  return goals;
}

export function planValue(game: Game, p: number, counts: number[], melds: MeldShape[], skill: number): number {
  let best = Infinity;
  for (const [goal, penalty] of goalsFor(game, p, counts, melds, skill)) {
    best = Math.min(best, goalShanten(goal, counts, melds.length) + penalty);
  }
  return best;
}

// How lonely a tile is: low scores are discarded first.
function keepScore(game: Game, p: number, counts: number[], k: number): number {
  let v = (counts[k] - 1) * 3;
  if (k < 27) {
    const r = k % 9;
    if (r > 0 && counts[k - 1]) v += 2;
    if (r < 8 && counts[k + 1]) v += 2;
    if (r > 1 && counts[k - 2]) v += 1;
    if (r < 7 && counts[k + 2]) v += 1;
    v += r === 0 || r === 8 ? 0 : 0.5;
  } else if (isDragon(k) || k === 27 + game.seatWind(p) || k === 27 + game.roundWind) v += 0.6;
  return v;
}

// ---- Danger: how likely a discard is to hand someone the win ----

// How likely seat o is to be one tile from winning, read from what is on the table.
export function threatOf(game: Game, o: number): number {
  const base = [0.04, 0.12, 0.3, 0.6, 0.95][Math.min(game.melds[o].length, 4)];
  const progress = Math.min(1, Math.max(0, (84 - game.wall.length) / 84));
  return Math.min(0.95, base + (1 - base) * progress * progress * 0.55);
}

// How likely kind k is to be a tile seat o waits on, if o is waiting at all.
function waitDanger(game: Game, o: number, k: number, seen: number[]): number {
  if (seen[k] >= 4) return 0;
  let d: number;
  if (k >= 27) d = [0.6, 0.5, 0.2, 0.03][seen[k]];
  else {
    const r = k % 9;
    d = r === 0 || r === 8 ? 0.55 : r === 1 || r === 7 ? 0.8 : 1;
    if (seen[k] === 3) d *= 0.5;
    // Two or more exposed sets all in one suit (honours aside) read as a flush.
    const melds = game.melds[o];
    const suits = new Set(melds.filter(x => x.kind < 27).map(x => Math.floor(x.kind / 9)));
    if (melds.length >= 2 && suits.size === 1) d *= suits.has(Math.floor(k / 9)) ? 2 : 0.15;
  }
  // No furiten in Hong Kong rules, but a tile a player threw is less often their wait.
  if (game.discards[o].some(u => kindOf(u) === k)) d *= 0.5;
  return d;
}

// Expected danger of discarding kind k, summed over the three opponents.
export function dangerOf(game: Game, p: number, k: number, seen: number[] = game.seenCounts(p)): number {
  let total = 0;
  for (let o = 0; o < 4; o++) if (o !== p) total += threatOf(game, o) * waitDanger(game, o, k, seen);
  return total;
}

const maxThreat = (game: Game, p: number): number => Math.max(...[0, 1, 2, 3].filter(o => o !== p).map(o => threatOf(game, o)));

// ---- Choosing a discard ----

interface Plan { value: number; goal: Goal; sh: number }

// Each kind in hand, with the best plan left after throwing it away.
function plansByKind(game: Game, p: number, counts: number[], kinds: number[], skill: number): Map<number, Plan> {
  const melds = game.melds[p];
  const plans = new Map<number, Plan>();
  for (const [goal, penalty] of goalsFor(game, p, counts, melds, skill)) {
    for (const k of kinds) {
      counts[k]--;
      const sh = goalShanten(goal, counts, melds.length);
      counts[k]++;
      const cur = plans.get(k);
      if (!cur || sh + penalty < cur.value - 1e-9) plans.set(k, { value: sh + penalty, goal, sh });
    }
  }
  return plans;
}

// Among equally good discards: keep the hand with the most useful tiles left, then the loneliest tile goes.
function tieBreak(game: Game, p: number, counts: number[], cands: { k: number; goal: Goal; sh: number }[], skill: number, rand: () => number): number {
  if (cands.length === 1) return cands[0].k;
  const m = game.melds[p].length;
  const seen = game.seenCounts(p);
  let best = cands[0].k, bestScore = -Infinity;
  for (const { k, goal, sh } of cands) {
    counts[k]--;
    let accept = 0;
    if (skill >= 1) {
      for (let t = 0; t < 34; t++) {
        if (seen[t] >= 4) continue;
        if (typeof goal === 'number' && t < 27 && Math.floor(t / 9) !== goal) continue;
        counts[t]++;
        if (goalShanten(goal, counts, m) < sh) accept += 4 - seen[t];
        counts[t]--;
      }
    }
    counts[k]++;
    const offGoal = typeof goal === 'number' && k < 27 && Math.floor(k / 9) !== goal ? 50 : 0;
    const score = offGoal + accept * 2 - keepScore(game, p, counts, k) + (skill < 1 ? rand() * 4 : 0);
    if (score > bestScore) { bestScore = score; best = k; }
  }
  return best;
}

// The plain attacking choice: the best plan, ties broken by useful tiles.
function attackKind(game: Game, p: number, counts: number[], kinds: number[], skill: number, rand: () => number): number {
  const m = game.melds[p].length;
  let pick: { value: number; goal: Goal; sh: number; kinds: number[] } | null = null;
  for (const [goal, penalty] of goalsFor(game, p, counts, game.melds[p], skill)) {
    for (const k of kinds) {
      counts[k]--;
      const sh = goalShanten(goal, counts, m);
      counts[k]++;
      const value = sh + penalty;
      if (!pick || value < pick.value - 1e-9) pick = { value, goal, sh, kinds: [k] };
      else if (Math.abs(value - pick.value) < 1e-9 && goal === pick.goal) pick.kinds.push(k);
    }
  }
  const { goal, sh } = pick!;
  return tieBreak(game, p, counts, pick!.kinds.map(k => ({ k, goal, sh })), skill, rand);
}

// Master's settings, tuned with the ladder test (packages/engine/test/ladder.ts):
//   ready/near/far  how much it minds danger, in tiles-from-winning per unit of danger,
//                   when its hand is ready, one away, or further
//   minThreat       below this no opponent looks close, and danger is ignored
//   bigHand         how much nearer than they look flush and all-pungs plans count
//   chowMax/openMax a concealed hand only claims a chow / a non-scoring pung that leaves it this close
//   waits           pick the ready hand whose waits pay most
export const MASTER_TUNING = { ready: 0, near: 0.1, far: 0.3, minThreat: 0.15, bigHand: 2, openMax: 99, chowMax: 2, waits: 1 };

// What a ready hand is worth: every tile it waits on, by how many are left and what the
// win would pay (a discard win collects 4 units, a self-draw 6, each unit doubling with faan).
export function waitValue(game: Game, p: number, counts: number[], seen: number[]): number {
  const base = { melds: game.melds[p], flowers: game.flowers[p].map(kindOf), seatWind: game.seatWind(p), roundWind: game.roundWind };
  let total = 0;
  for (let t = 0; t < 34; t++) {
    const left = 4 - seen[t];
    if (left <= 0) continue;
    counts[t]++;
    const off = scoreHand({ ...base, concealedCounts: counts, selfDraw: false, winKind: t });
    if (off.complete) {
      const self = scoreHand({ ...base, concealedCounts: counts, selfDraw: true, winKind: t });
      const pay = (s: typeof off) => s.complete && s.faan >= game.minFaan ? PAY[Math.min(s.faan, PAY.length - 1)] : 0;
      total += left * (0.5 * 4 * pay(off) + 0.5 * 6 * pay(self));
    }
    counts[t]--;
  }
  return total;
}

// Master: every discard's danger weighed against what it does for the hand.
// Ready hands push, far-off hands fold, and the ones in between trade off.
function masterKind(game: Game, p: number, counts: number[], kinds: number[], skill: number, rand: () => number): number {
  const t = MASTER_TUNING;
  // A discard that leaves the hand ready: take the wait that pays most, counting what can still be drawn.
  if (t.waits) {
    const seen = game.seenCounts(p);
    let bestWait = 0, waitKind = -1;
    for (const k of kinds) {
      counts[k]--;
      if (shanten(counts, game.melds[p].length) === 0) {
        const v = waitValue(game, p, counts, seen);
        if (v > bestWait) { bestWait = v; waitKind = k; }
      }
      counts[k]++;
    }
    if (waitKind >= 0) return waitKind;
  }
  if (maxThreat(game, p) < t.minThreat) return attackKind(game, p, counts, kinds, skill, rand);
  const plans = plansByKind(game, p, counts, kinds, skill);
  const m = game.melds[p].length;
  const seen = game.seenCounts(p);
  // Useful tiles left after each discard, so the attacking order survives the danger sums.
  const rows = kinds.map(k => {
    const { value, goal, sh } = plans.get(k)!;
    counts[k]--;
    let accept = 0;
    for (let x = 0; x < 34; x++) {
      if (seen[x] >= 4 || (typeof goal === 'number' && x < 27 && Math.floor(x / 9) !== goal)) continue;
      counts[x]++;
      if (goalShanten(goal, counts, m) < sh) accept += 4 - seen[x];
      counts[x]--;
    }
    counts[k]++;
    const offGoal = typeof goal === 'number' && k < 27 && Math.floor(k / 9) !== goal;
    return { k, value, accept, offGoal, keep: keepScore(game, p, counts, k), danger: dangerOf(game, p, k, seen) };
  });
  const best = Math.min(...rows.map(r => r.value));
  const most = Math.max(1, ...rows.map(r => r.accept));
  const weight = best <= 1e-9 ? t.ready : best <= 1 ? t.near : t.far;
  let pick = rows[0], low = Infinity;
  for (const r of rows) {
    const attack = r.value + (r.offGoal ? 0.5 : 0) - 0.45 * r.accept / most + 0.004 * r.keep;
    const score = attack + weight * r.danger;
    if (score < low) { low = score; pick = r; }
  }
  return pick.k;
}

// ---- For the coach: every discard on offer, with the numbers Master weighs ----

export interface DiscardOption {
  kind: number;
  goal: Goal;        // the plan the hand follows after this discard: fastest hand, all pungs, or a flush in suit 0-2
  away: number;      // tiles from ready on that plan (0 = ready, one tile from winning)
  value: number;     // away plus the plan's distance from the faan minimum
  useful: number;    // unseen tiles that would bring the hand a step closer
  danger: number;    // how likely the tile is to hand someone the win (see dangerOf)
  wait: number;      // what a ready hand's waits are worth (see waitValue); 0 when not ready or the win would be too small
  score: number;     // lower is better; differences are in tiles-from-ready
}

// The same reading masterKind makes, kept for every tile instead of only the pick.
// `minded` says whether an opponent looks close enough for danger to count.
export function discardOptions(game: Game, p: number, skill = MASTER): { options: DiscardOption[]; minded: boolean } {
  const t = MASTER_TUNING;
  const counts = countKinds(game.hands[p]);
  const kinds = [...new Set(game.hands[p].map(kindOf))];
  const m = game.melds[p].length;
  const seen = game.seenCounts(p);
  const plans = plansByKind(game, p, counts, kinds, skill);
  const minded = maxThreat(game, p) >= t.minThreat;
  const rows = kinds.map(k => {
    const { value, goal, sh } = plans.get(k)!;
    counts[k]--;
    let useful = 0;
    for (let x = 0; x < 34; x++) {
      if (seen[x] >= 4 || (typeof goal === 'number' && x < 27 && Math.floor(x / 9) !== goal)) continue;
      counts[x]++;
      if (goalShanten(goal, counts, m) < sh) useful += 4 - seen[x];
      counts[x]--;
    }
    const wait = shanten(counts, m) === 0 ? waitValue(game, p, counts, seen) : 0;
    counts[k]++;
    const offGoal = typeof goal === 'number' && k < 27 && Math.floor(k / 9) !== goal;
    return { kind: k, goal, away: sh, value, useful, wait, offGoal, keep: keepScore(game, p, counts, k), danger: dangerOf(game, p, k, seen) };
  });
  const best = Math.min(...rows.map(r => r.value));
  const most = Math.max(1, ...rows.map(r => r.useful));
  const bestWait = Math.max(0, ...rows.map(r => r.wait));
  const weight = !minded ? 0 : best <= 1e-9 ? t.ready : best <= 1 ? t.near : t.far;
  const options = rows.map(({ offGoal, keep, ...r }) => {
    const attack = r.value + (offGoal ? 0.5 : 0) - 0.45 * r.useful / most + 0.004 * keep;
    // With a paying ready hand on offer, Master takes the wait that pays most; anything else breaks the hand.
    const score = bestWait > 0 ? (r.wait > 0 ? 0.6 * (1 - r.wait / bestWait) : 1.2 + 0.3 * Math.max(0, r.value)) : attack + weight * r.danger;
    return { ...r, score };
  });
  return { options, minded };
}

// Returns the uid to discard. `rand` only matters for Beginner bots.
export function chooseDiscard(game: Game, p: number, skill = 1, rand: () => number = Math.random): number {
  const hand = game.hands[p];
  const counts = countKinds(hand);
  const kinds = [...new Set(hand.map(kindOf))];
  let bestKind: number;
  if (skill >= MASTER) bestKind = masterKind(game, p, counts, kinds, skill, rand);
  else {
    bestKind = attackKind(game, p, counts, kinds, skill, rand);
    const plans = skill >= MEDIUM || rand() < 0.2 ? plansByKind(game, p, counts, kinds, skill) : null;
    if (plans) {
      const best = plans.get(bestKind)!.value;
      const near = kinds.filter(k => plans.get(k)!.value <= best + 1 + 1e-9);
      if (skill < MEDIUM) bestKind = near[Math.floor(rand() * near.length)];
      // Medium folds only when an opponent is clearly close and its own hand is far off.
      else if (best >= 2 && maxThreat(game, p) >= 0.6) {
        const seen = game.seenCounts(p);
        let low = Infinity;
        for (const k of near) {
          const d = dangerOf(game, p, k, seen) + plans.get(k)!.value * 0.01;
          if (d < low) { low = d; bestKind = k; }
        }
      }
    }
  }
  // Prefer letting go of the tile just drawn when it is one of several copies.
  const drawn = game.justDrew && game.justDrew.p === p && kindOf(game.justDrew.uid) === bestKind ? game.justDrew.uid : null;
  return drawn ?? hand.find(u => kindOf(u) === bestKind)!;
}

// The bot's move after drawing: win, declare a kong, or discard.
function decideSelf(game: Game, p: number, skill: number, rand: () => number): Action {
  const opts = game.selfOptions(p);
  if (opts.win) return { type: 'win' };
  if (opts.kongs.length) {
    const counts = countKinds(game.hands[p]);
    const melds = game.melds[p];
    const before = planValue(game, p, counts, melds, skill);
    for (const k of opts.kongs) {
      const c = counts.slice();
      c[k.kind] = 0;
      const after = k.type === 'concealed'
        ? planValue(game, p, c, [...melds, { type: 'kong', kind: k.kind, concealed: true }], skill)
        : planValue(game, p, c, melds, skill);
      if (after <= before + 1e-9) return { type: 'kong', kind: k.kind };
    }
  }
  return { type: 'discard', tile: game.pid[chooseDiscard(game, p, skill, rand)] };
}

// The bot's answer to another player's discard (or an added kong it could rob).
function decideClaim(game: Game, p: number, skill: number, rand: () => number): Action {
  const o = game.claim && game.claim.options[p];
  if (!o) return { type: 'pass' };
  if (o.win) return { type: 'win' };
  const kind = kindOf(game.claim!.uid);
  const counts = countKinds(game.hands[p]);
  const melds = game.melds[p];
  const before = planValue(game, p, counts, melds, skill);
  let best = { type: 'pass' } as Action, bestValue = before - 0.01;
  const consider = (decision: Action, c: number[], meld: MeldShape) => {
    const v = planValue(game, p, c, [...melds, meld], skill);
    if (v < bestValue) { bestValue = v; best = decision; }
  };
  if (o.kong) { const c = counts.slice(); c[kind] -= 3; consider({ type: 'kong' }, c, { type: 'kong', kind, concealed: false }); }
  if (o.pung) { const c = counts.slice(); c[kind] -= 2; consider({ type: 'pung' }, c, { type: 'pung', kind, concealed: false }); }
  if (o.chows && skill >= 1) {
    for (const kinds of o.chows) {
      const c = counts.slice(); c[kinds[0]]--; c[kinds[1]]--;
      consider({ type: 'chow', kinds }, c, { type: 'chow', kind: Math.min(kind, kinds[0]), concealed: false });
    }
  }
  // Master keeps a concealed hand (worth a faan, and so double the payout) unless the
  // claim brings it close to ready; scoring pungs of dragons and its own winds are always taken.
  if (skill >= MASTER && best.type !== 'pass') {
    const scoring = isDragon(kind) || kind === 27 + game.seatWind(p) || kind === 27 + game.roundWind;
    const concealed = !melds.some(m => !m.concealed);
    const limit = best.type === 'chow' ? MASTER_TUNING.chowMax : MASTER_TUNING.openMax;
    if (!(best.type !== 'chow' && scoring) && concealed && bestValue > limit + 1e-9) return { type: 'pass' };
  }
  // Beginners let some claims go by.
  if (skill < MEDIUM && best.type !== 'pass' && rand() < 0.3) return { type: 'pass' };
  return best;
}

// The action a bot in seat p takes now, or null when it has nothing to decide.
// skill: 0 Beginner, 1 Medium, 2 Master, 3 Sensei (plays as Master for now). The result is always legal for game.apply.
export function botAction(game: Game, p: number, skill = 1, rand: () => number = Math.random): Action | null {
  if (game.phase === 'discard' && game.turn === p) return decideSelf(game, p, skill, rand);
  if (game.legalActions(p)) return decideClaim(game, p, skill, rand);
  return null;
}
