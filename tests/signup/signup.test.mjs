// Sign-up v2: the play gate (lib/require-account.js) and the helpers behind /join/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { suggestUsername, withNumber, HEARD_FROM, LEVELS } from '../../lib/notify/signup.js';

function loadGate({ host = 'cloudmahjong.com', path = '/', search = '', storage = {} } = {}) {
  const store = new Map(Object.entries(storage));
  const location = { hostname: host, origin: `https://${host}`, pathname: path, search, hash: '',
    href: `https://${host}${path}${search}`, replace(to) { this.replaced = to; } };
  const ctx = {
    location, URL, URLSearchParams,
    localStorage: { get length() { return store.size; }, key: (i) => [...store.keys()][i], getItem: (k) => store.get(k) ?? null },
    document: { currentScript: null, addEventListener() {}, documentElement: { style: {} } },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(readFileSync(new URL('../../lib/require-account.js', import.meta.url), 'utf8'), ctx);
  return { gate: ctx.cloudMahjongGate, location };
}

const signedIn = { 'sb-abc-auth-token': JSON.stringify({ refresh_token: 'r', user: { id: 'u1', is_anonymous: false } }) };
const guest = { 'sb-abc-auth-token': JSON.stringify({ refresh_token: 'r', user: { id: 'g1', is_anonymous: true } }) };

test('every way to play needs an account; learning and browsing do not', () => {
  const { gate } = loadGate();
  for (const p of ['/play/', '/play/?quick', '/new', '/r/ABCD', '/tournaments/?join', '/american/play/', '/american/play/?new']) {
    assert.equal(gate.needsAccount(p), true, p);
  }
  for (const p of ['/play/?guide', '/tournaments/', '/learn/', '/lobby/', '/', 'https://example.com/play/']) {
    assert.equal(gate.needsAccount(p), false, p);
  }
});

test('only a full account counts; guests are sent to sign up', () => {
  assert.equal(loadGate({ storage: signedIn }).gate.hasFullAccount(), true);
  assert.equal(loadGate({ storage: guest }).gate.hasFullAccount(), false);
  assert.equal(loadGate().gate.hasFullAccount(), false);
  const { gate, location } = loadGate({ path: '/play/', search: '?quick' });
  assert.equal(gate.requirePage(), false);
  assert.equal(location.replaced, '/join/?next=%2Fplay%2F%3Fquick');
  assert.equal(loadGate({ path: '/play/', search: '?guide' }).gate.requirePage(), true);
  assert.equal(loadGate({ host: 'localhost', path: '/play/' }).gate.requirePage(), true);
});

test('the return address stays on this site', () => {
  const { gate } = loadGate();
  assert.equal(gate.safeNext('/r/ABCD'), '/r/ABCD');
  assert.equal(gate.safeNext('//evil.example'), '/lobby/');
  assert.equal(gate.safeNext('https://evil.example'), '/lobby/');
  assert.equal(gate.safeNext('/join/?next=/x'), '/lobby/');
});

test('username suggestions follow the database rule', () => {
  assert.equal(suggestUsername({ fullName: 'Mei Wong' }), 'Mei-Wong');
  assert.equal(suggestUsername({ fullName: 'José  Núñez' }), 'Jose-Nunez');
  assert.equal(suggestUsername({ fullName: '王美', email: 'mei.wong_88@example.com' }), 'mei-wong-88');
  assert.equal(suggestUsername({ fullName: 'Alexandria Montgomery-Smith' }), 'Alexandria-Montg');
  assert.equal(suggestUsername({}), null);
  const rule = /^(?=.{1,16}$)[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/;
  assert.match(withNumber('Alexandria-Montg', 42), rule);
  assert.equal(withNumber('Mei', 7), 'Mei-7');
});

test('answers match the database checks', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261214300000_signup_code_onboarding.sql', import.meta.url), 'utf8');
  for (const [key] of HEARD_FROM) assert.ok(sql.includes(`'${key}'`), key);
  assert.deepEqual(LEVELS.map(([k]) => k), ['new', 'casual', 'experienced', 'expert']);
});
