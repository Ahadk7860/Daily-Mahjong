import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEGINNER, BOT_LEVELS, Game, MASTER, MEDIUM, PLAYABLE_BOT_LEVELS, SENSEI, botLevelForDb } from '../src/index.ts';
import { newGame, playHand } from './helpers.ts';
import { ladderMatch } from './ladder.ts';

test('bot levels are named and stored the way the PRD and database expect', () => {
  assert.deepEqual([...BOT_LEVELS], ['Beginner', 'Medium', 'Master', 'Sensei']);
  assert.deepEqual([BEGINNER, MEDIUM, MASTER, SENSEI], [0, 1, 2, 3]);
  assert.deepEqual([...PLAYABLE_BOT_LEVELS], [0, 1, 2]);
  assert.deepEqual([0, 1, 2, 3].map(botLevelForDb), [1, 2, 3, 4]);
});

test('every level plays legal, replayable hands at every faan minimum', () => {
  for (const minFaan of [0, 1, 3]) {
    const { g, rand } = newGame(7 + minFaan, minFaan);
    g.startHand();
    for (let h = 0; h < 40; h++) {
      playHand(g, rand, {}, [BEGINNER, MEDIUM, MASTER, h % 3]);
      const again = Game.fromLog(JSON.parse(JSON.stringify(g.handLog())));
      assert.equal(JSON.stringify(again.snapshot()), JSON.stringify(g.snapshot()));
      g.nextHand();
    }
  }
});

test('the ladder match is deterministic for the same deals', () => {
  const a = ladderMatch(MASTER, MEDIUM, 6, 3, 40);
  const b = ladderMatch(MASTER, MEDIUM, 6, 3, 40);
  assert.equal(a.hands, 24);
  assert.deepEqual(a, b);
});
