// Shared by the server tests: a spare-port server and a scripted browser.
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { Game, PROTOCOL_VERSION, parseSeed } from '@daily-mahjong/engine';
import type { Action, ClientMsg, HandLog, LobbyView, PromptInfo, ServerMsg, Standing, TableConfig, Tile, TournamentView } from '@daily-mahjong/engine';
import { GameServer, MemoryBackend, MemoryStore } from '../src/index.ts';
import type { ServerOptions, Store, TableRoom, User } from '../src/index.ts';

export const ORIGIN = 'https://mahjong.test';
export const FAST: Partial<TableConfig> = { minClaimMs: 0, botMs: [0, 0], nextMs: 0, firstTurnGraceMs: 0, awayMs: 5 };
export const users: User[] = ['ann', 'ben', 'cat', 'dan'].map(id => ({ id, name: id[0].toUpperCase() + id.slice(1), guest: false }));
export const token = (u: User) => `dev:${u.id}:${u.name}`;
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function until(what: string, fn: () => unknown, ms = 20000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

export async function boot(opts: Partial<ServerOptions> = {}) {
  const backend = (opts.backend as MemoryBackend) ?? new MemoryBackend();
  const store = opts.store ?? new MemoryStore();
  const server = new GameServer({ backend, store, origins: [ORIGIN], tableConfig: FAST, quiet: true, resumeDelayMs: 20, maxMessagesPerSecond: 5000, houseHistoryNights: 0, ...opts });
  const port = await server.listen(0, '127.0.0.1');
  return { server, backend, store, url: `ws://127.0.0.1:${port}/ws`, port };
}

// A browser's worth of behaviour: says hello, checks nothing goes missing, and (unless told to sit still)
// plays the simplest legal game: win when offered, otherwise pass and throw the last tile.
export class Player {
  ws!: WebSocket;
  msgs: ServerMsg[] = [];
  errors: Extract<ServerMsg, { t: 'error' }>[] = [];
  seq = -1;
  seat = -1;
  hand: Tile[] = [];
  prompt: PromptInfo | null = null;
  over: Standing[] | null = null;
  handsSeen = 0;
  closed: { code: number; reason: string } | null = null;
  auto = true;
  lobby: LobbyView | null = null;
  tour: TournamentView | null = null;
  between = false;           // the last hand is over and the next has not begun
  opened = false;
  pass: string | null = null;        // set to '' to arrive with no session and be given a guest pass; the pass is then kept here
  guestName: string | null = null;
  quick: Extract<ServerMsg, { t: 'quick' }> | null = null;   // quick match: the queue, then the table
  private user: User;
  private url: string;
  private room: string;

  constructor(url: string, room: string, user: User, auto = true) {
    this.url = url; this.room = room; this.user = user; this.auto = auto;
  }

  connect(hello: Partial<Extract<ClientMsg, { t: 'hello' }>> | null = {}, origin = ORIGIN): this {
    this.closed = null;
    this.opened = false;
    this.seq = -1;
    const ws = this.ws = new WebSocket(this.url, { origin });
    ws.on('open', () => {
      this.opened = true;
      if (hello) this.send({ t: 'hello', v: PROTOCOL_VERSION, token: this.pass ?? token(this.user), room: this.room, seq: 0, ...hello });
    });
    ws.on('message', data => { if (ws === this.ws) this.receive(JSON.parse(String(data))); });
    ws.on('close', (code, reason) => { if (ws === this.ws) this.closed = { code, reason: String(reason) }; });
    ws.on('error', () => { if (ws === this.ws) this.closed ??= { code: 0, reason: 'error' }; });
    return this;
  }

  send(msg: ClientMsg | Record<string, unknown>): void { this.ws.send(JSON.stringify(msg)); }
  act(a: Action | unknown): void { this.send({ t: 'act', a }); }

  private receive(msg: ServerMsg): void {
    this.msgs.push(msg);
    if (msg.t === 'error') { this.errors.push(msg); return; }
    if (msg.t === 'pong' || msg.t === 'reload') return;
    if (msg.t === 'guest') { this.pass = msg.token; this.guestName = msg.name; return; }
    if (msg.t === 'snapshot') {
      this.seq = msg.seq;
      this.seat = msg.view.seat;
      this.hand = msg.view.seats[this.seat].tiles ?? [];
      this.prompt = msg.prompt;
      this.over = msg.over;
      this.between = msg.view.phase === 'over' && !msg.over;
      if (this.between && this.auto) this.send({ t: 'next' });
    } else if (msg.t === 'lobby') {
      this.lobby = msg.room;
      return;
    } else if (msg.t === 'tournament') {
      this.tour = msg.tour;
      return;
    } else if (msg.t === 'chat') {
      return;
    } else if (msg.t === 'quick') {
      this.quick = msg;
      return;
    } else {
      assert.equal(msg.seq, this.seq + 1, 'messages arrive in order with nothing missing');
      this.seq = msg.seq;
      if (msg.t === 'prompt') this.prompt = { options: msg.options, ms: msg.ms, bank: msg.bank };
      else if (msg.t === 'over') this.over = msg.standings;
      else if (msg.t === 'event') {
        this.prompt = null;
        if (msg.ev.e === 'start') this.between = false;
        if (msg.ev.e === 'end') { this.handsSeen++; this.between = true; if (this.auto) this.send({ t: 'next' }); }
      }
    }
    if (this.auto && this.prompt) { const p = this.prompt; this.prompt = null; this.act(choose(p)); }
  }

  // Start (or go back to) playing by itself, picking up whatever is waiting.
  go(): void {
    this.auto = true;
    if (this.between && !this.over) this.send({ t: 'next' });
    if (this.prompt) { const p = this.prompt; this.prompt = null; this.act(choose(p)); }
  }

  async synced(): Promise<this> { await until(`${this.user.id} to join`, () => this.seq >= 0 || this.closed); return this; }
  async gone(): Promise<{ code: number; reason: string }> { await until(`${this.user.id} to be closed`, () => this.closed); return this.closed!; }
  drop(): void { this.ws.terminate(); }
}

export function choose(p: PromptInfo): Action {
  const o = p.options;
  if (o.win !== undefined) return { type: 'win' };
  if (o.pass) return { type: 'pass' };
  return { type: 'discard', tile: o.discard![o.discard!.length - 1] };
}

// Every tile face in a message, with its public id.
export function facesIn(msg: ServerMsg): Tile[] {
  const out: Tile[] = [];
  if (msg.t === 'snapshot') {
    for (const s of msg.view.seats) { out.push(...(s.tiles ?? []), ...s.flowers, ...s.discards); for (const m of s.melds) out.push(...m.tiles); }
    if (msg.view.claim) out.push(msg.view.claim.tile);
  } else if (msg.t === 'event') {
    const ev = msg.ev as Record<string, unknown>;
    if (Array.isArray(ev.tile)) out.push(ev.tile as Tile);
    if (Array.isArray(ev.tiles)) out.push(...ev.tiles as Tile[]);
    if (Array.isArray(ev.hands)) out.push(...(ev.hands as Tile[][]).flat());
  }
  return out;
}

// Check, at the moment of sending, that nothing bound for a seat shows a tile still concealed in another hand or the wall.
export function watchForLeaks(room: TableRoom): { checked: number } {
  const stats = { checked: 0 };
  const attach = room.attach.bind(room);
  room.attach = (seat, conn, name) => {
    const send = conn.send;
    conn.send = msg => {
      const g = room.table.game;
      if (g.phase !== 'over' && g.phase !== 'idle') {
        const hidden = new Set<number>();
        for (let q = 0; q < 4; q++) if (q !== seat) for (const uid of g.hands[q]) hidden.add(g.pid[uid]);
        for (const [id] of facesIn(msg)) { stats.checked++; assert.ok(!hidden.has(id), `seat ${seat} was sent a tile concealed in another hand`); }
      }
      send(msg);
    };
    attach(seat, conn, name);
  };
  return stats;
}

export function replays(backend: MemoryBackend): void {
  for (const h of backend.hands.values()) {
    const r = h.p_result as { setup: HandLog['setup'] };
    const g = Game.fromLog({ v: h.p_engine_version, seed: parseSeed(h.p_seed), setup: r.setup, actions: h.p_actions as HandLog['actions'] });
    assert.equal(g.phase, 'over');
    assert.deepEqual(g.result!.deltas, h.p_deltas, `hand ${h.p_hand_no} replays to the recorded result`);
    assert.equal(h.p_deltas.reduce((a, b) => a + b, 0), 0);
  }
}

export function totals(backend: MemoryBackend): number[] {
  const sum = [0, 0, 0, 0];
  for (const h of backend.hands.values()) h.p_deltas.forEach((d, i) => { sum[i] += d; });
  return sum;
}

export const seatsFor = (n: number) => [0, 1, 2, 3].map(i => i < n ? { user: users[i] } : { user: null, skill: 1 });


// Stop a server part-way through a hand (a deploy, or a crash), start another on the same store, and play on.
export async function restartMidGame(how: 'drain' | 'kill', store: Store = new MemoryStore()): Promise<void> {
  const backend = new MemoryBackend();
  const a = await boot({ store, backend, leaseMs: 300 });
  await a.server.createRoom({ id: 'MOVE01', kind: 'room', seats: seatsFor(3), config: { maxHands: 6 } });
  let players = users.slice(0, 3).map(u => new Player(a.url, 'MOVE01', u).connect());
  // Stop part-way through the third hand.
  await until('two hands and a bit', () => players[0].handsSeen >= 2 && a.server.rooms.get('MOVE01')!.table.game.discardCount >= 6, 60000);
  const mid = a.server.rooms.get('MOVE01')!.table.game;
  if (how === 'drain') await a.server.drain(); else await a.server.kill();
  // Stopped: this is exactly where the old process left the table.
  const handNo = mid.handCount;
  const state = JSON.stringify(mid.snapshot());
  for (const p of players) assert.ok((await p.gone()).code);

  // The new process waits a while for players before restarting the clocks, unless everyone is back sooner.
  const b = await boot({ store, backend, leaseMs: 300, resumeDelayMs: 5000 });
  const join = (u: User) => new Player(b.url, 'MOVE01', u, false).connect();
  if (how === 'kill') {
    // The dead process still holds the table for a moment; clients are told to try again.
    // (On a slow machine the hold may already have run out, and the first try gets straight in.)
    const first = await join(users[0]).synced();
    if (first.closed) { assert.equal(first.closed.code, 1013); await sleep(350); } else first.drop();
  }
  players = [await join(users[0]).synced(), await join(users[1]).synced()];
  for (const p of players) assert.equal(p.closed, null);
  const rebuilt = b.server.rooms.get('MOVE01')!.table.game;
  assert.equal(rebuilt.handCount, handNo);
  assert.equal(JSON.stringify(rebuilt.snapshot()), state, 'the table is rebuilt exactly as it stood');
  players.push(await join(users[2]).synced());

  for (const p of players) p.go();
  await until('the game to finish', () => players.every(p => p.over), 60000);
  await b.server.flushOutbox();
  assert.equal(backend.hands.size, 6);
  replays(backend);
  const final = [0, 1, 2, 3].map(seat => players[0].over!.find(s => s.seat === seat)!.points);
  assert.deepEqual(final, totals(backend));
  await b.server.drain();
}

