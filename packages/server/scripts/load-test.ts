// Load test: many tables of simulated players against a real server process,
// with the trouble a live night brings: players who think, players whose
// connection drops, and the server restarting (or crashing) mid-hand.
//
//   node packages/server/scripts/load-test.ts
//   TABLES=50 MINUTES=60 FLAKY=0.15 RESTARTS=2 node packages/server/scripts/load-test.ts
//
//   TABLES      tables of four (default 50, so 200 players)
//   MINUTES     how long to play (default 5)
//   THINK       "min,max" thinking time per decision in ms (default 400,2500)
//   FLAKY       share of players whose connection drops now and then (default 0.1)
//   RESTARTS    graceful restarts spread through the run (default 1). Needs Redis.
//   CRASHES     hard kills (no warning, no save) spread through the run (default 0). Needs Redis.
//   REDIS_URL   Redis to use. Without it a local redis-server is started if there is one;
//               with neither, tables live in memory and restarts are skipped.
//   REPORT      write the result as JSON to this file
//
// It exits 1 if anything a player would notice went wrong: a table that stopped,
// a message lost or out of order, a move refused, points that do not sum to zero,
// or decisions answered too slowly.
import { fork, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { writeFileSync } from 'node:fs';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION } from '@daily-mahjong/engine';
import type { Action, PromptInfo, ServerMsg } from '@daily-mahjong/engine';

const env = process.env;
const TABLES = Number(env.TABLES ?? 50);
const MINUTES = Number(env.MINUTES ?? 5);
const [THINK_MIN, THINK_MAX] = (env.THINK ?? '400,2500').split(',').map(Number);
const FLAKY = Number(env.FLAKY ?? 0.1);
let RESTARTS = Number(env.RESTARTS ?? 1);
let CRASHES = Number(env.CRASHES ?? 0);
const QUIET_LIMIT_MS = 120000;         // a table with no finished decision for this long has stopped
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const say = (msg: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);

// ---- Redis and the server process ----

async function freePort(): Promise<number> {
  return new Promise(resolve => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); }); });
}

let redisProc: ChildProcess | null = null;
let redisUrl = env.REDIS_URL ?? '';
if (!redisUrl) {
  const port = await freePort();
  const started = await new Promise<boolean>(resolve => {
    try {
      redisProc = spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no', '--bind', '127.0.0.1'], { stdio: ['ignore', 'pipe', 'ignore'] });
      redisProc.on('error', () => resolve(false));
      redisProc.stdout!.on('data', d => { if (String(d).includes('Ready to accept')) resolve(true); });
      setTimeout(() => resolve(false), 5000);
    } catch { resolve(false); }
  });
  if (started) redisUrl = `redis://127.0.0.1:${port}`;
  else { redisProc = null; say('no Redis: tables live in memory, so restarts and crashes are skipped'); RESTARTS = 0; CRASHES = 0; }
}

const serverPort = await freePort();
const prefix = `load${Date.now()}:`;
let child!: ChildProcess;
let serverUp = false;
const serverStats: Record<string, number>[] = [];
const serverErrors: string[] = [];
const pending = new Map<string, () => void>();

