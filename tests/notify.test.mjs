// Sign-up reminders: calendar file and link, welcome email, phone numbers, and the play gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { nightlyIcs, googleCalendarUrl, nextNight, pacificDate } from '../lib/calendar.js';
import { welcomeEmail, maskPhone, STRINGS, SMS } from '../lib/notify/welcome-email.js';
import { normalizePhone, metadataFor } from '../lib/notify/signup.js';

test('calendar: the .ics repeats daily at 7 PM Pacific and the committed file is current', () => {
  const ics = nightlyIcs();
  assert.match(ics, /DTSTART;TZID=America\/Los_Angeles:20261207T190000\r\n/);
  assert.match(ics, /DTEND;TZID=America\/Los_Angeles:20261207T200000\r\n/);
  assert.match(ics, /\r\nRRULE:FREQ=DAILY\r\n/);
  assert.match(ics, /BEGIN:VTIMEZONE[\s\S]*TZOFFSETTO:-0700[\s\S]*TZOFFSETTO:-0800/);
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `folded: ${line}`);
  assert.equal(readFileSync('calendar/nightly-7.ics', 'utf8'), ics, 'run npm run build');
});

test('calendar: next night and the Google link', () => {
  // 7 Dec 2026 noon Pacific = 20:00 UTC; 8:30 PM Pacific = 04:30 UTC next day.
  assert.equal(nextNight(new Date('2026-12-07T20:00:00Z')), '2026-12-07');
  assert.equal(nextNight(new Date('2026-12-08T04:30:00Z')), '2026-12-08');
  assert.deepEqual(pacificDate(new Date('2026-07-01T01:30:00Z')), { day: '2026-06-30', hour: 18 });
  const u = new URL(googleCalendarUrl(new Date('2026-12-07T20:00:00Z')));
  assert.equal(u.searchParams.get('dates'), '20261207T190000/20261207T200000');
  assert.equal(u.searchParams.get('ctz'), 'America/Los_Angeles');
  assert.equal(u.searchParams.get('recur'), 'RRULE:FREQ=DAILY');
});

test('welcome email: three languages, calendar and text blocks, escaping', () => {
  for (const lang of Object.keys(STRINGS)) {
    const m = welcomeEmail({ name: 'Mei-Wong', email: 'mei@example.com', lang, calendar: true, phone: '+14155550123' });
    assert.equal(m.lang, lang);
    assert.ok(m.subject.includes('Mei-Wong'));
    assert.ok(m.html.includes(STRINGS[lang].calOnTitle) && m.html.includes(STRINGS[lang].smsTitle));
    assert.ok(m.html.includes('(415) •••-0123') && !m.html.includes('5550123'), 'the number is masked');
    assert.ok(m.text.includes('https://cloudmahjong.com/tournaments/?join=tonight'));
    assert.ok(SMS[lang].confirm.includes('STOP') && SMS[lang].nightly.includes('STOP'));
  }
  const plain = welcomeEmail({ name: 'GuestAb12cd', email: 'a<b>@x.com', calendar: false });
  assert.ok(plain.subject.includes('friend'), 'generated guest names are not used');
  assert.ok(plain.html.includes(STRINGS.en.calOffTitle) && !plain.html.includes(STRINGS.en.smsTitle));
  assert.ok(plain.html.includes('a&lt;b&gt;@x.com') && !plain.html.includes('a<b>@'));
  assert.equal(welcomeEmail({ email: 'x@y.z', lang: 'fr' }).lang, 'en');
  assert.equal(maskPhone('+447700900123'), '+44 ••• 0123');
});

test('phone numbers become +E.164', () => {
  assert.equal(normalizePhone('(415) 555-0123'), '+14155550123');
  assert.equal(normalizePhone('1 415 555 0123'), '+14155550123');
  assert.equal(normalizePhone('+44 7700 900123'), '+447700900123');
  assert.equal(normalizePhone('555-0123'), null);
  assert.equal(normalizePhone(''), null);
  assert.equal(normalizePhone('+0123456789'), null);
  assert.deepEqual(metadataFor({ sms: false, phone: '+1', calendar: true, lang: 'en', consent: 'x' }, '/play/'),
    { signup_prefs: { sms: false, phone: null, calendar: true, lang: 'en', consent: null }, signup_next: '/play/' });
});

