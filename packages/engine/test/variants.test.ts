// Experimental rule flags (skill experiment): off by default, and each does what it says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, unitFor, PAY, isBonus, kindOf } from '../src/index.ts';
import { ARMS, playHand, LEVELS } from './skill/sim.ts';

test('no variant leaves the deal and snapshot unchanged', () => {
  const a = new Game({ dealer: 0 }); a.startHand(42);
  const b = new Game({ dealer: 0, variant: {} }); b.startHand(42);
  assert.deepEqual(a.wall, b.wall);
  assert.ok(!('hooks' in JSON.parse(JSON.stringify(a.snapshot()))));
});

test('noFlowers deals from 136 tiles', () => {
  const g = new Game({ variant: { flowers: 'none' } }); g.startHand(7);
  assert.equal(g.wall.length, 136);
  assert.ok(g.wall.every(u => !isBonus(kindOf(u))));
});

test('payout tables', () => {
  assert.equal(unitFor(3), PAY[3]);
  assert.equal(unitFor(10, 'flat'), 8);
  assert.equal(unitFor(13, 'spicy'), 8192);
});

test('every arm plays a hand to the end with bots', () => {
  const lv = [LEVELS[9], LEVELS[6], LEVELS[3], LEVELS[0]];
  for (const arm of ARMS) {
    const h = playHand(arm, 1234, 0, lv, 99);
    assert.equal(h.deltas.reduce((x, y) => x + y, 0), 0, arm.id);
  }
});
