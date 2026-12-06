// Table chat: typing in rooms with friends, quick phrases only at tournament tables, and nothing kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_BURST, CHAT_MAX, CHAT_PHRASES, ChatLimiter, PROTOCOL_VERSION, cleanChat, readChat } from '@daily-mahjong/engine';
import type { LobbyView, ServerMsg } from '@daily-mahjong/engine';
import { PeerServer, StorageStore } from '../src/index.ts';
import type { KeyValue, PeerSocket } from '../src/index.ts';
import type { Entrant, TournamentSpec, User } from '../src/index.ts';
import { FAST, Player, boot, sleep, until } from './helpers.ts';

type Chat = Extract<ServerMsg, { t: 'chat' }>;

test('chat text is made one safe line and kept short', () => {
  assert.equal(cleanChat('  nice\n\thand  \u0007 there '), 'nice hand there');
  assert.equal(cleanChat('x'.repeat(500)).length, CHAT_MAX);
  assert.equal(cleanChat(42), '');
  assert.equal(cleanChat('‮evil'), 'evil');
  assert.equal(cleanChat('食糊 🀄'), '食糊 🀄');
});

test('reading a message: phrases anywhere, typing only where it is allowed', () => {
  assert.deepEqual(readChat({ q: 'gg' }, false), { q: 'gg' });
  assert.deepEqual(readChat({ q: 'gg', text: 'ignored' }, true), { q: 'gg' });
  assert.equal(typeof readChat({ q: 'not-a-phrase' }, true), 'string');
  assert.equal(typeof readChat({ q: 7 }, true), 'string');
  assert.deepEqual(readChat({ text: ' hello ' }, true), { text: 'hello' });
  assert.match(readChat({ text: 'hello' }, false) as string, /quick phrases/);
  assert.match(readChat({ text: '   ' }, true) as string, /Type a message/);
  assert.match(readChat({}, true) as string, /Type a message/);
  assert.ok(CHAT_PHRASES.length >= 10);
});

test('the limiter allows a burst, then asks for patience, then recovers', () => {
  const limit = new ChatLimiter();
  for (let i = 0; i < CHAT_BURST; i++) assert.equal(limit.allow('a', 1000 + i), true);
  assert.equal(limit.allow('a', 1500), false);
  assert.equal(limit.allow('b', 1500), true, 'each person has their own allowance');
  assert.equal(limit.allow('a', 1000 + 10001), true);
});

class MapStorage implements KeyValue {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
}
class Tab {
  chats: Chat[] = [];
  errors: { code: string; message: string }[] = [];
  lobby: LobbyView | null = null;
  private sock: PeerSocket;
  constructor(server: PeerServer, id: string, name: string) {
    const tab = this;
    this.sock = { id, onmessage: null, onclose: null,
      send(text) { queueMicrotask(() => tab.receive(JSON.parse(text))); }, close() {} };
    server.accept(this.sock);
    this.send({ t: 'hello', v: PROTOCOL_VERSION, token: '', room: server.code.toLowerCase(), seq: 0, name });
  }
  send(msg: Record<string, unknown>) { queueMicrotask(() => this.sock.onmessage?.(JSON.stringify(msg))); }
  private receive(msg: ServerMsg) {
    if (msg.t === 'chat') this.chats.push(msg);
    else if (msg.t === 'error') this.errors.push(msg);
    else if (msg.t === 'lobby') this.lobby = msg.room;
  }
}

