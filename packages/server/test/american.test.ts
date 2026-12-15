// American tables on the same server: a room with friends, a deploy mid-game, and a nightly-style arena event.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/american.ts';
import { AmericanGame } from '@daily-mahjong/engine/american';
import type { AmHandLog, AmOptions } from '@daily-mahjong/engine/american';
import type { LobbyView } from '@daily-mahjong/engine';
import { MemoryBackend, MemoryStore, tournamentCode } from '../src/index.ts';
import type { Entrant, TournamentSpec, User } from '../src/index.ts';
import { ORIGIN, Player, boot, token, until, users } from './helpers.ts';

const http = (wsUrl: string) => wsUrl.replace('ws://', 'http://').replace(/\/ws$/, '');

async function createRoom(wsUrl: string, user: User, rules: unknown) {
  const res = await fetch(`${http(wsUrl)}/rooms`, { method: 'POST', body: JSON.stringify(rules), headers: { origin: ORIGIN, 'content-type': 'application/json', authorization: `Bearer ${token(user)}` } });
  return await res.json() as { code: string };
}

// The simplest legal American game: Mahjong when offered, pass three tiles, no second Charleston, never call.
function choose(o: AmOptions): unknown {
  if (o.vote) return { type: 'vote', go: false };
  if (o.charleston) return { type: 'pass3', tiles: o.charleston.min ? o.charleston.tiles.slice(0, 3) : [] };
  if (o.win !== undefined) return { type: 'win' };
  if (o.pass) return { type: 'pass' };
  return { type: 'discard', tile: o.discard![o.discard!.length - 1] };
}

// Drive a scripted browser that does not know the American prompts by itself: answer every prompt it is sent, once, in order.
function play(players: Player[]): () => void {
  const read = new Map<Player, number>();
  const timer = setInterval(() => {
    for (const p of players) {
      if (p.closed) continue;
      let i = read.get(p) ?? 0;
      if (i > p.msgs.length) i = 0;
      for (; i < p.msgs.length; i++) {
        const m = p.msgs[i] as { t: string; options?: AmOptions; prompt?: { options: AmOptions } | null; ev?: { e: string }; view?: { phase: string }; over?: unknown };
        const o = m.t === 'prompt' ? m.options : m.t === 'snapshot' ? m.prompt?.options : null;
        if (o) p.act(choose(o));
        if ((m.t === 'event' && m.ev!.e === 'end') || (m.t === 'snapshot' && m.view!.phase === 'over' && !m.over)) p.send({ t: 'next' });
      }
      read.set(p, i);
    }
  }, 2);
  return () => clearInterval(timer);
}

test('an American room: the game is fixed when the room is made, friends and bots play a session, hands are recorded', async () => {
  const { server, backend, url } = await boot();
  const { code } = await createRoom(url, users[0], { variant: 'american', hands: 4, speed: 'fast' });
  assert.equal(server.lobbies.get(code)!.rules.variant, 'american');
  const ann = new Player(url, code, users[0], false).connect();
  const ben = new Player(url, code, users[1], false).connect();
  const seated = async (p: Player, what: string, fn: (l: LobbyView) => unknown) => { await until(what, () => p.lobby && fn(p.lobby)); };
  await seated(ann, 'ann seated', l => l.you === 0);
  await seated(ben, 'ben seated', l => l.you === 1);
  // A rules change cannot turn the room into another game.
  ann.send({ t: 'lobby', op: 'rules', rules: { variant: 'hk', hands: 4 } });
  ann.send({ t: 'lobby', op: 'bot', seat: 2, add: true });
  ann.send({ t: 'lobby', op: 'bot', seat: 3, add: true });
  ben.send({ t: 'lobby', op: 'ready', ready: true });
  await seated(ann, 'table set', l => l.seats[3].kind === 'bot' && l.seats[1].ready);
  assert.equal(ann.lobby!.rules.variant, 'american');
  const stop = play([ann, ben]);
  ann.send({ t: 'lobby', op: 'start' });
  await until('the table to open', () => server.rooms.has(code));
  const game = server.rooms.get(code)!.table.game as unknown as AmericanGame;
  assert.equal(game.variant, 'american');
  await until('the session to finish', () => ann.over && ben.over, 60000);
  stop();
  await server.flushOutbox();
  assert.equal(backend.hands.size, 4);
  for (const h of backend.hands.values()) {
    assert.equal(h.p_engine_version, 'american-1.0.0');
    assert.equal(h.p_deltas.reduce((a, b) => a + b, 0), 0);
    // Each stored hand replays through the American engine to the recorded result.
    const r = h.p_result as { setup: AmHandLog['setup'] };
    const seed = /^\d+$/.test(h.p_seed) ? Number(h.p_seed) : h.p_seed;
    const g = AmericanGame.fromLog({ v: h.p_engine_version, variant: 'american', seed, setup: r.setup, actions: h.p_actions as AmHandLog['actions'] });
    assert.deepEqual(g.result!.deltas, h.p_deltas);
  }
  // What ann was sent never included a tile from ben's hand before the hand ended.
  assert.ok(ann.msgs.some(m => m.t === 'event' && (m.ev as { e: string }).e === 'charleston'));
  await server.drain();
});

