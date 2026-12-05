import { test } from 'node:test';
import nodeAssert from 'node:assert/strict';
import { ClientTable, Game, IllegalAction, botAction, kindOf } from '../src/index.ts';
import type { GameEvent, PlayerView } from '../src/index.ts';
import { assert, newGame, playHand } from './helpers.ts';

const HANDS = Number(process.env.HANDS || 400);

// Every tile id that appears anywhere in a view or an event.
function tileIds(x: unknown, out = new Set<number>()): Set<number> {
  if (Array.isArray(x)) {
    if (x.length === 2 && typeof x[0] === 'number' && typeof x[1] === 'number' && Number.isInteger(x[1]) && x[1] >= 0 && x[1] < 42) out.add(x[0]);
    for (const v of x) tileIds(v, out);
  } else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (k !== 'chows') tileIds(v, out); }   // chow options are pairs of kinds, not tiles
  return out;
}

function hiddenFrom(g: Game, p: number): Set<number> {
  const hidden = new Set<number>(g.wall.map(u => g.pid[u]));
  if (g.phase !== 'over') for (let q = 0; q < 4; q++) if (q !== p) for (const u of g.hands[q]) hidden.add(g.pid[u]);
  return hidden;
}

test(`a hand replays from its seed and actions to the identical state (${HANDS} hands)`, () => {
  const { g, rand } = newGame(11);
  let wins = 0;
  g.startHand();
  for (let h = 0; h < HANDS; h++) {
    playHand(g, rand);
    const log = JSON.parse(JSON.stringify(g.handLog()));
    const replay = Game.fromLog(log);
    nodeAssert.deepEqual(replay.result, g.result);
    nodeAssert.deepEqual(replay.snapshot(), g.snapshot());
    if (g.result!.type === 'win') {
      wins++;
      assert(g.result!.faan! >= g.minFaan, 'win below the minimum');
      assert(g.result!.deltas.reduce((a, b) => a + b, 0) === 0, 'payments do not sum to zero');
    } else assert(g.wall.length === 0, 'drawn hand with tiles left');
    assert(g.scores.reduce((a, b) => a + b, 0) === 0, 'scores do not sum to zero');
    g.nextHand();
  }
  assert(wins > HANDS / 4, 'bots should win a fair share of hands');
});

test('no view or event ever shows a seat a tile it may not see', () => {
  for (const seed of [1, 2, 3]) {
    const { g, rand } = newGame(seed, seed % 2 ? 3 : 0);
    g.startHand();
    for (let h = 0; h < Math.ceil(HANDS / 8); h++) {
      playHand(g, rand, {
        onEvents(game, events) {
          for (let p = 0; p < 4; p++) {
            const hidden = hiddenFrom(game, p);
            const view = game.view(p);
            for (const id of tileIds(view)) assert(!hidden.has(id), `view(${p}) leaks tile ${id}`);
            assert(!JSON.stringify(view).includes('uid'), 'view carries an engine id');
            for (const ev of events) {
              if (ev.e === 'end') continue;
              // An event may only name tiles that seat already holds or that lie face-up.
              for (const id of tileIds(game.redact(ev, p))) assert(!hidden.has(id), `event ${ev.e} leaks tile ${id} to seat ${p}`);
            }
          }
          const spectator = game.view(-1);
          if (game.phase !== 'over') assert(spectator.seats.every(s => !s.tiles), 'spectator sees a hand');
        },
      });
      g.nextHand();
    }
  }
});

test('public ids say nothing about the face', () => {
  const g = new Game({ seed: 5 });
  g.startHand();
  const a = g.pid.slice();
  g.nextHand();
  assert(a.some((id, uid) => id !== g.pid[uid]), 'ids are reshuffled every hand');
  assert(g.pid.some((id, uid) => (id < 136 ? id >> 2 : 34 + id - 136) !== kindOf(uid)), 'ids do not encode the kind');
});

// What a client table shows, in a form that does not depend on local ids.
function shape(t: ClientTable): unknown {
  const tile = (id: number) => `${t.pidOf(id)}:${t.kindOf(id)}`;
  return {
    hand: t.handCount, turn: t.turn, dealer: t.dealer, roundWind: t.roundWind, scores: t.scores, wall: t.wall.slice(),
    seats: [0, 1, 2, 3].map(q => ({
      hand: t.hands[q].map(tile).sort(),
      melds: t.melds[q].map(m => ({ type: m.type, kind: m.kind, concealed: m.concealed, from: m.from, tiles: m.tiles.map(tile), claimed: m.claimed === undefined ? null : t.pidOf(m.claimed) })),
      flowers: t.flowers[q].map(tile),
      discards: t.discards[q].map(tile),
    })),
    lastDiscard: t.lastDiscard && { p: t.lastDiscard.p, tile: t.pidOf(t.lastDiscard.uid) },
    myDraw: t.justDrew && t.justDrew.p === t.seat ? t.pidOf(t.justDrew.uid) : null,
    result: t.result && { ...t.result, tile: t.result.tile === null ? null : t.pidOf(t.result.tile) },
  };
}

