import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AmericanGame, AmericanTable, AmClientTable, CARD, FLOWER, JOKER, callFits, completes, findWin, parseGroups, showHand, tilesAway, variants, amBotAction, faceOf, amKindOf } from '../src/american/index.ts';
import type { AmAction, AmEvent, AmView } from '../src/american/index.ts';
import { simulate } from './american-simulate.ts';

// Build concealed counts from a list like ['F', 'F', 'J', 3, 3] (numbers are faces).
function counts(tiles: (number | 'F' | 'J')[]): number[] {
  const c = new Array<number>(36).fill(0);
  for (const t of tiles) c[t === 'F' ? FLOWER : t === 'J' ? JOKER : t]++;
  return c;
}
const rep = <T,>(x: T, n: number): T[] => new Array<T>(n).fill(x);
const dot = (n: number) => n - 1, bam = (n: number) => 9 + n - 1, crak = (n: number) => 18 + n - 1;
const E = 27, S = 28, W = 29, N = 30, RED = 31, GREEN = 32, SOAP = 33;

test('the card: every hand is 14 tiles, ids are unique, values are sensible', () => {
  assert.equal(new Set(CARD.map(h => h.id)).size, CARD.length);
  for (const h of CARD) {
    for (const g of h.groups) assert.equal(parseGroups(g).reduce((s, t) => s + t.n, 0), 14, h.id);
    assert.ok(h.value >= 25 && h.value <= 75, h.id);
    assert.ok(showHand(h).map(g => g.text).join('').length === 14, h.id);
  }
  assert.ok(variants().length > 300);
  for (const v of variants()) assert.equal(v.groups.reduce((s, g) => s + g[1], 0), 14);
});

test('a hand on the card wins; one tile off does not', () => {
  // E1: FFFF 22 444 66 888 in one suit.
  const e1 = [...rep<'F'>('F', 4), ...rep(bam(2), 2), ...rep(bam(4), 3), ...rep(bam(6), 2), ...rep(bam(8), 3)];
  assert.equal(findWin(counts(e1), [])?.hand.id, 'E1');
  const off = e1.slice(); off[13] = bam(7);
  assert.equal(findWin(counts(off), []), null);
  // Mixed suits are not E1.
  const mixed = e1.slice(); mixed[4] = dot(2); mixed[5] = dot(2);
  assert.equal(findWin(counts(mixed), []), null);
});

test('jokers fill groups of three or more, never a pair or a single', () => {
  const e1 = (twos: (number | 'J')[]) => [...rep<'F'>('F', 3), 'J' as const, ...twos, ...rep(bam(4), 2), 'J' as const, ...rep(bam(6), 2), ...rep(bam(8), 3)];
  assert.equal(findWin(counts(e1([bam(2), bam(2)])), [])?.hand.id, 'E1');      // jokers in FFFF and 444
  assert.equal(findWin(counts(e1([bam(2), 'J'])), []), null);                    // a joker in the pair of twos
  // The year: singles 2 0 2 6 must be the real tiles.
  const y1: (number | 'F' | 'J')[] = [...rep<'F'>('F', 4), dot(2), SOAP, dot(2), dot(6), ...rep(bam(2), 3), ...rep(crak(6), 3)];
  assert.equal(findWin(counts(y1), [])?.hand.id, 'Y1');
  const y1j = y1.slice(); y1j[5] = 'J';
  assert.equal(findWin(counts(y1j), []), null);
});

test('exposures must be groups of the hand, and concealed hands allow none', () => {
  const w1rest = [...rep(E, 3), ...rep(W, 3), ...rep(S, 4)];
  const w1 = variants().find(v => CARD[v.hand].id === 'W1')!;
  assert.ok(completes(w1, counts(w1rest), [{ face: N, n: 4 }]));
  assert.ok(!completes(w1, counts(w1rest), [{ face: N, n: 3 }]));
  assert.equal(tilesAway(w1, counts(w1rest), [{ face: RED, n: 3 }]), Infinity);
  // P2 (all pairs of winds and dragons) is concealed: an exposure kills it.
  const p2 = variants().find(v => CARD[v.hand].id === 'P2')!;
  assert.equal(tilesAway(p2, counts([]), [{ face: N, n: 3 }]), Infinity);
  assert.ok(callFits(N, 4, []));
  assert.ok(!callFits(N, 6, []));              // no hand has a sextet of winds
  assert.ok(!callFits(RED, 3, [{ face: N, n: 4 }, { face: S, n: 4 }, { face: E, n: 3 }]));
});

