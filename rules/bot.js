// Bot players for the Hong Kong engine. A bot picks a goal that can reach the
// table's faan minimum (a flush, all pungs, or the fastest hand) and plays the
// discard that keeps it closest to that goal.
import { kindOf, countKinds, isDragon } from './engine.js';

// ---- Shanten (how many tiles away from a complete hand) ----
const memo = new Map();
function groupTable(a, n, runs) {
  let key = runs ? 1 : 0;
  for (let i = 0; i < n; i++) key = key * 5 + a[i];
  let t = memo.get(key);
  if (t) return t;
  t = [new Int8Array(5).fill(-1), new Int8Array(5).fill(-1)];
  const c = a.slice(0, n);
  (function rec(i, sets, parts, pair) {
    while (i < n && c[i] === 0) i++;
    if (i >= n) { if (sets <= 4 && parts > t[pair][sets]) t[pair][sets] = parts; return; }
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
export function shanten(counts, m, onlySuit = -1) {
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
export function pungShanten(counts, m) {
  let trip = m, pairs = 0;
  for (let k = 0; k < 34; k++) { if (counts[k] >= 3) trip++; else if (counts[k] === 2) pairs++; }
  trip = Math.min(trip, 4);
  return 2 * (4 - trip) + 1 - Math.min(pairs, 5 - trip) - 1;
}

function goalShanten(goal, counts, m) {
  if (goal === 'any') return shanten(counts, m);
  if (goal === 'pungs') return pungShanten(counts, m);
  return shanten(counts, m, goal);            // flush in suit 0-2
}

// Goals still open given the exposed melds, each with a penalty for how far it
// is from guaranteeing the faan minimum.
function goalsFor(game, p, counts, melds, skill) {
  if (game.minFaan <= 0 || skill < 1) return [['any', 0]];
  const seat = game.seatWind(p);
  const scoring = k => isDragon(k) || k === 27 + seat || k === 27 + game.roundWind;
  let sure = 0;
  for (const m of melds) if (m.type !== 'chow' && scoring(m.kind)) sure++;
  for (let k = 27; k < 34; k++) if (counts[k] >= 3 && scoring(k)) sure++;
  const flowers = game.flowers[p].map(kindOf);
  if (!flowers.length) sure++;
  sure += flowers.filter(k => (k - 34) % 4 === seat).length;
  if (!melds.some(m => !m.concealed)) sure++;
  // One more faan usually arrives from a self-draw or an all-chow hand.
  const goals = [['any', Math.max(0, game.minFaan - sure - 1) * 1.2]];
  const extra = Math.max(0, game.minFaan - 3 - sure) * 1.2;
  if (!melds.some(m => m.type === 'chow')) goals.push(['pungs', 0.3 + extra]);
  for (let s = 0; s < 3; s++) {
    if (melds.every(m => m.kind >= 27 || Math.floor(m.kind / 9) === s)) goals.push([s, 0.3 + extra]);
  }
  return goals;
}

function planValue(game, p, counts, melds, skill) {
  let best = Infinity;
  for (const [goal, penalty] of goalsFor(game, p, counts, melds, skill)) {
    best = Math.min(best, goalShanten(goal, counts, melds.length) + penalty);
  }
  return best;
}

// How lonely a tile is: low scores are discarded first.
function keepScore(game, p, counts, k) {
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

export function chooseDiscard(game, p, skill = 1) {
  const hand = game.hands[p];
  const counts = countKinds(hand);
  const melds = game.melds[p];
  const m = melds.length;
  const kinds = [...new Set(hand.map(kindOf))];
  let pick = null;
  for (const [goal, penalty] of goalsFor(game, p, counts, melds, skill)) {
    for (const k of kinds) {
      counts[k]--;
      const sh = goalShanten(goal, counts, m);
      counts[k]++;
      const value = sh + penalty;
      if (!pick || value < pick.value - 1e-9) pick = { value, goal, sh, kinds: [k] };
      else if (Math.abs(value - pick.value) < 1e-9 && goal === pick.goal) pick.kinds.push(k);
    }
  }
  let bestKind = pick.kinds[0];
  if (pick.kinds.length > 1) {
    const seen = game.seenCounts(p);
    let bestScore = -Infinity;
    for (const k of pick.kinds) {
      counts[k]--;
      let accept = 0;
      if (skill >= 1) {
        for (let t = 0; t < 34; t++) {
          if (seen[t] >= 4) continue;
          if (typeof pick.goal === 'number' && t < 27 && Math.floor(t / 9) !== pick.goal) continue;
          counts[t]++;
          if (goalShanten(pick.goal, counts, m) < pick.sh) accept += 4 - seen[t];
          counts[t]--;
        }
      }
      counts[k]++;
      const offGoal = typeof pick.goal === 'number' && k < 27 && Math.floor(k / 9) !== pick.goal ? 50 : 0;
      const score = offGoal + accept * 2 - keepScore(game, p, counts, k) + (skill < 1 ? game.rng() * 4 : 0);
      if (score > bestScore) { bestScore = score; bestKind = k; }
    }
  }
  // Prefer letting go of the tile just drawn when it is one of several copies.
  const drawn = game.justDrew && game.justDrew.p === p && kindOf(game.justDrew.uid) === bestKind ? game.justDrew.uid : null;
  return drawn ?? hand.find(u => kindOf(u) === bestKind);
}

// The bot's move after drawing: win, declare a kong, or discard.
export function decideSelf(game, p, skill = 1) {
  const opts = game.selfOptions(p);
  if (opts.win) return { type: 'win' };
  if (opts.kongs.length) {
    const counts = countKinds(game.hands[p]);
    const melds = game.melds[p];
    const before = planValue(game, p, counts, melds, skill);
    for (const k of opts.kongs) {
      const c = counts.slice();
      let after;
      if (k.type === 'concealed') { c[k.kind] = 0; after = planValue(game, p, c, [...melds, { type: 'kong', kind: k.kind, concealed: true }], skill); }
      else { c[k.kind] = 0; after = planValue(game, p, c, melds, skill); }
      if (after <= before + 1e-9) return { type: 'kong', kind: k.kind };
    }
  }
  return { type: 'discard', uid: chooseDiscard(game, p, skill) };
}

// The bot's answer to another player's discard (or an added kong it could rob).
export function decideClaim(game, p, skill = 1) {
  const o = game.claim && game.claim.options[p];
  if (!o) return { type: 'pass' };
  if (o.win) return { type: 'win' };
  const kind = kindOf(game.claim.uid);
  const counts = countKinds(game.hands[p]);
  const melds = game.melds[p];
  const before = planValue(game, p, counts, melds, skill);
  let best = { type: 'pass' }, bestValue = before - 0.01;
  const consider = (decision, c, meld) => {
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
  return best;
}