function startServer(): Promise<void> {
  return new Promise(resolve => {
    child = fork(new URL('./load-server.ts', import.meta.url), [], { env: { ...env, PORT: String(serverPort), REDIS_URL: redisUrl, REDIS_PREFIX: prefix }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    child.on('message', (m: { ev: string; id?: string; error?: string } & Record<string, number>) => {
      if (m.ev === 'ready') { serverUp = true; resolve(); }
      else if (m.ev === 'created') pending.get(m.id!)?.();
      else if (m.ev === 'stats') serverStats.push(m);
      else if (m.ev === 'error') serverErrors.push(m.error!);
    });
    child.on('exit', () => { serverUp = false; });
  });
}
const url = `ws://127.0.0.1:${serverPort}/ws`;

// ---- One simulated player ----

const stats = {
  decisions: 0, hands: 0, drops: 0, reconnects: 0, serverRestarts: 0, serverCrashes: 0,
  lostMessages: 0, refusedMoves: 0, lateMoves: 0, badSums: 0, unexpectedCloses: 0, timeouts: 0,
  latency: [] as number[], rejoin: [] as number[], refused: [] as string[],
};

function choose(p: PromptInfo): Action {
  const o = p.options;
  if (o.win !== undefined) return { type: 'win' };
  if (o.pass) {
    // A claim window: mostly pass, sometimes take the tile, as people do.
    if (o.kong && Math.random() < 0.6) return { type: 'kong' };
    if (o.pung && Math.random() < 0.5) return { type: 'pung' };
    if (o.chows?.length && Math.random() < 0.3) return { type: 'chow', kinds: o.chows[0] };
    return { type: 'pass' };
  }
  if (o.kongs?.length && Math.random() < 0.5) return { type: 'kong', kind: o.kongs[0].kind };
  const tiles = o.discard!;
  return { type: 'discard', tile: tiles[Math.floor(Math.random() * tiles.length)] };
}

class Sim {
  ws: WebSocket | null = null;
  seq = -1;
  stopped = false;
  sentAt = 0;
  downAt = 0;
  everJoined = false;
  thinking: ReturnType<typeof setTimeout> | null = null;
  table: Table;
  id: string;
  flaky: boolean;
  constructor(table: Table, id: string, flaky: boolean) { this.table = table; this.id = id; this.flaky = flaky; }

  connect(): void {
    if (this.stopped) return;
    this.downAt = Date.now();
    const ws = this.ws = new WebSocket(url);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, token: `dev:${this.id}:${this.id}`, room: this.table.id, seq: 0 })));
    ws.on('message', data => { if (ws === this.ws) this.receive(JSON.parse(String(data)) as ServerMsg); });
    ws.on('error', () => { /* the close that follows is handled below */ });
    ws.on('close', code => {
      if (ws !== this.ws || this.stopped) return;
      if (this.thinking) { clearTimeout(this.thinking); this.thinking = null; }
      this.sentAt = 0;
      // 1012/1013: the server is restarting or the table is moving. 1006: the server vanished. Anything else while it is up is a fault.
      if (serverUp && ![1005, 1006, 1012, 1013].includes(code) && !this.dropping) stats.unexpectedCloses++;
      this.dropping = false;
      setTimeout(() => this.connect(), rand(300, 1500));
    });
    if (this.flaky) setTimeout(() => { if (ws === this.ws && ws.readyState === 1 && !this.stopped) { this.dropping = true; stats.drops++; ws.terminate(); setTimeout(() => this.connect(), rand(1000, 8000)); this.ws = null; } }, rand(20000, 120000));
  }
  dropping = false;

  private receive(msg: ServerMsg): void {
    if (msg.t === 'pong' || msg.t === 'reload' || msg.t === 'lobby' || msg.t === 'tournament') return;
    if (msg.t === 'error') {
      // "moving": the table is between processes; the socket closes and we come back.
      // A move that arrives just after the clock moved for the player, or while the table is paused for a restart, is
      // turned away. That is the server being right; any other refusal is a fault.
      if (msg.code === 'moving') return;
      if (/not running|Not your move/.test(msg.message)) { stats.lateMoves++; this.sentAt = 0; return; }
      stats.refusedMoves++;
      if (stats.refused.length < 20) stats.refused.push(`${this.table.id} ${msg.code}: ${msg.message}`);
      return;
    }
    if (this.sentAt) { stats.latency.push(Date.now() - this.sentAt); this.sentAt = 0; }
    let prompt: PromptInfo | null = null;
    if (msg.t === 'snapshot') {
      this.seq = msg.seq;
      if (this.downAt) { stats.rejoin.push(Date.now() - this.downAt); this.downAt = 0; if (this.everJoined) stats.reconnects++; }
      this.everJoined = true;
      prompt = msg.prompt;
      if (msg.over) this.table.over = true;
      else if (msg.view.phase === 'over') this.ws!.send(JSON.stringify({ t: 'next' }));
    } else if (msg.t !== 'guest' && msg.t !== 'chat' && msg.t !== 'quick') {
      if (msg.seq !== this.seq + 1) stats.lostMessages++;
      this.seq = msg.seq;
      if (msg.t === 'prompt') prompt = { options: msg.options, ms: msg.ms, bank: msg.bank };
      else if (msg.t === 'over') this.table.over = true;
      else if (msg.t === 'event') {
        this.table.lastEvent = Date.now();
        if (this.thinking) { clearTimeout(this.thinking); this.thinking = null; }   // the moment has passed
        if (msg.ev.e === 'end') {
          this.table.ended(msg.ev.result.deltas, msg.ev.scores);
          this.ws!.send(JSON.stringify({ t: 'next' }));
        }
      }
    }
    if (prompt) {
      const p = prompt, ws = this.ws!;
      if (this.thinking) clearTimeout(this.thinking);
      // Now and then a player takes far too long and the clock moves for them.
      const slow = Math.random() < 0.004;
      if (slow) stats.timeouts++;
      const wait = p.options.pass && p.options.discard === undefined ? rand(150, Math.min(900, THINK_MAX)) : rand(THINK_MIN, THINK_MAX);
      this.thinking = setTimeout(() => {
        this.thinking = null;
        if (ws !== this.ws || ws.readyState !== 1) return;
        stats.decisions++;
        // Answers in a claim window are held until the window closes, so only a move on the player's own turn is timed.
        if (p.options.discard !== undefined) this.sentAt = Date.now();
        ws.send(JSON.stringify({ t: 'act', a: choose(p) }));
      }, slow ? 120000 : wait);
    }
  }

  stop(): void { this.stopped = true; if (this.thinking) clearTimeout(this.thinking); this.ws?.close(); }
}

