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
  const { server, url } = await boot();
  assert.equal((await createRoom(url, null)).status, 401);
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
  assert.equal(room.table.seats[1].name, 'Ben (bot)');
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
