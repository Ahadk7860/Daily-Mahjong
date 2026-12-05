// Integrity flags: the sums on their own, wins declined found by replay, and a
// whole event that writes its findings to the review queue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, botAction, mulberry32 } from '@daily-mahjong/engine';
import type { Action, HandSummary } from '@daily-mahjong/engine';
import {
  addressFingerprint, binomialTail, eventFlags, newWatch, passedWins, poissonTail, seatingFlags, watchAddress, watchHand, watchResponse,
} from '../src/index.ts';
import type { Entrant, PastSeating, TournamentSpec, User } from '../src/index.ts';
import { Player, boot, until } from './helpers.ts';

const T = 'eeee5555-0000-4000-8000-000000000005';
const SEATS = ['ann', 'bob', 'cy', 'dee'];

// Plays one whole hand. `decline` seats turn down every win offered on a discard.
function playedHand(seed: number, decline: number[] = []): { summary: HandSummary; declined: { seat: number; from: number }[] } {
  const g = new Game({ minFaan: 0 });
  const rand = mulberry32(seed);
  const declined: { seat: number; from: number }[] = [];
  g.startHand(seed);
  g.advance();
  for (let guard = 0; g.phase !== 'over'; guard++) {
    assert.ok(guard < 3000);
    for (const p of g.waitingOn()) {
      let a: Action = botAction(g, p, 1, rand)!;
      if (g.phase === 'claim' && decline.includes(p) && g.legalActions(p)?.win !== undefined) { a = { type: 'pass' }; declined.push({ seat: p, from: g.claim!.from }); }
      g.apply(p, a);
    }
    g.advance();
  }
  const view = g.view(-1);
  return { declined, summary: { handNo: 1, log: g.handLog(), result: view.result!, deltas: g.result!.deltas.slice(), scores: g.scores.slice(), dealer: g.dealer, roundWind: g.roundWind, startedAt: 0, endedAt: 1 } };
}

test('the tail sums are right', () => {
  assert.ok(Math.abs(binomialTail(3, 8, 0.06) - 0.0096) < 0.0005);
  assert.equal(binomialTail(0, 8, 0.06), 1);
  assert.equal(binomialTail(9, 8, 0.06), 0);
  assert.ok(Math.abs(poissonTail(3, 0.5) - 0.0144) < 0.0005);
  assert.ok(Math.abs(poissonTail(1, 1) - (1 - Math.exp(-1))) < 1e-9);
});

test('wins declined on a discard are found by replaying the hand, and only those', () => {
  let found = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { summary, declined } = playedHand(seed, [2]);
    assert.deepEqual(passedWins(summary), declined, `seed ${seed}`);
    found += declined.length;
    assert.deepEqual(passedWins(playedHand(seed).summary), [], 'a hand where every win is taken has none');
  }
  assert.ok(found >= 3, `the 60 hands include declined wins (${found})`);
});

test('repeated deal-ins to one opponent are flagged; an ordinary share is not', () => {
  const w = newWatch();
  const base = playedHand(5).summary;
  const hand = (from: number | null, winner: number | null): HandSummary =>
    ({ ...base, result: winner === null ? { type: 'draw', deltas: [0, 0, 0, 0] } : { type: 'win', winner, from, selfDraw: from === null, faan: 3, deltas: [0, 0, 0, 0] } });
  // Eight hands together: ann deals in to bob four times, cy to dee once.
  for (let i = 0; i < 4; i++) watchHand(w, SEATS, hand(0, 1));
  watchHand(w, SEATS, hand(2, 3));
  for (let i = 0; i < 3; i++) watchHand(w, SEATS, hand(null, null));
  const flags = eventFlags(T, w).filter(f => f.kind === 'deal_in_pattern');
  assert.equal(flags.length, 1);
  assert.deepEqual(flags[0].userIds, ['ann', 'bob']);
  assert.equal(flags[0].evidence.dealIns, 4);
  assert.equal(flags[0].evidence.handsTogether, 8);
  assert.equal(flags[0].key, `deal_in:${T}:ann>bob`);
});

test('house bots are never part of a flag', () => {
  const w = newWatch();
  const base = playedHand(5).summary;
  const seats = ['ann', 'bot:1', 'cy', 'bot:2'];
  for (let i = 0; i < 8; i++) watchHand(w, seats, { ...base, result: { type: 'win', winner: 1, from: 0, faan: 3, deltas: [0, 0, 0, 0] } });
  assert.deepEqual(eventFlags(T, w), []);
  assert.deepEqual(Object.keys(w.together), ['ann|cy']);
});

test('a player who keeps declining wins off one opponent is flagged', () => {
  const w = newWatch();
  let hands = 0;
  for (let seed = 1; seed <= 60; seed++) { watchHand(w, SEATS, playedHand(seed, [2]).summary); hands++; }
  const flags = eventFlags(T, w).filter(f => f.kind === 'passed_win');
  assert.ok(flags.length >= 1);
  assert.ok(flags.every(f => f.userIds[0] === 'cy' && Number(f.evidence.times) >= 2));
  assert.equal(flags[0].evidence.handsTogether, hands);
});

