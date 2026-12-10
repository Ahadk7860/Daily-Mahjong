// Plays whole American hands with four bots and checks the engine against itself:
//   node packages/engine/test/american-simulate.ts [hands] [skill] [seed]
// Every hand must keep all 152 tiles, end in a card hand or a wall game, and replay exactly from its log.
import { AmericanGame, amBotAction, AM_TILES, CARD, variants } from '../src/american/index.ts';
import { mulberry32 } from '../src/rng.ts';

export function simulate(hands: number, skill: number | number[], seed: number, log = false) {
  const rand = mulberry32(seed);
  const skills = Array.isArray(skill) ? skill : [skill, skill, skill, skill];
  const g = new AmericanGame({ seed });
  const stats = { hands: 0, wins: 0, draws: 0, selfDraw: 0, jokerless: 0, calls: 0, swaps: 0, second: 0, byHand: {} as Record<string, number>, discards: 0, points: [0, 0, 0, 0] };
  for (let h = 0; h < hands; h++) {
    const events = [h ? g.nextHand() : g.startHand(), ...g.advance()];
    let guard = 0;
    while (g.phase !== 'over') {
      if (++guard > 5000) throw new Error('hand does not end');
      const waiting = g.waitingOn();
      if (!waiting.length) throw new Error('stuck in ' + g.phase);
      for (const p of waiting) {
        const a = amBotAction(g, p, skills[p], rand);
        if (!a) throw new Error('bot has no move');
        events.push(...g.apply(p, a));
        if ((g.phase as string) === 'over') break;
      }
      events.push(...g.advance());
      const total = g.wall.length + g.hands.reduce((n, x) => n + x.length, 0) + g.discards.reduce((n, x) => n + x.length, 0) + g.melds.reduce((n, x) => n + x.reduce((m, y) => m + y.tiles.length, 0), 0);
      if (total !== AM_TILES) throw new Error(`tile count ${total}`);
    }
    for (const ev of events) {
      if (ev.e === 'expose') stats.calls++;
      if (ev.e === 'swap') stats.swaps++;
      if (ev.e === 'voted' && ev.go) stats.second++;
      if (ev.e === 'discard') stats.discards++;
    }
    const r = g.result!;
    stats.hands++;
    if (r.type === 'win') {
      stats.wins++;
      if (r.selfDraw) stats.selfDraw++;
      if (r.jokerless) stats.jokerless++;
      stats.byHand[r.hand!] = (stats.byHand[r.hand!] ?? 0) + 1;
      if (r.deltas.reduce((a, b) => a + b, 0) !== 0) throw new Error('payments do not sum to zero');
      const held = g.hands[r.winner!].length + g.melds[r.winner!].reduce((m, y) => m + y.tiles.length, 0);
      if (held !== 14) throw new Error(`winner holds ${held} tiles`);
    } else stats.draws++;
    // The log replays to the same end.
    const again = AmericanGame.fromLog(g.handLog());
    if (JSON.stringify(again.result) !== JSON.stringify(g.result) || JSON.stringify(again.hands) !== JSON.stringify(g.hands)) throw new Error('replay differs');
    const snap = AmericanGame.restore(JSON.parse(JSON.stringify(g.snapshot())));
    if (JSON.stringify(snap.view(0)) !== JSON.stringify(g.view(0))) throw new Error('snapshot differs');
  }
  stats.points = g.scores.slice();
  if (log) console.log(JSON.stringify(stats), `${variants().length} ways to make ${CARD.length} hands`);
  return stats;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [hands = '200', skill = '1', seed = '1'] = process.argv.slice(2);
  const t = Date.now();
  simulate(Number(hands), Number(skill), Number(seed), true);
  console.log(`${hands} hands in ${Date.now() - t} ms`);
}
