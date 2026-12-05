// The Supabase backend against a stand-in for Supabase's HTTP API: token
// checks against published keys, and the exact calls that create a game and
// record a hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { Game, mulberry32 } from '@daily-mahjong/engine';
import type { HandSummary } from '@daily-mahjong/engine';
import { SupabaseBackend, handRecord } from '../src/index.ts';
import { playHand } from '../../engine/test/helpers.ts';

const good = await generateKeyPair('ES256');
const other = await generateKeyPair('ES256');
const jwk = { ...(await exportJWK(good.publicKey)), kid: 'k1', alg: 'ES256', use: 'sig' };
const calls: { method: string; path: string; headers: Record<string, unknown>; body: unknown }[] = [];
let failNext = 0;

const http = createServer((req, res) => {
  let raw = '';
  req.on('data', d => { raw += d; });
  req.on('end', () => {
    const path = req.url!;
    const body = raw ? JSON.parse(raw) : null;
    if (!path.includes('jwks')) calls.push({ method: req.method!, path, headers: req.headers, body });
    const json = (code: number, data: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (path === '/auth/v1/.well-known/jwks.json') return json(200, { keys: [jwk] });
    if (failNext > 0) { failNext--; return json(503, { message: 'unavailable' }); }
    if (path.startsWith('/rest/v1/profiles')) return json(200, [{ display_name: 'Skyler' }]);
    if (path === '/rest/v1/games' && req.method === 'POST') return json(201, [{ id: '11111111-1111-1111-1111-111111111111' }]);
    if (path === '/rest/v1/game_seats') return json(201, []);
    if (path === '/rest/v1/rpc/record_hand') return json(200, { status: 'recorded', hand_id: 1 });
    if (path.startsWith('/rest/v1/games?id=eq.')) { res.writeHead(204); return res.end(); }
    json(404, { message: 'not found' });
  });
});
await new Promise<void>(r => http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
const backend = new SupabaseBackend({ url, serviceKey: 'service-key' });
test.after(() => { http.close(); http.closeAllConnections(); });

function sign(claims: Record<string, unknown> = {}, key = good.privateKey, opts: { iss?: string; aud?: string; exp?: string } = {}) {
  return new SignJWT({ role: 'authenticated', ...claims })
    .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
    .setSubject('sub' in claims ? claims.sub as string : 'user-1')
    .setIssuer(opts.iss ?? `${url}/auth/v1`)
    .setAudience(opts.aud ?? 'authenticated')
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '1h')
    .sign(key);
}

test('a session token is checked against the project keys, issuer, audience and expiry', async () => {
  assert.deepEqual(await backend.verify(await sign()), { id: 'user-1', name: 'Skyler', guest: false });
  assert.deepEqual(await backend.verify(await sign({ sub: 'anon-1', is_anonymous: true })), { id: 'anon-1', name: 'Skyler', guest: true });
  assert.equal(await backend.verify(await sign({}, other.privateKey)), null, 'signed by someone else');
  assert.equal(await backend.verify(await sign({}, good.privateKey, { iss: 'https://evil.example/auth/v1' })), null);
  assert.equal(await backend.verify(await sign({}, good.privateKey, { aud: 'anon' })), null);
  assert.equal(await backend.verify(await sign({}, good.privateKey, { exp: '-1m' })), null, 'expired');
  const token = await sign();
  assert.equal(await backend.verify(token.slice(0, -4) + 'AAAA'), null, 'tampered');
  assert.equal(await backend.verify(''), null);
  assert.equal(await backend.verify('dev:ann:Ann'), null, 'local-play tokens mean nothing here');
  // An unsigned token claiming to be anyone.
  const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: 'user-1', aud: 'authenticated', iss: `${url}/auth/v1` })).toString('base64url')}.`;
  assert.equal(await backend.verify(none), null);
});

test('legacy shared-secret tokens work only when the secret is configured', async () => {
  const secret = new TextEncoder().encode('a-long-shared-secret-for-legacy-projects');
  const legacy = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject('user-2').setIssuer(`${url}/auth/v1`).setAudience('authenticated').setExpirationTime('1h').sign(secret);
  assert.equal(await backend.verify(legacy), null);
  const withSecret = new SupabaseBackend({ url, serviceKey: 'service-key', jwtSecret: 'a-long-shared-secret-for-legacy-projects' });
  assert.equal((await withSecret.verify(legacy))?.id, 'user-2');
});

test('creating a game and recording a hand make the calls the database expects', async () => {
  calls.length = 0;
  const id = await backend.createGame({ kind: 'room', roomCode: 'K7QF2M', rules: { minFaan: 3 }, hostId: 'user-1',
    seats: [{ userId: 'user-1', botLevel: null }, { userId: null, botLevel: 3 }, { userId: null, botLevel: 3 }, { userId: null, botLevel: 3 }] });
  assert.equal(id, '11111111-1111-1111-1111-111111111111');
  assert.equal(calls[0].path, '/rest/v1/games');
  assert.equal(calls[0].headers.authorization, 'Bearer service-key');
  assert.equal(calls[0].headers.apikey, 'service-key');
  assert.deepEqual((calls[1].body as unknown[]).length, 4);

  // Play a real hand to its end and record it.
  const g = new Game({ seed: 7, minFaan: 0 });
  g.startHand(7);
  playHand(g, mulberry32(7));
  assert.equal(g.phase, 'over');
  const view = g.view(-1);
  const summary: HandSummary = { handNo: 1, log: g.handLog(), result: view.result!, deltas: g.result!.deltas.slice(), scores: g.scores.slice(), dealer: g.dealer, roundWind: g.roundWind, startedAt: 1765000000000, endedAt: 1765000240000 };
  const record = handRecord(id, summary);
  await backend.recordHand(record);
  const call = calls.at(-1)!;
  assert.equal(call.path, '/rest/v1/rpc/record_hand');

  // The argument names must match the SQL function exactly, or PostgREST will not find it.
  const sql = readFileSync(new URL('../../../supabase/migrations/20261205000300_games_and_stats.sql', import.meta.url), 'utf8');
  const signature = sql.slice(sql.indexOf('create function public.record_hand('), sql.indexOf(') returns jsonb'));
  const params = [...signature.matchAll(/^\s+(p_\w+)\s/gm)].map(m => m[1]).sort();
  assert.deepEqual(Object.keys(call.body as object).sort(), params);
  assert.match(record.p_seed_hash, /^[0-9a-f]{64}$/);
  assert.equal(record.p_deltas.length, 4);
  assert.equal(record.p_deltas.reduce((a, b) => a + b, 0), 0);
  const r = record.p_result;
  assert.ok(r.winner === null || (Number.isInteger(r.winner) && (r.winner as number) >= 0 && (r.winner as number) <= 3));
  if (r.winner !== null && !r.self_draw) assert.ok(Number.isInteger(r.discarder));

  await backend.finishGame(id, 'finished');
  assert.equal(calls.at(-1)!.method, 'PATCH');
});

test('a failed write throws, so the outbox keeps the hand', async () => {
  failNext = 1;
  await assert.rejects(backend.recordHand({ p_game_id: 'x', p_hand_no: 1, p_seed: '1', p_seed_hash: '', p_engine_version: '1', p_dealer: 0, p_round_wind: 0, p_actions: [], p_result: {}, p_deltas: [0, 0, 0, 0], p_started_at: '' }), /503/);
});
