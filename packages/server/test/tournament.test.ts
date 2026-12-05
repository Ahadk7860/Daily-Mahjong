// The tournament coordinator: the arithmetic on its own, then whole events
// run unattended over real sockets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryBackend, MemoryStore, compareRows, finalScore, seatTables, tablePlaces, tournamentCode } from '../src/index.ts';
import type { Entrant, PlayerRow, TournamentSpec, User } from '../src/index.ts';
import { Player, boot, replays, sleep, until } from './helpers.ts';

const row = (id: string, over: Partial<PlayerRow> = {}): PlayerRow => ({ id, entryId: `e-${id}`, name: id, bot: false, registeredAt: 0, points: 0, raw: 0, lost: 0,
  bestFaan: 0, finalPoints: null, finalRaw: null, place: null, ...over });

test('table places: highest score first, ties to the seat nearer the first dealer', () => {
  assert.deepEqual(tablePlaces([10, -30, 40, -20]), [2, 4, 1, 3]);
  assert.deepEqual(tablePlaces([0, 0, 0, 0]), [1, 2, 3, 4]);
  assert.deepEqual(tablePlaces([-8, 16, 16, -24]), [3, 1, 2, 4]);
});

test('standings tie-breaks apply in order: raw points, fewest lost, biggest hand, earliest registration', () => {
  const sort = (...rows: PlayerRow[]) => rows.sort(compareRows).map(r => r.id);
  assert.deepEqual(sort(row('a', { points: 5 }), row('b', { points: 6 })), ['b', 'a']);
  assert.deepEqual(sort(row('a', { points: 6, raw: 10 }), row('b', { points: 6, raw: 40 })), ['b', 'a']);
  assert.deepEqual(sort(row('a', { points: 6, raw: 40, lost: 64 }), row('b', { points: 6, raw: 40, lost: 16 })), ['b', 'a']);
  assert.deepEqual(sort(row('a', { points: 6, raw: 40, lost: 16, bestFaan: 3 }), row('b', { points: 6, raw: 40, lost: 16, bestFaan: 7 })), ['b', 'a']);
  assert.deepEqual(sort(row('a', { points: 6, registeredAt: 200 }), row('b', { points: 6, registeredAt: 100 })), ['b', 'a']);
  // A later tie-break never overrides an earlier one.
  assert.deepEqual(sort(row('a', { points: 6, raw: 41, lost: 500, bestFaan: 0, registeredAt: 9 }), row('b', { points: 6, raw: 40, lost: 0, bestFaan: 13, registeredAt: 1 })), ['a', 'b']);
});

test('seating keeps groups of four together and turns the winds each round', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const r1 = seatTables(ids, 1), r2 = seatTables(ids, 2), r3 = seatTables(ids, 3);
  assert.deepEqual(r1, [['a', 'b', 'c', 'd'], ['e', 'f', 'g', 'h']]);
  assert.deepEqual(r2[0].slice().sort(), ['a', 'b', 'c', 'd']);
  for (const id of ['a', 'b', 'c', 'd']) assert.equal(new Set([r1, r2, r3].map(r => r[0].indexOf(id))).size, 3, `${id} sits in three different winds over three rounds`);
});

test('the final adds the carried share of qualifying points to the final table points', () => {
  assert.equal(finalScore(row('a', { points: 10, finalPoints: 4 }), 50), 9);
  assert.equal(finalScore(row('a', { points: 10, finalPoints: 4 }), 0), 4);
  assert.equal(finalScore(row('a', { points: 10, finalPoints: 0 }), 100), 10);
});

// ---- Whole events ----

const people = (n: number): User[] => Array.from({ length: n }, (_, i) => ({ id: `p${String(i + 1).padStart(2, '0')}`, name: `Player ${i + 1}`, guest: false }));
const entrants = (us: User[]): Entrant[] => us.map((u, i) => ({ userId: u.id, entryId: `entry-${u.id}`, name: u.name, registeredAt: 1000 + i }));
const spec = (id: string, format: TournamentSpec['format'] = {}, min = 4): TournamentSpec =>
  ({ id, name: 'Nightly test event', minPlayers: min, maxPlayers: 256, format: { roundCapMs: 0, breakMs: 40, minFaan: 0, ...format } });

