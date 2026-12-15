// Tonight's tournament chat: house players' voices, pace by time of night, and replies to real players.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '@daily-mahjong/engine';
import { HOUSE_PLAYERS } from '../src/house-players.ts';
import { HouseChatter, NightLines, lineFor, normalLine, phaseAt, replyFor, replyKind, speakers, templateOf, voiceOf } from '../src/house-chat.ts';
import { COMMON_LINES, REPLY_LINES, VOICE_LINES } from '../src/house-chat-lines.ts';
import { houseCount, houseRoster } from '../src/house.ts';
import { MemoryBackend } from '../src/backend.ts';

test('every house player has a voice and can speak in every phase, never calling themselves a bot', () => {
  const rand = mulberry32(3);
  const voices = new Set(HOUSE_PLAYERS.map(voiceOf));
  assert.ok(voices.size >= 10, `${voices.size} voices`);
  for (const p of HOUSE_PLAYERS) for (const phase of ['before', 'during', 'after'] as const) {
    for (let i = 0; i < 5; i++) {
      const got = lineFor(p.name, phase, ['gus_gotit', 'mara_mahj'], rand);
      if (got === null) continue;
      const line = got.text;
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
    const r = replyFor('bot', 'Mei', rand)!.text;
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

// Every line a house player can post: voice pools, shared pools, replies and each player's own line.
const EVERY_LINE = [
  ...Object.entries(VOICE_LINES).flatMap(([v, ph]) => Object.entries(ph).flatMap(([k, xs]) => xs.map(t => [`${v}.${k}`, t] as const))),
  ...Object.entries(COMMON_LINES).flatMap(([k, xs]) => xs.map(t => [`common.${k}`, t] as const)),
  ...Object.entries(REPLY_LINES).flatMap(([k, xs]) => xs.map(t => [`reply.${k}`, t] as const)),
  ...HOUSE_PLAYERS.map(p => [`own.${p.name}`, p.line] as const),
];

test('no two lines anywhere in the pools are the same (ignoring case, punctuation and emoji), and none says "bot"', () => {
  const seen = new Map<string, string>();
  for (const [where, t] of EVERY_LINE) {
    const n = normalLine(t.replace(/\{(other|user)\}/g, 'someone'));
    assert.ok(n.length > 0, `${where}: "${t}" is empty once cleaned`);
    assert.ok(!seen.has(n), `duplicate line "${t}" in ${where} and ${seen.get(n)}`);
    seen.set(n, where);
    assert.doesNotMatch(t, /bot/i, `${where}: "${t}"`);
    assert.ok(t.length <= 120, `${where}: too long`);
  }
});

test('the pools are big: each voice has many lines per phase, and replies have many of each kind', () => {
  for (const [v, ph] of Object.entries(VOICE_LINES)) for (const [k, xs] of Object.entries(ph)) {
    assert.ok(xs.length >= (v === 'minimal' || v === 'formal' ? 10 : 12), `${v}.${k}: only ${xs.length}`);
  }
  for (const [k, xs] of Object.entries(COMMON_LINES)) assert.ok(xs.length >= 35, `common.${k}: only ${xs.length}`);
  for (const [k, xs] of Object.entries(REPLY_LINES)) assert.ok(xs.length >= 20, `reply.${k}: only ${xs.length}`);
});

test('a posted line is matched back to its template (for picking up after a restart)', () => {
  assert.equal(templateOf('gg mara_mahj you cooked'), 'gg {other} you cooked');
  assert.equal(templateOf('hey Mei 👋'), 'hey {user} 👋');
  assert.equal(templateOf('brought tea and dumplings, im set'), 'brought tea and dumplings, im set');
  assert.equal(templateOf('something nobody wrote'), null);
});

// A whole chat day with the biggest field: a run of the chatter from early morning to past midnight, with
// real players chatting too, and a restart in the middle of the evening.
test('a whole night of chat: no line twice, no template twice, no player repeating, nothing back to back', async () => {
  for (const seed of [31 + 16 * 20, 600 + 15, 20]) {           // up to 30 house players by the start
    const backend = new MemoryBackend();
    const start = Date.UTC(2027, 0, 10, 3);                    // 7 PM in Los Angeles
    let now = Date.UTC(2027, 0, 9, 8, 5);                      // just after midnight there
    backend.nightly = { seed, startAt: start };
    const pending: { at: number; fn: () => void }[] = [];
    const rand = mulberry32(seed);
    const host = {
      now: () => now, rand, log: () => {}, later: (ms: number, fn: () => void) => { pending.push({ at: now + ms, fn }); },
      field: (s: number, startAt: number, at: number) => houseRoster(s, houseCount(s, startAt, at)).map(p => p.name),
    };
    let chatter = new HouseChatter(backend, host);
    const talkers = ['Mei', 'Jon', 'Ana', 'Raj'];
    const says = ['hi all', 'good luck everyone', 'are you guys bots?', 'how do flowers score?', 'that was close', 'hey', 'gl', 'lol'];
    let n = 0;
    const end = Date.UTC(2027, 0, 10, 7, 55);                  // just before midnight in Los Angeles
    for (; now < end; now += 30000) {
      for (const p of pending.filter(p => p.at <= now)) { pending.splice(pending.indexOf(p), 1); p.fn(); }
      if (n++ % 40 === 0) backend.chat.push({ id: backend.chat.length + 1, name: talkers[n % 4], body: says[n % says.length], player: true });
      if (now === start + 30 * 60000) chatter = new HouseChatter(backend, host);   // a deploy mid-event
      await chatter.tick();
    }
    for (const p of pending.splice(0)) p.fn();
    await new Promise(r => setTimeout(r, 10));
    const house = backend.chat.filter(m => !m.player);
    assert.ok(house.length >= 150, `seed ${seed}: a lively night (${house.length} lines)`);
    const bodies = house.map(m => normalLine(m.body));
    const dupes = bodies.filter((b, i) => bodies.indexOf(b) !== i);
    assert.deepEqual(dupes, [], `seed ${seed}: lines said twice`);
    const keys = house.map(m => templateOf(m.body));
    assert.ok(keys.every(k => k !== null), 'every line comes from the pools');
    assert.equal(new Set(keys).size, keys.length, `seed ${seed}: a phrase was used twice`);
    for (let i = 1; i < house.length; i++) assert.notEqual(keys[i], keys[i - 1]);
  }
});

test('a new chat day starts fresh, and lines already in today\'s chat are not picked again', () => {
  const night = new NightLines();
  night.roll('2027-01-09');
  const p = HOUSE_PLAYERS.find(x => voiceOf(x) === 'minimal')!;
  const rand = mulberry32(2);
  const got = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const l = lineFor(p.name, 'after', ['mara_mahj'], rand, night);
    if (!l) continue;
    assert.ok(!got.has(l.key), `"${l.text}" again`);
    got.add(l.key); night.use(l.key, l.text);
  }
  assert.ok(got.size >= VOICE_LINES.minimal.after.length, 'used every line once, then went quiet');
  assert.equal(lineFor(p.name, 'after', ['mara_mahj'], rand, night), null);
  assert.equal(night.roll('2027-01-10'), true);
  assert.ok(lineFor(p.name, 'after', ['mara_mahj'], rand, night));
});
