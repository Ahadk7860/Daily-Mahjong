// The ad landing page (/go/): the hand-off address, and the wording rules for its copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handoff, gamePath, friendly } from '../../go/go-model.js';

const html = readFileSync(new URL('../../go/index.html', import.meta.url), 'utf8');

test('a new account goes to the welcome, then to the game the ad was about', () => {
  assert.equal(gamePath('hk'), '/play/');
  assert.equal(gamePath('am'), '/american/');
  assert.equal(gamePath(''), '/lobby/');
  const url = new URL(handoff(new URLSearchParams('ad=a3'), 'https://cloudmahjong.com', 'am'));
  assert.equal(url.pathname, '/welcome/');
  assert.equal(url.searchParams.get('next'), '/american/');
});

test('the ad tags travel with the emailed link, so the computer that opens it is credited to the ad', () => {
  const from = new URLSearchParams('ad=h2&utm_source=meta&utm_medium=paid&utm_campaign=123&utm_content=456&fbclid=AbCdEf&other=x');
  const url = new URL(handoff(from, 'https://cloudmahjong.com', 'hk'));
  assert.equal(url.searchParams.get('utm_source'), 'meta');
  assert.equal(url.searchParams.get('utm_medium'), 'paid');
  assert.equal(url.searchParams.get('utm_campaign'), '123');
  assert.equal(url.searchParams.get('utm_content'), '456');
  assert.equal(url.searchParams.get('fbclid'), '1', 'only that a click id was there, never the id');
  assert.equal(url.searchParams.has('other'), false);
  assert.equal(url.searchParams.has('ad'), false);
});

test('no tags, no invented tags; long values are cut', () => {
  const plain = new URL(handoff(new URLSearchParams(''), 'https://x.test', ''));
  assert.deepEqual([...plain.searchParams.keys()], ['next']);
  const long = new URL(handoff(new URLSearchParams('utm_source=' + 'a'.repeat(500)), 'https://x.test', ''));
  assert.equal(long.searchParams.get('utm_source').length, 120);
});

test('sign-in errors read as plain sentences', () => {
  assert.match(friendly({ code: 'over_email_send_rate_limit' }), /few minutes/);
  assert.equal(friendly({ code: 'something_else' }), null);
  assert.equal(friendly(null), null);
});

// What a visitor can read: tags, styles, comments and the script's own code taken out, but the
// ad headlines and sentences inside the script kept.
const strings = [...html.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map((m) => m[1]).join('\n');
const visible = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<style>[\s\S]*?<\/style>/g, '')
  .replace(/<script>[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ') + '\n' + strings;

test('wording rules: no phone play, no "bot", no money or prize words, no "18+"', () => {
  for (const banned of [/\bbots?\b/i, /\bcash\b/i, /\bmoney\b/i, /\bprizes?\b/i, /\$\d/, /\b18\s*\+/, /\b18 or older\b/i, /\bgambl/i, /\bbet(s|ting)?\b/i, /\bwager/i, /\bwin(nings)? (real|big)\b/i]) {
    assert.doesNotMatch(visible, banned);
  }
  // Nothing may suggest that an empty seat is filled by someone the player did not invite.
  assert.doesNotMatch(visible, /\bfill(s|ed|ing)?\b[^.]*\bseats?\b/i);
  assert.doesNotMatch(visible, /short a player/i);
  // The phone is only ever where you make the account; play is "on your computer".
  assert.doesNotMatch(visible, /play(ing)? on (your|a|any) (phone|mobile|tablet)/i);
  assert.doesNotMatch(visible, /\b(mobile|iphone|android|app store)\b/i);
  assert.match(visible, /on your computer/i);
});

test('both games are named, Hong Kong first', () => {
  const hk = visible.indexOf('Hong Kong');
  const am = visible.indexOf('American');
  assert.ok(hk >= 0 && am > hk);
  assert.match(visible, /Hong Kong and American Mahjong/);
});

test('every ad has a headline, and each photo ad has its picture', () => {
  for (const key of ['h1', 'h2', 'h3', 'a1', 'a2', 'a3', 'a4', 'a5']) assert.match(html, new RegExp(`\\b${key}: \\{ game: '(hk|am)'`));
  for (const img of html.matchAll(/img: '([a-z0-9]+)'/g)) {
    assert.ok(readFileSync(new URL(`../../assets/go/${img[1]}.webp`, import.meta.url)).length > 1000);
  }
});

test('the page stays light: one file, no blocking script or stylesheet, not indexed', () => {
  assert.doesNotMatch(html, /<link rel="stylesheet"/);
  assert.doesNotMatch(html, /<script[^>]+src=/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /window\.CM_GO_SIGNUP="\/build\/go\/signup-[A-Z0-9]+\.js"/);
  assert.ok(html.length < 30000, `page is ${html.length} bytes`);
});