test('timing that is too regular or too fast is flagged; a person\'s is not', () => {
  const w = newWatch();
  const rand = mulberry32(9);
  for (let i = 0; i < 60; i++) {
    watchResponse(w, 'metronome', 1500 + Math.round(rand() * 40));          // a script with a fixed delay
    watchResponse(w, 'instant', 40 + Math.round(rand() * 60));              // answers before a person could read the tiles
    watchResponse(w, 'person', 900 + Math.round(-Math.log(1 - rand()) * 2500));
    if (i < 10) watchResponse(w, 'newcomer', 1500);                         // too few decisions to judge
    watchResponse(w, 'bot:1', 1000);
  }
  const flags = eventFlags(T, w).filter(f => f.kind === 'timing_pattern');
  assert.deepEqual(flags.map(f => f.userIds[0]).sort(), ['instant', 'metronome']);
});

test('entrants on one address are flagged together, by fingerprint only', () => {
  const w = newWatch();
  const home = addressFingerprint('203.0.113.7', 'salt'), other = addressFingerprint('198.51.100.20', 'salt');
  assert.notEqual(home, other);
  assert.equal(home, addressFingerprint('203.0.113.7', 'salt'));
  assert.notEqual(home, addressFingerprint('203.0.113.7', 'another run'));
  watchAddress(w, 'ann', home); watchAddress(w, 'bob', home); watchAddress(w, 'ann', home); watchAddress(w, 'cy', other);
  const flags = eventFlags(T, w);
  assert.equal(flags.length, 1);
  assert.equal(flags[0].kind, 'shared_ip');
  assert.deepEqual(flags[0].userIds, ['ann', 'bob']);
  assert.ok(!JSON.stringify(flags).includes('203.0.113.7'));
});

test('two players drawn together far more often than chance are flagged; chance pairings are not', () => {
  const ids = Array.from({ length: 16 }, (_, i) => `u${String(i + 1).padStart(2, '0')}`);
  const rand = mulberry32(4);
  const history: PastSeating[] = [];
  for (let ev = 0; ev < 12; ev++) {
    const order = ids.slice();
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    // In eight of the twelve events u01 and u02 end up side by side; chance would give two or three.
    if (ev < 8) { const i = order.indexOf('u01'), next = i - i % 4 + (i % 4 + 1) % 4, j = order.indexOf('u02'); [order[next], order[j]] = [order[j], order[next]]; }
    const tables = [0, 4, 8, 12].map(i => order.slice(i, i + 4));
    if (ev < 8) assert.ok(tables.some(t => t.includes('u01') && t.includes('u02')));
    history.push({ tournamentId: `ev${ev}`, tables });
  }
  const flags = seatingFlags(T, ids, history);
  assert.ok(flags.some(f => f.userIds.join() === 'u01,u02'));
  const pairFlag = flags.find(f => f.userIds.join() === 'u01,u02')!;
  assert.equal(pairFlag.evidence.eventsBoth, 12);
  assert.ok(Number(pairFlag.evidence.seatedTogether) >= 8);
  assert.ok(flags.length <= 2, 'chance pairings stay out of the queue: ' + JSON.stringify(flags.map(f => [f.userIds, f.evidence.seatedTogether, f.evidence.chance])));
  // A field of one table shares a table every time: that is not a pattern.
  assert.deepEqual(seatingFlags(T, ids, Array.from({ length: 9 }, (_, i) => ({ tournamentId: `s${i}`, tables: [ids.slice(0, 4)] }))), []);
});

// ---- A whole event ----

const people = (n: number): User[] => Array.from({ length: n }, (_, i) => ({ id: `p${String(i + 1).padStart(2, '0')}`, name: `Player ${i + 1}`, guest: false }));
const entrants = (us: User[]): Entrant[] => us.map((u, i) => ({ userId: u.id, entryId: `entry-${u.id}`, name: u.name, registeredAt: 1000 + i }));

test('an event writes its findings to the review queue once, and the result is untouched', async () => {
  const { server, backend, url } = await boot({ tournamentPollMs: 0, tournamentStartMs: 2000, watchAddresses: true });
  const us = people(8);
  const s: TournamentSpec = { id: 'cdcd8888-0000-4000-8000-000000000008', name: 'Watched event', minPlayers: 4, maxPlayers: 256, format: { roundCapMs: 0, breakMs: 40, minFaan: 0, rounds: 1, handsPerRound: 6, finalHands: 2 } };
  backend.tournaments.set(s.id, { spec: s, startAt: 0, status: 'check_in', entrants: entrants(us), results: [] });
  const tour = await server.startTournament(s, entrants(us));
  us.map(u => new Player(url, tour.code, u).connect());
  await until('the event to finish', () => tour.state === 'done', 60000);
  await until('the flags', () => backend.flags.length > 0);
  // Every test player connects from this machine, and answers at machine speed.
  const shared = backend.flags.filter(f => f.kind === 'shared_ip');
  assert.equal(shared.length, 1);
  assert.deepEqual(shared[0].userIds, us.map(u => u.id));
  assert.equal(shared[0].tournamentId, s.id);
  assert.ok(backend.flags.filter(f => f.kind === 'timing_pattern').length >= 1, 'scripted players are caught by their timing');
  assert.ok(backend.flags.every(f => f.userIds.every(id => !id.startsWith('bot:'))));
  assert.equal(new Set(backend.flags.map(f => f.key)).size, backend.flags.length);
  assert.equal(backend.tournaments.get(s.id)!.results.length, 8);
  assert.equal(backend.tournaments.get(s.id)!.status, 'completed');
  // Totals kept for the checks survive in the saved record.
  assert.ok(Object.keys(tour.watch.together).length > 0);
  await server.drain();
});
