// Bot players for the American game, at three levels. A bot reads the card the
// way a player does: it finds the hands its tiles are closest to, keeps the
// tiles those hands use, and lets the rest go. It only reads what its own seat
// could see.
//
//   0 Beginner  chases the nearest hand, and now and then throws the wrong tile or lets a call go
//   1 Medium    weighs the few nearest hands, counts tiles that are already gone, calls when it helps
//   2 Master    also weighs what a hand pays and holds back tiles a player with two or more
//               exposures is clearly collecting
import { FLOWER, JOKER, faceOf, amKindOf } from './tiles.ts';
import { CARD, tilesAway, variants } from './card.ts';
import type { Exposure, Variant } from './card.ts';
import type { AmericanGame } from './game.ts';
import type { AmAction } from './protocol.ts';

export const AM_BOT_LEVELS = ['Beginner', 'Medium', 'Master'] as const;

const copies = (face: number): number => (face === FLOWER || face === JOKER ? 8 : 4);

export interface Target { v: Variant; away: number; weight: number }

// The hands worth playing for, nearest first, each with a weight that falls off quickly with distance.
export function targets(counts: number[], exposures: Exposure[], seen: number[] | null, skill: number): Target[] {
  const list: Target[] = [];
  let best = Infinity;
  for (const v of variants()) {
    const away = tilesAway(v, counts, exposures);
    if (away === Infinity) continue;
    if (seen) {
      // A tile the hand needs in a pair or single that has already gone means the hand is dead.
      let dead = false;
      for (const f of v.faces) {
        const mustHave = v.fixed[f] - Math.min(counts[f], v.fixed[f]);
        if (mustHave > copies(f) - seen[f]) { dead = true; break; }
      }
      if (dead) continue;
    }
    if (away < best) best = away;
    list.push({ v, away, weight: 0 });
  }
  const keep = list.filter(t => t.away <= best + 2);
  for (const t of keep) {
    let w = Math.pow(0.22, t.away - best);
    if (skill >= 2) w *= 0.75 + CARD[t.v.hand].value / 100;
    if (seen && skill >= 1) {
      // Fewer live tiles left for what is missing: worth less.
      let live = 0, missing = 0;
      for (const f of t.v.faces) {
        const short = t.v.need[f] - Math.min(counts[f], t.v.need[f]);
        if (!short) continue;
        missing += short;
        live += Math.min(short, copies(f) - seen[f]);
      }
      if (missing) w *= 0.4 + 0.6 * Math.min(1, (live + 0.5 * (8 - seen[JOKER])) / missing);
    }
    t.weight = w;
  }
  keep.sort((a, b) => a.away - b.away || b.weight - a.weight);
  return keep.slice(0, 40);
}

// How much each concealed face is worth keeping: [face] -> value of the least useful copy held.
export function keepValues(counts: number[], ts: Target[]): number[] {
  const value = new Array<number>(36).fill(0);
  for (let f = 0; f < 35; f++) {
    if (!counts[f]) continue;
    for (const t of ts) if (t.v.need[f] >= counts[f]) value[f] += t.weight * (t.v.fixed[f] ? 1.25 : 1);
      else if (t.v.need[f]) value[f] += t.weight * 0.15;
  }
  // A joker is worth keeping whenever any near hand has a group it can sit in.
  value[JOKER] = ts.some(t => t.v.jokerable) ? 1e6 : 0.01;
  return value;
}

// Faces a seat with exposures is plainly collecting: what its possible hands still need.
function hotFaces(game: AmericanGame, p: number): Set<number> {
  const hot = new Set<number>();
  for (let q = 0; q < 4; q++) {
    if (q === p || game.melds[q].length < 2) continue;
    const ex = game.exposures(q);
    const empty = new Array<number>(36).fill(0);
    for (const v of variants()) {
      if (tilesAway(v, empty, ex) === Infinity) continue;
      const need = v.need.slice();
      for (const e of ex) need[e.face] -= e.n;
      need.forEach((n, f) => { if (n > 0) hot.add(f); });
    }
  }
  return hot;
}

