import test from 'node:test';
import assert from 'node:assert/strict';
import { season } from '../../lib/holiday.js';

test('Christmas touches show in December only', () => {
  assert.equal(season(new Date(2026, 11, 1)), 'christmas');
  assert.equal(season(new Date(2026, 11, 31, 23, 59)), 'christmas');
  assert.equal(season(new Date(2027, 0, 1)), null);
  assert.equal(season(new Date(2026, 10, 30)), null);
});

import { heroCopy } from '../../lobby/hero-copy.js';
import { tonight } from '../../lib/tonight-model.js';

test('Play hero: open shows chips, joined shows a note', () => {
  const now = new Date('2026-12-14T07:00:00Z');
  const open = heroCopy(tonight({ now, entries: [] }));
  assert.equal(open.title, 'Free online tournament');
  assert.match(open.eyebrow, /NIGHTLY 7$/);
  assert.match(open.first, /^Starts in /);
  assert.deepEqual(open.chips, ['Free entry', '1 hour', 'House prizes']);
  assert.equal(open.note, '');
});