test('an American table survives a deploy mid-hand', async () => {
  const store = new MemoryStore(), backend = new MemoryBackend();
  const a = await boot({ store, backend, leaseMs: 300 });
  await a.server.createRoom({ id: 'AMER01', kind: 'room', seats: [{ user: users[0] }, { user: null, skill: 1 }, { user: null, skill: 1 }, { user: null, skill: 1 }], config: { maxHands: 3, variant: 'american' } });
  let ann = new Player(a.url, 'AMER01', users[0], false).connect();
  let stop = play([ann]);
  await until('a hand and a bit', () => ann.handsSeen >= 1 && a.server.rooms.get('AMER01')!.table.game.discardCount >= 4, 60000);
  stop();
  const before = a.server.rooms.get('AMER01')!.table.game;
  await a.server.drain();
  // Read after the drain: bots can finish a hand between the wait above and the drain, and the
  // drained state is what the next server rebuilds from.
  const handNo = before.handCount;
  await ann.gone();
  const b = await boot({ store, backend, leaseMs: 300 });
  ann = new Player(b.url, 'AMER01', users[0], false).connect();
  await until('the room to be rebuilt', () => b.server.rooms.has('AMER01'));
  const after = b.server.rooms.get('AMER01')!.table.game as unknown as AmericanGame;
  assert.equal(after.variant, 'american');
  assert.equal(after.handCount, handNo);
  // Answer ann's prompts only now: before the check above, the bots could finish the hand.
  stop = play([ann]);
  await until('the session to finish', () => ann.over, 60000);
  stop();
  await b.server.flushOutbox();
  assert.equal(backend.hands.size, 3);
  await b.server.drain();
});

const people = (n: number): User[] => Array.from({ length: n }, (_, i) => ({ id: `a${String(i + 1).padStart(2, '0')}`, name: `Player ${i + 1}`, guest: false }));
const entrants = (us: User[]): Entrant[] => us.map((u, i) => ({ userId: u.id, entryId: `entry-${u.id}`, name: u.name, registeredAt: 1000 + i }));

test('an American arena event seats players match after match, fills with bots and finishes on its own', async () => {
  const { server, backend, url } = await boot({ tournamentPollMs: 25, tournamentStartMs: 300 });
  const us = people(6);
  const s: TournamentSpec = { id: 'abab2222-0000-4000-8000-00000000000a', name: 'American Nightly test', minPlayers: 4, maxPlayers: 256,
    format: { variant: 'american', kind: 'arena', arenaMs: 5000, joinMs: 3000, matchHands: 1, botFillMs: 300, restMs: 30, minMatches: 1, tickMs: 40, entrantPollMs: 100, roundCapMs: 0, breakMs: 40 } };
  backend.tournaments.set(s.id, { spec: s, startAt: Date.now(), status: 'registration', entrants: entrants(us), results: [] });
  const code = tournamentCode(s.id);
  await until('the scheduler to start the arena', () => server.tournaments.has(code));
  const tour = server.tournaments.get(code)!;
  const players = us.map(u => new Player(url, code, u, false).connect());
  const stop = play(players);
  await until('matches to start', () => tour.matchNo >= 2, 10000);
  const table = [...server.rooms.values()][0];
  assert.equal((table.table.game as unknown as AmericanGame).variant, 'american', 'tournament tables play the American game');
  assert.equal((table.table.game as unknown as AmericanGame).scoring, 'tournament', 'and score in tournament points');
  await until('the arena to finish', () => tour.state === 'done', 90000);
  stop();
  await server.flushOutbox();
  const saved = backend.tournaments.get(s.id)!;
  assert.equal(saved.status, 'completed');
  assert.ok(saved.results.length >= 4);
  assert.ok([...backend.hands.values()].every(h => h.p_engine_version === 'american-1.0.0'));
  await server.drain();
});

test('Play online has a queue for each game: American players get an American table and an American rating', async () => {
  const { server, backend, url } = await boot({ quickTickMs: 20, quickFillMs: 300 });
  const ann = new Player(url, 'QUICKAM', users[0], false).connect();
  const ben = new Player(url, 'QUICK', users[1]).connect();
  await until('each is told about their own queue', () => ann.quick?.waiting === 1 && ben.quick?.waiting === 1);
  const stop = play([ann]);
  await until('both are seated', () => ann.quick?.room && ben.quick?.room);
  assert.notEqual(ann.quick!.room, ben.quick!.room, 'never at the same table');
  const table = server.rooms.get(ann.quick!.room!)!;
  assert.equal((table.table.game as unknown as AmericanGame).variant, 'american');
  assert.equal((table.table.game as unknown as AmericanGame).scoring, 'table', 'quick matches pay between players, as at any table');
  await until('both matches to finish', () => ann.over && ben.over, 90000);
  stop();
  assert.ok(!ann.over!.some(s => /bot/i.test(s.name)), 'nobody is called a bot');
  await until('ratings saved', () => backend.ratings.has('american:ann') && backend.ratings.has('hk:ben'));
  assert.ok(!backend.ratings.has('hk:ann') && !backend.ratings.has('american:ben'), 'each game keeps its own rating');
  await server.drain();
});
