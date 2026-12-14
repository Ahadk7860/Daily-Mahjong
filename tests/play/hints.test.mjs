import test from 'node:test';
import assert from 'node:assert/strict';
import { adviseDiscard, adviseClaim } from '../../play/hints.js';

test('throws the lone honour from an otherwise tidy hand', () => {
  // 1-2-3 dots, 4-5-6 bamboo, 7-8-9 characters, 5-5 dots, 2-3 bamboo, lone North
  const hand = [0, 1, 2, 12, 13, 14, 24, 25, 26, 4, 4, 10, 11, 30];
  const a = adviseDiscard(hand, 0);
  assert.equal(a.kind, 30);
  assert.equal(a.away, 0, 'one tile from winning after throwing North');
});

test('a ready hand plus a useless tile: says one away', () => {
  const hand = [27, 27, 27, 0, 1, 2, 9, 10, 11, 18, 19, 20, 31, 33];
  const a = adviseDiscard(hand, 0);
  assert.ok([31, 33].includes(a.kind));
  assert.equal(a.away, 0);
});

test('pung that finishes a set is worth taking; a pung that breaks a run is not', () => {
  const hand = [0, 1, 2, 12, 13, 14, 24, 25, 31, 31, 4, 4, 33];   // 13 tiles, two pairs
  assert.equal(adviseClaim(hand, 0, [], [31, 31]).take, true);
  const hand2 = [0, 1, 2, 2, 3, 4, 9, 10, 11, 18, 19, 20, 27];
  assert.equal(adviseClaim(hand2, 0, [], [2, 2]).take, false);
});
