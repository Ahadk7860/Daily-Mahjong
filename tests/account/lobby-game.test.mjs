import test from 'node:test';
import assert from 'node:assert/strict';
import { pickGame } from '../../lobby/game-model.js';

test('the Play page picks the game from the link, then the device, then Hong Kong', () => {
  assert.equal(pickGame('', null), 'hong-kong');
  assert.equal(pickGame('?game=american', null), 'american');
  assert.equal(pickGame('?game=american', 'hong-kong'), 'american');
  assert.equal(pickGame('', 'american'), 'american');
  assert.equal(pickGame('?game=hk', 'american'), 'hong-kong');
  assert.equal(pickGame('?game=nonsense', 'bogus'), 'hong-kong');
});
