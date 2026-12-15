// The server under strain: a crowd arriving at once, everyone dropping at once,
// a client that stops reading, clients that send rubbish, sockets that never
// sign in, and a full-size tournament starting. Real sockets, spare port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION } from '@daily-mahjong/engine';
import { tournamentCode } from '../src/index.ts';
import type { Entrant, GameServer, TournamentSpec, User } from '../src/index.ts';
import { ORIGIN, Player, boot, choose, replays, seatsFor, sleep, token, until, users } from './helpers.ts';

const crowd = (n: number, tag = 'u'): User[] => Array.from({ length: n }, (_, i) => ({ id: `${tag}${String(i + 1).padStart(4, '0')}`, name: `P${i + 1}`, guest: false }));
const health = async (port: number) => await (await fetch(`http://127.0.0.1:${port}/healthz`)).json() as { ok: boolean; rooms: number; sockets: number };

// Collect what the server logs as an error (it only prints these when not quiet).
function errorsOf(server: GameServer): string[] {
  const seen: string[] = [];
  const log = server.log.bind(server);
  server.log = (level, msg, data) => { if (level === 'error') seen.push(`${msg} ${JSON.stringify(data ?? {})}`); log(level, msg, data); };
  return seen;
}

test('a crowd arrives at once, plays, all drop at once and come back: nothing is lost', async () => {
  const TABLES = 60;
  const { server, backend, url } = await boot();
  const errors = errorsOf(server);
  const us = crowd(TABLES * 4);
  for (let t = 0; t < TABLES; t++) {
    await server.createRoom({ id: `CROWD${t}`, kind: 'tournament', startAfterMs: 5000, seats: us.slice(t * 4, t * 4 + 4).map(user => ({ user })), config: { maxHands: 3, minFaan: 0 } });
  }
  // Everyone connects in the same instant.
  const started = Date.now();
  let players = us.map((u, i) => new Player(url, `CROWD${Math.floor(i / 4)}`, u).connect());
  await Promise.all(players.map(p => p.synced()));
  const joinMs = Date.now() - started;
  assert.ok(joinMs < 10000, `240 players seated in ${joinMs} ms`);
  for (const p of players) assert.equal(p.closed, null);

  // Part-way through, every connection dies at the same moment, then all come straight back.
  await until('some play', () => players.filter(p => p.handsSeen >= 1).length >= TABLES);
  for (const p of players) p.drop();
  await until('the server to notice', () => players.every(p => p.closed));
  players = us.map((u, i) => new Player(url, `CROWD${Math.floor(i / 4)}`, u).connect());
  await Promise.all(players.map(p => p.synced()));
  await until('every table to finish', () => players.every(p => p.over), 90000);
  await server.flushOutbox();

  assert.equal(backend.hands.size, TABLES * 3, 'every hand of every table recorded once');
  replays(backend);
  for (const p of players) assert.deepEqual(p.errors, []);
  assert.deepEqual(errors, []);
  await server.drain();
});

test('a client that stops reading is cut off, and the table plays on without it', async () => {
  const { server, url, port } = await boot({ tableConfig: { minClaimMs: 0, botMs: [0, 0], nextMs: 0, firstTurnGraceMs: 0, awayMs: 5, turnMs: 300, claimMs: 300, timeBankMs: 0 } });
  await server.createRoom({ id: 'STUCK1', kind: 'tournament', seats: seatsFor(4), config: { maxHands: 2, minFaan: 0 } });
  const others = users.slice(1).map(u => new Player(url, 'STUCK1', u).connect());
  // The fourth browser signs in, then stops reading while asking for the whole table again and again.
  const ws = new WebSocket(url, { origin: ORIGIN });
  let closed = false;
  ws.on('close', () => { closed = true; });
  ws.on('error', () => undefined);
  await new Promise(resolve => ws.once('open', resolve));
  ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, token: token(users[0]), room: 'STUCK1', seq: 0 }));
  await new Promise(resolve => ws.once('message', resolve));
  (ws as unknown as { _socket: { pause(): void } })._socket.pause();
  const heapBefore = process.memoryUsage().heapUsed;
  let sent = 0;
  const flood = setInterval(() => { if (ws.readyState === 1) for (let i = 0; i < 400; i++) { ws.send('{"t":"resync"}'); sent++; } }, 20);
  for (let i = 0; i < 600 && (await health(port)).sockets !== 3; i++) await sleep(50);
  clearInterval(flood);
  assert.equal((await health(port)).sockets, 3, `the stuck socket was dropped (after ${sent} requests)`);
  const grown = (process.memoryUsage().heapUsed - heapBefore) / 1048576;
  assert.ok(grown < 64, `memory held for the stuck client stayed bounded (grew ${grown.toFixed(1)} MB)`);
  // The other three finish both hands; the stuck seat is played for.
  await until('the table to finish', () => others.every(p => p.over), 60000);
  for (const p of others) assert.deepEqual(p.errors, []);
  ws.terminate();
  await until('the client socket to close', () => closed);
  await server.drain();
});

