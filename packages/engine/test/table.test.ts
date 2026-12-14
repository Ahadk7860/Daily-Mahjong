import { test } from 'node:test';
import nodeAssert from 'node:assert/strict';
import { ClientTable, Game, RATED_TURN_DEFAULT_MS, Table, botAction, mulberry32, ratingFromLabel, turnMsForRating } from '../src/index.ts';
import type { HandSummary, ServerMsg, SeatSetup, TableConfig, TableIO } from '../src/index.ts';

// A clock the test drives by hand, so 20-second turns take no real time.
class FakeClock {
  t = 0;
  private q: { at: number; fn: () => void; id: number }[] = [];
  private n = 0;
  setTimer = (fn: () => void, ms: number) => { const id = ++this.n; this.q.push({ at: this.t + ms, fn, id }); return id; };
  clearTimer = (h: unknown) => { this.q = this.q.filter(x => x.id !== h); };
  // Run the next due timer; false when nothing is scheduled.
  step(): boolean {
    if (!this.q.length) return false;
    this.q.sort((a, b) => a.at - b.at || a.id - b.id);
    const next = this.q.shift()!;
    this.t = Math.max(this.t, next.at);
    next.fn();
    return true;
  }
}

function setup(seats: SeatSetup[], config: Partial<TableConfig>, seed = 1) {
  const clock = new FakeClock();
  const rand = mulberry32(seed);
  const seeds = mulberry32(seed + 99);
  const inbox: ServerMsg[][] = [[], [], [], []];
  const hands: HandSummary[] = [];
  const stamps: { t: number; msg: ServerMsg }[] = [];
  const io: TableIO = {
    send: (p, msg) => { inbox[p].push(msg); if (p === 0) stamps.push({ t: clock.t, msg }); },
    now: () => clock.t, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    seed: () => Math.floor(seeds() * 2 ** 32), random: rand,
    onHandEnd: h => hands.push(h),
  };
  return { clock, inbox, hands, stamps, io, table: new Table(seats, config, io) };
}

const BOTS: SeatSetup[] = [0, 1, 2, 3].map(i => ({ name: `Bot ${i}`, kind: 'bot' }));
const human = (name: string): SeatSetup => ({ name, kind: 'human' });

test('four bots play a session to the end and every hand replays from its log', () => {
  const { table, clock, hands, inbox } = setup(BOTS, { maxHands: 12 });
  table.start();
  while (!table.over && clock.step());
  nodeAssert.equal(table.over, true);
  nodeAssert.equal(hands.length, 12);
  for (const h of hands) {
    const replay = Game.fromLog(JSON.parse(JSON.stringify(h.log)));
    nodeAssert.deepEqual(replay.view(-1).result, h.result);
    nodeAssert.deepEqual(replay.scores, h.scores);
  }
  nodeAssert.equal(inbox[0].at(-1)!.t, 'over');
  // Messages to a seat are numbered without gaps.
  const seqs = inbox[2].map(m => ('seq' in m ? m.seq : -1));
  seqs.forEach((s, i) => nodeAssert.equal(s, i + 1));
});

test('every discard holds the claim window open for the minimum time, whoever can claim', () => {
  const { table, clock, stamps } = setup(BOTS, { maxHands: 4, minClaimMs: 1200 });
  table.start();
  while (!table.over && clock.step());
  let checked = 0;
  for (let i = 0; i < stamps.length - 1; i++) {
    const m = stamps[i].msg;
    if (m.t === 'event' && (m.ev.e === 'discard' || m.ev.e === 'addkong')) {
      nodeAssert.ok(stamps[i + 1].t - stamps[i].t >= 1200, `window after ${m.ev.e} was ${stamps[i + 1].t - stamps[i].t} ms`);
      checked++;
    }
  }
  nodeAssert.ok(checked > 100);
});

test('a player who follows only their own messages can play, and sees no hidden tile', () => {
  const seats: SeatSetup[] = [human('Ada'), { name: 'B', kind: 'bot' }, human('Cy'), { name: 'D', kind: 'bot' }];
  const { table, clock, inbox, hands } = setup(seats, { maxHands: 6, nextMs: 0 }, 5);
  const read = [0, 0, 0, 0];
  const clients: (ClientTable | null)[] = [null, null, null, null];
  const rand = mulberry32(3);
  table.start();
  let guard = 0;
  while (!table.over && ++guard < 200000) {
    let acted = false;
    for (const p of [0, 2]) {
      while (read[p] < inbox[p].length) {
        const msg: ServerMsg = JSON.parse(JSON.stringify(inbox[p][read[p]++]));
        if (msg.t === 'event') {
          if (msg.ev.e === 'start') clients[p] = new ClientTable(p);
          clients[p]!.apply(msg.ev);
          if (msg.ev.e === 'end') { table.next(p); acted = true; }
        } else if (msg.t === 'prompt') {
          // The client's table matches the server's view of it at the moment of the prompt.
          const c = clients[p]!;
          nodeAssert.deepEqual(c.hands[p].map(id => c.pidOf(id)).sort(), table.game.hands[p].map(u => table.game.pid[u]).sort());
          for (let q = 0; q < 4; q++) if (q !== p) nodeAssert.ok(c.hands[q].every(id => c.kindOf(id) < 0), 'an opponent tile has a face');
          const a = botAction(table.game, p, 1, rand)!;
          nodeAssert.equal(table.act(p, a), null);
          acted = true;
        }
      }
    }
    if (!acted && !clock.step()) break;
  }
  nodeAssert.equal(table.over, true);
  nodeAssert.equal(hands.length, 6);
});

