// The bot ladder: each level must beat the level below it, every release.
// Usage: node packages/engine/test/ladder.ts [deals] [minFaan] [first seed]
//
// Every deal is played four times, with one bot of the stronger level taking each
// seat in turn against three of the level below, so the luck of the deal cancels
// out. The stronger level passes when its average result per hand is ahead by
// more than three standard errors (about a 1 in 700 chance of passing by luck).
import { BOT_LEVELS, Game, botAction, mulberry32 } from '../src/index.ts';

export interface LadderResult { strong: number; weak: number; hands: number; mean: number; se: number; z: number; wins: number[] }

// Plays one hand to the end with the given level in each seat; returns each seat's points.
export function playLadderHand(seed: number, skills: number[], minFaan: number, botSeed: number): { deltas: number[]; winner: number | null } {
  const g = new Game({ minFaan, dealer: 0 });
  g.startHand(seed);
  const rand = mulberry32(botSeed);
  g.advance();
  let guard = 0;
  while (g.phase !== 'over') {
    if (++guard > 3000) throw new Error(`deal ${seed} did not finish`);
    for (const p of g.waitingOn()) g.apply(p, botAction(g, p, skills[p], rand)!);
    g.advance();
  }
  return { deltas: g.scores.slice(), winner: g.result!.type === 'win' ? g.result!.winner! : null };
}

export function ladderMatch(strong: number, weak: number, deals: number, minFaan = 3, firstSeed = 1): LadderResult {
  const perDeal: number[] = [];
  const wins = [0, 0];                          // hands won by the stronger seat, by a weaker seat
  for (let d = 0; d < deals; d++) {
    let sum = 0;
    for (let seat = 0; seat < 4; seat++) {
      const skills = [weak, weak, weak, weak];
      skills[seat] = strong;
      const { deltas, winner } = playLadderHand(firstSeed + d, skills, minFaan, ((firstSeed + d) * 4 + seat) ^ 0x5bd1e995);
      sum += deltas[seat];
      if (winner !== null) wins[winner === seat ? 0 : 1]++;
    }
    perDeal.push(sum / 4);
  }
  const mean = perDeal.reduce((a, b) => a + b, 0) / deals;
  const variance = perDeal.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, deals - 1);
  const se = Math.sqrt(variance / deals);
  return { strong, weak, hands: deals * 4, mean, se, z: se > 0 ? mean / se : 0, wins };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const DEALS = Number(process.argv[2] || 2500), MIN = Number(process.argv[3] ?? 3), SEED = Number(process.argv[4] || 1);
  let failed = false;
  for (const [strong, weak] of [[1, 0], [2, 1]]) {
    const t0 = Date.now();
    const r = ladderMatch(strong, weak, DEALS, MIN, SEED);
    const ok = r.z >= 3;
    failed ||= !ok;
    console.log(`${BOT_LEVELS[strong]} vs three ${BOT_LEVELS[weak]}: ${r.hands} hands, ${r.mean >= 0 ? '+' : ''}${r.mean.toFixed(2)} points per hand ` +
      `(standard error ${r.se.toFixed(2)}, z ${r.z.toFixed(1)}), share of wins ${(100 * r.wins[0] / Math.max(1, r.wins[0] + r.wins[1])).toFixed(1)}% ` +
      `${ok ? 'PASS' : 'FAIL'}  ${((Date.now() - t0) / r.hands).toFixed(1)} ms/hand`);
  }
  if (failed) { console.error('The bot ladder is broken: a level did not beat the level below it.'); process.exit(1); }
}
