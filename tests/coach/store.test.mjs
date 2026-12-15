import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAGS, hookText, summarize, overview, saveHand, setSaved, loadHands, mergeHands, resultText, slipCount, MAX_HANDS, MAX_SAVED, HANDS_KEY } from '../../coach/store.js';
import { mustJoin, savedSession, offerUrl } from '../../coach/access.js';

const sum = (over = {}) => ({ accuracy: 80, n: 12, counts: { best: 8, good: 1, inaccuracy: 2, mistake: 1, blunder: 0 },
  result: { type: 'win', won: false, dealtIn: false, winner: 2, selfDraw: false, faan: 3, delta: 0 }, away: 2, summary: '', tags: { slower: 2, danger: 1 }, ...over });
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), key: (i) => [...m.keys()][i], get length() { return m.size; } }; };

test('the hook says "only X tiles from winning" just when X is small', () => {
  assert.equal(hookText(sum({ away: 1 })).title, 'You were only 1 tile from winning.');
  assert.equal(hookText(sum({ away: 3 })).title, 'You were only 3 tiles from winning.');
  assert.equal(hookText(sum({ away: 4 })).title, 'Your coach spotted 3 moves that cost you this hand.');
  assert.doesNotMatch(hookText(sum({ away: 6 })).title, /tiles from winning/);
  for (const away of [1, 3, 5]) assert.match(hookText(sum({ away })).line, /^Would you like to learn more\?/);
  const clean = sum({ away: 5, counts: { best: 12, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 } });
  assert.equal(hookText(clean).title, 'This hand got away from you.');
  const won = sum({ away: 0, result: { type: 'win', won: true, faan: 4 } });
  assert.match(hookText(won).title, /^You won with 4 faan/);
});

test('summaries count slips by habit, and the overview ranks habits', () => {
  const review = { accuracy: 70, counts: { best: 1, good: 0, inaccuracy: 1, mistake: 1, blunder: 0 }, result: { won: false }, tilesFromWin: 2, summary: 's',
    decisions: [{ grade: 'best', tags: [] }, { grade: 'mistake', tags: ['slower', 'dealt-in'] }, { grade: 'inaccuracy', tags: ['slower'] }] };
  const s = summarize(review);
  assert.deepEqual(s.tags, { slower: 2 });
  assert.equal(s.away, 2);
  assert.equal(slipCount(s), 2);
  const hands = Array.from({ length: 10 }, (_, i) => ({ id: String(i), at: `2026-12-${10 + i}T00:00:00Z`, sum: sum({ accuracy: i < 5 ? 70 : 90 }) })).reverse();
  const o = overview(hands);
  assert.equal(o.hands, 10);
  assert.equal(o.accuracy, 80);
  assert.equal(o.habits[0].tag, 'slower');
  assert.equal(o.trend, 20);
  assert.equal(overview([]).accuracy, null);
});

test('the notebook keeps the newest hands, newest first, and merges other devices', () => {
  const storage = memory();
  for (let i = 0; i < MAX_HANDS + 5; i++) saveHand({ id: `h${i}`, at: new Date(2026, 0, 1, 0, i).toISOString(), log: {}, sum: sum() }, storage);
  const hands = loadHands(storage);
  assert.equal(hands.length, MAX_HANDS);
  assert.equal(hands[0].id, `h${MAX_HANDS + 4}`);
  saveHand({ ...hands[0], sum: sum({ accuracy: 1 }) }, storage);
  assert.equal(loadHands(storage).length, MAX_HANDS);
  assert.equal(loadHands(storage)[0].sum.accuracy, 1);
  storage.setItem(HANDS_KEY, 'not json');
  assert.deepEqual(loadHands(storage), []);
  const merged = mergeHands([{ id: 'a', at: '2026-01-02' }], [{ id: 'a', at: '2026-01-02', remote: true }, { id: 'b', at: '2026-01-03' }]);
  assert.deepEqual(merged.map((h) => h.id), ['b', 'a']);
  assert.equal(merged[1].remote, undefined);
});

test('hand lines name opponents by name', () => {
  const names = ['Jo', 'You', 'Leon', 'May'];
  assert.equal(resultText({ names, sum: sum() }), 'Leon won');
  assert.equal(resultText({ names, sum: sum({ result: { dealtIn: true, winner: 3 } }) }), 'Dealt in to May');
  assert.equal(resultText({ names, sum: sum({ result: { won: true, faan: 5 } }) }), 'Won, 5 faan');
  assert.equal(resultText({ names, sum: sum({ result: { type: 'draw' } }) }), 'Drawn hand');
});

