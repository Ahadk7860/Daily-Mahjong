// Quick match: who is seated with whom, house players filling a table, and the result being rated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FILL_MS, HOUSE_PLAYERS, fillPlan, houseFor, houseRating, planTables, seatsShown, shownPlayers, windowAfter } from '../src/index.ts';
import type { User } from '../src/index.ts';
import { Player, boot, until, users } from './helpers.ts';

const w = (id: string, rating: number, since = 0) => ({ id, rating, since, ref: id });

test('the rating window starts at 150 and widens by 15 a second', () => {
  assert.equal(windowAfter(0), 150);
  assert.equal(windowAfter(10000), 300);
});

test('four players close in rating are seated together at once', () => {
  const tables = planTables([w('a', 1000), w('b', 1100), w('c', 950), w('d', 1040)], 1000);
  assert.deepEqual(tables.map(t => t.map(p => p.id).sort()), [['a', 'b', 'c', 'd']]);
});

test('a lone player sees seats fill one at a time: 2/4 at 5-10 s, 3/4 4-7 s later, seated by 26 s', () => {
  for (let k = 0; k < 200; k++) {
    let x = k / 200;
    const rand = () => (x = (x * 7.31 + 0.137) % 1);
    const [second, third, full] = fillPlan(rand);
    assert.ok(second >= 5000 && second <= 10000, `second ${second}`);
    assert.ok(third >= second + 4000 && third <= second + 7000, `third ${third}`);
    assert.ok(full >= third + 4000 && full <= FILL_MS && FILL_MS === 26000, `full ${full}`);
    const me = { id: 'me', rating: 1000, since: 0, ref: 'me', fill: [second, third, full] };
    assert.equal(seatsShown(me, [me], 1000), 1, 'alone at first');
    assert.equal(seatsShown(me, [me], second), 2);
    assert.equal(seatsShown(me, [me], third), 3);
    assert.equal(seatsShown(me, [me], full), 3, 'never 4 until the table is made');
    assert.deepEqual(planTables([me], full - 1), [], 'not seated early');
    assert.equal(planTables([me], full).length, 1, 'seated on time');
  }
});

test('the players a waiting player sees are real ones near them first, then their house players in order', () => {
  const house = houseFor(1000, 3, () => 0.5);
  const me = { id: 'me', rating: 1000, since: 0, ref: 'me', fill: [6000, 11000, 16000], house };
  assert.deepEqual(shownPlayers(me, [me], 1000), { real: [], house: [] });
  assert.deepEqual(shownPlayers(me, [me], 6000).house.map(h => h.name), [house[0].name]);
  assert.deepEqual(shownPlayers(me, [me], 12000).house.map(h => h.name), [house[0].name, house[1].name]);
  const ben = { id: 'ben', rating: 1050, since: 3000, ref: 'ben' };
  const both = shownPlayers(me, [me, ben], 12000);
  assert.deepEqual(both.real.map(w => w.id), ['ben'], 'a real player takes the first place');
  assert.deepEqual(both.house.map(h => h.name), [house[0].name]);
});

test('players far apart wait for someone nearer, then get house players by 26 seconds', () => {
  const q = [w('low', 600), w('mid', 1200), w('high', 1900), w('mid2', 1250)];
  assert.deepEqual(planTables(q, 5000), [], 'nobody has three near enough yet');
  const later = planTables(q, FILL_MS);
  // Everyone has waited 20 s (window 450): mid and mid2 sit together; low and high are too far from anyone
  // and each get a table of their own, filled with house players.
  const ids = later.map(t => t.map(p => p.id).sort());
  assert.deepEqual(ids, [['low'], ['mid', 'mid2'], ['high']]);
});

test('the longest-waiting player goes first, with the nearest ratings', () => {
  const q = [w('old', 1000, 0), w('n1', 1010, 9000), w('n2', 990, 9000), w('n3', 1020, 9000), w('far', 1120, 9000)];
  const [table] = planTables(q, 10000);
  assert.deepEqual(table.map(p => p.id).sort(), ['n1', 'n2', 'n3', 'old']);
});

test('house players for a table are near its rating, never repeated', () => {
  let i = 0;
  const rand = () => (i++ * 0.37) % 1;
  const picks = houseFor(1200, 3, rand);
  assert.equal(new Set(picks.map(p => p.name)).size, 3);
  const nearest8 = HOUSE_PLAYERS.slice().sort((a, b) => Math.abs(a.rating - 1200) - Math.abs(b.rating - 1200)).slice(0, 10).map(p => p.name);
  for (const p of picks) { assert.ok(nearest8.includes(p.name)); assert.equal(houseRating(p.name), p.rating); }
});

test('four players in the queue get one rated table and play it out', async () => {
  const { server, backend, url } = await boot({ quickTickMs: 20 });
  const players = users.map(u => new Player(url, 'QUICK', u).connect());
  await until('everyone is seated', () => players.every(p => p.quick?.room));
  const code = players[0].quick!.room!;
  assert.match(code, /^Q[A-Z0-9]{6}$/);
  assert.ok(players.every(p => p.quick!.room === code), 'one table');
  await until('the match to finish', () => players.every(p => p.over), 60000);
  await server.flushOutbox();
  const game = [...backend.games.values()].find(g => g.kind === 'quick')!;
  assert.ok(game, 'the game is recorded');
  assert.equal(game.roomCode, null, 'quick match codes are seven characters: the game keeps none (the database allows six)');
  await until('ratings saved', () => backend.ratings.size === 4);
  const after = await backend.ratingsFor(users.map(u => u.id), 'hk');
  assert.ok(after.every(r => r.rd < 350), 'each player is less unsure after a match');
  for (const p of players) assert.deepEqual(p.errors, []);
  await server.drain();
});