test('a room with friends: typing reaches everyone, the host can turn chat off, and nothing is stored', async () => {
  const kv = new MapStorage();
  const server = await PeerServer.open({ code: 'chat01', owner: 'host-id', store: new StorageStore(kv, 'mjhost:CHAT01:'), tableConfig: FAST, maxMessagesPerSecond: 5000 });
  const host = new Tab(server, 'host-id', 'Mei');
  await until('the host seated', () => host.lobby?.you === 0);
  const sam = new Tab(server, 'sam-id', 'Sam');
  await until('sam seated', () => sam.lobby?.you === 1);
  assert.equal(host.lobby!.chat, true);

  sam.send({ t: 'chat', text: '  good luck\neveryone ' });
  await until('the message to arrive', () => host.chats.length === 1 && sam.chats.length === 1);
  assert.deepEqual({ ...host.chats[0], at: 0 }, { t: 'chat', name: 'Sam', seat: 1, you: false, at: 0, text: 'good luck everyone' });
  assert.equal(sam.chats[0].you, true);

  host.send({ t: 'chat', q: 'gl' });
  await until('the phrase to arrive', () => sam.chats.length === 2);
  assert.equal(sam.chats[1].q, 'gl');
  assert.equal(sam.chats[1].text, undefined);

  sam.send({ t: 'chat', text: '   ' });
  sam.send({ t: 'chat', q: 'made-up' });
  await until('both refusals', () => sam.errors.length === 2);
  assert.ok(sam.errors.every(e => e.code === 'chat'));
  assert.equal(host.chats.length, 2, 'refused messages reach nobody');

  // Too many at once.
  for (let i = 0; i < CHAT_BURST + 2; i++) sam.send({ t: 'chat', text: `m${i}` });
  await until('the flood to be cut off', () => sam.errors.some(e => /Slow down/.test(e.message)));
  assert.ok(host.chats.length <= 2 + CHAT_BURST);

  // Only the host turns it off; then nobody can talk.
  sam.send({ t: 'lobby', op: 'chat', on: false });
  await until('sam to be refused', () => sam.errors.some(e => e.code === 'lobby'));
  assert.equal(sam.lobby!.chat, true);
  host.send({ t: 'lobby', op: 'chat', on: false });
  await until('chat off for all', () => sam.lobby?.chat === false && host.lobby?.chat === false);
  const before = sam.chats.length;
  host.send({ t: 'chat', q: 'gg' });
  await until('the host told chat is off', () => host.errors.some(e => /turned chat off/.test(e.message)));
  assert.equal(sam.chats.length, before);

  await sleep(50);
  assert.ok([...kv.map.values()].every(v => !v.includes('good luck')), 'what was said is not saved');
  assert.ok([...kv.map.values()].some(v => v.includes('"chatOff":true')), 'the host\'s switch is saved with the room');
  await server.close();
});

test('a tournament table: quick phrases reach the four seats, typing is refused', async () => {
  const { server, backend, url } = await boot({ tournamentPollMs: 0, tournamentStartMs: 2000 });
  const us: User[] = Array.from({ length: 4 }, (_, i) => ({ id: `c${i + 1}`, name: `Player ${i + 1}`, guest: false }));
  const list: Entrant[] = us.map((u, i) => ({ userId: u.id, entryId: `entry-${u.id}`, name: u.name, registeredAt: 1000 + i }));
  const s: TournamentSpec = { id: 'dddd4444-0000-4000-8000-00000000c4a7', name: 'Chat test', minPlayers: 4, maxPlayers: 16, format: { roundCapMs: 0, breakMs: 40, minFaan: 0, smallFieldHands: 2 } };
  backend.tournaments.set(s.id, { spec: s, startAt: 0, status: 'check_in', entrants: list, results: [] });
  const tour = await server.startTournament(s, list);
  const players = us.map(u => { const p = new Player(url, tour.code, u); p.auto = false; return p.connect(); });
  await until('everyone at the table', () => players.every(p => p.seat >= 0));
  const chats = (p: Player) => p.msgs.filter((m): m is Chat => m.t === 'chat');

  players[0].send({ t: 'chat', q: 'nice' });
  await until('the phrase at all four seats', () => players.every(p => chats(p).length === 1));
  assert.equal(chats(players[1])[0].q, 'nice');
  assert.equal(chats(players[1])[0].seat, players[0].seat);
  assert.equal(chats(players[0])[0].you, true);
  assert.equal(chats(players[1])[0].you, false);

  players[1].send({ t: 'chat', text: 'I need the red dragon' });
  await until('typing refused', () => players[1].errors.some(e => e.code === 'chat'));
  assert.match(players[1].errors.find(e => e.code === 'chat')!.message, /quick phrases/);
  assert.ok(players.every(p => chats(p).length === 1), 'the typed message reached nobody');
  assert.ok(players.every(p => p.closed === null), 'nobody was hung up on');
  await server.drain();
});