test('rubbish from a signed-in client never breaks the table or the server', async () => {
  const { server, url } = await boot({ maxMessagesPerSecond: 100000 });
  const errors = errorsOf(server);
  const room = await server.createRoom({ id: 'JUNK01', kind: 'room', seats: seatsFor(4), config: { maxHands: 1, turnMs: 0, claimMs: 0 } });
  const players = users.map(u => new Player(url, 'JUNK01', u, false).connect());
  await until('the first prompt', () => players.some(p => p.prompt));
  const mover = players.find(p => p.prompt)!;
  const before = JSON.stringify(room.table.game.snapshot());
  const deep = (n: number): unknown => n ? [deep(n - 1)] : 0;
  const junk: unknown[] = [
    { t: 'act' }, { t: 'act', a: null }, { t: 'act', a: 'discard' }, { t: 'act', a: 7 }, { t: 'act', a: [] }, { t: 'act', a: {} },
    { t: 'act', a: { type: 'discard' } }, { t: 'act', a: { type: 'discard', tile: 'x' } }, { t: 'act', a: { type: 'discard', tile: null } },
    { t: 'act', a: { type: 'discard', tile: -1 } }, { t: 'act', a: { type: 'discard', tile: 1e308 } }, { t: 'act', a: { type: 'discard', tile: 1.5 } },
    { t: 'act', a: { type: 'discard', tile: { valueOf: 1 } } }, { t: 'act', a: { type: 'discard', tile: [1] } },
    { t: 'act', a: { type: 'chow' } }, { t: 'act', a: { type: 'chow', kinds: 'ab' } }, { t: 'act', a: { type: 'chow', kinds: [null, {}] } }, { t: 'act', a: { type: 'chow', kinds: { length: 2 } } },
    { t: 'act', a: { type: 'kong', kind: 'x' } }, { t: 'act', a: { type: 'kong', kind: -5 } }, { t: 'act', a: { type: 'kong', kind: {} } },
    { t: 'act', a: { type: 'toString' } }, { t: 'act', a: { type: '__proto__' } }, { t: 'act', a: { type: 'constructor' } }, { t: 'act', a: { type: ['discard'] } },
    { t: 'act', a: deep(200) }, { t: 'act', a: { type: 'discard', tile: deep(200) } },
    { t: 'toString' }, { t: '__proto__' }, { t: 'constructor' }, { t: 'hasOwnProperty' }, { t: '' }, { t: 'x'.repeat(500) },
    { t: 'lobby' }, { t: 'lobby', op: 'start' }, { t: 'lobby', op: null }, { t: 'lobby', op: { op: 'start' } },
    { t: 'next', extra: deep(100) }, { t: 'resync', seq: -1 }, { t: 'ping', v: [] },
  ];
  for (const p of players) for (const j of junk) p.send(j as Record<string, unknown>);
  // Raw frames that are not objects at all.
  for (const raw of ['', ' ', '[]', '"act"', '0', 'true', '{"t":"act","a":{"type":"discard","tile":1}', '{"t":"act","a":{"__proto__":{"type":"win"}}}', '\u0000']) {
    const extra = await new Player(url, 'JUNK01', users[3], false).connect().synced();
    extra.ws.send(raw);
    if (raw !== '{"t":"act","a":{"__proto__":{"type":"win"}}}') assert.equal((await extra.gone()).code, 4400, `"${raw.slice(0, 20)}" is refused`);
    else extra.drop();
  }
  await sleep(300);
  assert.equal(JSON.stringify(room.table.game.snapshot()), before, 'nothing changed the game');
  assert.deepEqual(errors, [], 'no rubbish reached code that did not expect it');
  // Everyone is still connected (the fourth seat was taken over by its last reconnection), and the honest move still works.
  for (const p of players.slice(0, 3)) assert.equal(p.closed, null);
  if (mover.closed) { mover.connect(); await mover.synced(); await until('the prompt again', () => mover.prompt); }
  mover.act(choose(mover.prompt!));
  await until('the discard to land', () => room.table.game.discardCount === 1);
  await server.drain();
});