class Table {
  players: Sim[] = [];
  hands = 0;
  over = false;
  lastEvent = Date.now();
  private counted = 0;
  id: string;
  constructor(id: string) { this.id = id; }
  // Four players each see the hand end; count it once, and check the sums on the way.
  ended(deltas: number[], scores: number[]): void {
    if (++this.counted % 4 !== 1) return;
    this.hands++; stats.hands++;
    if (deltas.reduce((a, b) => a + b, 0) !== 0 || scores.reduce((a, b) => a + b, 0) !== 0) stats.badSums++;
  }
}

// ---- The run ----

await startServer();
say(`server up on ${url} · ${redisUrl ? 'Redis' : 'memory'} · ${TABLES} tables (${TABLES * 4} players) for ${MINUTES} min · think ${THINK_MIN}-${THINK_MAX} ms · ${Math.round(FLAKY * 100)}% flaky · ${RESTARTS} restarts · ${CRASHES} crashes`);

const tables: Table[] = [];
let made = 0;
async function openTable(): Promise<Table> {
  const id = `L${String(++made).padStart(5, '0')}`;
  const t = new Table(id);
  const users = [0, 1, 2, 3].map(i => ({ id: `${id}p${i}`, name: `${id}p${i}` }));
  await new Promise<void>(resolve => { pending.set(id, resolve); child.send({ cmd: 'create', id, users, maxHands: 16 }); });
  pending.delete(id);
  t.players = users.map(u => new Sim(t, u.id, Math.random() < FLAKY));
  for (const p of t.players) p.connect();
  return t;
}
for (let i = 0; i < TABLES; i++) { tables.push(await openTable()); if (i % 10 === 9) await sleep(200); }
say('all tables seated');

const startedAt = Date.now(), endAt = startedAt + MINUTES * 60000;
const breaks = [...Array.from({ length: RESTARTS }, () => 'restart'), ...Array.from({ length: CRASHES }, () => 'crash')]
  .map((kind, i, all) => ({ kind, at: startedAt + (i + 1) * (MINUTES * 60000) / (all.length + 1) }));
const stopped = new Set<string>();
let finishedTables = 0;

while (Date.now() < endAt) {
  await sleep(5000);
  const now = Date.now();
  const due = breaks[0] && now >= breaks[0].at ? breaks.shift()! : null;
  if (due) {
    const before = stats.hands;
    if (due.kind === 'restart') { say('restarting the server gracefully, mid-hand'); stats.serverRestarts++; child.kill('SIGTERM'); }
    else { say('killing the server without warning, mid-hand'); stats.serverCrashes++; child.kill('SIGKILL'); }
    await new Promise(r => child.once('exit', r));
    await startServer();
    for (const t of tables) t.lastEvent = Date.now() + (due.kind === 'crash' ? 35000 : 0);   // after a crash a table waits out the dead process's 30 s lease
    say(`server back (${stats.hands - before} hands finished while it was away)`);
  }
  // A table that played its 16 hands is replaced, as a new round would.
  for (let i = 0; i < tables.length; i++) {
    const t = tables[i];
    if (t.over) { finishedTables++; for (const p of t.players) p.stop(); tables[i] = await openTable(); }
    else if (now - t.lastEvent > QUIET_LIMIT_MS && !stopped.has(t.id)) { stopped.add(t.id); say(`table ${t.id} has been silent for ${Math.round((now - t.lastEvent) / 1000)} s`); }
    else if (stopped.has(t.id) && now - t.lastEvent < 10000) stopped.delete(t.id);
  }
  if (serverUp) child.send({ cmd: 'stats' });
  if (Math.round((now - startedAt) / 5000) % 12 === 0) {
    const s = serverStats.at(-1);
    say(`${Math.round((now - startedAt) / 60000)} min · ${stats.hands} hands · ${stats.decisions} decisions · server ${s ? `${s.rssMb} MB, loop lag p99 ${s.lagP99.toFixed(1)} ms` : 'starting'}`);
  }
}

