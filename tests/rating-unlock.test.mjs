// lib/rating-unlock.js: the games-to-unlock count and the once-only celebration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rateMatch, START_RD, PROVISIONAL_RD } from '../packages/server/src/rating.ts';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
const { gamesToUnlock, unlockText, newlyUnlocked, GAMES_TO_UNLOCK } = await import('../lib/rating-unlock.js');

test('the default count matches the rating model against settled opponents', () => {
  let me = { rating: 1000, rd: START_RD, lastAt: Date.now() };
  let n = 0;
  while (me.rd >= PROVISIONAL_RD) {
    const op = () => ({ rating: 1000, rd: 60, lastAt: Date.now() });
    me = rateMatch([me, op(), op(), op()], [n % 4, 1.5, 2.5, 0.5], Date.now())[0];
    n++;
  }
  assert.equal(n, GAMES_TO_UNLOCK);
});

test('games to unlock: the database count first, else from matches played', () => {
  assert.equal(gamesToUnlock({ to_unlock: 3, matches: 1 }), 3);
  assert.equal(gamesToUnlock({ matches: 2 }), 5);
  assert.equal(gamesToUnlock({ matches: 12 }), 1, 'never says zero while still provisional');
  assert.equal(gamesToUnlock(null), 7);
});

test('wording', () => {
  assert.equal(unlockText(7, false), 'Play 7 games to unlock');
  assert.equal(unlockText(3), 'Play 3 more games to unlock');
  assert.equal(unlockText(1), 'Play 1 more game to unlock');
});

test('celebrated once per player and game type, only when freshly settled', () => {
  const rows = [{ variant: 'hk', provisional: false, matches: 7, rating: 1012 }, { variant: 'american', provisional: true, matches: 2, rating: 940 }];
  assert.deepEqual(newlyUnlocked('u1', rows).map((r) => r.variant), ['hk']);
  assert.deepEqual(newlyUnlocked('u1', rows), [], 'not twice');
  assert.deepEqual(newlyUnlocked('u2', rows).map((r) => r.variant), ['hk'], 'another player on the same browser');
  assert.deepEqual(newlyUnlocked('u1', [{ ...rows[1], provisional: false, matches: 8 }]).map((r) => r.variant), ['american']);
  assert.deepEqual(newlyUnlocked('u3', [{ variant: 'hk', provisional: false, matches: 80 }]), [], 'long-settled players are not shown it');
  assert.deepEqual(newlyUnlocked('u3', [{ variant: 'hk', provisional: false, matches: 81 }]), []);
});

const { autoVariant, ratingsToShow, houseVariant } = await import('../lib/rating-display.js');
const { HOUSE_RATINGS } = await import('../lib/tournaments/house-names.js');

test('automatic display: the settled game, else the one played more, else the first settled', () => {
  const hk = (o) => ({ variant: 'hk', provisional: true, matches: 2, ...o });
  const am = (o) => ({ variant: 'american', provisional: true, matches: 2, ...o });
  assert.equal(autoVariant([]), 'hk');
  assert.equal(autoVariant([am()]), 'american');
  assert.equal(autoVariant([hk({ matches: 9 }), am({ matches: 7, provisional: false })]), 'american', 'only American has settled');
  assert.equal(autoVariant([hk({ matches: 3 }), am({ matches: 5 })]), 'american', 'neither settled: played more');
  assert.equal(autoVariant([hk({ matches: 20, provisional: false, settled_at: '2026-12-10' }), am({ matches: 9, provisional: false, settled_at: '2026-12-01' })]), 'hk', 'both settled: played more');
  assert.equal(autoVariant([hk({ matches: 8, provisional: false, settled_at: '2026-12-10' }), am({ matches: 8, provisional: false, settled_at: '2026-12-01' })]), 'american', 'level: settled first');
});

test('display choices', () => {
  const rows = [{ variant: 'hk', provisional: false, matches: 9 }];
  assert.deepEqual(ratingsToShow(rows, 'both').map((r) => r.variant), ['hk'], 'others see only what exists');
  assert.deepEqual(ratingsToShow(rows, 'both', { own: true }).map((r) => [r.variant, !!r.placeholder]), [['hk', false], ['american', true]]);
  assert.deepEqual(ratingsToShow(rows, 'american').map((r) => r.variant), ['hk'], 'no American rating yet: others still see one');
  assert.deepEqual(ratingsToShow(rows, 'american', { own: true }).map((r) => r.variant), ['american']);
  assert.deepEqual(ratingsToShow([], 'auto', { own: true }).map((r) => r.variant), ['hk']);
  assert.deepEqual(ratingsToShow([], 'auto'), []);
});

test('house players: mostly Hong Kong, some American, fixed per name', () => {
  const names = [...HOUSE_RATINGS.keys()];
  const am = names.filter((n) => houseVariant(n) === 'american').length;
  assert.ok(am >= names.length * 0.1 && am <= names.length * 0.3, `${am} of ${names.length} show American`);
  assert.equal(houseVariant('Kiki_Learns'), houseVariant('kiki_learns'));
});