test('illegal and out-of-turn actions are refused with an error', () => {
  const seats: SeatSetup[] = [human('Ada'), human('Bo'), human('Cy'), human('Di')];
  const { table } = setup(seats, {});
  table.start();
  const turn = table.game.turn;
  const other = (turn + 1) % 4;
  nodeAssert.equal(typeof table.act(other, { type: 'discard', tile: table.game.pid[table.game.hands[other][0]] }), 'string');
  nodeAssert.equal(typeof table.act(turn, { type: 'discard', tile: table.game.pid[table.game.hands[other][0]] }), 'string');
  nodeAssert.equal(typeof table.act(turn, { type: 'pung' }), 'string');
  nodeAssert.equal(typeof table.act(turn, JSON.parse('{"type":"discard","tile":"__proto__"}')), 'string');
  nodeAssert.equal(table.game.log.length, 0);
  nodeAssert.equal(table.act(turn, table.game.defaultAction(turn)!), null);
});

test('a silent player times out to the default move, then a disconnected one is played as away', () => {
  const seats: SeatSetup[] = [human('Ada'), { name: 'B', kind: 'bot' }, { name: 'C', kind: 'bot' }, { name: 'D', kind: 'bot' }];
  const { table, clock, hands } = setup(seats, { maxHands: 2, turnMs: 20000, timeBankMs: 60000, awayPolicy: 'default', nextMs: 15000 }, 9);
  table.setConnected(0, false);
  table.start();
  while (!table.over && clock.step());
  nodeAssert.equal(hands.length, 2);
  nodeAssert.equal(table.seats[0].away, true);
  for (const h of hands) {
    nodeAssert.notEqual(h.result.winner, 0, 'an away seat never wins');
    const mine = h.log.actions.filter(([p]) => p === 0).map(([, a]) => a.type);
    nodeAssert.ok(mine.every(t => t === 'discard' || t === 'pass'), 'an away seat only discards and passes');
  }
  // First turn used the full clock and bank; later turns were quick.
  nodeAssert.ok(clock.t > 80000 && clock.t < 80000 + 2 * 200 * 4000);
});

test('a table restored from its saved state carries on from the same position', () => {
  const { table, clock } = setup(BOTS, { maxHands: 3 }, 13);
  table.start();
  for (let i = 0; i < 60; i++) clock.step();
  const saved = JSON.parse(JSON.stringify(table.serialize()));
  const before = JSON.stringify(table.game.snapshot());
  table.stop();
  const b = setup(BOTS, {}, 13);
  const restored = Table.restore(saved, b.io);
  nodeAssert.equal(JSON.stringify(restored.game.snapshot()), before);
  restored.resume();
  while (!restored.over && b.clock.step());
  nodeAssert.equal(restored.over, true);
  nodeAssert.equal(restored.handsPlayed, 3);
});

test('rated tables: time to discard follows the rating, and a seat can have its own clock', () => {
  nodeAssert.equal(turnMsForRating(1720), 8000);
  nodeAssert.equal(turnMsForRating(1000), 10000);
  nodeAssert.equal(turnMsForRating(992), 14000);
  nodeAssert.equal(turnMsForRating(450), 18000);
  nodeAssert.equal(turnMsForRating(null), RATED_TURN_DEFAULT_MS);
  nodeAssert.equal(ratingFromLabel('1,234'), 1234);
  nodeAssert.equal(ratingFromLabel('992?'), 992);
  nodeAssert.equal(ratingFromLabel(null), null);
  // A seat with its own 10-second clock: the prompt says 10 s, not the table's 20 s.
  const seats: SeatSetup[] = [{ ...human('Ada'), turnMs: 10000 }, ...BOTS.slice(1)];
  const { table, inbox, clock } = setup(seats, { maxHands: 1, turnMs: 20000, timeBankMs: 0, firstTurnGraceMs: 0 }, 3);
  table.start();
  let prompt = inbox[0].find(m => m.t === 'prompt' && !!m.options.discard);
  for (let i = 0; !prompt && i < 500 && clock.step(); i++) prompt = inbox[0].find(m => m.t === 'prompt' && !!m.options.discard);
  nodeAssert.ok(prompt && prompt.t === 'prompt');
  nodeAssert.ok(prompt.ms <= 10000 && prompt.ms > 9000, `prompt ms ${prompt.ms}`);
});

test('house players now and then take longer to move, only when the table asks for it', () => {
  const delays = (cfg: Partial<TableConfig>) => {
    const { table, clock, stamps } = setup([...BOTS], { maxHands: 1, firstTurnGraceMs: 0, minClaimMs: 0, ...cfg }, 5);
    table.start();
    while (!table.over && clock.step());
    const ts = stamps.filter(s => s.msg.t === 'event' && s.msg.ev.e === 'discard').map(s => s.t);
    return ts.slice(1).map((t, i) => t - ts[i]);
  };
  const plain = delays({ botMs: [800, 2500] });
  nodeAssert.ok(plain.every(d => d <= 2500 + 50), 'without slow turns no move waits past botMs');
  const human = delays({ botMs: [800, 2500], botSlowX: [1.4, 2.8], botSlowChance: 0.3 });
  nodeAssert.ok(human.some(d => d >= 3500), 'some moves take a few seconds');
  nodeAssert.ok(human.every(d => d <= 7000 + 2600), 'never longer than the slow range');
});