// ---- The result ----

const pct = (xs: number[], p: number) => { if (!xs.length) return 0; const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p / 100))]; };
const minutes = (Date.now() - startedAt) / 60000;
const report = {
  tables: TABLES, players: TABLES * 4, minutes: Number(minutes.toFixed(1)), store: redisUrl ? 'redis' : 'memory',
  hands: stats.hands, handsPerTablePerHour: Number((stats.hands / TABLES / minutes * 60).toFixed(1)), decisions: stats.decisions, tablesFinishedAndReplaced: finishedTables,
  decisionLatencyMs: { p50: pct(stats.latency, 50), p95: pct(stats.latency, 95), p99: pct(stats.latency, 99), max: Math.max(0, ...stats.latency) },
  joinOrRejoinMs: { count: stats.rejoin.length, p50: pct(stats.rejoin, 50), p95: pct(stats.rejoin, 95), max: Math.max(0, ...stats.rejoin) },
  connectionDrops: stats.drops, reconnects: stats.reconnects, serverRestarts: stats.serverRestarts, serverCrashes: stats.serverCrashes, slowPlayersTimedOut: stats.timeouts, movesTooLate: stats.lateMoves,
  server: { rssMbStart: serverStats[0]?.rssMb ?? 0, rssMbEnd: serverStats.at(-1)?.rssMb ?? 0, rssMbMax: Math.max(0, ...serverStats.map(s => s.rssMb)),
    loopLagP99Ms: Number(pct(serverStats.map(s => s.lagP99), 99).toFixed(1)), loopLagMaxMs: Number(Math.max(0, ...serverStats.map(s => s.lagMax)).toFixed(1)) },
  faults: { tablesStopped: stopped.size, lostOrOutOfOrderMessages: stats.lostMessages, refusedMoves: stats.refusedMoves, pointsNotSummingToZero: stats.badSums, unexpectedCloses: stats.unexpectedCloses, serverErrors: serverErrors.length },
  refusedExamples: stats.refused.slice(0, 5), serverErrorExamples: serverErrors.slice(0, 5),
};
const problems: string[] = [];
if (report.faults.tablesStopped) problems.push(`${report.faults.tablesStopped} tables stopped`);
if (report.faults.lostOrOutOfOrderMessages) problems.push(`${report.faults.lostOrOutOfOrderMessages} messages lost or out of order`);
if (report.faults.pointsNotSummingToZero) problems.push('points did not sum to zero');
if (report.faults.unexpectedCloses) problems.push(`${report.faults.unexpectedCloses} unexpected closes`);
if (report.faults.serverErrors) problems.push(`${report.faults.serverErrors} server errors`);
if (stats.refusedMoves) problems.push(`${stats.refusedMoves} legal moves refused`);
if (stats.lateMoves > stats.decisions * 0.01) problems.push(`${stats.lateMoves} moves arrived too late`);
if (report.decisionLatencyMs.p99 > 500) problems.push(`decision latency p99 ${report.decisionLatencyMs.p99} ms`);
if (!stats.hands) problems.push('no hands finished');
console.log(JSON.stringify({ ...report, verdict: problems.length ? 'FAIL: ' + problems.join('; ') : 'PASS' }, null, 2));
if (env.REPORT) writeFileSync(env.REPORT, JSON.stringify({ ...report, verdict: problems.length ? 'FAIL: ' + problems.join('; ') : 'PASS' }, null, 2));

for (const t of tables) for (const p of t.players) p.stop();
child.kill('SIGTERM');
await Promise.race([new Promise(r => child.once('exit', r)), sleep(8000)]);
(redisProc as ChildProcess | null)?.kill();
process.exit(problems.length ? 1 : 0);