test('sockets that never sign in are all closed, and signed-in players are not held up', async () => {
  const { server, url, port } = await boot({ helloMs: 400 });
  await server.createRoom({ id: 'DOOR02', kind: 'room', seats: seatsFor(4), config: { maxHands: 1, minFaan: 0 } });
  const idle = Array.from({ length: 300 }, () => {
    const ws = new WebSocket(url, { origin: ORIGIN });
    ws.on('error', () => undefined);
    return ws;
  });
  await until('them all to connect', () => idle.every(w => w.readyState === 1));
  const players = users.map(u => new Player(url, 'DOOR02', u).connect());
  await until('the table to finish', () => players.every(p => p.over), 60000);
  await until('the silent sockets to be closed', () => idle.every(w => w.readyState === 3));
  assert.equal((await health(port)).sockets, 4);
  await server.drain();
});

test('a 256-player tournament seats everyone and finishes its first round', async () => {
  const { server, backend, url } = await boot({ tournamentPollMs: 0, tournamentStartMs: 5000 });
  const errors = errorsOf(server);
  const us = crowd(256, 't');
  const entrants: Entrant[] = us.map((u, i) => ({ userId: u.id, entryId: `entry-${u.id}`, name: u.name, registeredAt: 1000 + i }));
  const spec: TournamentSpec = { id: 'bbbb2222-0000-4000-8000-000000000001', name: 'Full house', minPlayers: 4, maxPlayers: 256,
    format: { rounds: 1, handsPerRound: 2, finalHands: 1, roundCapMs: 0, breakMs: 50, minFaan: 0 } };
  backend.tournaments.set(spec.id, { spec, startAt: Date.now(), status: 'check_in', entrants, results: [] });
  const code = tournamentCode(spec.id);
  // Everybody is already waiting on the event page when it starts.
  const started = Date.now();
  const tour = await server.startTournament(spec, entrants);
  tour.broadcastEveryMs = 200;
  const openMs = Date.now() - started;
  assert.equal(server.rooms.size, 64);
  assert.ok(openMs < 5000, `64 tables opened in ${openMs} ms`);
  const players = us.map(u => new Player(url, code, u).connect());
  await until('everyone to be seated', () => players.every(p => p.seq >= 0), 20000);
  await until('the event to finish', () => tour.state === 'done', 120000);
  await until('everyone to hear the result', () => players.every(p => p.tour?.state === 'done'));
  await server.flushOutbox();
  assert.equal(backend.hands.size, 64 * 2 + 1, 'two hands at each of 64 tables, and a one-hand final');
  replays(backend);
  assert.equal(backend.tournaments.get(spec.id)!.results.length, 256);
  for (const p of players) assert.deepEqual(p.errors, []);
  assert.deepEqual(errors, []);
  await server.drain();
});

