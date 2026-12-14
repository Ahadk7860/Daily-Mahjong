// Real sockets against a real server on a spare port: four signed-in players
// at one table, a cheating client, a dropped connection, a crash, a deploy and
// a database outage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PROTOCOL_VERSION } from '@daily-mahjong/engine';
import type { ServerMsg } from '@daily-mahjong/engine';
import { MemoryStore } from '../src/index.ts';
import type { User } from '../src/index.ts';
import { Player, boot, choose, replays, restartMidGame, seatsFor, sleep, totals, until, users, watchForLeaks } from './helpers.ts';

test('four signed-in players finish 20 hands; every hand is recorded once and replays', async () => {
  const { server, backend, store, url } = await boot();
  const room = await server.createRoom({ id: 'TWENTY', kind: 'room', seats: seatsFor(4), config: { maxHands: 20, minFaan: 0 } });
  const leaks = watchForLeaks(room);
  const players = users.map(u => new Player(url, 'TWENTY', u).connect());
  await until('the game to finish', () => players.every(p => p.over), 60000);
  await server.flushOutbox();

  assert.deepEqual(players.map(p => p.seat), [0, 1, 2, 3]);
  assert.equal(backend.hands.size, 20);
  assert.deepEqual([...backend.hands.values()].map(h => h.p_hand_no).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
  replays(backend);
  const final = [0, 1, 2, 3].map(seat => players[0].over!.find(s => s.seat === seat)!.points);
  assert.deepEqual(final, totals(backend), 'final standings equal the sum of the recorded hands');
  assert.equal(backend.games.get(room.gameId)!.status, 'finished');
  assert.ok(leaks.checked > 2000, 'the leak check saw real traffic');
  assert.deepEqual(await store.smembers('outbox'), []);
  for (const p of players) assert.deepEqual(p.errors, []);
  await server.drain();
});

test('bots fill empty seats and the hand still ends', async () => {
  const { server, backend, url } = await boot();
  const room = await server.createRoom({ id: 'BOTS01', kind: 'room', seats: seatsFor(1), config: { maxHands: 3 } });
  const leaks = watchForLeaks(room);
  const ann = new Player(url, 'BOTS01', users[0]).connect();
  await until('the game to finish', () => ann.over, 60000);
  await server.flushOutbox();
  assert.equal(backend.hands.size, 3);
  replays(backend);
  assert.ok(leaks.checked > 100);
  await server.drain();
});

test('a modified client that sends illegal moves is rejected every time', async () => {
  const { server, url } = await boot();
  const room = await server.createRoom({ id: 'CHEATS', kind: 'room', seats: seatsFor(4), config: { maxHands: 1, turnMs: 0, claimMs: 0 } });
  const players = users.map(u => new Player(url, 'CHEATS', u, false).connect());
  await until('the first prompt', () => players.some(p => p.prompt));
  const g = room.table.game;
  const turn = players.findIndex(p => p.prompt);
  assert.equal(turn, g.turn);
  const other = players[(turn + 1) % 4];
  const mover = players[turn];
  const notMine = g.pid[g.hands[other.seat][0]];
  const before = JSON.stringify(g.snapshot());

  const bad: [Player, unknown][] = [
    [other, { type: 'discard', tile: g.pid[g.hands[other.seat][0]] }],   // not their turn
    [other, { type: 'win' }],
    [other, { type: 'pass' }],
    [mover, { type: 'discard', tile: notMine }],                         // someone else's tile
    [mover, { type: 'discard', tile: 9999 }],
    [mover, { type: 'discard', tile: '3' }],
    [mover, { type: 'discard' }],
    [mover, { type: 'pung' }],
    [mover, { type: 'chow', kinds: null }],
    [mover, { type: 'kong', kind: 77 }],
    [mover, { type: 'pass' }],
    [mover, { type: 'shuffle' }],
    [mover, null],
    [mover, 'win'],
    [mover, []],
  ];
  if (mover.prompt!.options.win === undefined) bad.push([mover, { type: 'win' }]);
  for (const [who, action] of bad) {
    const had = who.errors.length;
    who.act(action);
    await until(`a rejection of ${JSON.stringify(action)}`, () => who.errors.length > had);
    assert.equal(who.errors.at(-1)!.code, 'illegal');
    assert.equal(JSON.stringify(g.snapshot()), before, `${JSON.stringify(action)} changed nothing`);
  }
  for (const p of players) assert.equal(p.closed, null, 'a rejected move does not drop the player');

  // The honest move still works afterwards.
  mover.act(choose(mover.prompt!));
  await until('the discard to land', () => g.discardCount === 1);
  await server.drain();
});

test('connections are refused without a valid sign-in, seat, origin or version', async () => {
  const { server, url } = await boot({ helloMs: 150, maxMessagesPerSecond: 20 });
  await server.createRoom({ id: 'DOOR01', kind: 'room', seats: seatsFor(3), startAfterMs: 0 });
  const stranger: User = { id: 'eve', name: 'Eve', guest: false };

  assert.equal((await new Player(url, 'DOOR01', users[0]).connect({ token: 'not-a-token' }).gone()).code, 4401);
  assert.equal((await new Player(url, 'DOOR01', stranger).connect().gone()).code, 4403);
  assert.equal((await new Player(url, 'NOROOM', users[0]).connect().gone()).code, 4404);
  assert.equal((await new Player(url, 'DOOR01', users[0]).connect(null).gone()).code, 4401, 'no hello within the time allowed');

  const old = new Player(url, 'DOOR01', users[0]).connect({ v: PROTOCOL_VERSION - 1 });
  assert.equal((await old.gone()).code, 4426);
  assert.deepEqual(old.msgs, [{ t: 'reload', v: PROTOCOL_VERSION }]);

  const elsewhere = new Player(url, 'DOOR01', users[0]).connect({}, 'https://evil.example');
  await elsewhere.gone();
  assert.equal(elsewhere.opened, false, 'another site cannot open a socket at all');

  // Acting before hello.
  const early = new Player(url, 'DOOR01', users[0]).connect(null);
  await until('open', () => early.opened);
  early.act({ type: 'pass' });
  assert.equal((await early.gone()).code, 4401);

  // Too big, then too many.
  const big = await new Player(url, 'DOOR01', users[0], false).connect().synced();
  big.send({ t: 'ping', pad: 'x'.repeat(3000) });
  assert.equal((await big.gone()).code, 1009);
  const flood = await new Player(url, 'DOOR01', users[1], false).connect().synced();
  for (let i = 0; i < 40; i++) flood.send({ t: 'ping' });
  assert.equal((await flood.gone()).code, 4008);

  // A second window takes the seat over; the first is told why.
  const first = await new Player(url, 'DOOR01', users[2], false).connect().synced();
  const second = await new Player(url, 'DOOR01', users[2], false).connect().synced();
  assert.equal((await first.gone()).code, 4001);
  assert.equal(second.seat, 2);
  assert.equal(second.closed, null);
  await server.drain();
});

test('a flood of connections is turned away: too many from one address, or too many in all', async () => {
  for (const limits of [{ maxSocketsPerAddress: 2 }, { maxSockets: 2 }]) {
    const { server, url } = await boot({ helloMs: 60000, ...limits });
    await server.createRoom({ id: 'FLOOD1', kind: 'room', seats: seatsFor(3), startAfterMs: 0 });
    const a = new Player(url, 'FLOOD1', users[0]).connect(null);
    const b = new Player(url, 'FLOOD1', users[1]).connect(null);
    await until('two open', () => a.opened && b.opened);
    const c = new Player(url, 'FLOOD1', users[2]).connect(null);
    await c.gone();
    assert.equal(c.opened, false, 'the third is refused before a socket opens');
    // One leaves: there is room again.
    a.ws.close();
    await a.gone();
    const d = new Player(url, 'FLOOD1', users[2]).connect(null);
    await until('room again', () => d.opened);
    await server.drain();
  }
});

test('closing a browser mid-turn and reopening it resumes the same seat', async () => {
  const { server, url } = await boot();
  const room = await server.createRoom({ id: 'DROP01', kind: 'room', seats: seatsFor(4), config: { maxHands: 2, turnMs: 60000, claimMs: 60000 } });
  const players = users.map(u => new Player(url, 'DROP01', u, false).connect());
  await until('the first prompt', () => players.some(p => p.prompt));
  const seat = room.table.game.turn;
  const before = players[seat];
  const held = before.hand.map(t => t[0]).sort((a, b) => a - b);
  before.drop();
  await until('the server to notice', () => !room.table.seats[seat].connected);
  const others = players.filter(p => p !== before);
  await until('the others to see the seat disconnected', () => others.every(p => p.msgs.some(m => m.t === 'seats' && !m.seats[seat].connected)));

  const after = await new Player(url, 'DROP01', users[seat], false).connect().synced();
  assert.equal(after.seat, seat);
  assert.ok(after.prompt, 'it is still their move');
  const snap = after.msgs.find(m => m.t === 'snapshot') as Extract<ServerMsg, { t: 'snapshot' }>;
  // The dealer's 14th tile may have joined the hand in the meantime; nothing may have left it.
  const now = new Set(snap.view.seats[seat].tiles!.map(t => t[0]));
  assert.ok(held.every(id => now.has(id)), 'same tiles as before the drop');
  assert.ok(snap.seats[seat].connected);

  // Everyone plays on to the end from here.
  players[seat] = after;
  for (const p of players) p.go();
  await until('the game to finish', () => players.every(p => p.over), 60000);
  await server.drain();
});

test('a player who stays away is played for, and gets the seat back on return', async () => {
  const { server, url } = await boot();
  const room = await server.createRoom({ id: 'AWAY01', kind: 'tournament', seats: seatsFor(4), startAfterMs: 30, config: { maxHands: 2, turnMs: 40, claimMs: 40, timeBankMs: 0, nextMs: 30 } });
  // Dan never shows up: the table starts without him and his seat only ever plays the default move.
  const three = users.slice(0, 3).map(u => new Player(url, 'AWAY01', u).connect());
  await until('the first hand to end', () => three[0].handsSeen >= 1, 60000);
  assert.ok(room.table.seats[3].away);
  const dan = await new Player(url, 'AWAY01', users[3]).connect().synced();
  assert.equal(dan.seat, 3);
  assert.equal(room.table.seats[3].away, false);
  await until('the game to finish', () => three.every(p => p.over) && dan.over, 60000);
  await server.drain();
});

test('a deploy mid-hand: the table drains, moves to the new process and finishes', () => restartMidGame('drain'));
test('a crash mid-hand: the table is rebuilt from the saved actions and finishes', () => restartMidGame('kill'));

test('a database outage loses no hands and never records one twice', async () => {
  const { server, backend, store, url } = await boot({ outboxRetryMs: 40 });
  backend.failWrites = true;
  await server.createRoom({ id: 'OUTAGE', kind: 'room', seats: seatsFor(2), config: { maxHands: 3 } });
  const players = users.slice(0, 2).map(u => new Player(url, 'OUTAGE', u).connect());
  await until('the game to finish', () => players.every(p => p.over), 60000);
  await until('three failed attempts', () => backend.writes >= 3);
  assert.equal(backend.hands.size, 0);
  assert.equal((await store.smembers('outbox')).length, 3);
  backend.failWrites = false;
  await until('the outbox to empty', async () => backend.hands.size === 3);
  await server.flushOutbox();
  await server.flushOutbox();
  assert.equal(backend.hands.size, 3);
  assert.deepEqual(await store.smembers('outbox'), []);
  replays(backend);
  await server.drain();
});

test('a table nobody touches is closed and forgotten', async () => {
  const { server, backend, store, url } = await boot({ idleCloseMs: 60, leaseMs: 90 });
  const room = await server.createRoom({ id: 'IDLE01', kind: 'room', seats: seatsFor(1), startAfterMs: 0, config: { turnMs: 0 } });
  const ann = await new Player(url, 'IDLE01', users[0], false).connect().synced();
  assert.equal((await ann.gone()).code, 4000);
  await until('the room to be removed', () => !server.rooms.has('IDLE01'));
  assert.equal(await store.get('room:IDLE01'), null);
  assert.deepEqual(await store.smembers('rooms'), []);
  assert.equal(backend.games.get(room.gameId)!.status, 'abandoned');
  await server.drain();
});

test('a move that crosses with a restart is told to reconnect, not to sign in again', async () => {
  class SlowStore extends MemoryStore {
    slow = false;
    async set(key: string, value: string) { if (this.slow) await sleep(150); return super.set(key, value); }
  }
  const store = new SlowStore();
  const { server, url } = await boot({ store });
  await server.createRoom({ id: 'CROSS1', kind: 'room', seats: seatsFor(4), config: { maxHands: 1, turnMs: 0, claimMs: 0 } });
  const players = users.map(u => new Player(url, 'CROSS1', u, false).connect());
  await Promise.all(players.map(p => p.synced()));
  store.slow = true;
  const drained = server.drain();
  await sleep(30);
  players[0].send({ t: 'next' });
  await drained;
  for (const p of players) assert.ok([1012, 1013].includes((await p.gone()).code), 'closed as a restart');
  for (const p of players) assert.deepEqual(p.errors.filter(e => e.code !== 'moving'), []);
});
