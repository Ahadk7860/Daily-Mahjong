// Run: node --test tests/account/
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeSupabase, memoryStorage, fakeLocation } from './fake-supabase.mjs';
import { createAuth } from '../../lib/account/auth.js';
import { createProfiles, ageOn, validateDisplayName } from '../../lib/account/profiles.js';
import { deriveStats, createStats } from '../../lib/account/stats.js';
import { resolveConfig, PRODUCTION_CONFIG, LOCAL_SUPABASE_URL } from '../../lib/account/config.js';
import { verifyTurnstileToken } from '../../lib/account/turnstile-server.js';
import { createTokenSource } from '../../lib/account/turnstile.js';
import { toAccountError } from '../../lib/account/errors.js';

const GUEST = { access_token: 'g', user: { id: 'guest-1', is_anonymous: true } };
const FULL = { access_token: 'f', user: { id: 'user-1', is_anonymous: false } };
const names = (sb) => sb.calls.map((c) => c.name);
const page = (url = 'https://mahjong8.test/play') => ({
  location: fakeLocation(url), history: { state: null, replaceState(_, __, u) { this.url = u; } },
  storage: memoryStorage(),
});

test('first visit creates a guest with a captcha token', async () => {
  const sb = fakeSupabase();
  const auth = createAuth(sb, { ...page(), getCaptchaToken: async () => 'tok' });
  const state = await auth.ready();
  assert.equal(state.isGuest, true);
  const call = sb.calls.find((c) => c.name === 'auth.signInAnonymously');
  assert.deepEqual(call.args, { options: { captchaToken: 'tok' } });
});

test('existing session is reused, and ready({guest:false}) never creates one', async () => {
  const sb = fakeSupabase({ session: FULL });
  const state = await createAuth(sb, page()).ready();
  assert.equal(state.isGuest, false);
  assert.ok(!names(sb).includes('auth.signInAnonymously'));
  const sb2 = fakeSupabase();
  const s2 = await createAuth(sb2, page()).ready({ guest: false });
  assert.equal(s2.signedIn, false);
});

test('Google: guests link (keeping progress), signed-out visitors sign in', async () => {
  const sb = fakeSupabase({ session: GUEST });
  const auth = createAuth(sb, page());
  await auth.ready();
  await auth.signInWithGoogle();
  const link = sb.calls.find((c) => c.name === 'auth.linkIdentity');
  assert.deepEqual(link.args, { provider: 'google', options: { redirectTo: 'https://mahjong8.test/play' } });

  const sb2 = fakeSupabase();
  const auth2 = createAuth(sb2, page());
  await auth2.ready({ guest: false });
  await auth2.signInWithGoogle();
  assert.ok(names(sb2).includes('auth.signInWithOAuth'));
});

test('email link: guest attaches email; an existing email reports a conflict', async () => {
  const sb = fakeSupabase({ session: GUEST });
  const auth = createAuth(sb, page());
  await auth.ready();
  assert.deepEqual(await auth.sendEmailLink(' a@b.co '), { status: 'sent' });
  assert.deepEqual(sb.calls.find((c) => c.name === 'auth.updateUser').args[0], { email: 'a@b.co' });

  const sb2 = fakeSupabase({ session: GUEST, auth: { updateUser: () => ({ data: null,
    error: { code: 'email_exists', message: 'A user with this email address has already been registered' } }) } });
  const auth2 = createAuth(sb2, page());
  await auth2.ready();
  assert.deepEqual(await auth2.sendEmailLink('a@b.co'), { status: 'conflict' });
  await assert.rejects(auth2.sendEmailLink('nope'), { code: 'invalid_email' });
});

test('email link when signed out uses OTP with captcha', async () => {
  const sb = fakeSupabase();
  const auth = createAuth(sb, { ...page(), getCaptchaToken: async () => 'tok' });
  await auth.ready({ guest: false });
  await auth.sendEmailLink('a@b.co');
  const otp = sb.calls.find((c) => c.name === 'auth.signInWithOtp').args;
  assert.equal(otp.options.captchaToken, 'tok');
  assert.equal(otp.options.shouldCreateUser, true);
});

