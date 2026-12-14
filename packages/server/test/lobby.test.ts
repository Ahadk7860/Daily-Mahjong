// Rooms with friends, end to end: make a room over HTTP, join by code, sort
// out seats and rules in the lobby, play a session, play again.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LobbyOp, LobbyView } from '@daily-mahjong/engine';
import { MemoryBackend, MemoryStore } from '../src/index.ts';
import type { User } from '../src/index.ts';
import { ORIGIN, Player, boot, replays, sleep, token, until, users } from './helpers.ts';

const http = (wsUrl: string) => wsUrl.replace('ws://', 'http://').replace(/\/ws$/, '');

async function createRoom(wsUrl: string, user: User | null, rules: unknown = {}, origin = ORIGIN) {
  const res = await fetch(`${http(wsUrl)}/rooms`, { method: 'POST', body: JSON.stringify(rules),
    headers: { origin, 'content-type': 'application/json', ...(user ? { authorization: `Bearer ${token(user)}` } : {}) } });
  return { status: res.status, body: await res.json() as { code?: string; error?: string }, cors: res.headers.get('access-control-allow-origin') };
}

const lobbyOp = (p: Player, op: LobbyOp) => p.send({ t: 'lobby', ...op });
const inLobby = async (p: Player, what: string, fn: (l: LobbyView) => unknown) => { await until(what, () => p.lobby && fn(p.lobby)); return p.lobby!; };

