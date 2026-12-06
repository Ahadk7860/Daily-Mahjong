// Latency bench: how long a move takes to come back, what each message weighs,
// and what a table costs the server. A real server in its own process (the same
// one the load test uses), robot players on real sockets.
//
//   node packages/server/scripts/bench.ts
//   TABLES=200 SECONDS=30 node packages/server/scripts/bench.ts
//   MODE=stress TABLES=50 node packages/server/scripts/bench.ts
//
//   TABLES     tables of four robot players (default 50)
//   SECONDS    how long to measure once every table is seated (default 30)
//   MODE       "real" (default): the live clocks, players think 400-2500 ms.
//              "stress": no claim window, no thinking, so the server is the only limit
//   THINK      "min,max" thinking time in ms for MODE=real (default 400,2500)
//   STORE      "redis" or "memory" (default: redis when REDIS_URL is set)
//   REDIS_URL  the Redis to use for STORE=redis
//   DEFLATE=1  ask for permessage-deflate (the server must offer it: WS_DEFLATE=1)
//   REPORT     write the result as JSON to this file
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION } from '@daily-mahjong/engine';
import type { Action, PromptInfo, ServerMsg } from '@daily-mahjong/engine';

const env = process.env;
const TABLES = Number(env.TABLES ?? 50);
const SECONDS = Number(env.SECONDS ?? 30);
const MODE = env.MODE === 'stress' ? 'stress' : 'real';
const [THINK_MIN, THINK_MAX] = MODE === 'stress' ? [0, 0] : (env.THINK ?? '400,2500').split(',').map(Number);
const STORE = env.STORE ?? (env.REDIS_URL ? 'redis' : 'memory');
const DEFLATE = env.DEFLATE === '1';
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const pct = (xs: number[], p: number) => { if (!xs.length) return 0; const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p / 100))]; };
const round = (n: number, d = 2) => Number(n.toFixed(d));
const dist = (xs: number[]) => ({ n: xs.length, p50: round(pct(xs, 50)), p95: round(pct(xs, 95)), p99: round(pct(xs, 99)), max: round(xs.reduce((a, b) => Math.max(a, b), 0)) });

async function freePort(): Promise<number> {
  return new Promise(resolve => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); }); });
}