test('a player alone gets three house players near their rating after the wait', async () => {
  const { server, backend, url } = await boot({ quickTickMs: 20, quickFillMs: 400 });
  const ann = new Player(url, 'QUICK', users[0]).connect();
  await until('ann is seated', () => ann.quick?.room);
  await until('the match to finish', () => ann.over, 60000);
  const seats = ann.over!.map(s => s.name);
  assert.equal(seats.filter(n => HOUSE_PLAYERS.some(h => h.name === n)).length, 3, 'three house players by name');
  assert.ok(!seats.some(n => /bot/i.test(n)), 'nobody is called a bot');
  await until('ratings saved', () => backend.ratings.size === 1);
  assert.ok(backend.ratings.has('hk:ann'));
  await server.drain();
});

test('a visitor with no account cannot join Play online: they are asked to sign in', async () => {
  const { server, url } = await boot({ quickTickMs: 20, quickFillMs: 400 });
  const guest = new Player(url, 'QUICK', { id: 'x', name: 'Visitor', guest: true } as User);
  guest.pass = '';
  guest.connect();
  await until('the visitor is turned away', () => guest.closed);
  assert.equal(guest.closed!.code, 4403);
  assert.equal(guest.errors[0]?.code, 'account_needed');
  assert.equal(guest.quick, null, 'never queued');
  await server.drain();
});

test('waiting players hear the queue size, and leaving the queue frees the place', async () => {
  const { server, url } = await boot({ quickTickMs: 0 });
  const ann = new Player(url, 'QUICK', users[0]).connect();
  await until('queued', () => ann.quick?.waiting === 1);
  const ben = new Player(url, 'QUICK', users[1]).connect();
  await until('two waiting', () => ann.quick?.waiting === 2 && ben.quick?.waiting === 2);
  ben.ws.close();
  await until('ben gone', () => ben.closed);
  await new Promise(r => setTimeout(r, 30));
  // Nothing is matched while the tick is off; ann is still waiting and not dropped by the hello timer.
  assert.equal(ann.closed, null);
  await server.drain();
});

test('house players at a quick match table get the match on their profile, and the game keeps their names', async () => {
  const { server, backend, url } = await boot({ quickTickMs: 20, quickFillMs: 50 });
  const ann = new Player(url, 'QUICK', users[0]).connect();
  await until('the match to finish', () => ann.over, 60000);
  await until('house results saved', () => backend.houseResults.size === 3);
  const rows = [...backend.houseResults.values()];
  assert.ok(rows.every(r => r.kind === 'quick' && r.hands === 4 && r.opponents.includes('Ann')));
  assert.ok(rows.every(r => r.place >= 1 && r.place <= 4), 'places are real');
  const game = [...backend.games.values()].find(g => g.kind === 'quick')!;
  const house = (game.rules as { house?: (string | null)[] }).house!;
  assert.equal(house.filter(Boolean).length, 3);
  assert.equal(house.filter(n => n === null).length, 1, "ann's seat has no house name");
  await server.drain();
});

test('the search shows house players joining by name, and those are the players at the table', async () => {
  const { server, url } = await boot({ quickTickMs: 20, quickFillMs: 600, talkRandom: () => 0 });
  const ann = new Player(url, 'QUICK', users[0]).connect();
  await until('ann is seated', () => ann.quick?.room);
  const seen = ann.msgs.filter((m): m is Extract<typeof m, { t: 'quick' }> => m.t === 'quick' && !m.room);
  const counts = seen.map(m => m.count);
  assert.deepEqual([...new Set(counts)], [1, 2, 3], 'one, two, then three of four');
  const last = seen[seen.length - 1].players!;
  assert.equal(last.length, 2);
  assert.ok(last.every(p => HOUSE_PLAYERS.some(h => h.name === p.name) && /^[\d,]+$/.test(p.rating ?? '')), 'usernames and ratings, nothing else');
  await until('the table is shown', () => ann.msgs.some(m => m.t === 'snapshot'));
  const table = ann.msgs.find(m => m.t === 'snapshot') as { seats: { name: string }[] } | undefined;
  for (const p of last) assert.ok(table!.seats.some(s => s.name === p.name), `${p.name} is at the table`);
  await server.drain();
});

test('house players at the table say hello back', async () => {
  const { server, url } = await boot({ quickTickMs: 20, quickFillMs: 50, talkRandom: () => 0 });
  const ann = new Player(url, 'QUICK', users[0], false).connect();     // ann sits and thinks: the match stays on while she chats
  await until('ann is seated', () => ann.quick?.room);
  await until('the table is shown', () => ann.msgs.some(m => m.t === 'snapshot'));
  ann.send({ t: 'chat', q: 'hello' });
  await until('someone answers', () => ann.msgs.some(m => m.t === 'chat' && !m.you && m.q), 15000);
  const lines = ann.msgs.filter(m => m.t === 'chat' && !m.you) as { name: string; q?: string; text?: string }[];
  assert.ok(lines.every(l => l.q && !l.text && HOUSE_PLAYERS.some(h => h.name === l.name)), 'quick phrases only, from house players');
  assert.deepEqual(ann.errors, []);
  await server.drain();
});