export function amBotAction(game: AmericanGame, p: number, skill = 1, random: () => number = Math.random): AmAction | null {
  const o = game.legalActions(p);
  if (!o) return null;
  const counts = game.counts(p);
  const exposures = game.exposures(p);
  const seen = skill >= 1 ? game.seenCounts(p) : null;
  const faceOfPid = (pid: number) => faceOf(amKindOf(game.uidOf[pid]));

  if (o.vote) {
    // Another three passes help a hand that is still far from anything.
    const ts = targets(counts, exposures, null, skill);
    return { type: 'vote', go: !ts.length || ts[0].away >= 5 };
  }

  if (o.charleston) {
    const c = o.charleston;
    const ts = targets(counts, exposures, null, skill);
    const value = keepValues(counts, ts);
    const order = c.tiles.map(pid => ({ pid, f: faceOfPid(pid) }))
      .map(t => ({ ...t, v: value[t.f] + (skill === 0 ? random() * 0.3 : random() * 0.02) }))
      .sort((a, b) => a.v - b.v);
    const picked: number[] = [];
    for (const t of order) {
      if (picked.length === 3) break;
      // In a courtesy pass, only give up tiles no near hand wants.
      if (c.min === 0 && !c.blind && t.v > 0.2) break;
      picked.push(t.pid);
    }
    // A blind pass keeps a strong hand whole: pass on what arrives instead.
    if (c.blind && ts.length && ts[0].away <= 3) return { type: 'pass3', tiles: picked.filter(pid => value[faceOfPid(pid)] < 0.2) };
    return { type: 'pass3', tiles: picked };
  }

  if (o.discard) {
    if (o.win !== undefined) return { type: 'win' };
    if (o.swaps?.length && (skill >= 1 || random() < 0.5)) {
      // Trade when the tile given up is not one a near hand needs in a pair or single.
      const ts = targets(counts, exposures, seen, skill);
      for (const s of o.swaps) {
        const f = faceOfPid(s.tile);
        const before = ts.length ? ts[0].away : 99;
        const after = counts.slice();
        after[f]--; after[JOKER]++;
        const t2 = targets(after, exposures, seen, skill);
        if (t2.length && t2[0].away <= before) return { type: 'swap', tile: s.tile, seat: s.seat, meld: s.meld };
      }
    }
    const ts = targets(counts, exposures, seen, skill);
    const value = keepValues(counts, ts);
    const hot = skill >= 2 && ts.length && ts[0].away > 2 ? hotFaces(game, p) : null;
    let bestPid = o.discard[0], bestV = Infinity;
    for (const pid of o.discard) {
      const f = faceOfPid(pid);
      let v = value[f];
      if (hot?.has(f) && f !== JOKER) v += 0.35;
      if (seen && f < 35) v += 0.002 * (copies(f) - seen[f]);      // between equals, throw the tile with fewer left to pair it
      v += skill === 0 ? random() * 0.25 : random() * 0.001;
      if (v < bestV) { bestV = v; bestPid = pid; }
    }
    return { type: 'discard', tile: bestPid };
  }

  // A claim.
  if (o.win !== undefined) return { type: 'win' };
  if (o.calls?.length && game.claim) {
    if (skill === 0 && random() < 0.25) return { type: 'pass' };
    const face = faceOf(amKindOf(game.claim.uid));
    const before = targets(counts, exposures, seen, skill);
    const bestBefore = before.length ? before[0].away : 99;
    let pick: AmAction | null = null, bestAfter = bestBefore;
    for (const c of o.calls) {
      const jokers = c.minJokers;
      const after = counts.slice();
      after[face] -= c.size - 1 - jokers;
      after[JOKER] -= jokers;
      const t2 = targets(after, [...exposures, { face, n: c.size }], seen, skill);
      if (!t2.length) continue;
      // The call must bring the hand closer, and not by burning jokers it would need anyway.
      if (t2[0].away < bestAfter) { bestAfter = t2[0].away; pick = { type: 'call', size: c.size, jokers }; }
    }
    if (pick) return pick;
  }
  return { type: 'pass' };
}
