// Plays full hands with four bots and checks the engine's invariants.
// Usage: node rules/test/simulate.mjs [hands] [minFaan] [seed]
import { Game, kindOf, isBonus, mulberry32, countKinds, scoreHand } from '../engine.js';
import { decideSelf, decideClaim } from '../bot.js';

const HANDS = Number(process.argv[2] || 300), MIN = Number(process.argv[3] ?? 3), SEED = Number(process.argv[4] || 1);
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };

function check(g) {
  const all = [...g.wall];
  for (let p = 0; p < 4; p++) {
    all.push(...g.hands[p], ...g.flowers[p], ...g.discards[p]);
    for (const m of g.melds[p]) {
      all.push(...m.tiles);
      assert(m.tiles.length === (m.type === 'kong' ? 4 : 3), 'meld size');
      const ks = m.tiles.map(kindOf).sort((a, b) => a - b);
      if (m.type === 'chow') assert(ks[0] < 27 && ks[1] === ks[0] + 1 && ks[2] === ks[0] + 2 && ks[0] % 9 <= 6, 'bad chow');
      else assert(ks.every(k => k === m.kind), 'bad pung/kong');
    }
    assert(g.flowers[p].every(u => isBonus(kindOf(u))), 'non-flower in flowers');
    if (g.phase !== 'deal' && g.phase !== 'flowers') {
      assert(g.hands[p].every(u => !isBonus(kindOf(u))), 'flower in hand');
      const n = g.hands[p].length + 3 * g.melds[p].length;
      const expect = (g.phase === 'discard' && g.turn === p) || (g.phase === 'over' && g.result.type === 'win' && g.result.winner === p) ? 14 : 13;
      assert(n === expect, `hand size ${n} != ${expect} (phase ${g.phase}, p${p}, turn ${g.turn})`);
    }
  }
  assert(all.length === 144 && new Set(all).size === 144, `tile conservation: ${all.length}`);
  for (const u of g.wall) { const s = g.wallSlot(u); assert(s.player >= 0 && s.player < 4 && s.stack >= 0 && s.stack < 18, 'wall slot'); }
}

export function playHand(g, skills = [1, 1, 1, 1], onStep = () => {}) {
  let guard = 0;
  while (g.phase !== 'over') {
    assert(++guard < 2000, 'hand did not finish');
    if (g.phase === 'deal') g.dealStep();
    else if (g.phase === 'flowers') g.flowerStep();
    else if (g.phase === 'draw') g.drawStep();
    else if (g.phase === 'discard') {
      const p = g.turn, d = decideSelf(g, p, skills[p]);
      if (d.type === 'win') g.declareSelfWin(p);
      else if (d.type === 'kong') g.declareKong(p, d.kind);
      else g.discard(p, d.uid);
    } else if (g.phase === 'claim') {
      g.resolveClaims([0, 1, 2, 3].map(q => decideClaim(g, q, skills[q])));
    }
    check(g); onStep(g);
  }
}

if (process.argv[1].endsWith('simulate.mjs')) {
  const g = new Game({ rng: mulberry32(SEED), minFaan: MIN });
  const stats = { win: 0, draw: 0, self: 0, faan: 0, parts: {}, kongs: 0, chows: 0, pungs: 0, rob: 0, slots: new Set() };
  const t0 = Date.now();
  g.startHand();
  for (let h = 0; h < HANDS; h++) {
    // The 144 wall slots must be distinct at the start of every hand.
    const slots = new Set(g.wall.map(u => { const s = g.wallSlot(u); return `${s.player}-${s.stack}-${s.layer}`; }));
    assert(slots.size === 144, 'wall slots not distinct');
    playHand(g);
    const r = g.result;
    if (r.type === 'draw') { stats.draw++; assert(g.wall.length === 0, 'draw with tiles left'); }
    else {
      stats.win++; stats.faan += r.faan; if (r.selfDraw) stats.self++;
      assert(r.faan >= MIN, 'win below minimum');
      assert(r.deltas.reduce((a, b) => a + b, 0) === 0, 'payments do not sum to zero');
      for (const [name] of r.parts) stats.parts[name] = (stats.parts[name] || 0) + 1;
      if (r.parts.some(([n]) => n === 'Robbing the kong')) stats.rob++;
      // Re-score the winning hand independently.
      const s = scoreHand({ concealedCounts: countKinds(g.hands[r.winner]), melds: g.melds[r.winner], flowers: g.flowers[r.winner].map(kindOf),
        seatWind: g.seatWind(r.winner), roundWind: g.roundWind, selfDraw: r.selfDraw, winKind: kindOf(r.tile) });
      assert(s.complete, 'winner hand is not complete');
    }
    for (let p = 0; p < 4; p++) for (const m of g.melds[p]) stats[m.type + 's']++;
    assert(g.scores.reduce((a, b) => a + b, 0) === 0, 'scores do not sum to zero');
    g.nextHand();
  }
  const ms = Date.now() - t0;
  console.log(`hands ${HANDS}  minFaan ${MIN}  wins ${stats.win} (${(100 * stats.win / HANDS).toFixed(1)}%)  draws ${stats.draw}  self-draw ${stats.self}  avg faan ${(stats.faan / Math.max(1, stats.win)).toFixed(2)}`);
  console.log(`melds: chows ${stats.chows} pungs ${stats.pungs} kongs ${stats.kongs}  robbed kongs ${stats.rob}  round wind ${g.roundWind} dealerPasses ${g.dealerPasses}  ${(ms / HANDS).toFixed(1)} ms/hand`);
  console.log(Object.entries(stats.parts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join(' | '));
  console.log('scores', g.scores.join(' '));
}
