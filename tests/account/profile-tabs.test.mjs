import test from 'node:test';
import assert from 'node:assert/strict';
import { wantedTab, tabHref, gamesLink, statGroups } from '../../profile/model.js';

test('profile tabs: unknown tabs fall back to the overview', () => {
  assert.equal(wantedTab('?u=Mei&tab=games'), 'games');
  assert.equal(wantedTab('?u=Mei&tab=stats'), 'stats');
  assert.equal(wantedTab('?u=Mei&tab=secret'), 'overview');
  assert.equal(wantedTab('?u=Mei'), 'overview');
});

test('profile tabs: links go straight to /profile/, skipping the /u/ redirect', () => {
  assert.equal(tabHref('Mei-Wong'), '/profile/?u=Mei-Wong');
  assert.equal(tabHref('Mei-Wong', 'stats'), '/profile/?u=Mei-Wong&tab=stats');
  assert.equal(gamesLink('Mei-Wong'), '/profile/?u=Mei-Wong&tab=games');
});

test('stats tab: every figure, with sensible empty values', () => {
  const empty = statGroups(null).flatMap((g) => g.tiles);
  assert.ok(empty.every((t) => typeof t.value === 'string'));
  const full = Object.fromEntries(statGroups({ hands: 40, wins: 10, winRate: 0.25, dealIns: 4, dealInRate: 0.1, biggestFaan: 9,
    averageFaan: 4.25, selfDraws: 3, selfDrawRate: 0.3, points: 120, currentStreak: 1, bestStreak: 3 })
    .flatMap((g) => g.tiles).map((t) => [t.label, t.value]));
  assert.equal(full['Win rate'], '25%');
  assert.equal(full['Average win'], '4.3 faan');
  assert.equal(full['Points'], '+120');
  assert.equal(full['Dealt in'], '10%');
});

test('username: can change when never changed or after 30 days; otherwise says how long', async () => {
  const { nameChangeWindow } = await import('../../account/form-model.js');
  const now = new Date('2026-12-11T12:00:00Z');
  assert.equal(nameChangeWindow(null, now).canChange, true);
  assert.equal(nameChangeWindow('2026-11-01T00:00:00Z', now).canChange, true);
  const w = nameChangeWindow('2026-12-01T12:00:00Z', now);
  assert.equal(w.canChange, false);
  assert.equal(w.days, 20);
  assert.equal(w.date.toISOString(), '2026-12-31T12:00:00.000Z');
});
