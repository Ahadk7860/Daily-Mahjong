// A room run in the host's browser (no game server): the same lobby and table,
// reached through plain message pipes, saved in browser-style storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PROTOCOL_VERSION } from '@daily-mahjong/engine';
import type { LobbyOp, LobbyView, PromptInfo, ServerMsg, Standing } from '@daily-mahjong/engine';
import { PeerServer, StorageStore } from '../src/index.ts';
import type { KeyValue, PeerSocket } from '../src/index.ts';
import { FAST, choose, sleep, until } from './helpers.ts';

class MapStorage implements KeyValue {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
}

// One browser tab: a pipe to the host, and the simplest legal play.
class Tab {
  msgs: ServerMsg[] = [];
  errors: string[] = [];
  lobby: LobbyView | null = null;
  seq = -1;
  seat = -1;
  over: Standing[] | null = null;
  handsSeen = 0;
  closed: number | null = null;
  auto = true;
  private sock: PeerSocket;
  constructor(server: PeerServer, id: string, name?: string, auto = true) {
    this.auto = auto;
    const tab = this;
    this.sock = {
      id, onmessage: null, onclose: null,
      send(text) { queueMicrotask(() => tab.receive(JSON.parse(text))); },
      close(code) { if (tab.closed === null) { tab.closed = code; queueMicrotask(() => this.onclose?.()); } },
    };
    server.accept(this.sock);
    this.send({ t: 'hello', v: PROTOCOL_VERSION, token: '', room: server.code.toLowerCase(), seq: 0, ...(name ? { name } : {}) });
  }
  send(msg: Record<string, unknown>) { if (this.closed === null) queueMicrotask(() => this.sock.onmessage?.(JSON.stringify(msg))); }
  op(op: LobbyOp) { this.send({ t: 'lobby', ...op }); }
  drop() { this.sock.close(1006, 'gone'); }
  private play(p: PromptInfo | null) { if (this.auto && p) this.send({ t: 'act', a: choose(p) }); }
  private receive(msg: ServerMsg) {
    if (this.closed !== null) return;
    this.msgs.push(msg);
    if (msg.t === 'error') { this.errors.push(msg.message); return; }
    if (msg.t === 'lobby') { this.lobby = msg.room; return; }
    if (msg.t === 'snapshot') {
      this.seq = msg.seq; this.seat = msg.view.seat; this.over = msg.over;
      if (msg.view.phase === 'over' && !msg.over && this.auto) this.send({ t: 'next' });
      this.play(msg.prompt);
    } else if ('seq' in msg) {
      assert.equal(msg.seq, this.seq + 1, 'messages arrive in order with nothing missing');
      this.seq = msg.seq;
      if (msg.t === 'prompt') this.play({ options: msg.options, ms: msg.ms, bank: msg.bank });
      else if (msg.t === 'over') this.over = msg.standings;
      else if (msg.t === 'event' && msg.ev.e === 'end') { this.handsSeen++; if (this.auto) this.send({ t: 'next' }); }
    }
  }
}

const seated = async (t: Tab, what: string, fn: (l: LobbyView) => unknown) => { await until(what, () => t.lobby && fn(t.lobby)); return t.lobby!; };

