// Ratings: Glicko-1 over the head-to-heads of a four-player match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FLOOR, MIN_RD, START_RD, isProvisional, rateMatch, rateRealPlayers, ratingLabel, rdNow, startRating } from '../src/rating.ts';

test('a new player who wins against settled players gains a lot, settled players move a little', () => {
  const [me, a, b, c] = rateMatch([{ rating: 1000, rd: START_RD }, { rating: 1100, rd: 60 }, { rating: 1000, rd: 60 }, { rating: 900, rd: 60 }], [4, 2, 1, 0], 0);
  assert.ok(me.rating > 1180 && me.rating < 1250, `new winner ${me.rating}`);
  assert.ok(me.rd < START_RD);
  for (const r of [a, b, c]) assert.ok(Math.abs(r.rating - 1000) < 120 && r.rd === MIN_RD);
});

test('four settled equals: about +20 for first and -20 for last, total roughly unchanged', () => {
  const out = rateMatch(Array.from({ length: 4 }, () => ({ rating: 1000, rd: 70 })), [4, 2, 1, 0], 0);
  assert.ok(out[0].rating - 1000 >= 15 && out[0].rating - 1000 <= 25);
  assert.ok(1000 - out[3].rating >= 15 && 1000 - out[3].rating <= 25);
  assert.ok(Math.abs(out.reduce((s, r) => s + r.rating, 0) - 4000) <= 2);
});

test('ties are draws; the floor holds; provisional until rd < 110 (about five matches)', () => {
  const tie = rateMatch(Array.from({ length: 4 }, () => ({ rating: 1000, rd: 100 })), [1, 1, 1, 1], 0);
  assert.ok(tie.every(r => r.rating === 1000));
  const low = rateMatch([{ rating: 105, rd: 300 }, { rating: 2000, rd: 60 }, { rating: 2000, rd: 60 }, { rating: 2000, rd: 60 }], [0, 1, 2, 3], 0);
  assert.ok(low[0].rating >= FLOOR);
  let me = { rating: 1000, rd: START_RD };
  let n = 0;
  while (isProvisional(me) && n < 20) { me = rateMatch([me, { rating: 1000, rd: 60 }, { rating: 1000, rd: 60 }, { rating: 1000, rd: 60 }], [n % 4, 1.5, 0.5, 2.5], 0)[0]; n++; }
  assert.ok(n >= 3 && n <= 8, `settled after ${n} matches`);
  assert.equal(ratingLabel({ rating: 1234, rd: 200 }), '1,234?');
  assert.equal(ratingLabel({ rating: 1234, rd: 80 }), '1,234');
});

test('time away widens rd back towards 350; start ratings follow the sign-up answer', () => {
  const day = 86400e3;
  assert.equal(rdNow({ rating: 1000, rd: 60, lastAt: 0 }, 0), 60);
  assert.ok(rdNow({ rating: 1000, rd: 60, lastAt: 0 }, 30 * day) > 100);
  assert.equal(rdNow({ rating: 1000, rd: 60, lastAt: 0 }, 800 * day), START_RD);
  assert.equal(startRating('new'), 800);
  assert.equal(startRating('expert'), 1500);
  assert.equal(startRating(null), 1000);
  assert.equal(startRating('nonsense'), 1000);
});

test('ratings only move between real players: house players and bots are left out', () => {
  const me = { rating: 1000, rd: 200 }, you = { rating: 1000, rd: 200 };
  // One real player and three house players: nothing changes.
  assert.deepEqual(rateRealPlayers([me, null, null, null], [4, 3, 2, 1], 0), [null, null, null, null]);
  // Two real players: rated against each other only, as if the two of them had played.
  const [a, , b] = rateRealPlayers([me, null, you, null], [1, 4, 3, 2], 0);
  const [ea, eb] = rateMatch([me, you], [1, 3], 0);
  assert.deepEqual([a, b], [ea, eb]);
  assert.ok(a!.rating < 1000 && b!.rating > 1000, 'the house player who won the table does not cost anyone');
});
