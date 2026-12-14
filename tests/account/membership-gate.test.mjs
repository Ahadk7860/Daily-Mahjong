// The members-only gate for Learn and practice against bots (lib/membership-gate.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offerUrl, savedSession, mustJoin, gateSkipped, checkMembership } from '../../lib/membership-gate.js';

const store = (entries) => {
  const keys = Object.keys(entries);
  return { length: keys.length, key: (i) => keys[i], getItem: (k) => entries[k] ?? null };
};

test('offer link comes back to the page', () => {
  assert.equal(offerUrl('/play/?guide=basics'), '/welcome/?offer&next=%2Fplay%2F%3Fguide%3Dbasics');
});

test('saved sign-in: players only, with freshness', () => {
  const now = 1_000_000_000_000;
  const s = (user, exp) => store({ other: 'x', 'sb-abc-auth-token': JSON.stringify({ access_token: 'tok', expires_at: exp, user }) });
  assert.deepEqual(savedSession(s({ id: 'u' }, now / 1000 + 3600), now), { token: 'tok', fresh: true });
  assert.deepEqual(savedSession(s({ id: 'u' }, now / 1000 + 10), now), { token: 'tok', fresh: false });
  assert.equal(savedSession(s({ id: 'g', is_anonymous: true }, now / 1000 + 3600), now), null);
  assert.equal(savedSession(store({}), now), null);
  assert.equal(savedSession(store({ 'sb-abc-auth-token': '{broken' }), now), null);
});

test('only a non-member is sent away, and only with the switch on', () => {
  assert.equal(mustJoin([{ required: false, member: false }]), false);
  assert.equal(mustJoin([{ required: true, member: true }]), false);
  assert.equal(mustJoin([{ required: true, member: false }]), true);
  assert.equal(mustJoin({ required: true, member: false }), true);
  assert.equal(mustJoin([]), false);
});

test('local development skips the gate unless ?gate', () => {
  assert.equal(gateSkipped({ hostname: 'localhost', search: '' }), true);
  assert.equal(gateSkipped({ hostname: 'site.test', search: '' }), true);
  assert.equal(gateSkipped({ hostname: 'localhost', search: '?gate' }), false);
  assert.equal(gateSkipped({ hostname: 'cloudmahjong.com', search: '' }), false);
});

test('asks membership_gate with the player token, or the public key when signed out', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push([url, init.headers.authorization]); return { ok: true, json: async () => [{ required: true, member: true }] }; };
  const exp = Date.now() / 1000 + 3600;
  assert.deepEqual(await checkMembership({ fetchImpl, storage: store({ 'sb-x-auth-token': JSON.stringify({ access_token: 'tok', expires_at: exp, user: {} }) }) }), [{ required: true, member: true }]);
  await checkMembership({ fetchImpl, storage: store({}) });
  assert.match(calls[0][0], /\/rest\/v1\/rpc\/membership_gate$/);
  assert.equal(calls[0][1], 'Bearer tok');
  assert.match(calls[1][1], /^Bearer sb_publishable_/);
});