if (STORE === 'redis' && !env.REDIS_URL) { console.error('STORE=redis needs REDIS_URL'); process.exit(2); }
const port = Number(env.PORT) || await freePort();
const tableConfig = MODE === 'stress' ? { minClaimMs: 0, botMs: [0, 0], nextMs: 0, firstTurnGraceMs: 0 } : {};
const pending = new Map<string, () => void>();
let lastStats: Record<string, number> | null = null;
let statsWaiter: ((s: Record<string, number>) => void) | null = null;
const serverErrors: string[] = [];
const child: ChildProcess = await new Promise(resolve => {
  const c = fork(new URL('./load-server.ts', import.meta.url), [], {
    execArgv: env.SERVER_NODE_ARGS ? env.SERVER_NODE_ARGS.split(' ') : [],
    env: { ...env, PORT: String(port), REDIS_URL: STORE === 'redis' ? env.REDIS_URL : '', REDIS_PREFIX: `bench${Date.now()}:`, TABLE_CONFIG: JSON.stringify(tableConfig), MAX_MPS: '100000' },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  c.on('message', (m: { ev: string; id?: string; error?: string } & Record<string, number>) => {
    if (m.ev === 'ready') resolve(c);
    else if (m.ev === 'created') pending.get(m.id!)?.();
    else if (m.ev === 'stats') { lastStats = m; statsWaiter?.(m); statsWaiter = null; }
    else if (m.ev === 'error') serverErrors.push(m.error!);
  });
});
const serverStats = (): Promise<Record<string, number>> => new Promise(resolve => { statsWaiter = resolve; child.send({ cmd: 'stats' }); });
const url = `ws://127.0.0.1:${port}/ws`;

const m = {
  measuring: false,
  roundTrip: [] as number[], join: [] as number[], rejoin: [] as number[],
  decisions: 0, hands: 0, refused: 0, lost: 0,
  bytesIn: 0, msgsIn: 0, bytesOut: 0, msgsOut: 0,
  byType: new Map<string, { n: number; bytes: number; max: number }>(),
};

function choose(p: PromptInfo): Action {
  const o = p.options;
  if (o.win !== undefined) return { type: 'win' };
  if (o.pass) {
    if (o.kong && Math.random() < 0.6) return { type: 'kong' };
    if (o.pung && Math.random() < 0.5) return { type: 'pung' };
    if (o.chows?.length && Math.random() < 0.3) return { type: 'chow', kinds: o.chows[0] };
    return { type: 'pass' };
  }
  if (o.kongs?.length && Math.random() < 0.5) return { type: 'kong', kind: o.kongs[0].kind };
  const tiles = o.discard!;
  return { type: 'discard', tile: tiles[Math.floor(Math.random() * tiles.length)] };
}

class Bot {
  ws: WebSocket | null = null;
  seq = -1;
  sentAt = 0;
  startAt = 0;
  joined = false;
  stopped = false;
  timer: ReturnType<typeof setTimeout> | null = null;
  room: string; id: string; first: boolean;
  onJoin: (() => void) | null = null;
  constructor(room: string, id: string, first: boolean) { this.room = room; this.id = id; this.first = first; }

  connect(): Promise<void> {
    return new Promise(resolve => {
      this.onJoin = resolve;
      this.startAt = performance.now();
      const ws = this.ws = new WebSocket(url, { perMessageDeflate: DEFLATE });
      ws.on('open', () => this.send({ t: 'hello', v: PROTOCOL_VERSION, token: `dev:${this.id}:${this.id}`, room: this.room, seq: 0 }));
      ws.on('message', (data: Buffer) => { if (ws === this.ws) this.receive(data); });
      ws.on('error', () => undefined);
      ws.on('close', () => { if (ws === this.ws && !this.stopped) { this.sentAt = 0; if (this.timer) clearTimeout(this.timer); setTimeout(() => void this.connect(), 200); } });
    });
  }

  send(msg: unknown): void {
    const s = JSON.stringify(msg);
    if (m.measuring) { m.bytesOut += s.length; m.msgsOut++; }
    this.ws!.send(s);
  }

  // Drop the connection without a goodbye and time the way back to a full table.
  drop(): void { const ws = this.ws; this.ws = null; ws?.terminate(); if (this.timer) clearTimeout(this.timer); this.sentAt = 0; void this.connect(); }

  private receive(data: Buffer): void {
    const now = performance.now();
    const msg = JSON.parse(String(data)) as ServerMsg;
    if (m.measuring) {
      const key = msg.t === 'event' ? `event:${msg.ev.e}` : msg.t;
      const t = m.byType.get(key) ?? { n: 0, bytes: 0, max: 0 };
      t.n++; t.bytes += data.length; t.max = Math.max(t.max, data.length);
      m.byType.set(key, t);
      m.bytesIn += data.length; m.msgsIn++;
    }
    if (msg.t === 'pong' || msg.t === 'reload' || msg.t === 'lobby' || msg.t === 'tournament') return;
    if (msg.t === 'error') { if (!/not running|Not your move/.test(msg.message)) m.refused++; this.sentAt = 0; return; }
    if (this.sentAt) { if (m.measuring) m.roundTrip.push(now - this.sentAt); this.sentAt = 0; }
    let prompt: PromptInfo | null = null;
    if (msg.t === 'snapshot') {
      this.seq = msg.seq;
      if (m.measuring || !this.joined) (this.joined ? m.rejoin : m.join).push(now - this.startAt);
      this.joined = true;
      this.onJoin?.(); this.onJoin = null;
      prompt = msg.prompt;
      if (!msg.over && msg.view.phase === 'over') this.send({ t: 'next' });
    } else {
      if (msg.seq !== this.seq + 1) m.lost++;
      this.seq = msg.seq;
      if (msg.t === 'prompt') prompt = { options: msg.options, ms: msg.ms, bank: msg.bank };
      else if (msg.t === 'event') {
        if (this.timer) { clearTimeout(this.timer); this.timer = null; }
        if (msg.ev.e === 'end') { if (this.first && m.measuring) m.hands++; this.send({ t: 'next' }); }
      }
    }
    if (prompt) {
      const p = prompt, ws = this.ws!;
      const own = p.options.discard !== undefined;
      const go = () => {
        this.timer = null;
        if (ws !== this.ws || ws.readyState !== 1) return;
        if (m.measuring) m.decisions++;
        if (own) this.sentAt = performance.now();     // claim answers are held until the window closes, so only own-turn moves are timed
        this.send({ t: 'act', a: choose(p) });
      };
      if (this.timer) clearTimeout(this.timer);
      if (THINK_MAX <= 0) go();
      else this.timer = setTimeout(go, own ? rand(THINK_MIN, THINK_MAX) : rand(Math.min(150, THINK_MIN), Math.min(900, THINK_MAX)));
    }
  }

  stop(): void { this.stopped = true; if (this.timer) clearTimeout(this.timer); this.ws?.close(); }
}

// ---- Seat every table ----
const bots: Bot[] = [];
const t0 = performance.now();
for (let i = 0; i < TABLES; i++) {
  const id = `B${String(i + 1).padStart(5, '0')}`;
  const users = [0, 1, 2, 3].map(k => ({ id: `${id}p${k}`, name: `${id}p${k}` }));
  await new Promise<void>(resolve => { pending.set(id, resolve); child.send({ cmd: 'create', id, users, maxHands: 0 }); });
  pending.delete(id);
  const four = users.map((u, k) => new Bot(id, u.id, k === 0));
  bots.push(...four);
  // Everyone at a table arrives at once; tables arrive in a steady stream.
  void Promise.all(four.map(b => b.connect()));
  if (i % 25 === 24) await sleep(50);
}
while (m.join.length < bots.length && performance.now() - t0 < 60000) await sleep(50);
const seatedMs = performance.now() - t0;
await sleep(MODE === 'stress' ? 2000 : 6000);                // let the deals and first turns pass

// ---- Measure ----
const before = await serverStats();
m.measuring = true;
const startedAt = performance.now();
// A few players lose their connection during the run, to time the way back.
const drops = Math.min(40, Math.max(4, Math.round(bots.length * 0.02)));
for (let i = 0; i < drops; i++) setTimeout(() => bots[Math.floor(Math.random() * bots.length)].drop(), (i + 1) * SECONDS * 1000 / (drops + 2));
await sleep(SECONDS * 1000);
m.measuring = false;
const seconds = (performance.now() - startedAt) / 1000;
const after = await serverStats();

// ---- HTTP: making a room ----
const roomMs: number[] = [];
for (let i = 0; i < 30; i++) {
  const s = performance.now();
  const res = await fetch(`http://127.0.0.1:${port}/rooms`, { method: 'POST', headers: { authorization: `Bearer dev:host${i}:Host${i}`, 'content-type': 'application/json' }, body: '{}' });
  await res.text();
  if (res.status === 201) roomMs.push(performance.now() - s);
}

const cpuMs = (after.cpuUserMs + after.cpuSystemMs) - (before.cpuUserMs + before.cpuSystemMs);
const types = Object.fromEntries([...m.byType].sort((a, b) => b[1].bytes - a[1].bytes).map(([k, v]) => [k, { n: v.n, avgBytes: Math.round(v.bytes / v.n), maxBytes: v.max, shareOfBytes: round(v.bytes / m.bytesIn * 100, 1) }]));
const report = {
  mode: MODE, store: STORE, tables: TABLES, players: bots.length, seconds: round(seconds, 1), deflate: DEFLATE,
  seatAllMs: Math.round(seatedMs),
  roundTripMs: dist(m.roundTrip), joinMs: dist(m.join), rejoinMs: dist(m.rejoin), createRoomMs: dist(roomMs),
  decisions: m.decisions, decisionsPerSecond: round(m.decisions / seconds, 1), hands: m.hands,
  messagesPerHand: m.hands ? Math.round(m.msgsIn / m.hands) : 0, bytesPerHandAllSeats: m.hands ? Math.round(m.bytesIn / m.hands) : 0,
  serverToClient: { messages: m.msgsIn, bytes: m.bytesIn, avgBytes: m.msgsIn ? Math.round(m.bytesIn / m.msgsIn) : 0, bytesPerDecision: m.decisions ? Math.round(m.bytesIn / m.decisions) : 0 },
  clientToServer: { messages: m.msgsOut, avgBytes: m.msgsOut ? Math.round(m.bytesOut / m.msgsOut) : 0 },
  server: {
    cpuMs: Math.round(cpuMs), cpuPercentOfOneCore: round(cpuMs / (seconds * 10), 1), cpuMsPerTablePerSecond: round(cpuMs / TABLES / seconds, 3),
    cpuMsPerDecision: m.decisions ? round(cpuMs / m.decisions, 3) : 0,
    rssMb: after.rssMb, heapMb: after.heapMb, rssKbPerTable: Math.round(after.rssMb * 1024 / TABLES), heapKbPerTable: Math.round(after.heapMb * 1024 / TABLES),
    loopLagMs: { p50: round(after.lagP50), p99: round(after.lagP99), max: round(after.lagMax) },
    storeOps: after.storeOps !== undefined ? after.storeOps - before.storeOps : undefined,
    storeOpsPerDecision: after.storeOps !== undefined && m.decisions ? round((after.storeOps - before.storeOps) / m.decisions, 2) : undefined,
  },
  faults: { refused: m.refused, lostOrOutOfOrder: m.lost, serverErrors: serverErrors.length },
  messageTypes: types,
};
console.log(JSON.stringify(report, null, 2));
if (env.REPORT) writeFileSync(env.REPORT, JSON.stringify(report, null, 2));
for (const b of bots) b.stop();
child.kill('SIGTERM');
await Promise.race([new Promise(r => child.once('exit', r)), sleep(8000)]);
if (child.exitCode === null) child.kill('SIGKILL');
process.exit(0);
