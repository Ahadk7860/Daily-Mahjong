// Run: node --test tests/account/front-redirect.test.mjs
// Signed-in players never see the front page: the inline check in index.html sends them to Home
// before it paints, sign-in links come back to Home, and Home sends anyone signed out back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { authReturnUrl } from '../../lib/account/config.js';
import { landingUrl } from '../../lib/tonight-model.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('cmToHome'));
const head = html.slice(0, html.indexOf('</head>'));

const SB = 'sb-jmrtabokpufywnqryojw-auth-token';
function open(url, saved = {}) {
  const u = new URL(url, 'https://cloudmahjong.com');
  const m = new Map();
  const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)),
    key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
  for (const [k, v] of Object.entries(saved)) storage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
  const went = [];
  const location = { search: u.search, hash: u.hash, pathname: u.pathname, replace: (to) => went.push(to) };
  const window = { location, localStorage: storage };
  vm.runInNewContext(inline, { window, URLSearchParams });
  return { went: went[0] ?? null, window };
}
const member = { [SB]: { access_token: 'jwt', user: { id: 'u1', is_anonymous: false } } };

test('the check runs first in <head>, before any stylesheet or picture loads', () => {
  assert.ok(inline, 'index.html has the inline Home check');
  assert.ok(head.indexOf('cmToHome') < head.indexOf('rel="stylesheet"'), 'runs before the stylesheets');
  assert.ok(head.indexOf('cmToHome') < head.indexOf('rel="preload" as="image"'), 'runs before the hero preload');
});

test('signed-out visitors and guests see the front page', () => {
  assert.equal(open('/').went, null);
  assert.equal(open('/', { [SB]: { user: { id: 'g', is_anonymous: true } } }).went, null);
  assert.equal(open('/', { [SB]: 'not json' }).went, null);
});

test('a signed-in player goes to Home, from the saved session or the Home flag', () => {
  assert.equal(open('/', member).went, '/home/');
  assert.equal(open('/', { 'cm:home': '1' }).went, '/home/');
  assert.equal(open('/index.html', member).went, '/home/');
  assert.equal(open('/?utm_source=ig&fbclid=x', member).went, '/home/?utm_source=ig&fbclid=x');
});

test('a sign-in returning to the front page is carried on to Home with its tokens', () => {
  assert.equal(open('/?code=abc').went, '/home/?code=abc');
  assert.equal(open('/#access_token=a&refresh_token=b&type=magiclink').went,
    '/home/#access_token=a&refresh_token=b&type=magiclink');
});

test('the front page stays for ?landing, failed links and section links', () => {
  assert.equal(open('/?landing', member).went, null);
  assert.equal(open('/?error=access_denied&error_code=otp_expired', member).went, null);
  assert.equal(open('/#error=access_denied&error_code=otp_expired').went, null);
  assert.equal(open('/#learn', member).went, null);
  assert.equal(open('/?hero=club', member).went, null, 'design preview links still work');
});

test('the check is exposed so the menu can re-run it once sign-in is confirmed', () => {
  const { window } = open('/');
  assert.equal(typeof window.cmToHome, 'function');
  const site = readFileSync(new URL('../../site-nav.js', import.meta.url), 'utf8');
  assert.match(site, /signedIn && !state\.cached\) globalThis\.cmToHome\?\.\(\)/);
});

test('sign-in links come back to the Play page, except from the table and tournaments', () => {
  const at = (pathname) => authReturnUrl({ origin: 'https://cloudmahjong.com', pathname });
  assert.equal(at('/'), 'https://cloudmahjong.com/lobby/');
  assert.equal(at('/account/'), 'https://cloudmahjong.com/lobby/');
  assert.equal(at('/learn/hong-kong/'), 'https://cloudmahjong.com/lobby/');
  assert.equal(at('/play/'), 'https://cloudmahjong.com/play/');
  assert.equal(at('/tournaments/'), 'https://cloudmahjong.com/tournaments/');
  assert.equal(at('/players/'), 'https://cloudmahjong.com/lobby/');
});

test('Home sends signed-out visitors to the front page, keeping a link error to show', () => {
  assert.equal(landingUrl({ search: '', hash: '' }), '/?landing');
  assert.equal(landingUrl({ search: '', hash: '#error=access_denied&error_code=otp_expired&error_description=gone' }),
    '/?landing&error=access_denied&error_code=otp_expired&error_description=gone');
  // The front page never sends a ?landing visit back, so a stale session cannot loop.
  assert.equal(open(landingUrl({ search: '', hash: '' }), member).went, null);
});

test('Home is gone: /home/ (where the front page and old links send players) redirects to the Play page', () => {
  const vercel = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
  for (const source of ['/home', '/home/', '/home/:path*']) {
    const r = vercel.redirects.find((x) => x.source === source);
    assert.ok(r, source);
    assert.equal(r.destination, '/lobby/');
  }
  const flat = readFileSync(new URL('../../_redirects', import.meta.url), 'utf8');
  assert.match(flat, /^\/home\/\s+\/lobby\/\s+301$/m);
  assert.match(flat, /^\/home\/\*\s+\/lobby\/\s+301$/m);
  const nav = readFileSync(new URL('../../site-nav.js', import.meta.url), 'utf8');
  assert.doesNotMatch(nav, /'\/home\/'/, 'the rail and menu no longer link to Home');
});