test('a room runs in the host\'s browser: friends join, play a session, and nobody sees another hand', async () => {
  const kv = new MapStorage();
  const server = await PeerServer.open({ code: 'peer01', owner: 'host-id', store: new StorageStore(kv, 'mjhost:PEER01:'), rules: { hands: 4, minFaan: 0 }, tableConfig: FAST, maxMessagesPerSecond: 5000 });
  const host = new Tab(server, 'host-id', 'Mei');
  await seated(host, 'the host seated', l => l.you === 0 && l.host);
  const sam = new Tab(server, 'sam-id', 'Sam');
  await seated(sam, 'sam seated', l => l.you === 1 && !l.host);
  const anon = new Tab(server, 'third-id');
  await seated(anon, 'the third seated', l => l.you === 2);
  assert.match(host.lobby!.seats[2].name, /^Guest \d{3}$/);
  assert.equal(host.lobby!.rules.hands, 4);

  // Only the host runs the room, exactly as on the server.
  sam.op({ op: 'start' });
  await until('a refusal', () => sam.errors.length === 1);
  const wrong = new Tab(server, 'lost-id');
  wrong.send({ t: 'hello', v: PROTOCOL_VERSION, token: '', room: 'peer01', seq: 0 });
  await until('a second hello refused', () => wrong.closed === 4400);

  host.op({ op: 'start' });
  await until('the session to finish', () => host.over && sam.over && anon.over, 60000);
  assert.equal(host.handsSeen, 4);
  assert.equal(host.over!.reduce((a, s) => a + s.points, 0), 0);
  // Each tab's messages hold its own concealed tiles and nobody else's.
  for (const t of [host, sam, anon]) {
    for (const m of t.msgs) {
      if (m.t !== 'snapshot' || m.view.phase === 'over') continue;
      m.view.seats.forEach((s, i) => { if (i !== t.seat) assert.equal(s.tiles, undefined, 'another seat\'s hand is never sent'); });
    }
  }
  await seated(host, 'the room finished', l => l.state === 'finished' && l.standings);
  assert.ok([...kv.map.keys()].every(k => k.startsWith('mjhost:PEER01:')));
  await server.close();
});

test('the host refreshes mid-game: the table comes back from storage and everyone keeps their seat', async () => {
  const kv = new MapStorage();
  const open = () => PeerServer.open({ code: 'PEER02', owner: 'host-id', store: new StorageStore(kv, 'mjhost:PEER02:'), rules: { hands: 4, minFaan: 0 }, tableConfig: FAST, resumeDelayMs: 20, maxMessagesPerSecond: 5000 });
  let server = await open();
  let host = new Tab(server, 'host-id', 'Mei', false);
  let sam = new Tab(server, 'sam-id', 'Sam');
  await seated(sam, 'both seated', l => l.you === 1 && l.seats[0].kind === 'human');
  host.op({ op: 'start' });
  await until('the table to start', () => host.seq >= 0 && server.room?.table.game.phase === 'discard');
  host.auto = true;
  host.send({ t: 'resync' });
  await until('a hand or so to be played', () => server.room!.table.handsPlayed >= 1);
  const played = server.room!.table.handsPlayed;

  await server.close();                       // the host's page unloads
  await until('the tabs to be cut off', () => host.closed !== null && sam.closed !== null);
  server = await open();                      // ...and loads again
  assert.equal(server.lobby.state, 'playing');
  assert.ok(server.room, 'the table was rebuilt');
  assert.ok(server.room!.table.handsPlayed >= played);
  host = new Tab(server, 'host-id', 'Mei');
  sam = new Tab(server, 'sam-id', 'Sam');
  await until('both back at the table', () => host.seq >= 0 && sam.seq >= 0);
  assert.equal(host.seat, 0);
  assert.equal(sam.seat, 1);
  assert.ok(host.lobby!.host);
  await until('the session to finish', () => host.over && sam.over, 60000);
  assert.equal(host.over!.reduce((a, s) => a + s.points, 0), 0);

  // A late friend takes a bot's seat in the next game, started straight away.
  host.op({ op: 'again' });
  await seated(host, 'back in the lobby', l => l.state === 'lobby');
  host.op({ op: 'start' });
  await until('the second game to start', () => server.room?.table.game.phase === 'discard');
  const late = new Tab(server, 'late-id', 'Late Lee');
  await until('the late arrival at the table', () => late.seq >= 0);
  assert.equal(late.seat, 2);
  assert.equal(server.room!.table.seats[2].name, 'Late Lee');
  await sleep(20);
  await server.close();
});
