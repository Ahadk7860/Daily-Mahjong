import test from 'node:test';
import assert from 'node:assert/strict';
import { gameHistory, weekOfNights } from '../../home/home-model.js';

const seats = (points, mine = 0) => points.map((p, seat) => ({ seat, userId: seat === mine ? 'me' : seat === 1 ? null : `u${seat}`,
  botLevel: seat === 1 && seat !== mine ? 2 : null, points: p, name: seat === mine ? 'Mei-Wong' : `P${seat}`, avatar: 'east' }));

test('game history: place comes from final points, ties share the better place', () => {
  const [g] = gameHistory([{ id: 'g', kind: 'room', endedAt: '2026-12-07T03:00:00Z', mySeat: 0, seats: seats([100, 300, 100, -500]) }]);
  assert.equal(g.place, 2);
  assert.equal(g.points, 100);
  assert.equal(g.won, false);
  assert.equal(g.kindLabel, 'Online');
  assert.equal(g.players[1].bot, true);
  assert.equal(g.players[1].name, 'Medium bot');
  assert.equal(g.players[0].me, true);
});

test('game history: a win, and games without seats are skipped', () => {
  const rows = gameHistory([{ id: 'a', kind: 'solo', mySeat: 2, seats: seats([0, -10, 50, -40], 2) }, { id: 'b', kind: 'room', seats: [] }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].place, 1);
  assert.equal(rows[0].won, true);
  assert.equal(rows[0].ended, null);
});

test('week of nights: seven boxes ending tonight, filled on nights entered', () => {
  const now = new Date('2026-12-08T08:00:00Z');                 // midnight starting Tue 8 Dec, Pacific
  const entry = (iso, status = 'entered') => ({ status, tournaments: { start_at: iso } });
  // Entered Sun 6 Dec (7 PM Pacific); the withdrawn Fri 4 Dec night does not count.
  const week = weekOfNights([entry('2026-12-07T03:00:00Z'), entry('2026-12-05T03:00:00Z', 'withdrawn')], now);
  assert.equal(week.length, 7);
  assert.equal(week[6].today, true);
  assert.deepEqual(week.map((d) => d.played), [false, false, false, false, true, false, false]);
});
