// The chat panel's words must match what the table accepts: every phrase the engine knows has
// text to show, and the page offers no phrase the table would refuse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PHRASES, phraseText, messageText, seatLabel } from '../../play/chat.js';
import { CHAT_PHRASES } from '../../rules/engine.js';

test('the panel and the table agree on the quick phrases', () => {
  assert.deepEqual(Object.keys(PHRASES).sort(), [...CHAT_PHRASES].sort());
  for (const q of CHAT_PHRASES) assert.ok(phraseText(q).length > 0, q);
});

test('a message shows its typed text, or its phrase, or nothing', () => {
  assert.equal(messageText({ text: 'hello <b>there</b>' }), 'hello <b>there</b>');
  assert.equal(messageText({ q: 'sikwu' }), '食糊!');
  assert.equal(messageText({ q: 'not-a-phrase' }), null);
  assert.equal(messageText({}), null);
  assert.equal(messageText(null), null);
});

test('seats are named by wind, and anyone else is watching', () => {
  assert.deepEqual([0, 1, 2, 3].map(seatLabel), ['East', 'South', 'West', 'North']);
  assert.equal(seatLabel(-1), 'Watching');
  assert.equal(seatLabel(undefined), 'Watching');
});