test('a 600-player tournament, past the old 256 limit, seats everyone and finishes', async () => {
  const { server, backend, url } = await boot({ tournamentPollMs: 0, tournamentStartMs: 5000 });
  const errors = errorsOf(server);
  const us = crowd(600, 'big');
  const entrants: Entrant[] = us.map((u, i) => ({ userId: u.id, entryId: `entry-${u.id}`, name: u.name, registeredAt: 1000 + i }));
  const spec: TournamentSpec = { id: 'bbbb3333-0000-4000-8000-000000000001', name: 'Six hundred', minPlayers: 4, maxPlayers: 2000,
    format: { rounds: 1, handsPerRound: 1, finalHands: 1, roundCapMs: 0, breakMs: 50, minFaan: 0 } };
  backend.tournaments.set(spec.id, { spec, startAt: Date.now(), status: 'check_in', entrants, results: [] });
  const code = tournamentCode(spec.id);
  const tour = await server.startTournament(spec, entrants);
  tour.broadcastEveryMs = 500;
  assert.equal(server.rooms.size, 150);
  const players = us.map(u => new Player(url, code, u).connect());
  await until('everyone to be seated', () => players.every(p => p.seq >= 0), 30000);
  await until('the event to finish', () => tour.state === 'done', 180000);
  await until('everyone to hear the result', () => players.every(p => p.tour?.state === 'done'), 20000);
  await server.flushOutbox();
  replays(backend);
  assert.equal(backend.tournaments.get(spec.id)!.results.length, 600);
  for (const p of players) assert.deepEqual(p.errors, []);
  assert.deepEqual(errors, []);
  await server.drain();
});

test('a backlog of finished hands is written game by game, each game in the order it was played', async () => {
  const { server, backend, store } = await boot({ outboxRetryMs: 3600000 });
  const order: string[] = [];
  let inFlight = 0, most = 0;
  const record = backend.recordHand.bind(backend);
  backend.recordHand = async hand => { inFlight++; most = Math.max(most, inFlight); await sleep(5); order.push(`${hand.p_game_id}:${hand.p_hand_no}`); inFlight--; return record(hand); };
  // What an outage leaves behind: twelve hands each from twenty games.
  for (let g = 0; g < 20; g++) for (let h = 12; h >= 1; h--) {
    const key = `outbox:game${g}:${h}`;
    await store.set(key, JSON.stringify({ p_game_id: `game${g}`, p_hand_no: h, p_deltas: [0, 0, 0, 0] }));
    await store.sadd('outbox', key);
  }
  await server.flushOutbox();
  assert.equal(backend.hands.size, 240);
  assert.deepEqual(await store.smembers('outbox'), []);
  for (let g = 0; g < 20; g++) {
    assert.deepEqual(order.filter(k => k.startsWith(`game${g}:`)).map(k => Number(k.split(':')[1])), Array.from({ length: 12 }, (_, i) => i + 1), 'hand 2 before hand 10');
  }
  assert.ok(most > 1 && most <= 8, `several games at a time, never a stampede (most at once: ${most})`);
  // While the database is down nothing is dropped, and one failure stops the pass.
  backend.failWrites = true;
  for (let g = 0; g < 20; g++) { const key = `outbox:late${g}:1`; await store.set(key, JSON.stringify({ p_game_id: `late${g}`, p_hand_no: 1, p_deltas: [0, 0, 0, 0] })); await store.sadd('outbox', key); }
  await server.flushOutbox();
  assert.equal((await store.smembers('outbox')).length, 20);
  backend.failWrites = false;
  await server.flushOutbox();
  assert.deepEqual(await store.smembers('outbox'), []);
  assert.equal(backend.hands.size, 260);
  await server.drain();
});

test('a connection that dies without a goodbye is noticed, and the table stops waiting a full clock for it', async () => {
  const { server, url, port } = await boot({ pingMs: 150, tableConfig: { minClaimMs: 0, botMs: [0, 0], nextMs: 0, firstTurnGraceMs: 0, awayMs: 5, turnMs: 60000, claimMs: 60000 } });
  const room = await server.createRoom({ id: 'GHOST1', kind: 'tournament', seats: seatsFor(4), config: { maxHands: 1, minFaan: 0 } });
  const others = users.slice(1).map(u => new Player(url, 'GHOST1', u).connect());
  // The fourth player's phone drops off the network: the socket stays open but nothing gets through any more.
  const ghost = await new Player(url, 'GHOST1', users[0], false).connect().synced();
  await Promise.all(others.map(p => p.synced()));
  assert.equal((await health(port)).sockets, 4);
  (ghost.ws as unknown as { _socket: { pause(): void } })._socket.pause();
  await until('the server to drop the dead connection', () => room.connected === 3, 5000);
  assert.equal(room.table.seats[0].connected, false);
  // A live but quiet connection is left alone: the browser answers the check by itself.
  await sleep(600);
  assert.equal(room.connected, 3);
  for (const p of others) assert.equal(p.closed, null);
  ghost.drop();
  await server.drain();
});