// lib/require-account.js in a pretend browser.
function gate({ href = 'https://cloudmahjong.com/', storage = {}, page = false } = {}) {
  const listeners = [];
  const loc = new URL(href);
  const location = { get href() { return loc.href; }, set href(v) { location.went = v; }, replace(v) { location.went = v; },
    origin: loc.origin, pathname: loc.pathname, search: loc.search, hash: loc.hash, hostname: loc.hostname, went: null };
  const localStorage = { get length() { return Object.keys(storage).length; }, key: (i) => Object.keys(storage)[i], getItem: (k) => storage[k] ?? null };
  const document = { currentScript: page ? { getAttribute: () => 'page' } : null, documentElement: { style: {} },
    addEventListener: (type, fn) => listeners.push(fn) };
  const ctx = { location, localStorage, document, URL, URLSearchParams };
  ctx.globalThis = ctx;
  vm.runInNewContext(readFileSync('lib/require-account.js', 'utf8'), ctx);
  return { api: ctx.cloudMahjongGate, location, listeners };
}
const ACCOUNT = { 'sb-x-auth-token': JSON.stringify({ refresh_token: 'r', user: { is_anonymous: false } }) };
const GUEST = { 'sb-x-auth-token': JSON.stringify({ refresh_token: 'r', user: { is_anonymous: true } }) };

test('gate: which links need an account', () => {
  const { api } = gate();
  for (const h of ['/play/', 'play/', '/play/?room=AB12', '/new', '/r/AB12', '/tournaments/?join=tonight', '/table/'])
    assert.ok(api.needsAccount(h), h);
  for (const h of ['/tournaments/', '/learn/', '/play/assets/x.webp', 'https://other.site/play/', '/#play'])
    assert.ok(!api.needsAccount(h), h);
  assert.equal(api.safeNext('//evil.com'), '/home/');
  assert.equal(api.safeNext('https://evil.com'), '/home/');
  assert.equal(api.safeNext('/join/?next=/x'), '/home/');
  assert.equal(api.joinUrl('/play/?room=AB12'), '/join/?next=%2Fplay%2F%3Froom%3DAB12');
});

test('gate: accounts, guests and the table page', () => {
  assert.ok(gate({ storage: ACCOUNT }).api.hasFullAccount());
  assert.ok(!gate({ storage: GUEST }).api.hasFullAccount(), 'a guest session is not an account');
  const out = gate({ href: 'https://cloudmahjong.com/play/?room=AB12', page: true });
  assert.equal(out.location.went, '/join/?next=%2Fplay%2F%3Froom%3DAB12');
  assert.equal(gate({ href: 'https://cloudmahjong.com/play/', page: true, storage: ACCOUNT }).location.went, null);
  assert.equal(gate({ href: 'http://localhost:8000/play/?seed=1', page: true }).location.went, null, 'local dev is let in');
  assert.ok(gate({ href: 'http://localhost:8000/play/?gate', page: true }).location.went, '?gate checks locally');
  assert.equal(gate({ href: 'https://cloudmahjong.com/play/?token=dev:a:A', page: true }).location.went, null);
  // A click on Practice while signed out goes to sign-up.
  const g = gate();
  assert.equal(g.listeners.length, 1);
  let prevented = false;
  const a = { hasAttribute: () => false, getAttribute: () => '/play/' };
  g.listeners[0]({ target: { closest: () => a }, button: 0, preventDefault: () => { prevented = true; }, stopImmediatePropagation() {} });
  assert.ok(prevented);
  assert.equal(g.location.went, '/join/?next=%2Fplay%2F');
});