test('a 16-player event runs three rounds and a final unattended, with correct re-seating, standings and results', async () => {
  const { server, backend, url } = await boot({ tournamentPollMs: 25, tournamentStartMs: 2000 });
  const us = people(16);
  const s = spec('aaaa1111-0000-4000-8000-000000000001', { rounds: 3, handsPerRound: 8, finalHands: 8, carryOverPct: 50 });
  // Nobody starts it by hand: the scheduler finds it once its start time has come.
  backend.tournaments.set(s.id, { spec: s, startAt: Date.now() + 60, status: 'check_in', entrants: entrants(us), results: [] });
  const code = tournamentCode(s.id);
  await sleep(40);
  assert.equal(server.tournaments.size, 0, 'not before its start time');
  await until('the scheduler to start the event', () => server.tournaments.has(code));
  const tour = server.tournaments.get(code)!;
  tour.broadcastEveryMs = 20;

  // Watch the seating of every round as it happens.
  const seating = new Map<number, string[][]>();
  const standingBefore = new Map<number, string[]>();
  const watch = setInterval(() => {
    if ((tour.state === 'round' || tour.state === 'final') && !seating.has(tour.round) && tour.tables.length) seating.set(tour.round, tour.tables.map(t => t.players.slice()));
    if (tour.state === 'break') standingBefore.set(tour.round + 1, tour.ranked().map(p => p.id));
  }, 1);

  const players = us.map(u => new Player(url, code, u).connect());
  await until('the event to finish', () => tour.state === 'done', 120000);
  clearInterval(watch);
  await until('everyone to hear the result', () => players.every(p => p.tour?.state === 'done'));
  await server.flushOutbox();

  // Rounds: 4 tables x 8 hands x 3 rounds, then one final table of 8 hands.
  assert.equal(backend.hands.size, 4 * 8 * 3 + 8);
  assert.equal(backend.games.size, 13);
  replays(backend);
  assert.deepEqual([...seating.keys()].sort(), [1, 2, 3, 4]);
  for (const r of [1, 2, 3]) assert.deepEqual(seating.get(r)!.flat().sort(), us.map(u => u.id), `everyone has exactly one seat in round ${r}`);

  // Re-seating: from round 2 on, the top four sit together, then the next four, and so on.
  for (const r of [2, 3]) {
    const order = standingBefore.get(r)!;
    seating.get(r)!.forEach((table, i) => assert.deepEqual(table.slice().sort(), order.slice(i * 4, i * 4 + 4).sort(), `round ${r} table ${i + 1} follows the standings`));
  }
  // The final is the top four after qualifying.
  assert.deepEqual(seating.get(4)![0].slice().sort(), standingBefore.get(4)!.slice(0, 4).sort());
  assert.equal(seating.get(4)!.length, 1);

  // Points: each qualifying round hands out 4+2+1+0 per table.
  const rows = tour.players;
  assert.equal(rows.reduce((n, p) => n + p.points, 0), 7 * 4 * 3);
  assert.equal(rows.reduce((n, p) => n + p.raw, 0), 0, 'raw points sum to zero');
  const finalists = rows.filter(p => p.finalPoints !== null);
  assert.equal(finalists.length, 4);
  assert.deepEqual(finalists.map(p => p.finalPoints!).sort(), [0, 1, 2, 4]);

  // Places: 1-4 from the final (carry-over plus final points), 5+ from the qualifying standings.
  const order = tour.finalOrder();
  assert.deepEqual(order.slice(0, 4).map(p => p.id).sort(), finalists.map(p => p.id).sort());
  for (let i = 1; i < 4; i++) assert.ok(finalScore(order[i - 1], 50) >= finalScore(order[i], 50));
  const rest = order.slice(4);
  assert.deepEqual(rest.map(p => p.id), rest.slice().sort(compareRows).map(p => p.id));
  assert.deepEqual(order.map(p => p.place), Array.from({ length: 16 }, (_, i) => i + 1));

  // What was saved, and what players were told.
  const saved = backend.tournaments.get(s.id)!;
  assert.equal(saved.status, 'completed');
  assert.deepEqual(saved.results.map(r => r.userId), order.map(p => p.id));
  assert.deepEqual(saved.results.map(r => r.place), Array.from({ length: 16 }, (_, i) => i + 1));
  const winner = players.find(p => p.tour!.you!.place === 1)!;
  assert.equal(winner.tour!.top[0].you, true);
  assert.equal(players.filter(p => p.tour!.you).length, 16);

  // The public standings page data.
  const res = await fetch(url.replace('ws://', 'http://').replace(/\/ws$/, `/tournaments/${code}`));
  assert.equal(res.headers.get('cache-control'), 'public, max-age=10');
  const body = await res.json() as { state: string; standings: { name: string; place: number }[] };
  assert.equal(body.state, 'done');
  assert.equal(body.standings.length, 16);
  assert.equal(body.standings[0].name, order[0].name);
  await server.drain();
});

