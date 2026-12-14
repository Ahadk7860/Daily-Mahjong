// Tonight's tournament chat: house players' voices, pace by time of night, and replies to real players.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '@daily-mahjong/engine';
import { HOUSE_PLAYERS } from '../src/house-players.ts';
import { HouseChatter, lineFor, phaseAt, replyFor, replyKind, speakers, voiceOf } from '../src/house-chat.ts';
import { MemoryBackend } from '../src/backend.ts';

test('every house player has a voice and can speak in every phase, never calling themselves a bot', () => {
  const rand = mulberry32(3);
  const voices = new Set(HOUSE_PLAYERS.map(voiceOf));
  assert.ok(voices.size >= 10, `${voices.size} voices`);
  for (const p of HOUSE_PLAYERS) for (const phase of ['before', 'during', 'after'] as const) {
    for (let i = 0; i < 5; i++) {
      const line = lineFor(p.name, phase, ['gus_gotit', 'mara_mahj'], rand);
      if (line === null) continue;
      assert.ok(line.length > 0 && line.length <= 200);
      assert.doesNotMatch(line, /\{|\}/, 'placeholders filled');
      assert.doesNotMatch(line, /\bbot\b/i);
    }
  }
});

test('the chat is busiest during the event, and a bigger field talks more', () => {
  assert.equal(phaseAt(8 * 60), 'quiet');
  assert.equal(phaseAt(30), 'before');
  assert.equal(phaseAt(-10), 'during');
  assert.equal(phaseAt(-90), 'after');
  const names = HOUSE_PLAYERS.map(p => p.name);
  const count = (field: string[], phase: 'before' | 'during') => {
    const rand = mulberry32(9); let n = 0;
    for (let i = 0; i < 600; i++) n += speakers(field, phase, 0.5, rand).length;
    return n;
  };
  assert.ok(count(names.slice(0, 20), 'during') > 2 * count(names.slice(0, 20), 'before'));
  assert.ok(count(names.slice(0, 30), 'during') > count(names.slice(0, 10), 'during'));
});

test('replies: "are you a bot" gets a joke that neither admits it nor claims to be human', () => {
  assert.equal(replyKind('are you guys bots?'), 'bot');
  assert.equal(replyKind('hi all'), 'hi');
  assert.equal(replyKind('good luck everyone'), 'gl');
  assert.equal(replyKind('how do flowers score?'), 'question');
  const rand = mulberry32(1);
  for (let i = 0; i < 30; i++) {
    const r = replyFor('bot', 'Mei', rand);
    assert.doesNotMatch(r, /\b(i am|i'm|im) (a )?(bot|human|real person|not a bot)\b/i);
  }
});

test('the chatter posts house lines in the evening and answers a real player, not older messages', async () => {
  const backend = new MemoryBackend();
  const start = Date.UTC(2027, 0, 10, 3);
  let now = start - 5 * 60000;
  backend.nightly = { seed: 77, startAt: start };
  backend.chat.push({ id: 1, name: 'Old', body: 'hi from before', player: true });
  const timers: (() => void)[] = [];
  const chatter = new HouseChatter(backend, {
    now: () => now, rand: mulberry32(5), log: () => {}, later: (_ms, fn) => timers.push(fn),
    field: () => HOUSE_PLAYERS.slice(0, 25).map(p => p.name),
  });
  await chatter.tick();
  backend.chat.push({ id: backend.chat.length + 1, name: 'Mei', body: 'hi everyone', player: true });
  for (let i = 0; i < 20; i++) { now += 30000; await chatter.tick(); }
  for (const fn of timers.splice(0)) fn();
  await new Promise(r => setTimeout(r, 10));
  const house = backend.chat.filter(m => !m.player);
  assert.ok(house.length >= 3, `${house.length} house lines`);
  assert.ok(house.some(m => m.body.includes('Mei')), 'Mei got a hello back');
  assert.ok(!house.some(m => m.body.includes('Old')), 'messages from before the server started get no reply');
});