test('distance counts what jokers can and cannot cover', () => {
  const w1 = variants().find(v => CARD[v.hand].id === 'W1')!;   // NNNN EEE WWW SSSS
  assert.equal(tilesAway(w1, counts([...rep(N, 4), ...rep(E, 3), ...rep(W, 3), ...rep(S, 3), 'J']), []), 0);
  assert.equal(tilesAway(w1, counts([...rep(N, 4), ...rep(E, 3), ...rep(W, 3), ...rep(S, 2), 'J']), []), 1);
  const p2 = variants().find(v => CARD[v.hand].id === 'P2')!;
  assert.equal(tilesAway(p2, counts([N, N, E, E, 'J', 'J']), []), 10);          // jokers do not help pairs
});

// Play a game forward with a chooser for each decision.
function run(g: AmericanGame, choose: (p: number, g: AmericanGame) => AmAction | null, until: () => boolean): AmEvent[] {
  const events: AmEvent[] = [];
  for (let guard = 0; guard < 4000 && !until(); guard++) {
    events.push(...g.advance());
    if (until()) break;
    for (const p of g.waitingOn()) { events.push(...g.apply(p, choose(p, g) ?? amBotAction(g, p, 1)!)); if (until()) break; }
  }
  return events;
}

test('the deal: East 14, the others 13, flowers stay in the hand, 99 tiles in the wall', () => {
  const g = new AmericanGame({ seed: 5 });
  g.startHand();
  g.advance();
  assert.deepEqual(g.hands.map(h => h.length), [14, 13, 13, 13]);
  assert.equal(g.wall.length, 99);
  assert.equal(g.phase, 'charleston');
  assert.equal(g.legalActions(0)!.charleston!.dir, 'right');
});

test('the Charleston: three passes, a vote, and jokers never move', () => {
  const g = new AmericanGame({ seed: 11 });
  g.startHand();
  const jokerHome = new Map<number, number>();
  const events = run(g, (p, game) => {
    const o = game.legalActions(p)!;
    if (o.vote) return { type: 'vote', go: p !== 2 };           // one seat says no: no second Charleston
    if (o.charleston) return { type: 'pass3', tiles: o.charleston.min ? o.charleston.tiles.slice(0, 3) : [] };
    return null;
  }, () => g.phase === 'discard');
  g.hands.forEach((h, p) => h.forEach(u => { if (faceOf(amKindOf(u)) === JOKER) jokerHome.set(u, p); }));
  assert.deepEqual(events.filter(e => e.e === 'charleston').map(e => (e as { step: number }).step), [0, 1, 2, 6]);
  assert.deepEqual(g.hands.map(h => h.length), [14, 13, 13, 13]);
  assert.throws(() => g.apply(1, { type: 'pass3', tiles: [] }));
  // Passing a joker is refused.
  const g2 = new AmericanGame({ seed: 3 });
  g2.startHand(); g2.advance();
  for (let p = 0; p < 4; p++) {
    const joker = g2.hands[p].find(u => faceOf(amKindOf(u)) === JOKER);
    if (joker === undefined) continue;
    const others = g2.legalActions(p)!.charleston!.tiles.slice(0, 2);
    assert.throws(() => g2.apply(p, { type: 'pass3', tiles: [...others, g2.pid[joker]] }));
  }
});

test('a blind pass forwards tiles unseen and keeps every hand the same size', () => {
  const g = new AmericanGame({ seed: 21 });
  g.startHand();
  run(g, (p, game) => {
    const o = game.legalActions(p)!;
    if (o.vote) return { type: 'vote', go: true };
    if (o.charleston) {
      const c = o.charleston;
      // On the blind pass seat 1 passes nothing of its own and seat 2 only one tile.
      const n = c.blind ? [3, 0, 1, 3][p] : c.min ? 3 : 0;
      return { type: 'pass3', tiles: c.tiles.slice(0, n) };
    }
    return null;
  }, () => g.phase === 'discard');
  assert.deepEqual(g.hands.map(h => h.length), [14, 13, 13, 13]);
  assert.equal(new Set(g.hands.flat()).size, 53);
});

test('what a seat is sent never holds another seat\'s tiles', () => {
  const sent: unknown[][] = [[], [], [], []];
  let now = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let ids = 0, seedNo = 40;
  const t = new AmericanTable(['A', 'B', 'C', 'D'].map(name => ({ name, kind: 'bot' as const, skill: 1 })), { maxHands: 2, nextMs: 1, botMs: [0, 0], minClaimMs: 0 }, {
    send: (p, msg) => sent[p].push(msg),
    now: () => now,
    setTimer: (fn, ms) => { const id = ++ids; timers.push({ at: now + ms, fn, id }); return id; },
    clearTimer: h => { const i = timers.findIndex(x => x.id === h); if (i >= 0) timers.splice(i, 1); },
    seed: () => seedNo++,
    random: Math.random,
  });
  t.start();
  for (let guard = 0; guard < 20000 && !t.over && timers.length; guard++) {
    timers.sort((a, b) => a.at - b.at);
    const next = timers.shift()!;
    now = next.at;
    next.fn();
  }
  assert.ok(t.over, 'two hands finish');
  // Rebuild seat 0's table from its own messages and compare with the truth at the end.
  let client: AmClientTable | null = null;
  for (const msg of sent[0] as { t: string; view?: AmView; ev?: AmEvent }[]) {
    if (msg.t === 'event') {
      const ev = msg.ev!;
      if (!client) client = new AmClientTable(0);
      if ((ev.e === 'deal' || ev.e === 'draw') && ev.p !== 0) assert.ok(!('tiles' in ev) && !('tile' in ev), 'a hidden tile was sent');
      if (ev.e === 'passed') ev.seats.forEach((s, q) => { if (q !== 0) assert.ok(!s.gave && !s.got); });
      client.apply(ev);
    }
  }
  assert.deepEqual(client!.scores, t.game.scores);
  assert.deepEqual(client!.seats.map(s => s.count), t.game.hands.map(h => h.length));
  assert.equal(t.standings().length, 4);
});