test('house bots fill the last table, score, and never place', async () => {
  const { server, backend, url } = await boot({ tournamentPollMs: 0, tournamentStartMs: 2000 });
  const us = people(10);
  const s = spec('bbbb2222-0000-4000-8000-000000000002', { rounds: 2, handsPerRound: 2, finalHands: 2 });
  backend.tournaments.set(s.id, { spec: s, startAt: 0, status: 'check_in', entrants: entrants(us), results: [] });
  const tour = await server.startTournament(s, entrants(us));
  assert.equal(tour.players.filter(p => p.bot).length, 2);
  assert.equal(tour.tables.length, 3);
  assert.deepEqual(tour.tables[2].players.filter(id => id.startsWith('bot:')).length, 2, 'bots sit together at the last table');
  const players = us.map(u => new Player(url, tour.code, u).connect());
  await until('the event to finish', () => tour.state === 'done', 60000);
  const saved = backend.tournaments.get(s.id)!;
  assert.equal(saved.results.length, 10);
  assert.ok(saved.results.every(r => !r.userId.startsWith('bot:')));
  assert.deepEqual(saved.results.map(r => r.place), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(tour.finalOrder().every(p => !p.bot));
  assert.ok(players.every(p => p.closed === null));
  await server.drain();
});

test('a small field plays one long table round with no final; too small a field is cancelled', async () => {
  const { server, backend, url } = await boot({ tournamentPollMs: 0, tournamentStartMs: 2000 });
  const us = people(5);
  const s = spec('cccc3333-0000-4000-8000-000000000003', { smallFieldHands: 3 });
  backend.tournaments.set(s.id, { spec: s, startAt: 0, status: 'check_in', entrants: [], results: [] });
  const tour = await server.startTournament(s, entrants(us));
  assert.equal(tour.small, true);
  const players = us.map(u => new Player(url, tour.code, u).connect());
  await until('the event to finish', () => tour.state === 'done', 60000);
  assert.equal(tour.round, 1);
  assert.equal(backend.hands.size, 2 * 3);
  assert.equal(backend.tournaments.get(s.id)!.results.length, 5);
  assert.ok(players.every(p => p.closed === null));

  const tiny = spec('dddd4444-0000-4000-8000-000000000004', {}, 8);
  backend.tournaments.set(tiny.id, { spec: tiny, startAt: 0, status: 'check_in', entrants: [], results: [] });
  const off = await server.startTournament(tiny, entrants(people(6)));
  assert.equal(off.state, 'cancelled');
  assert.equal(backend.tournaments.get(tiny.id)!.status, 'cancelled');
  assert.equal(off.tables.length, 0);
  await server.drain();
});

test('the round cap ends a round after the hand in play', async () => {
  const { server, backend, url } = await boot({ tournamentPollMs: 0, tournamentStartMs: 2000, tableConfig: { minClaimMs: 0, botMs: [0, 0], nextMs: 0, firstTurnGraceMs: 0, awayMs: 5 } });
  const us = people(8);
  const s = spec('eeee5555-0000-4000-8000-000000000005', { rounds: 1, handsPerRound: 500, finalHands: 1, roundCapMs: 150 });
  backend.tournaments.set(s.id, { spec: s, startAt: 0, status: 'check_in', entrants: [], results: [] });
  const tour = await server.startTournament(s, entrants(us));
  us.map(u => new Player(url, tour.code, u).connect());
  await until('the event to finish', () => tour.state === 'done', 60000);
  assert.ok(backend.hands.size < 400, 'nowhere near 500 hands a table');
  assert.equal(backend.tournaments.get(s.id)!.status, 'completed');
  await server.drain();
});

test('a tournament survives a deploy between and during rounds', async () => {
  const store = new MemoryStore();
  const backend = new MemoryBackend();
  const a = await boot({ store, backend, tournamentPollMs: 0, tournamentStartMs: 2000 });
  const us = people(8);
  const s = spec('ffff6666-0000-4000-8000-000000000006', { rounds: 2, handsPerRound: 3, finalHands: 2, breakMs: 150 });
  backend.tournaments.set(s.id, { spec: s, startAt: 0, status: 'check_in', entrants: [], results: [] });
  const tour = await a.server.startTournament(s, entrants(us));
  const code = tour.code;
  let players = us.map(u => new Player(a.url, code, u).connect());
  await until('round 1 to be under way', () => players.every(p => p.handsSeen >= 1), 60000);
  const pointsBefore = JSON.stringify(tour.players.map(p => [p.id, p.points]));
  await a.server.drain();
  for (const p of players) await p.gone();

  const b = await boot({ store, backend, tournamentPollMs: 0, tournamentStartMs: 2000, resumeDelayMs: 30 });
  players = us.map(u => new Player(b.url, code, u).connect());
  await until('the tournament to be rebuilt', () => b.server.tournaments.has(code));
  const again = b.server.tournaments.get(code)!;
  assert.equal(JSON.stringify(again.players.map(p => [p.id, p.points])), pointsBefore);
  await until('the event to finish', () => again.state === 'done', 60000);
  await b.server.flushOutbox();
  assert.equal(backend.tournaments.get(s.id)!.status, 'completed');
  assert.equal(backend.tournaments.get(s.id)!.results.length, 8);
  assert.equal(backend.hands.size, 2 * 3 * 2 + 2);
  assert.equal(again.players.reduce((n, p) => n + p.points, 0), 7 * 2 * 2);
  await b.server.drain();
});
