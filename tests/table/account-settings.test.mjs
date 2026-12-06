// Table settings kept on the account: what is accepted from the account's copy, and which copy wins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTable, decide } from '../../play/account-settings.js';

test('cleanTable keeps only settings the table understands', () => {
  assert.deepEqual(
    cleanTable({ tiles: 'neon', layout: 'render', faan: 3, skill: 1, view: '2d', large: true, look: 'classic', extra: '<script>' }),
    { tiles: 'neon', layout: 'render', faan: 3, skill: 1, view: '2d', large: true });
  assert.deepEqual(cleanTable({ tiles: '../x', faan: 2, skill: 'hard', view: 'vr', large: 'yes' }), {});
  assert.deepEqual(cleanTable(null), {});
  assert.deepEqual(cleanTable('neon'), {});
});

test('decide pushes when the account has no copy', () => {
  assert.equal(decide({ tiles: 'neon' }, 5, {}, 0), 'push');
  assert.equal(decide({ tiles: 'neon' }, 5, null, 0), 'push');
});

test('decide does nothing when both copies match', () => {
  assert.equal(decide({ tiles: 'neon', look: 'old' }, 1, { tiles: 'neon' }, 9), 'same');
});

test('decide takes the newer copy', () => {
  assert.equal(decide({ tiles: 'neon' }, 5, { tiles: 'jade' }, 9), 'pull');
  assert.equal(decide({ tiles: 'neon' }, 9, { tiles: 'jade' }, 5), 'push');
  // A browser with no settings of its own always takes the account's.
  assert.equal(decide({ tiles: 'neon' }, 0, { tiles: 'jade' }, 1), 'pull');
});
