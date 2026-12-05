// Provable deals: the hash published before a hand, the seed revealed after
// it, and the deal anyone can rebuild from that seed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { ClientTable, Game, mulberry32, replayHand, seedStream, sha256Hex } from '../src/index.ts';
import type { GameEvent } from '../src/index.ts';
import { playHand } from './helpers.ts';

const SEED = 'a3f1c2d4e5b60718293a4b5c6d7e8f90112233445566778899aabbccddeeff00';

test('the built-in SHA-256 agrees with the platform one on texts of every awkward length', () => {
  for (const text of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(63), 'a'.repeat(64), 'a'.repeat(119), 'a'.repeat(1000), '東南西北 🀄', SEED]) {
    assert.equal(sha256Hex(text), createHash('sha256').update(text, 'utf8').digest('hex'), JSON.stringify(text.slice(0, 20)));
  }
  for (let i = 0; i < 200; i++) {
    const text = randomBytes(i).toString('hex');
    assert.equal(sha256Hex(text), createHash('sha256').update(text, 'utf8').digest('hex'));
  }
});

test('the numbers a deal is drawn from are SHA-256(seed:0), SHA-256(seed:1), ... read as 32-bit words', () => {
  const draw = seedStream(SEED);
  const got = Array.from({ length: 20 }, () => Math.round(draw() * 2 ** 32));
  const want: number[] = [];
  for (let block = 0; want.length < 20; block++) {
    const d = createHash('sha256').update(`${SEED}:${block}`).digest();
    for (let i = 0; i < 8; i++) want.push(d.readUInt32BE(i * 4));
  }
  assert.deepEqual(got, want.slice(0, 20));
});

test('a wide seed fixes the whole deal, and different seeds give different deals', () => {
  const deal = (seed: string) => { const g = new Game(); g.startHand(seed); return { wall: g.wall.slice(), dice: g.dice.slice(), pid: g.pid.slice() }; };
  assert.deepEqual(deal(SEED), deal(SEED));
  assert.notDeepEqual(deal(SEED).wall, deal(SEED.replace(/0$/, '1')).wall);
  assert.equal(new Set(deal(SEED).wall).size, 144);
  assert.throws(() => new Game().startHand('not hex'), /hex/);
  assert.throws(() => new Game().startHand('abcd'), /hex/, 'too short to be unguessable');
});

test('the shuffle from a wide seed is even: every tile is equally likely to sit in any wall position', () => {
  const counts = new Array(144).fill(0);
  const N = 4000;
  for (let i = 0; i < N; i++) {
    const g = new Game();
    g.startHand(sha256Hex(`even ${i}`));
    counts[g.wall[0]]++;
  }
  // Expected N/144 = 27.8 each. With 144 cells a chi-squared statistic far above ~200 would mean a biased shuffle.
  const exp = N / 144;
  const chi = counts.reduce((a, c) => a + (c - exp) ** 2 / exp, 0);
  assert.ok(chi < 220, `chi-squared ${chi.toFixed(1)}`);
});

test('players see the hash before the deal and the seed only after the hand; the two match', () => {
  const g = new Game({ minFaan: 0 });
  const start = g.startHand(SEED);
  assert.equal(start.e, 'start');
  assert.equal((start as { commit?: string }).commit, sha256Hex(SEED));
  for (let p = 0; p < 4; p++) {
    const v = g.view(p);
    assert.equal(v.commit, sha256Hex(SEED));
    assert.equal(v.seed, undefined, 'no seed while the hand is live');
    assert.ok(!JSON.stringify(v).includes(SEED));
    assert.ok(!JSON.stringify(g.redact(start, p)).includes(SEED));
  }
  playHand(g, mulberry32(3));
  assert.equal(g.phase, 'over');
  assert.equal(g.view(0).seed, SEED);
  assert.equal(sha256Hex(String(g.view(0).seed)), g.view(0).commit);
});

test('a client checks the revealed seed against the hash it was shown', () => {
  const g = new Game({ minFaan: 0 });
  const client = new ClientTable(0);
  const feed = (evs: GameEvent[]) => { for (const ev of evs) client.apply(g.redact(ev, 0)); };
  feed([g.startHand(SEED)]);
  assert.equal(client.commit, sha256Hex(SEED));
  assert.equal(client.dealChecked, null, 'nothing to check until the hand ends');
  playHand(g, mulberry32(3), { onEvents: (_g, evs) => feed(evs) });
  assert.equal(client.seed, SEED);
  assert.equal(client.dealChecked, true);

  // A server that swapped the deal after committing would be caught.
  const cheat = new ClientTable(0);
  cheat.apply({ e: 'start', hand: 1, dealer: 0, roundWind: 0, dealerPasses: 0, streak: 0, dice: [1, 2, 3], scores: [0, 0, 0, 0], minFaan: 0, commit: sha256Hex(SEED) });
  cheat.commit = sha256Hex('some other seed');
  const late = ClientTable.fromView({ ...g.view(0), commit: cheat.commit });
  assert.equal(late.dealChecked, false);
});

test('a hand dealt from a wide seed replays exactly from its log', () => {
  const g = new Game({ minFaan: 0 });
  g.startHand(SEED);
  playHand(g, mulberry32(11));
  const log = JSON.parse(JSON.stringify(g.handLog()));
  assert.equal(log.seed, SEED);
  const again = Game.fromLog(log);
  assert.deepEqual(again.view(-1), g.view(-1));
  assert.deepEqual(again.scores, g.scores);
});

test('solo play and the fixed test hands still use small number seeds, with no hash', () => {
  const g = new Game({ seed: 7 });
  const start = g.startHand(7);
  assert.equal((start as { commit?: string }).commit, undefined);
  assert.equal(g.view(0).commit, null);
});

test('a stored hand replays step by step with every hand face up, and an altered log is refused', () => {
  const g = new Game({ minFaan: 0 });
  g.startHand(SEED);
  playHand(g, mulberry32(11));
  const log = JSON.parse(JSON.stringify(g.handLog()));
  const replay = replayHand(log);
  assert.equal(replay.steps.length, log.actions.length + 1);
  assert.equal(replay.commit, sha256Hex(SEED));
  assert.deepEqual(replay.scores, g.scores);
  assert.deepEqual(replay.result, g.view(-1).result);
  const deal = replay.steps[0];
  assert.equal(deal.by, null);
  assert.ok(deal.view.seats.every(s => s.tiles && s.tiles.length >= 13), 'all four hands are shown from the deal');
  assert.deepEqual(replay.steps.at(-1)!.view.seats.map(s => s.tiles), g.view(-1).seats.map(s => s.tiles));
  // Change one action: the engine refuses it, or the hand no longer ends the same way.
  const bad = structuredClone(log);
  const i = bad.actions.findIndex(([, a]: [number, { type: string }]) => a.type === 'discard');
  bad.actions[i][0] = (bad.actions[i][0] + 1) % 4;
  assert.throws(() => replayHand(bad));
});
