import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEGINNER, Game, MASTER, botAction, kindOf, mulberry32 } from '../src/index.ts';
import { GRADES, reviewFacts, reviewHand } from '../src/review.ts';
import type { Action, HandLog } from '../src/index.ts';

const NAMES = ['Jo', 'You', 'Leon', 'May'];

// Plays hands with bots; `pick` may replace seat 1's move. Returns each finished hand's log.
function playHands(seed: number, hands: number, skills: number[], pick?: (g: Game, a: Action) => Action): HandLog[] {
  const g = new Game({ seed, minFaan: 3 });
  const rand = mulberry32(seed + 1);
  const logs: HandLog[] = [];
  g.startHand();
  for (let h = 0; h < hands; h++) {
    g.advance();
    while (g.phase !== 'over') {
      const p = g.waitingOn()[0];
      let a = botAction(g, p, skills[p], rand)!;
      if (p === 1 && pick) a = pick(g, a);
      g.apply(p, a);
      g.advance();
    }
    logs.push(JSON.parse(JSON.stringify(g.handLog())));
    g.nextHand();
  }
  return logs;
}

test('a Master player reviewed by the coach has nothing to improve', () => {
  let decisions = 0;
  for (const log of playHands(11, 25, [MASTER, MASTER, MASTER, MASTER])) {
    const r = reviewHand(log, 1, NAMES);
    assert.equal(r.decisions.length, log.actions.filter(([p]) => p === 1).length);
    for (const d of r.decisions) assert.equal(d.grade, 'best', `${d.text} (step ${d.step})`);
    assert.equal(r.accuracy, 100);
    assert.deepEqual(r.keys, []);
    assert.equal(r.tilesFromWin === 0, r.result.won);
    assert.ok(r.tilesFromWin >= 0 && r.tilesFromWin <= 9);
    decisions += r.decisions.length;
  }
  assert.ok(decisions > 200);
});

test('a Beginner scores below a Master, and the costly moves are named', () => {
  const accuracy = (skill: number) => {
    const rs = playHands(23, 30, [MASTER, skill, MASTER, MASTER]).map(log => reviewHand(log, 1, NAMES));
    return { mean: rs.reduce((n, r) => n + r.accuracy, 0) / rs.length, rs };
  };
  const beginner = accuracy(BEGINNER), master = accuracy(MASTER);
  assert.equal(master.mean, 100);
  assert.ok(beginner.mean < 92, `beginner accuracy ${beginner.mean}`);
  const flagged = beginner.rs.flatMap(r => r.keys.map(i => r.decisions[i]));
  assert.ok(flagged.length > 10);
  for (const d of flagged) {
    assert.ok(d.loss > 0.14 && d.tags.length > 0 && d.text.length > 20);
    assert.ok(GRADES.indexOf(d.grade) >= 2);
  }
  // Keys are ordered worst first.
  for (const r of beginner.rs) for (let i = 1; i < r.keys.length; i++) assert.ok(r.decisions[r.keys[i - 1]].loss >= r.decisions[r.keys[i]].loss);
});

test('letting a win go is a blunder, on a self-draw and on a discard', () => {
  const seen = { self: 0, claim: 0 };
  // Seat 1 never takes a win: it throws the drawn tile or passes.
  const refuse = (g: Game, a: Action): Action => {
    if (a.type !== 'win') return a;
    if (g.phase === 'discard') { seen.self++; return g.defaultAction(1)!; }
    seen.claim++; return { type: 'pass' };
  };
  const logs = playHands(5, 120, [MASTER, MASTER, MASTER, MASTER], refuse);
  let blunders = 0;
  for (const log of logs) {
    const r = reviewHand(log, 1, NAMES);
    for (const d of r.decisions.filter(x => x.tags.includes('passed-win'))) {
      assert.equal(d.grade, 'blunder');
      assert.equal(d.best.type, 'win');
      assert.equal(r.decisions[r.keys[0]].grade, 'blunder');
      blunders++;
    }
  }
  assert.ok(seen.self > 0 && seen.claim > 0, JSON.stringify(seen));
  assert.equal(blunders, seen.self + seen.claim);
});

test('a deal-in is marked on the discard that caused it, and is not a mistake by itself', () => {
  let dealIns = 0;
  for (const log of playHands(31, 80, [MASTER, MASTER, MASTER, MASTER])) {
    const r = reviewHand(log, 1, NAMES);
    const marked = r.decisions.filter(d => d.tags.includes('dealt-in'));
    assert.equal(marked.length, r.result.dealtIn ? 1 : 0);
    if (!r.result.dealtIn) continue;
    dealIns++;
    assert.equal(marked[0], r.decisions.filter(d => d.played.type === 'discard').at(-1));
    assert.equal(marked[0].grade, 'best');
    assert.match(marked[0].text, /bad luck/);
    assert.ok(r.result.delta < 0);
  }
  assert.ok(dealIns > 3);
});

test('reviews are plain data, repeatable, and never call an opponent a bot', () => {
  for (const log of playHands(47, 12, [MASTER, BEGINNER, MASTER, MASTER])) {
    const a = reviewHand(log, 1, NAMES), b = reviewHand(log, 1, NAMES);
    assert.deepEqual(a, b);
    assert.deepEqual(JSON.parse(JSON.stringify(a)), a);
    const words = JSON.stringify([a, reviewFacts(a, NAMES)]);
    assert.doesNotMatch(words, /\bbots?\b/i);
    for (const d of a.decisions) {
      assert.ok(d.hand.length % 3 === (d.when === 'turn' ? 2 : 1));
      if (d.played.type === 'discard' && d.options.length) {
        assert.ok(d.options.some(o => o.kind === (d.played as { kind: number }).kind));
        assert.ok(d.options.length <= 4);
      }
    }
  }
});

test('the played discard is read from the log, whichever copy of the tile was thrown', () => {
  const [log] = playHands(3, 1, [MASTER, MASTER, MASTER, MASTER]);
  const g = Game.fromLog(log);
  const r = reviewHand(log, 1, NAMES);
  const thrown = g.discards[1].length + g.melds.flat().filter(m => m.from === 1).length;
  assert.equal(r.decisions.filter(d => d.played.type === 'discard').length, thrown);
  assert.ok(kindOf(0) === 0);
});