test('email code: signs in with the 6-digit code, the right kind for guests and new visitors', async () => {
  const sb = fakeSupabase();
  const auth = createAuth(sb, page());
  await auth.ready({ guest: false });
  await auth.sendEmailLink('a@b.co');
  await assert.rejects(auth.verifyEmailCode('a@b.co', '12'), { code: 'invalid_code' });
  const state = await auth.verifyEmailCode('a@b.co', '123 456');
  assert.deepEqual(sb.calls.find((c) => c.name === 'auth.verifyOtp').args, { email: 'a@b.co', token: '123456', type: 'email' });
  assert.equal(state.signedIn, true);
  assert.equal(state.isGuest, false);

  const sb2 = fakeSupabase({ session: GUEST });
  const auth2 = createAuth(sb2, page());
  await auth2.ready();
  await auth2.sendEmailLink('g@b.co');
  await auth2.verifyEmailCode('g@b.co', '654321');
  assert.equal(sb2.calls.find((c) => c.name === 'auth.verifyOtp').args.type, 'email_change');

  const sb3 = fakeSupabase({ auth: { verifyOtp: () => ({ data: null, error: { code: 'otp_expired', message: 'Token has expired or is invalid' } }) } });
  const auth3 = createAuth(sb3, page());
  await auth3.ready({ guest: false });
  await assert.rejects(auth3.verifyEmailCode('a@b.co', '111111'), { code: 'otp_expired' });
});

test('Google already linked elsewhere comes back as a conflict and the URL is cleaned', async () => {
  const p = page('https://mahjong8.test/play?room=K7QF2M&error=server_error&error_code=identity_already_exists&error_description=Identity+is+already+linked');
  const sb = fakeSupabase({ session: GUEST });
  const state = await createAuth(sb, p).ready();
  assert.equal(state.conflict, 'google');
  assert.equal(p.history.url, '/play?room=K7QF2M');
});

test('conflict flow: token saved as guest, merged after signing in', async () => {
  const p = page();
  const sb = fakeSupabase({ session: GUEST, rpc: { create_guest_merge_token: { data: 'secret', error: null },
    merge_guest_account: (args) => ({ data: { status: 'merged', seats_moved: 3, got: args.p_token }, error: null }) } });
  const auth = createAuth(sb, p);
  await auth.ready();
  assert.deepEqual(await auth.continueWithExistingAccount({ provider: 'google' }), { status: 'redirecting' });
  assert.ok(p.storage.getItem('mahjong8:pending-guest-merge'));

  // ...redirect back, now signed in to the existing account.
  const sb2 = fakeSupabase({ session: FULL, rpc: {
    merge_guest_account: (args) => ({ data: { status: 'merged', token: args.p_token }, error: null }) } });
  const state = await createAuth(sb2, p).ready();
  assert.deepEqual(state.merged, { status: 'merged', token: 'secret' });
  assert.equal(p.storage.getItem('mahjong8:pending-guest-merge'), null);
});

test('getAccessToken returns the JWT for the game server hello', async () => {
  const sb = fakeSupabase({ session: FULL });
  assert.equal(await createAuth(sb, page()).getAccessToken(), 'f');
  await assert.rejects(createAuth(fakeSupabase(), page()).getAccessToken(), { code: 'signed_out' });
});

