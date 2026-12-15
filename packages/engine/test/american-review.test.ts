import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AmericanGame, amBotAction } from '../src/american/index.ts';
import type { AmAction, AmHandLog } from '../src/american/index.ts';
import { reviewAmHand, replayAmHand, amReviewFacts, AM_REVIEW_LIMITS } from '../src/american/review.ts';
import { mulberry32 } from '../src/rng.ts';

const NAMES = ['You', 'Rosa', 'Leon', 'May'];

// Plays hands with bots; `mine` may replace seat 0's move (return null to let the bot play).
function play(hands: number, skill: number, seed: number, opts: { charleston?: boolean; mine?: (g: AmericanGame, bot: AmAction) => AmAction | null } = {}): AmHandLog[] {
  const rand = mulberry32(seed);
  const g = new AmericanGame({ seed, charleston: opts.charleston ?? true });
  const logs: AmHandLog[] = [];
  for (let h = 0; h < hands; h++) {
    h ? g.nextHand() : g.startHand();
    g.advance();
    while (g.phase !== 'over') {
      for (const p of g.waitingOn()) {
        const bot = amBotAction(g, p, p === 0 ? skill : 1, rand)!;
        g.apply(p, (p === 0 && opts.mine?.(g, bot)) || bot);
        if ((g.phase as string) === 'over') break;
      }
      g.advance();
    }
    logs.push(g.handLog());
  }
  return logs;
}
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

test('the coach agrees with a Master and marks a Beginner down', () => {
  const master = play(25, 2, 11).map(l => reviewAmHand(l, 0, NAMES));
  const beginner = play(25, 0, 12).map(l => reviewAmHand(l, 0, NAMES));
  assert.ok(mean(master.map(r => r.accuracy)) >= 97, `Master accuracy ${mean(master.map(r => r.accuracy))}`);
  assert.equal(master.reduce((n, r) => n + r.counts.mistake + r.counts.blunder, 0), 0, 'a Master makes no mistakes by its own reading');
  assert.ok(mean(beginner.map(r => r.accuracy)) < mean(master.map(r => r.accuracy)), 'a Beginner scores lower');
  for (const r of [...master, ...beginner]) {
    assert.equal(r.variant, 'american');
    assert.equal(r.limits, AM_REVIEW_LIMITS);
    for (const d of r.decisions) assert.ok(d.text.length > 10 && d.near.length > 0);
  }
});

test('every kind of decision is reviewed: passes, the vote, discards and claims', () => {
  const seen = new Set<string>();
  for (const l of play(12, 1, 3)) for (const d of reviewAmHand(l, 0, NAMES).decisions) seen.add(d.when);
  assert.deepEqual([...seen].sort(), ['charleston', 'claim', 'turn', 'vote']);
});

test('throwing a joker a hand could use is a blunder, and passing Mahjong is one too', () => {
  let threw = false;
  const jokers = play(30, 2, 5, { mine: (g, bot) => {
    if (threw || bot.type !== 'discard' || g.phase !== 'discard') return null;
    const joker = g.hands[0].find(u => u >= 144);
    if (joker === undefined) return null;
    threw = true;
    return { type: 'discard', tile: g.pid[joker] };
  } });
  assert.ok(threw, 'seat 0 held a joker at some point');
  const all = jokers.flatMap(l => reviewAmHand(l, 0, NAMES).decisions);
  const j = all.find(d => d.tags.includes('am-threw-joker'));
  assert.ok(j && j.grade === 'blunder' && /joker/i.test(j.text));

  let passed = false;
  const wins = play(80, 2, 9, { mine: (g, bot) => {
    if (passed || bot.type !== 'win') return null;
    passed = true;
    return g.phase === 'claim' ? { type: 'pass' } : { type: 'discard', tile: g.legalActions(0)!.discard![0] };
  } });
  assert.ok(passed, 'seat 0 was offered Mahjong at some point');
  const w = wins.flatMap(l => reviewAmHand(l, 0, NAMES).decisions).find(d => d.tags.includes('passed-win'));
  assert.ok(w && w.grade === 'blunder' && w.best.type === 'win');
});

test('the replay shows every step, and a hand played without the Charleston replays too', () => {
  for (const charleston of [true, false]) {
    const [log] = play(1, 1, 21, { charleston });
    const rp = replayAmHand(log);
    assert.equal(rp.steps.length, log.actions.length + 1);
    assert.equal(rp.steps[0].view.seats.every(s => s.tiles && s.tiles.length >= 13), true, 'all four hands are shown');
    assert.equal(rp.steps.at(-1)!.view.phase, 'over');
    const review = reviewAmHand(log, 0, NAMES);
    assert.equal(review.decisions.some(d => d.when === 'charleston'), charleston);
    const facts = amReviewFacts(review, NAMES) as { game: string; houseRules: string };
    assert.match(facts.game, /American/);
    assert.ok(JSON.stringify(facts).length < 12000);
  }
});
