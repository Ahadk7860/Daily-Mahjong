// The welcome's decisions: which step opens, where it ends, who is sent there, and the offer text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startStep, nextPath, shouldWelcome, offerLine, suggestNames, EXPERIENCE } from '../../welcome/welcome-model.js';
import { PLANS, TRIAL_DAYS, price, yearlySaving } from '../../lib/account/membership.js';
import { validateDisplayName } from '../../lib/account/profiles.js';

const q = (s) => new URLSearchParams(s);

test('the welcome opens where the player stopped', () => {
  assert.equal(startStep(q(''), {}), 'name');
  assert.equal(startStep(q(''), { named: true }), 'experience');
  assert.equal(startStep(q(''), { named: true, experience: 'new' }), 'coach');
  assert.equal(startStep(q(''), { named: true, experience: 'new', coach: 'mei' }), 'goal');
  assert.equal(startStep(q(''), { named: true, experience: 'new', coach: 'mei', goalSkipped: true }), 'offer');
  assert.equal(startStep(q(''), { doneAt: 'x' }, { isMember: true }), 'done');
  assert.equal(startStep(q('offer'), {}), 'offer');
  assert.equal(startStep(q('step=offer'), {}, { isMember: true }), 'done');
  assert.equal(startStep(q('checkout=done'), {}), 'done');
});

test('next is a path on this site only', () => {
  assert.equal(nextPath(q('next=%2Ftournaments%2F%3Fjoin')), '/tournaments/?join');
  for (const bad of ['//evil.test', 'https://evil.test', '/welcome/?x', '']) assert.equal(nextPath(q(`next=${encodeURIComponent(bad)}`)), '/lobby/');
});

test('only new accounts that have not finished are sent to the welcome', () => {
  const now = Date.parse('2026-12-15T00:00:00Z');
  const fresh = { isGuest: false, createdAt: '2026-12-14T12:00:00Z', private: { settings: {} } };
  assert.equal(shouldWelcome({ profile: fresh, path: '/lobby/', now }), true);
  assert.equal(shouldWelcome({ profile: fresh, path: '/', now }), true);
  assert.equal(shouldWelcome({ profile: fresh, path: '/play/', now }), false, 'never pulled off the table');
  assert.equal(shouldWelcome({ profile: fresh, path: '/lobby/', now, skipped: true }), false);
  assert.equal(shouldWelcome({ profile: { ...fresh, createdAt: '2026-12-01T00:00:00Z' }, path: '/lobby/', now }), false, 'older accounts');
  assert.equal(shouldWelcome({ profile: { ...fresh, private: { settings: { onboarding: { doneAt: 'x' } } } }, path: '/lobby/', now }), false);
  assert.equal(shouldWelcome({ profile: { ...fresh, isGuest: true }, path: '/lobby/', now }), false);
});

test('the offer line and prices', () => {
  const fmt = { plans: PLANS, trialDays: TRIAL_DAYS, price };
  assert.equal(offerLine('yearly', true, fmt), '1 week free, then $79.99/year · Cancel anytime');
  assert.equal(offerLine('monthly', false, fmt), '$9.99/month · Cancel anytime');
  assert.equal(yearlySaving(), 33);
});

test('suggested names are valid usernames and experience ids match the database', () => {
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const n of suggestNames(rnd, 20)) validateDisplayName(n);
  assert.deepEqual(EXPERIENCE.map((e) => e.id), ['new', 'casual', 'experienced', 'expert']);
});
