// Picks W, the weight of each head-to-head in a rated match (packages/server/src/rating.ts), by simulation.
// 400 players with a hidden true rating play random four-player matches; luck is large, as in mahjong
// (one match's finishing order follows true rating only loosely). For each W it prints how far shown
// players' shown order matches the true order (rank correlation, 1 = perfect) after 5, 20 and 60 matches
// each, and how many points a settled rating moves per match. Higher order, smaller swing is better.
// Run: npm run ratings:sim
import { rateMatch, START_RD } from '../packages/server/src/rating.ts';

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const normal = rand => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());
const LUCK = 450; // spread of one match's performance, in rating points

function rankCorrelation(players) {
  const rank = key => { const r = new Map(); players.slice().sort((a, b) => a[key] - b[key]).forEach((p, i) => r.set(p, i)); return r; };
  const a = rank('truth'), b = rank('rating'), n = players.length;
  const d2 = players.reduce((s, p) => s + (a.get(p) - b.get(p)) ** 2, 0);
  return 1 - (6 * d2) / (n * (n * n - 1));
}

function run(w, seed = 7) {
  const rand = rng(seed);
  const players = Array.from({ length: 400 }, () => ({ truth: 1000 + 300 * normal(rand), rating: 1000, rd: START_RD }));
  const out = {};
  let swing = 0, swings = 0;
  for (let round = 1; round <= 60; round++) {
    const order = players.map((_, i) => i).sort(() => rand() - 0.5);
    for (let k = 0; k < order.length; k += 4) {
      const four = order.slice(k, k + 4).map(i => players[i]);
      const points = four.map(p => p.truth + LUCK * normal(rand));
      const next = rateMatch(four, points, 0, w);
      four.forEach((p, i) => { if (round > 40) { swing += Math.abs(next[i].rating - p.rating); swings++; } p.rating = next[i].rating; p.rd = next[i].rd; });
    }
    if ([5, 20, 60].includes(round)) out[round] = Math.round(rankCorrelation(players) * 1000) / 1000;
  }
  return { w, order5: out[5], order20: out[20], order60: out[60], settledSwing: Math.round(swing / swings) };
}

console.table([0.3, 0.4, 0.5, 0.7, 1].map(w => run(w)));
