// Plays full hands with four bots, replays every one from its log, and prints
// what happened. Usage: node packages/engine/test/simulate.ts [hands] [minFaan] [seed]
import { Game } from '../src/index.ts';
import { assert, newGame, playHand } from './helpers.ts';

const HANDS = Number(process.argv[2] || 1000), MIN = Number(process.argv[3] ?? 3), SEED = Number(process.argv[4] || 1);
const { g, rand } = newGame(SEED, MIN);
const stats = { win: 0, draw: 0, self: 0, faan: 0, chows: 0, pungs: 0, kongs: 0, rob: 0, seat: [0, 0, 0, 0], parts: {} as Record<string, number> };
const t0 = Date.now();
g.startHand();
for (let h = 0; h < HANDS; h++) {
  playHand(g, rand);
  const r = g.result!;
  const replay = Game.fromLog(JSON.parse(JSON.stringify(g.handLog())));
  assert(JSON.stringify(replay.snapshot()) === JSON.stringify(g.snapshot()), `hand ${h + 1} did not replay identically`);
  if (r.type === 'draw') stats.draw++;
  else {
    stats.win++; stats.faan += r.faan!; if (r.selfDraw) stats.self++; if (r.robbed) stats.rob++;
    stats.seat[g.seatWind(r.winner!)]++;
    for (const [name] of r.parts!) stats.parts[name] = (stats.parts[name] || 0) + 1;
  }
  for (let p = 0; p < 4; p++) for (const m of g.melds[p]) stats[`${m.type}s`]++;
  g.nextHand();
}
const ms = Date.now() - t0;
console.log(`hands ${HANDS}  minFaan ${MIN}  all replayed identically  wins ${stats.win} (${(100 * stats.win / HANDS).toFixed(1)}%)  draws ${stats.draw}  self-draw ${stats.self}  avg faan ${(stats.faan / Math.max(1, stats.win)).toFixed(2)}`);
console.log(`melds: chows ${stats.chows} pungs ${stats.pungs} kongs ${stats.kongs}  robbed kongs ${stats.rob}  ${(ms / HANDS).toFixed(1)} ms/hand`);
console.log(`wins by seat wind (E S W N): ${stats.seat.join(' ')}`);
console.log(Object.entries(stats.parts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join(' | '));