test('a client following events shows the same table as a fresh snapshot', () => {
  const { g, rand } = newGame(21);
  const clients = [0, 1, 2, 3].map(p => new ClientTable(p));
  const feed = (game: Game, events: GameEvent[]) => {
    for (let p = 0; p < 4; p++) {
      for (const ev of events) clients[p].apply(JSON.parse(JSON.stringify(game.redact(ev, p))));
      const view: PlayerView = JSON.parse(JSON.stringify(game.view(p)));
      const fresh = ClientTable.fromView(view);
      nodeAssert.deepEqual(shape(clients[p]), shape(fresh), `seat ${p} drifted from its snapshot`);
      // The wall the client draws is the wall the engine holds.
      nodeAssert.deepEqual(clients[p].wall, game.wall.map(u => game.wallIndex[u]));
      const robWindow = game.claim?.kind === 'rob';
      if (!robWindow && game.phase !== 'deal' && game.phase !== 'flowers') nodeAssert.equal(clients[p].phase, game.phase);
      // A client's own tiles always carry their faces.
      for (const id of clients[p].hands[p]) assert(clients[p].kindOf(id) >= 0, 'own tile without a face');
    }
  };
  for (let h = 0; h < Math.ceil(HANDS / 8); h++) {
    feed(g, [h ? g.nextHand() : g.startHand()]);
    playHand(g, rand, { onEvents: feed });
  }
});

test('a game saved mid-hand resumes to the same result', () => {
  const { g, rand } = newGame(31);
  g.startHand();
  for (let h = 0; h < 30; h++) {
    let saved: string | null = null;
    let actions = 0;
    playHand(g, rand, { onAction(game) { if (++actions === 20 + h) saved = JSON.stringify(game.snapshot()); } });
    if (saved) {
      const copy = Game.restore(JSON.parse(saved));
      const rest = g.log.slice(copy.log.length);
      for (const [p, a] of rest) { copy.apply(p, a); copy.advance(); }
      nodeAssert.deepEqual(copy.snapshot(), g.snapshot());
    }
    g.nextHand();
  }
});

test('anything outside legalActions is rejected and changes nothing', () => {
  const { g, rand } = newGame(41);
  g.startHand();
  let tried = 0;
  for (let h = 0; h < 20; h++) {
    playHand(g, rand, {
      beforeAct(game) {
        const before = JSON.stringify(game.snapshot());
        const waiting = game.waitingOn();
        for (let p = 0; p < 4; p++) {
          const o = game.legalActions(p);
          const bad: unknown[] = [null, {}, { type: 'discard', tile: -1 }, { type: 'discard', tile: 'x' }, { type: 'chow', kinds: [0, 99] }, { type: 'nonsense' }];
          if (!o?.kong) bad.push({ type: 'kong', kind: 77 });
          if (!waiting.includes(p)) bad.push({ type: 'pass' }, { type: 'win' }, { type: 'pung' });
          else {
            if (o!.win === undefined) bad.push({ type: 'win' });
            if (o!.discard) {
              bad.push({ type: 'pass' }, { type: 'pung' });
              // Someone else's tile, or one still in the wall.
              const other = game.hands[(p + 1) % 4][0];
              bad.push({ type: 'discard', tile: game.pid[other] });
              if (game.wall.length) bad.push({ type: 'discard', tile: game.pid[game.wall[0]] });
            } else {
              if (!o!.pung) bad.push({ type: 'pung' });
              if (!o!.kong) bad.push({ type: 'kong' });
              bad.push({ type: 'discard', tile: game.pid[game.hands[p][0]] });
            }
          }
          for (const a of bad) {
            nodeAssert.throws(() => game.apply(p, a as never), IllegalAction);
            tried++;
          }
        }
        nodeAssert.equal(JSON.stringify(game.snapshot()), before);
      },
    });
    g.nextHand();
  }
  assert(tried > 1000, 'illegal moves were exercised');
});

test('a timed-out seat discards what it drew and passes every claim', () => {
  const g = new Game({ seed: 51, minFaan: 3 });
  g.startHand();
  g.advance();
  const idle = 2;
  let guard = 0;
  const rand = () => 0.5;
  while (g.phase !== 'over' && ++guard < 3000) {
    for (const p of g.waitingOn()) {
      if (p !== idle) { g.apply(p, botAction(g, p, 1, rand)!); continue; }
      const a = g.defaultAction(p)!;
      if (g.phase === 'discard') {
        const drew = g.justDrew ? g.pid[g.justDrew.uid] : null;
        if (drew !== null) nodeAssert.deepEqual(a, { type: 'discard', tile: drew });
      } else nodeAssert.deepEqual(a, { type: 'pass' });
      g.apply(p, a);
    }
    g.advance();
  }
  assert(g.phase === 'over', 'hand finished');
  assert(g.result!.winner !== idle, 'an idle seat never wins');
  assert(g.melds[idle].length === 0, 'an idle seat never claims');
});