test('calls, joker trades and Mahjong on a discard', () => {
  // Deal by hand: set up a table mid-play.
  const g = new AmericanGame({ seed: 1, charleston: false });
  g.startHand(); g.advance();
  const all = Array.from({ length: 152 }, (_, i) => i);
  const used = new Set<number>();
  const take = (face: number, n: number): number[] => {
    const out: number[] = [];
    for (const u of all) { if (out.length === n) break; if (!used.has(u) && faceOf(amKindOf(u)) === face) { used.add(u); out.push(u); } }
    assert.equal(out.length, n);
    return out;
  };
  // Seat 1 is one call from W1 (NNNN EEE WWW SSSS): holds NNN + joker, EEE, WWW, SS + joker.
  g.hands[1] = [...take(N, 3), ...take(JOKER, 1), ...take(E, 3), ...take(W, 3), ...take(S, 2), ...take(JOKER, 1)];
  // Seat 2 holds a pair of souths too, and seat 0 will discard a south.
  g.hands[0] = [...take(S, 1), ...take(dot(1), 4), ...take(dot(2), 4), ...take(dot(3), 4), ...take(dot(9), 1)];
  g.hands[2] = [...take(S, 1), ...take(bam(1), 4), ...take(bam(2), 4), ...take(bam(3), 4)];
  g.hands[3] = [...take(crak(1), 4), ...take(crak(2), 4), ...take(crak(3), 4), ...take(crak(9), 1)];
  g.wall = all.filter(u => !used.has(u));
  const south = g.hands[0][0];
  g.apply(0, { type: 'discard', tile: g.pid[south] });
  const o1 = g.legalActions(1)!;
  assert.equal(o1.hand, 'W1');
  assert.ok(o1.calls!.some(c => c.size === 4));
  assert.equal(g.legalActions(3), null);
  g.apply(1, { type: 'win' });
  const end = g.advance().find(e => e.e === 'end')!;
  assert.equal(end.e, 'end');
  const r = g.result!;
  assert.equal(r.winner, 1);
  assert.equal(r.value, 25);
  // Discarder pays double, the others single.
  assert.deepEqual(r.deltas, [-50, 100, -25, -25]);
  assert.equal(g.next!.dealer, 1);
});

test('a joker in an exposure can be traded for the real tile', () => {
  const g = new AmericanGame({ seed: 2, charleston: false });
  g.startHand(); g.advance();
  const jokerUid = 144, northUids = [120, 121, 122, 123];
  // Give seat 1 an exposure NNN with a joker, and seat 0 the fourth north.
  for (const h of g.hands) for (const u of [jokerUid, ...northUids]) { const i = h.indexOf(u); if (i >= 0) h.splice(i, 1, g.wall.pop()!); }
  g.wall = g.wall.filter(u => u !== jokerUid && !northUids.includes(u));
  g.melds[1].push({ face: N, tiles: [northUids[0], northUids[1], jokerUid], from: 0, claimed: northUids[0] });
  g.hands[1].splice(0, 3);
  g.hands[0][0] = northUids[2];
  const o = g.legalActions(0)!;
  assert.equal(o.swaps!.length, 1);
  const [ev] = g.apply(0, { type: 'swap', ...o.swaps![0] });
  assert.equal(ev.e, 'swap');
  assert.ok(g.hands[0].includes(jokerUid));
  assert.deepEqual(g.melds[1][0].tiles.map(u => faceOf(amKindOf(u))), [N, N, N]);
  assert.equal(g.turn, 0);
  assert.equal(g.phase, 'discard');
});

test('300 simulated hands at every bot level keep 152 tiles, replay from their logs and mostly end in Mahjong', () => {
  for (const skill of [0, 1, 2]) {
    const s = simulate(100, skill, 7 + skill);
    assert.equal(s.hands, 100);
    assert.ok(s.wins >= 50, `level ${skill} won only ${s.wins}`);
  }
});