test('making a room needs a sign-in, an allowed site, and stays within limits', async () => {
  const closed = await boot({ guests: false });
  assert.equal((await createRoom(closed.url, null)).status, 401, 'with guest rooms off, no session means no room');
  await closed.server.drain();
  const { server, url } = await boot();
  const bad = await fetch(`${http(url)}/rooms`, { method: 'POST', body: '{}', headers: { origin: ORIGIN, authorization: 'Bearer dev:not a token' } });
  assert.equal(bad.status, 401, 'a bad session is not swapped for a guest');
  assert.equal((await createRoom(url, users[0], {}, 'https://evil.example')).status, 403);
  const pre = await fetch(`${http(url)}/rooms`, { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);

  const made = await createRoom(url, users[0], { hands: 4, minFaan: 1, speed: 'fast', botLevel: 0, tiles: 'classic', junk: true });
  assert.equal(made.status, 201);
  assert.match(made.body.code!, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(made.cors, ORIGIN);
  assert.deepEqual(server.lobbies.get(made.body.code!)!.rules, { minFaan: 1, hands: 4, speed: 'fast', botLevel: 0, tiles: 'classic' });
  // Nonsense rules fall back to the defaults.
  const odd = await createRoom(url, users[0], { hands: 5000, minFaan: -1, speed: 'warp', tiles: '../../etc' });
  assert.deepEqual(server.lobbies.get(odd.body.code!)!.rules, { minFaan: 3, hands: 8, speed: 'normal', botLevel: 1, tiles: 'neon' });
  assert.equal((await createRoom(url, users[0])).status, 201);
  assert.equal((await createRoom(url, users[0])).status, 429, 'three open rooms at most');
  assert.equal((await createRoom(url, users[1])).status, 201, 'the limit is per account');
  await server.drain();
});

test('friends join by code, the host sets up the table, and a 4-hand session is played twice', async () => {
  const { server, backend, url } = await boot();
  const code = (await createRoom(url, users[0], { hands: 4, minFaan: 0 })).body.code!;
  const [ann, ben, cat, dan] = users.map(u => new Player(url, code.toLowerCase(), u));
  await inLobby(ann.connect(), 'ann seated', l => l.you === 0);
  assert.ok(ann.lobby!.host);
  await inLobby(ben.connect(), 'ben seated', l => l.you === 1);
  await inLobby(cat.connect(), 'cat seated', l => l.you === 2);
  assert.equal(ben.lobby!.host, false);
  assert.deepEqual(ann.lobby!.seats.map(s => s.kind), ['human', 'human', 'human', 'empty']);

  // Only the host arranges the room.
  for (const op of [{ op: 'start' }, { op: 'rules', rules: { hands: 16 } }, { op: 'bot', seat: 3, add: true }, { op: 'move', from: 0, to: 1 }] as LobbyOp[]) {
    const had = ben.errors.length;
    lobbyOp(ben, op);
    await until('a refusal', () => ben.errors.length > had);
    assert.equal(ben.errors.at(-1)!.code, 'lobby');
  }
  assert.equal(ann.lobby!.rules.hands, 4);

  lobbyOp(ann, { op: 'bot', seat: 3, add: true });
  await inLobby(ann, 'a bot in seat 3', l => l.seats[3].kind === 'bot');
  lobbyOp(ann, { op: 'move', from: 1, to: 2 });
  await inLobby(ben, 'ben moved to seat 2', l => l.you === 2);
  await inLobby(cat, 'cat moved to seat 1', l => l.you === 1);
  lobbyOp(cat, { op: 'sit', seat: 0 });
  await until('a refusal', () => cat.errors.length === 1);            // the host is sitting there
  lobbyOp(ann, { op: 'rules', rules: { speed: 'slow' } });
  lobbyOp(ben, { op: 'ready', ready: true });
  await inLobby(ann, 'ben ready', l => l.seats[2].ready && l.rules.speed === 'slow');

  // Dan arrives and takes the bot's place; a fifth friend has to wait.
  await inLobby(dan.connect(), 'dan seated', l => l.you === 3);
  const eve = new Player(url, code, { id: 'eve', name: 'Eve', guest: true }).connect();
  await inLobby(eve, 'eve waiting', l => l.you === -1);
  assert.equal(eve.closed, null);

  lobbyOp(ann, { op: 'start' });
  const all = [ann, ben, cat, dan];
  await until('the session to finish', () => all.every(p => p.over && p.lobby!.state === 'finished'), 60000);
  await server.flushOutbox();
  assert.deepEqual(all.map(p => p.seat), [0, 2, 1, 3]);
  assert.equal(server.rooms.get(code)!.table.config.turnMs, 40000);
  assert.equal(backend.hands.size, 4);
  replays(backend);
  assert.deepEqual(ann.lobby!.standings, ann.over);
  assert.equal(eve.seq, -1, 'someone without a seat is sent nothing from the table');
  const firstGame = [...backend.games.entries()][0];
  assert.equal(firstGame[1].status, 'finished');
  assert.equal(firstGame[1].roomCode, code);
  assert.deepEqual(firstGame[1].seats.map(s => s.userId), ['ann', 'cat', 'ben', 'dan'], 'so the session shows in all four histories');

  // Play again: same seats, back in the lobby, and a new game is recorded separately.
  lobbyOp(ben, { op: 'again' });
  await until('a refusal', () => ben.errors.length === 5);
  lobbyOp(ann, { op: 'again' });
  await inLobby(dan, 'back in the lobby', l => l.state === 'lobby');
  assert.deepEqual(all.map(p => p.lobby!.you), [0, 2, 1, 3]);
  assert.equal(server.rooms.has(code), false);
  for (const p of all) { p.over = null; p.seq = -1; }
  lobbyOp(ann, { op: 'start' });
  await until('the second session to finish', () => all.every(p => p.over && p.lobby!.state === 'finished'), 60000);
  await server.flushOutbox();
  assert.equal(backend.games.size, 2);
  assert.equal(backend.hands.size, 8);
  assert.equal(ann.lobby!.session, 2);
  await server.drain();
});

test('a friend who drops mid-hand is covered by a bot and takes the seat back', async () => {
  const { server, url } = await boot({ roomLeaveMs: 60 });
  const code = (await createRoom(url, users[0], { hands: 4, minFaan: 0 })).body.code!;
  const ann = new Player(url, code, users[0]);
  const ben = new Player(url, code, users[1], false);
  await inLobby(ann.connect(), 'ann seated', l => l.you === 0);
  await inLobby(ben.connect(), 'ben seated', l => l.you === 1);
  ann.auto = false;
  lobbyOp(ann, { op: 'start' });
  await until('the table to start', () => ann.seq >= 0 && ben.seq >= 0 && server.rooms.get(code)?.table.game.phase === 'discard');
  const room = server.rooms.get(code)!;
  ben.drop();
  await until('ann to see ben disconnected', () => ann.msgs.some(m => m.t === 'seats' && !m.seats[1].connected));
  await until('a bot to cover the seat', () => room.table.seats[1].kind === 'bot');
  assert.equal(room.table.seats[1].name, 'Ben (away)');
  assert.equal(ann.lobby!.seats[1].connected, false);
  ann.go();
  await until('play to move on without ben', () => room.table.game.discardCount >= 8 || room.table.handsPlayed >= 1);

  const back = await new Player(url, code, users[1]).connect().synced();
  assert.equal(back.seat, 1);
  assert.equal(room.table.seats[1].kind, 'human');
  assert.equal(room.table.seats[1].name, 'Ben');
  await until('the session to finish', () => ann.over && back.over, 60000);
  await server.drain();
});

test('the host can pause between hands, and the room survives a deploy', async () => {
  const store = new MemoryStore();
  const backend = new MemoryBackend();
  const a = await boot({ store, backend });
  const code = (await createRoom(a.url, users[0], { hands: 4, minFaan: 0 })).body.code!;
  let ann = new Player(a.url, code, users[0]);
  let ben = new Player(a.url, code, users[1]);
  await inLobby(ann.connect(), 'ann seated', l => l.you === 0);
  await inLobby(ben.connect(), 'ben seated', l => l.you === 1);
  lobbyOp(ann, { op: 'start' });
  await until('the table to start', () => a.server.rooms.has(code));
  lobbyOp(ann, { op: 'pause', paused: true });
  await inLobby(ben, 'everyone told about the pause', l => l.paused);
  const table = a.server.rooms.get(code)!.table;
  await until('the hand in play to finish', () => table.handsPlayed >= 1);
  const played = table.handsPlayed;
  await sleep(120);
  assert.equal(table.handsPlayed, played, 'no new hand while paused');
  assert.equal(table.game.phase, 'over');

  // Deploy while paused.
  await a.server.drain();
  const b = await boot({ store, backend });
  ann = new Player(b.url, code, users[0]);
  ben = new Player(b.url, code, users[1]);
  await ann.connect().synced();
  await ben.connect().synced();
  assert.equal(ann.lobby!.state, 'playing');
  assert.ok(ann.lobby!.paused);
  assert.ok(ann.lobby!.host);
  assert.equal(ben.lobby!.you, 1);
  await sleep(120);
  assert.equal(b.server.rooms.get(code)!.table.handsPlayed, played, 'still paused after the move');
  lobbyOp(ann, { op: 'pause', paused: false });
  await until('the session to finish', () => ann.over && ben.over && ann.lobby!.state === 'finished', 60000);
  await b.server.flushOutbox();
  assert.equal(backend.hands.size, 4);
  await b.server.drain();
});

test('in the lobby an absent player loses the seat, and the room passes to someone still there', async () => {
  const { server, url } = await boot({ roomLeaveMs: 60 });
  const code = (await createRoom(url, users[0])).body.code!;
  const ann = new Player(url, code, users[0]);
  const ben = new Player(url, code, users[1]);
  await inLobby(ann.connect(), 'ann seated', l => l.you === 0);
  await inLobby(ben.connect(), 'ben seated', l => l.you === 1);
  ann.drop();
  await inLobby(ben, 'ann shown as away', l => !l.seats[0].connected);
  await inLobby(ben, 'ben to become host', l => l.host && l.seats[0].kind === 'empty');
  lobbyOp(ben, { op: 'leave' });
  await inLobby(ben, 'ben out of his seat', l => l.you === -1);
  assert.equal(ben.lobby!.watching, 1);
  assert.equal(server.lobbies.get(code)!.seats.every(s => s.kind === 'empty'), true);
  await server.drain();
});

test('an empty room is closed after the idle time', async () => {
  const { server, store, url } = await boot({ idleCloseMs: 60, leaseMs: 90 });
  const code = (await createRoom(url, users[0])).body.code!;
  const ann = new Player(url, code, users[0]);
  await inLobby(ann.connect(), 'ann seated', l => l.you === 0);
  assert.equal((await ann.gone()).code, 4000);
  await until('the lobby to be removed', () => !server.lobbies.has(code));
  assert.equal(await store.get(`lobby:${code}`), null);
  await server.drain();
});

// ---- No sign-up: guest passes, the share link, and the host's controls ----

const guest = (url: string, code: string, name?: string, auto = true) => {
  const p = new Player(url, code, { id: 'unused', name: 'unused', guest: true }, auto);
  p.pass = '';
  return name === undefined ? p.connect() : p.connect({ name });
};

async function quickRoom(wsUrl: string, body: unknown = {}) {
  // What the page sends: no Authorization header and a text/plain body, so the browser asks no preflight.
  const res = await fetch(`${http(wsUrl)}/rooms`, { method: 'POST', body: JSON.stringify(body), headers: { origin: ORIGIN, 'content-type': 'text/plain' } });
  return { status: res.status, body: await res.json() as { code?: string; token?: string; name?: string }, cors: res.headers.get('access-control-allow-origin') };
}

test('one click makes a room with no account, and friends join from the link under the names they type', async () => {
  const { server, backend, url } = await boot();
  const made = await quickRoom(url, { name: '  Mei\u202e  Ling ', rules: { hands: 4, minFaan: 0 } });
  assert.equal(made.status, 201);
  assert.equal(made.cors, ORIGIN);
  assert.match(made.body.token!, /^guest\.g_[\w-]{16}\.[\w-]{43}$/);
  assert.equal(made.body.name, 'Mei Ling', 'names are tidied: one line, no control characters');
  const code = made.body.code!;
  assert.equal(server.lobbies.get(code)!.rules.hands, 4);

  const mei = new Player(url, code, users[0]);
  mei.pass = made.body.token!;
  await inLobby(mei.connect({ name: 'Mei Ling' }), 'the host seated', l => l.you === 0 && l.host);
  assert.equal(mei.lobby!.name, 'Mei Ling');

  // A friend opens the link with nothing at all: they get a pass and a seat in one step.
  const sam = guest(url, code, 'Sam');
  await inLobby(sam, 'sam seated', l => l.you === 1);
  assert.match(sam.pass!, /^guest\./);
  assert.equal(mei.lobby!.seats[1].name, 'Sam');
  // No name typed: a placeholder, which they can change.
  const anon = guest(url, code);
  await inLobby(anon, 'the third seated', l => l.you === 2);
  assert.match(mei.lobby!.seats[2].name, /^Guest \d{3}$/);
  lobbyOp(anon, { op: 'name', name: 'Wai <b>' });
  await inLobby(mei, 'the new name', l => l.seats[2].name === 'Wai <b>');
  lobbyOp(anon, { op: 'name', name: '   ' });
  await until('a refusal', () => anon.errors.length === 1);

  // The same pass is the same person: a refresh keeps the seat, a forged pass gets nothing.
  sam.drop();
  const again = new Player(url, code, users[1]);
  again.pass = sam.pass;
  await inLobby(again.connect({ name: 'Sam' }), 'sam back in his seat', l => l.you === 1);
  const forged = new Player(url, code, users[1]);
  forged.pass = sam.pass!.slice(0, -3) + (sam.pass!.endsWith('AAA') ? 'BBB' : 'AAA');
  assert.equal((await forged.connect().gone()).code, 4401);

  // Guests play a whole session; the database is not given ids it has no profile for.
  lobbyOp(mei, { op: 'start' });
  await until('the session to finish', () => mei.over && again.over && anon.over, 60000);
  await server.flushOutbox();
  const game = [...backend.games.values()][0];
  assert.equal(game.hostId, null);
  assert.deepEqual(game.seats.map(s => s.userId), [null, null, null, null]);
  assert.deepEqual(game.seats.map(s => s.botLevel === null), [true, true, true, false]);
  assert.equal(backend.hands.size, 4);
  await server.drain();
});

test('guest passes survive a deploy, and rooms nobody opens are cleared away', async () => {
  const store = new MemoryStore();
  const a = await boot({ store });
  const made = await quickRoom(a.url);
  await a.server.drain();
  const b = await boot({ store, unusedRoomMs: 40, leaseMs: 90 });
  const host = new Player(b.url, made.body.code!, users[0]);
  host.pass = made.body.token!;
  await inLobby(host.connect(), 'the host seated after the move', l => l.you === 0 && l.host);
  const spare = (await quickRoom(b.url)).body.code!;
  await until('the unopened room to close', () => !b.server.lobbies.has(spare), 5000);
  assert.ok(b.server.lobbies.has(made.body.code!), 'a room in use stays');
  // One address cannot pile up rooms.
  let last = 0;
  for (let i = 0; i < 10; i++) last = (await quickRoom(b.url)).status;
  assert.equal(last, 429);
  await b.server.drain();
});

test('a friend who arrives after the start takes a bot\'s seat mid-game', async () => {
  const { server, url } = await boot();
  const code = (await createRoom(url, users[0], { hands: 4, minFaan: 0 })).body.code!;
  const ann = new Player(url, code, users[0], false);
  await inLobby(ann.connect(), 'ann seated', l => l.you === 0);
  lobbyOp(ann, { op: 'start' });
  await until('the table to start', () => ann.seq >= 0 && server.rooms.get(code)?.table.game.phase === 'discard');
  const room = server.rooms.get(code)!;
  assert.deepEqual(room.table.seats.map(s => s.kind), ['human', 'bot', 'bot', 'bot']);

  const late = guest(url, code, 'Late Lee');
  await late.synced();
  assert.equal(late.seat, 1);
  assert.equal(late.lobby!.you, 1);
  assert.equal(late.hand.length >= 13, true, 'they pick up the hand the bot was playing');
  assert.equal(room.table.seats[1].kind, 'human');
  assert.equal(room.table.seats[1].name, 'Late Lee');
  await inLobby(ann, 'ann to see the newcomer', l => l.seats[1].kind === 'human' && l.seats[1].name === 'Late Lee');
  await until('ann told at the table', () => ann.msgs.some(m => m.t === 'seats' && m.seats[1].name === 'Late Lee'));

  // They can leave again without stopping the game: the bot is back.
  lobbyOp(late, { op: 'leave' });
  await inLobby(ann, 'the seat back with a bot', l => l.seats[1].kind === 'bot');
  assert.equal(room.table.seats[1].kind, 'bot');
  assert.equal(room.users[1], null);
  // And the host can end the game early and return everyone to the lobby.
  lobbyOp(ann, { op: 'stop' });
  await inLobby(ann, 'back in the lobby', l => l.state === 'lobby');
  assert.equal(server.rooms.has(code), false);
  await inLobby(late, 'the late arrival seated for the next game', l => l.you === 1);
  await server.drain();
});

test('the host can approve newcomers, remove a player, and hand the room over', async () => {
  const { server, url } = await boot({ roomLeaveMs: 60 });
  const code = (await createRoom(url, users[0], { hands: 4, minFaan: 0 })).body.code!;
  const [ann, ben, cat, dan] = users.map(u => new Player(url, code, u));
  await inLobby(ann.connect(), 'ann seated', l => l.you === 0);
  await inLobby(ben.connect(), 'ben seated', l => l.you === 1);

  // Only the host uses the controls.
  for (const op of [{ op: 'ask', on: true }, { op: 'kick', seat: 0 }, { op: 'host', seat: 1 }, { op: 'admit', key: 1, ok: true }, { op: 'stop' }] as LobbyOp[]) {
    const had = ben.errors.length;
    lobbyOp(ben, op);
    await until('a refusal', () => ben.errors.length > had);
  }

  lobbyOp(ann, { op: 'ask', on: true });
  await inLobby(ben, 'the room to ask first', l => l.ask);
  await inLobby(cat.connect(), 'cat waiting for a yes', l => l.pending && l.you === -1);
  await inLobby(dan.connect(), 'dan waiting for a yes', l => l.pending && l.you === -1);
  await inLobby(ann, 'two requests', l => l.requests.length === 2);
  assert.deepEqual(ann.lobby!.requests.map(r => r.name), ['Cat', 'Dan']);
  assert.deepEqual(ben.lobby!.requests, [], 'only the host sees who is asking');
  assert.equal(ann.lobby!.watching, 2);
  lobbyOp(cat, { op: 'sit', seat: 3 });
  await sleep(30);
  assert.equal(cat.lobby!.you, -1, 'asking again does not jump the queue');

  lobbyOp(ann, { op: 'admit', key: ann.lobby!.requests[0].key, ok: true });
  await inLobby(cat, 'cat let in', l => l.you === 2 && !l.pending);
  lobbyOp(ann, { op: 'admit', key: ann.lobby!.requests[0].key, ok: false });
  await until('dan told no', () => dan.errors.some(e => /did not let you in/.test(e.message)));
  await inLobby(dan, 'dan no longer waiting', l => !l.pending && l.you === -1);
  // Turned away, then the door opens for everyone else: dan still needs a yes.
  lobbyOp(ann, { op: 'ask', on: false });
  await inLobby(ann, 'the door open', l => !l.ask);
  lobbyOp(dan, { op: 'sit', seat: 3 });
  await inLobby(ann, 'dan asking again', l => l.requests.length === 1);
  lobbyOp(ann, { op: 'admit', key: ann.lobby!.requests[0].key, ok: true });
  await inLobby(dan, 'dan in', l => l.you === 3);

  // Remove a player in the lobby: the seat empties and they cannot walk back in.
  lobbyOp(ann, { op: 'kick', seat: 1 });
  await inLobby(ben, 'ben out', l => l.you === -1);
  assert.ok(ben.errors.some(e => /removed you/.test(e.message)));
  lobbyOp(ben, { op: 'sit', seat: 1 });
  await inLobby(ben, 'ben has to ask', l => l.pending);
  assert.equal(server.lobbies.get(code)!.seats[1].kind, 'empty');

  // Remove a player during the game: a bot plays on in their seat.
  lobbyOp(ann, { op: 'start' });
  await until('the table to start', () => server.rooms.get(code)?.table.game.phase !== undefined && cat.seq >= 0);
  const room = server.rooms.get(code)!;
  lobbyOp(ann, { op: 'kick', seat: 2 });
  await inLobby(cat, 'cat out mid-game', l => l.you === -1);
  assert.equal(room.table.seats[2].kind, 'bot');
  const before = cat.errors.length;
  cat.act({ type: 'pass' });
  await until('cat cut off from the table', () => cat.errors.length > before);
  assert.equal(cat.errors.at(-1)!.code, 'no_table');

  // Hand the room over; and a host who walks away mid-game passes it on by itself.
  lobbyOp(ann, { op: 'host', seat: 3 });
  await inLobby(dan, 'dan is host', l => l.host);
  assert.equal(ann.lobby!.host, false);
  dan.drop();
  await inLobby(ann, 'the room back with ann', l => l.host);
  await until('the session to finish', () => ann.over, 60000);
  await server.drain();
});