test('profile errors map to stable codes', async () => {
  const sb = fakeSupabase({ session: FULL, tables: {
    profiles: { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "profiles_display_name_key"' } },
    profiles_private: { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "profiles_private_venmo_key"' } },
  } });
  const profiles = createProfiles(sb);
  await assert.rejects(profiles.updateProfile({ displayName: 'Taken-Name' }), { code: 'name_taken' });
  await assert.rejects(profiles.updateProfile({ displayName: 'n_o' }), { code: 'name_invalid' });
  await assert.rejects(profiles.updatePrivate({ venmoHandle: '@someone-else' }), { code: 'venmo_taken' });
  assert.throws(() => validateDisplayName('has space'), { code: 'name_invalid' });
  assert.equal(toAccountError({ code: '42501', message: 'guest accounts cannot do this' }).code, 'guest_not_allowed');
  assert.equal(toAccountError({ code: '42501', message: 'two-factor sign-in required' }).code, 'mfa_required');
});

test('importLocalSettings keeps account values and adds missing ones', async () => {
  let saved = { tileSet: 'neon' };
  const sb = fakeSupabase({ session: FULL, tables: {
    profiles: { data: { id: 'user-1', display_name: 'Bee', avatar: 'koi', is_guest: false }, error: null },
    profiles_private: (q) => {
      const upd = q.ops.find((o) => o[0] === 'update');
      if (upd) saved = upd[1].settings;
      return { data: { settings: saved, user_id: 'user-1' }, error: null };
    },
  } });
  const merged = await createProfiles(sb).importLocalSettings({ tileSet: 'after-dark', sound: false });
  assert.deepEqual(merged, { tileSet: 'neon', sound: false });
});

test('ageOn handles birthdays', () => {
  const today = new Date(Date.UTC(2026, 11, 5));
  assert.equal(ageOn('2008-12-05', today), 18);
  assert.equal(ageOn('2008-12-06', today), 17);
  assert.equal(ageOn('1990-01-01', today), 36);
});

test('deriveStats', async () => {
  const s = deriveStats({ hands: 10, wins: 4, self_draws: 1, deal_ins: 2, total_faan: 20,
                          biggest_faan: 8, points: '120', current_streak: 1, best_streak: 2 });
  assert.equal(s.winRate, 0.4);
  assert.equal(s.selfDrawRate, 0.25);
  assert.equal(s.averageFaan, 5);
  assert.equal(s.points, 120);
  assert.equal(deriveStats(null).winRate, 0);
  // Average faan divides by Hong Kong wins only: American wins score card points, not faan.
  assert.equal(deriveStats({ wins: 3, total_faan: 7, faan_wins: 1 }).averageFaan, 7);

  const sb = fakeSupabase({ session: FULL, rpc: { my_recent_hands: { data: [{ hand_id: 1, game_id: 'g',
    game_kind: 'room', hand_no: 1, seat: 0, delta: 96, won: true, self_draw: true, faan: 5,
    ended_at: '2026-12-05T00:00:00Z' }], error: null } } });
  const hands = await createStats(sb).getRecentHands({ limit: 5 });
  assert.equal(hands[0].delta, 96);
  assert.deepEqual(sb.calls.find((c) => c.name === 'rpc.my_recent_hands').args, { p_limit: 5, p_before: null });
});

test('resolveConfig: options > global', () => {
  globalThis.MAHJONG8_CONFIG = { supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon' };
  const c = resolveConfig({ supabaseAnonKey: 'override', redirectTo: 'https://a/b' });
  assert.equal(c.supabaseUrl, 'https://x.supabase.co');
  assert.equal(c.supabaseAnonKey, 'override');
  assert.equal(c.turnstileSiteKey, null);
  delete globalThis.MAHJONG8_CONFIG;
});

test('resolveConfig: falls back to the live project only when no URL is given', () => {
  const c = resolveConfig();
  assert.deepEqual([c.supabaseUrl, c.supabaseAnonKey, c.turnstileSiteKey],
    [PRODUCTION_CONFIG.supabaseUrl, PRODUCTION_CONFIG.supabaseAnonKey, PRODUCTION_CONFIG.turnstileSiteKey]);
  const local = resolveConfig({ supabaseUrl: LOCAL_SUPABASE_URL, supabaseAnonKey: 'local' });
  assert.equal(local.turnstileSiteKey, null);
  assert.equal(local.supabaseAnonKey, 'local');
});

test('verifyTurnstileToken checks success, action and hostname', async () => {
  const fetchOk = async (_url, init) => {
    assert.equal(init.body.get('secret'), 's');
    return { json: async () => ({ success: true, action: 'room', hostname: 'mahjong8.app' }) };
  };
  assert.deepEqual((await verifyTurnstileToken('t', { secret: 's', fetch: fetchOk,
    expectedAction: 'room', expectedHostnames: ['mahjong8.app'] })).ok, true);
  assert.equal((await verifyTurnstileToken('t', { secret: 's', fetch: fetchOk,
    expectedAction: 'auth' })).reason, 'action-mismatch');
  const fetchBad = async () => ({ json: async () => ({ success: false, 'error-codes': ['timeout-or-duplicate'] }) });
  assert.equal((await verifyTurnstileToken('t', { secret: 's', fetch: fetchBad })).reason, 'timeout-or-duplicate');
  assert.equal((await verifyTurnstileToken('', { secret: 's', fetch: fetchBad })).ok, false);
});

test('createTokenSource renders once, resets for each new token', async () => {
  const log = [];
  let params;
  const ts = {
    render(_c, p) { params = p; log.push('render'); return 'w1'; },
    reset() { log.push('reset'); },
    execute() { log.push('execute'); queueMicrotask(() => params.callback(`token-${log.length}`)); },
  };
  const get = createTokenSource({ siteKey: 'k', container: {}, turnstile: ts });
  const a = await get();
  const b = await get();
  assert.notEqual(a, b);
  assert.deepEqual(log, ['render', 'execute', 'reset', 'execute']);
  assert.equal(await createTokenSource({ siteKey: null })(), null);
});
