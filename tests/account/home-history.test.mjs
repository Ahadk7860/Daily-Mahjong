import test from 'node:test';
import assert from 'node:assert/strict';
import { gameHistory, weekOfNights } from '../../lib/tonight-model.js';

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

test('game history: best hand is your biggest winning faan, 0 with no wins, null when hands are unknown', () => {
  const base = { id: 'g', kind: 'room', mySeat: 0, seats: seats([100, 300, 100, -500]) };
  const hands = [{ winner: 0, faan: 3 }, { winner: 1, faan: 10 }, { winner: 0, faan: 7 }, { winner: null, faan: 0 }];
  assert.equal(gameHistory([{ ...base, hands }])[0].bestFaan, 7);
  assert.equal(gameHistory([{ ...base, hands }])[0].handsPlayed, 4);
  assert.equal(gameHistory([{ ...base, hands: [{ winner: 2, faan: 5 }] }])[0].bestFaan, 0);
  assert.equal(gameHistory([base])[0].bestFaan, null);
});

test('game history: house players at quick match and tournament tables show by name, never as a bot', () => {
  const s = seats([100, 300, 100, -500]).map((x) => x.seat === 1 ? { ...x, name: 'auntie_wendy', house: true } : x);
  const [g] = gameHistory([{ id: 'q', kind: 'quick', mySeat: 0, seats: s }]);
  assert.equal(g.kindLabel, 'Quick match');
  assert.equal(g.players[1].name, 'auntie_wendy');
  assert.equal(g.players[1].bot, false);
  const [t] = gameHistory([{ id: 't', kind: 'tournament', mySeat: 0, seats: seats([100, 300, 100, -500]).map((x) => x.seat === 1 ? { ...x, name: null } : x) }]);
  assert.ok(!/bot/i.test(t.players[1].name), 'an unnamed seat is not called a bot either');
});
