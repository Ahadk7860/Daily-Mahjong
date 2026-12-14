import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AmericanGame, amBotAction, CARD } from '../src/american/index.ts';
import { mulberry32 } from '../src/rng.ts';

// Plays `hands` hands with Medium bots under the given scoring and returns each result with the winner's exposures.
function play(scoring: 'table' | 'tournament', hands: number, seed: number) {
  const rand = mulberry32(seed);
  const g = new AmericanGame({ seed, scoring });
  const out: { r: NonNullable<AmericanGame['result']>; shown: number; log: ReturnType<AmericanGame['handLog']> }[] = [];
  for (let h = 0; h < hands; h++) {
    h ? g.nextHand() : g.startHand();
    g.advance();
    while (g.phase !== 'over') {
      for (const p of g.waitingOn()) { g.apply(p, amBotAction(g, p, 1, rand)!); if ((g.phase as string) === 'over') break; }
      g.advance();
    }
    const r = g.result!;
    out.push({ r, shown: r.type === 'win' ? g.melds[r.winner!].length : 0, log: g.handLog() });
  }
  return { out, scores: g.scores.slice() };
}

test('tournament scoring: value to the winner, +10 self-picked, +20 no jokers, the thrower loses 10, 20 or 25, a wall game gives 10 each', () => {
  const { out, scores } = play('tournament', 60, 7);
  const total = [0, 0, 0, 0];
  let wins = 0, draws = 0;
  for (const { r, shown } of out) {
    r.deltas.forEach((d, p) => { total[p] += d; });
    assert.equal(r.scoring, 'tournament');
    if (r.type === 'draw') { draws++; assert.deepEqual(r.deltas, [10, 10, 10, 10]); continue; }
    wins++;
    const value = CARD.find(h => h.id === r.hand)!.value;
    assert.equal(r.deltas[r.winner!], value + (r.selfDraw ? 10 : 0) + (r.jokerless ? 20 : 0));
    for (let p = 0; p < 4; p++) {
      if (p === r.winner) continue;
      assert.equal(r.deltas[p], !r.selfDraw && p === r.from ? -(shown >= 3 ? 25 : shown === 2 ? 20 : 10) : 0);
    }
  }
  assert.ok(wins > 10 && draws > 0, `a mix of results (${wins} wins, ${draws} wall games)`);
  assert.deepEqual(scores, total);
});

test('the same seed deals the same hands under either scoring, and a tournament hand replays with its points', () => {
  const a = play('table', 6, 21), b = play('tournament', 6, 21);
  a.out.forEach((x, i) => {
    assert.equal(x.r.type, b.out[i].r.type);
    assert.equal(x.r.winner, b.out[i].r.winner);
    if (x.r.type === 'win') assert.equal(x.r.deltas.reduce((s, d) => s + d, 0), 0);      // table scoring is paid between players
    assert.equal(x.r.scoring, undefined);
  });
  for (const { r, log } of b.out) {
    assert.equal(log.setup.scoring, 'tournament');
    assert.deepEqual(AmericanGame.fromLog(log).result!.deltas, r.deltas);
  }
});
