// Hints for a game against bots. They read only what this player can see: their own hand,
// their own sets, and the tiles face-up on the table. Nothing here looks at other hands or the wall.
//
//   adviseDiscard(hand, melds, seen)  which kind to throw, how far the hand is then from winning
//   adviseClaim(hand, melds, seen, claim)  whether taking a discard helps
//
// hand: kinds (0-33) in this player's concealed hand; melds: number of exposed sets;
// seen: 34 counts of tiles visible on the table (discards and exposed sets), not counting the hand.
import { shanten } from '../rules/engine.js';

const counts = kinds => { const c = new Array(34).fill(0); for (const k of kinds) if (k >= 0 && k < 34) c[k]++; return c; };

// How many unseen tiles would bring the hand one step closer.
function useful(c, m, base, seen) {
  let n = 0;
  for (let k = 0; k < 34; k++) {
    const left = 4 - c[k] - (seen[k] || 0);
    if (left <= 0) continue;
    c[k]++;
    if (shanten(c, m) < base) n += left;
    c[k]--;
  }
  return n;
}

/** Best tile to throw from a hand of 14 (counting sets). `away` is tiles from ready after throwing it (0 = one tile from winning). */
export function adviseDiscard(hand, melds, seen = []) {
  const c = counts(hand);
  let best = null;
  for (let k = 0; k < 34; k++) {
    if (!c[k]) continue;
    c[k]--;
    const s = shanten(c, melds);
    const u = useful(c, melds, s, seen);
    c[k]++;
    // Fewer steps first; then more tiles that help; then honours before suit tiles (they make no runs).
    if (!best || s < best.away || (s === best.away && (u > best.outs || (u === best.outs && k >= 27 && best.kind < 27)))) best = { kind: k, away: s, outs: u };
  }
  return best;
}

/** Does taking `kinds` (the tiles used from the hand) plus the discard help? Returns { take, ready }. */
export function adviseClaim(hand, melds, seen = [], use = []) {
  const c = counts(hand);
  const now = shanten(c, melds);
  for (const k of use) { if (!c[k]) return { take: false }; c[k]--; }
  // After a pung or chow the player throws one tile: judge the best hand left after that.
  let after = 9;
  for (let k = 0; k < 34; k++) {
    if (!c[k]) continue;
    c[k]--; after = Math.min(after, shanten(c, melds + 1)); c[k]++;
  }
  return { take: after < now, ready: after === 0 };
}

export { counts as kindCounts };