test('the coach is open unless the members-only switch is on and the visitor is not a member', () => {
  assert.equal(mustJoin([{ required: false, member: false }]), false);
  assert.equal(mustJoin([{ required: true, member: false }]), true);
  assert.equal(mustJoin([{ required: true, member: true }]), false);
  assert.equal(mustJoin([{ membership_required: true, is_member: false }]), true);
  assert.equal(mustJoin([{ membership_required: false, is_member: false }]), false);
  assert.equal(mustJoin([]), false);
  assert.equal(offerUrl('/coach/#hand=1'), '/welcome/?offer&next=%2Fcoach%2F%23hand%3D1');
  const storage = memory();
  assert.equal(savedSession(storage), null);
  storage.setItem('sb-x-auth-token', JSON.stringify({ access_token: 't', expires_at: 2000, user: { id: 'u', is_anonymous: true } }));
  assert.equal(savedSession(storage), null);
  storage.setItem('sb-x-auth-token', JSON.stringify({ access_token: 't', expires_at: 2000, user: { id: 'u' } }));
  assert.deepEqual(savedSession(storage, 1000_000), { token: 't', userId: 'u', fresh: true });
  assert.equal(savedSession(storage, 1990_000).fresh, false);
});

test('saved replays outlive newer hands, and there is a limit to how many', () => {
  const storage = memory();
  const hand = (i) => ({ id: `h${i}`, at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(), log: {}, sum: sum() });
  saveHand(hand(0), storage);
  assert.equal(setSaved(hand(0), true, storage), 'ok');
  for (let i = 1; i <= MAX_HANDS + 5; i++) saveHand(hand(i), storage);
  const kept = loadHands(storage);
  assert.equal(kept.length, MAX_HANDS + 1);
  assert.equal(kept.find((h) => h.id === 'h0')?.saved, true);
  assert.equal(kept.some((h) => h.id === 'h1'), false);
  // Saving the same hand again (a fresh review) keeps the mark.
  saveHand(hand(0), storage);
  assert.equal(loadHands(storage).find((h) => h.id === 'h0').saved, true);
  // A hand this device never held can be saved too, and unsaved.
  assert.equal(setSaved(hand(500), true, storage), 'ok');
  assert.equal(setSaved(hand(500), false, storage), 'ok');
  assert.equal('saved' in loadHands(storage).find((h) => h.id === 'h500'), false);
  for (let i = 1000; i < 1000 + MAX_SAVED - 1; i++) assert.equal(setSaved(hand(i), true, storage), 'ok');
  assert.equal(setSaved(hand(3000), true, storage), 'full');
  // The account's copy says a hand is saved: the mark carries over.
  assert.equal(mergeHands([hand(7)], [{ ...hand(7), saved: true }])[0].saved, true);
});

test('American hands: own tags, hook and result wording, no faan', async () => {
  const { AmLocalDriver } = await import('../../packages/engine/src/american/index.ts');
  const { reviewAmHand, amReviewFacts } = await import('../../packages/engine/src/american/review.ts');
  const { isAmerican } = await import('../../coach/store.js');
  const names = ['You', 'Rosa', 'Leon', 'May'];
  for (const seed of [3, 11]) {
    const driver = new AmLocalDriver({ seat: 0, skill: 0, auto: true, speed: 0, seed, maxHands: 1 });
    await new Promise((done) => { driver.onMessage = (m) => { if (m.t === 'event' && m.ev.e === 'end') done(); }; driver.start?.(); });
    const log = driver.table.game.handLog();
    const review = reviewAmHand(log, 0, names);
    for (const d of review.decisions) for (const t of d.tags) if (t !== 'dealt-in') assert.ok(TAGS[t], `tag ${t} has a label`);
    const entry = { id: 'x', at: new Date().toISOString(), seat: 0, names, log, sum: summarize(review) };
    assert.equal(entry.sum.variant, 'american');
    assert.ok(isAmerican(entry));
    const hook = hookText(entry.sum);
    assert.doesNotMatch(`${hook.title} ${hook.line} ${resultText(entry)}`, /faan|undefined|null/);
    assert.match(String(amReviewFacts(review, names).game), /American/);
  }
});
