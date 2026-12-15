// House players' table chat: what they say, when, and how often (table-talk.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_PHRASES } from '@daily-mahjong/engine';
import type { HandSummary } from '@daily-mahjong/engine';
import { GAP_MS, HOUSE_PLAYERS, PER_HAND, TableTalk } from '../src/index.ts';

// A table: seat 0 is a person, seats 1-3 house players. A fake clock runs the timers in order.
function table(random: () => number, names = [null, HOUSE_PLAYERS[0].name, HOUSE_PLAYERS[1].name, HOUSE_PLAYERS[2].name]) {
  let now = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  const said: { seat: number; q: string; at: number }[] = [];
  let id = 0;
  const talk = new TableTalk({
    house: seat => names[seat],
    say: (seat, q) => said.push({ seat, q, at: now }),
    random, now: () => now,
    setTimer: (fn, ms) => { timers.push({ at: now + ms, fn, id: ++id }); return id; },
    clearTimer: h => { const i = timers.findIndex(t => t.id === h); if (i >= 0) timers.splice(i, 1); },
  });
  const run = (ms = 60000) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift(); now = t.at; t.fn();
    }
    now = end;
  };
  return { talk, said, run, names };
}

const win = (winner: number, from: number | null, faan = 3): HandSummary =>
  ({ result: { type: 'win', winner, from, selfDraw: from === null, faan, deltas: [0, 0, 0, 0] } } as unknown as HandSummary);

test('with every chance taken: hellos at the deal, nice hand and oops after a win, gg at the end', () => {
  const { talk, said, run } = table(() => 0);
  talk.handStart();
  run();
  assert.ok(said.length >= 3 && said.every(l => l.seat > 0 && ['hello', 'gl'].includes(l.q)), 'each house player greets');
  said.length = 0;
  talk.handStart();
  talk.handEnd(win(0, 2, 8));
  run();
  assert.ok(said.some(l => l.seat === 2 && ['oops', 'unlucky'].includes(l.q)), 'the one who dealt in');
  assert.ok(said.some(l => l.seat !== 2 && ['wow', 'nice'].includes(l.q)), 'someone else on the big hand');
  said.length = 0;
  talk.over([{ seat: 0, name: 'Ann', points: 10, place: 1 }, { seat: 1, name: 'x', points: 0, place: 2 }, { seat: 2, name: 'y', points: 0, place: 3 }, { seat: 3, name: 'z', points: 0, place: 4 }]);
  run();
  const end = said.map(l => l.q);
  assert.equal(end.length, 3, 'each says goodbye');
  assert.equal(end[0], 'gg');
  assert.ok(end.every(q => ['gg', 'thanks', 'nice'].includes(q)), end.join());
  for (let i = 1; i < end.length; i++) assert.notEqual(end[i], end[i - 1], 'no two good games in a row');
});

test('only quick phrases, only from house seats, never two lines closer than the gap', () => {
  let x = 0.1;
  const rand = () => (x = (x * 9.17 + 0.31) % 1);
  const { talk, said, run } = table(rand);
  for (let h = 0; h < 40; h++) {
    talk.handStart();
    talk.heard(0, 'hello');
    talk.action(1, { type: 'pung' });
    talk.handEnd(win(h % 4, (h + 1) % 4, h % 9));
    talk.heard(0, 'nice');
    run(20000);
  }
  assert.ok(said.length > 10, `they talk (${said.length})`);
  for (const l of said) {
    assert.ok((CHAT_PHRASES as readonly string[]).includes(l.q), l.q);
    assert.notEqual(l.seat, 0);
  }
  for (let i = 1; i < said.length; i++) assert.ok(said[i].at - said[i - 1].at >= GAP_MS, 'lines spaced out');
});

test('a person saying hello gets an answer, but the same thing is not answered again straight away', () => {
  const { talk, said, run } = table(() => 0);
  talk.heard(0, 'hello');
  run(10000);
  const first = said.length;
  assert.ok(first >= 1 && first <= 2, 'one or two answer');
  talk.heard(0, 'hello');
  run(10000);
  assert.equal(said.length, first, 'not answered twice within 20 s');
});

test('nobody says more than two things in a hand, and a stopped table is silent', () => {
  const { talk, said, run } = table(() => 0);
  talk.handStart(); run();                 // the greeting does not count
  said.length = 0;
  for (let i = 0; i < 6; i++) { talk.action(1, { type: 'pung' }); talk.handEnd(win(3, 1)); }
  run();
  assert.ok(said.filter(l => l.seat === 1).length <= PER_HAND);
  said.length = 0;
  talk.handStart();
  talk.handEnd(win(0, 1, 10));
  talk.stop();
  run();
  assert.deepEqual(said, []);
});

test('a table with no house players says nothing', () => {
  const { talk, said, run } = table(() => 0, [null, null, null, null]);
  talk.handStart(); talk.handEnd(win(1, 2)); talk.heard(0, 'hello'); talk.over([]);
  run();
  assert.deepEqual(said, []);
});

test('no repeats in a game: a house player never says the same phrase twice, and nobody echoes the line before', () => {
  for (let seed = 1; seed <= 25; seed++) {
    let x = seed / 29;
    const rand = () => (x = (x * 9.17 + 0.31) % 1);
    const { talk, said, run } = table(rand);
    const all: { seat: number; q: string }[] = [];
    // Collect lines from both people and house players in the order the table sees them.
    const hear = (q: 'hello' | 'gl' | 'gg' | 'nice' | 'wow') => { run(0); all.push(...said.splice(0)); talk.heard(0, q); all.push({ seat: 0, q }); };
    for (let h = 0; h < 30; h++) {
      talk.handStart();
      if (h === 0) hear('hello');
      if (h % 3 === 0) talk.action(1 + (h % 3), { type: 'pung' });
      talk.handEnd(h % 5 === 4 ? { result: { type: 'draw' } } as unknown as HandSummary : win(h % 4, h % 2 ? null : (h + 1) % 4, h % 10));
      run(4000);
      all.push(...said.splice(0));
      if (h % 4 === 1) hear('nice');
      if (h % 7 === 2) hear('wow');
      run(20000);
      all.push(...said.splice(0));
    }
    hear('gg');
    talk.over([{ seat: 0, name: 'Ann', points: 10, place: 1 }, { seat: 1, name: 'x', points: 0, place: 2 }, { seat: 2, name: 'y', points: 0, place: 3 }, { seat: 3, name: 'z', points: 0, place: 4 }]);
    run();
    all.push(...said.splice(0));
    const house = all.filter(l => l.seat > 0);
    assert.ok(house.length >= 5, `seed ${seed}: they still talk (${house.length})`);
    for (const seat of [1, 2, 3]) {
      const mine = house.filter(l => l.seat === seat).map(l => l.q);
      assert.equal(new Set(mine).size, mine.length, `seed ${seed}: seat ${seat} repeated itself: ${mine.join()}`);
    }
    for (let i = 1; i < all.length; i++) {
      if (all[i].seat === 0) continue;            // what a person says is up to them
      assert.notEqual(all[i].q, all[i - 1].q, `seed ${seed}: "${all[i].q}" twice in a row`);
    }
  }
});
