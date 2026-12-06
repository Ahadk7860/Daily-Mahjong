// Run: node --test tests/account/
// Email sign-in links: asked for without PKCE so they work in any browser, and finished from the
// tokens the link brings back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeSupabase, memoryStorage, fakeLocation } from './fake-supabase.mjs';
import { createAuth } from '../../lib/account/auth.js';
import { takeAuthRedirect, createSupabase, redirectFor } from '../../lib/account/client.js';
import { requestSignInLink, requestEmailChangeLink } from '../../lib/account/email-link.js';

const GUEST = { access_token: 'g', user: { id: 'guest-1', is_anonymous: true } };
const history = () => ({ state: null, url: null, replaceState(_, __, u) { this.url = u; } });
const page = (url = 'https://mahjong.test/') => ({
  location: fakeLocation(url), history: history(), storage: memoryStorage(),
});
const api = (reply = { status: 200, body: {} }) => {
  const calls = [];
  return {
    url: 'https://proj.supabase.co', key: 'pub-key', calls,
    fetch: async (url, init) => {
      calls.push({ url: new URL(url), init, body: JSON.parse(init.body) });
      return { ok: reply.status < 400, status: reply.status, json: async () => reply.body };
    },
  };
};

test('takeAuthRedirect: takes the tokens out of the hash and cleans the address bar', () => {
  const h = history();
  const r = takeAuthRedirect(
    fakeLocation('https://mahjong.test/home/?room=AB#access_token=aaa&refresh_token=rrr&type=magiclink&expires_in=3600'), h);
  assert.deepEqual(r.tokens, { access_token: 'aaa', refresh_token: 'rrr' });
  assert.equal(r.type, 'magiclink');
  assert.equal(r.error, null);
  assert.equal(h.url, '/home/?room=AB');
});

test('takeAuthRedirect: a used or expired link becomes an error, and the URL is cleaned', () => {
  const h = history();
  const r = takeAuthRedirect(fakeLocation(
    'https://mahjong.test/?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired#error=access_denied&error_code=otp_expired'), h);
  assert.equal(r.tokens, null);
  assert.deepEqual(r.error, { code: 'otp_expired', description: 'Email link is invalid or has expired' });
  assert.equal(h.url, '/');
});

test('takeAuthRedirect: leaves a Google ?code= for supabase-js and an ordinary page alone', () => {
  const h = history();
  const r = takeAuthRedirect(fakeLocation('https://mahjong.test/?code=abc'), h);
  assert.deepEqual(r, { tokens: null, error: null, type: null, code: true });
  assert.equal(h.url, null);
  const h2 = history();
  const plain = takeAuthRedirect(fakeLocation('https://mahjong.test/rules/#scoring'), h2);
  assert.deepEqual(plain, { tokens: null, error: null, type: null, code: false });
  assert.equal(h2.url, null);
});

test('createSupabase: the redirect is taken before the client is created', async () => {
  const h = history();
  const location = fakeLocation('https://mahjong.test/#access_token=aaa&refresh_token=rrr');
  let urlAtCreate = 'unset';
  const client = await createSupabase({
    supabaseUrl: 'https://proj.supabase.co', supabaseAnonKey: 'k', location, history: h,
    createClient: () => { urlAtCreate = h.url; return {}; },
  });
  assert.equal(urlAtCreate, '/');
  assert.deepEqual(redirectFor(client).tokens, { access_token: 'aaa', refresh_token: 'rrr' });
});

test('request: a sign-in link is asked for with no PKCE challenge', async () => {
  const a = api();
  await requestSignInLink(a, { email: 'a@b.co', redirectTo: 'https://mahjong.test/', captchaToken: 'tok' });
  const [call] = a.calls;
  assert.equal(call.url.pathname, '/auth/v1/otp');
  assert.equal(call.url.searchParams.get('redirect_to'), 'https://mahjong.test/');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers.apikey, 'pub-key');
  assert.deepEqual(call.body, { email: 'a@b.co', data: {}, create_user: true,
    gotrue_meta_security: { captcha_token: 'tok' } });
  assert.ok(!('code_challenge' in call.body));
});

test('request: an email change goes out as the signed-in user; errors keep their code', async () => {
  const a = api();
  await requestEmailChangeLink(a, { email: 'a@b.co', redirectTo: 'https://mahjong.test/', accessToken: 'jwt' });
  assert.equal(a.calls[0].url.pathname, '/auth/v1/user');
  assert.equal(a.calls[0].init.method, 'PUT');
  assert.equal(a.calls[0].init.headers.Authorization, 'Bearer jwt');
  assert.deepEqual(a.calls[0].body, { email: 'a@b.co' });

  const limited = api({ status: 429, body: { code: 'over_email_send_rate_limit', message: 'slow down' } });
  await assert.rejects(requestSignInLink(limited, { email: 'a@b.co' }), { code: 'over_email_send_rate_limit' });
  const old = api({ status: 422, body: { code: 422, error_code: 'email_exists', msg: 'taken' } });
  await assert.rejects(requestSignInLink(old, { email: 'a@b.co' }), { code: 'email_exists', message: 'taken' });
  const down = { url: 'https://proj.supabase.co', key: 'k', fetch: async () => { throw new Error('offline'); } };
  await assert.rejects(requestSignInLink(down, { email: 'a@b.co' }), { code: 'network' });
});

test('auth: with the email API, links skip supabase-js (and so skip PKCE)', async () => {
  const a = api();
  const sb = fakeSupabase();
  const auth = createAuth(sb, { ...page(), emailApi: a, getCaptchaToken: async () => 'tok' });
  await auth.ready({ guest: false });
  assert.deepEqual(await auth.sendEmailLink(' a@b.co '), { status: 'sent' });
  assert.equal(a.calls[0].url.pathname, '/auth/v1/otp');
  assert.equal(a.calls[0].body.create_user, true);
  assert.ok(!sb.calls.some((c) => c.name === 'auth.signInWithOtp'));

  await auth.continueWithExistingAccount({ email: 'a@b.co' });
  assert.equal(a.calls[1].body.create_user, false);
});

test('auth: a guest attaches an email through the API; a taken email is a conflict', async () => {
  const a = api();
  const sb = fakeSupabase({ session: GUEST });
  const auth = createAuth(sb, { ...page(), emailApi: a });
  await auth.ready();
  assert.deepEqual(await auth.sendEmailLink('a@b.co'), { status: 'sent' });
  assert.equal(a.calls[0].url.pathname, '/auth/v1/user');
  assert.equal(a.calls[0].init.headers.Authorization, 'Bearer g');

  const taken = api({ status: 422, body: { code: 'email_exists', message: 'already registered' } });
  const auth2 = createAuth(fakeSupabase({ session: GUEST }), { ...page(), emailApi: taken });
  await auth2.ready();
  assert.deepEqual(await auth2.sendEmailLink('a@b.co'), { status: 'conflict' });
});

test('ready: tokens from an email link sign the player in, once', async () => {
  const sb = fakeSupabase();
  const redirect = { tokens: { access_token: 'aaa', refresh_token: 'rrr' }, error: null, type: 'magiclink', code: false };
  const auth = createAuth(sb, { ...page(), redirect });
  const state = await auth.ready({ guest: false });
  assert.equal(state.signedIn, true);
  assert.equal(state.isGuest, false);
  assert.equal(state.signedInByLink, true);
  await auth.ready({ guest: false });
  assert.equal(sb.calls.filter((c) => c.name === 'auth.setSession').length, 1);
});

test('ready: a link opened in a browser with a guest merges the guest when a merge is pending', async () => {
  const sb = fakeSupabase({ session: GUEST, rpc: { merge_guest_account: { data: { hands: 3 }, error: null } } });
  const p = page();
  p.storage.setItem('mahjong8:pending-guest-merge', JSON.stringify({ token: 'm', at: Date.now() }));
  const redirect = { tokens: { access_token: 'aaa', refresh_token: 'rrr' }, error: null, type: 'magiclink', code: false };
  const state = await createAuth(sb, { ...p, redirect }).ready();
  assert.equal(state.isGuest, false);
  assert.deepEqual(state.merged, { hands: 3 });
});

test('ready: a used link, a rejected token and an unfinished ?code= each report an error', async () => {
  const expired = { tokens: null, error: { code: 'otp_expired', description: 'expired' }, type: null, code: false };
  const s1 = await createAuth(fakeSupabase({ session: GUEST }), { ...page(), redirect: expired }).ready();
  assert.equal(s1.error.code, 'otp_expired');
  assert.equal(s1.isGuest, true, 'the guest session survives a bad link');

  const bad = fakeSupabase({ auth: { setSession: async () => ({ data: {}, error: { message: 'bad jwt' } }) } });
  const redirect = { tokens: { access_token: 'x', refresh_token: 'y' }, error: null, type: null, code: false };
  const s2 = await createAuth(bad, { ...page(), redirect }).ready({ guest: false });
  assert.equal(s2.error.code, 'link_not_finished');
  assert.equal(s2.signedIn, false);

  const p = page('https://mahjong.test/?code=abc&room=AB');
  const code = { tokens: null, error: null, type: null, code: true };
  const s3 = await createAuth(fakeSupabase(), { ...p, redirect: code }).ready({ guest: false });
  assert.equal(s3.error.code, 'link_not_finished');
  assert.equal(p.history.url, '/?room=AB');

  const ok = await createAuth(fakeSupabase({ session: { access_token: 'f', user: { id: 'u', is_anonymous: false } } }),
    { ...page(), redirect: code }).ready();
  assert.equal(ok.error, undefined, 'a Google ?code= that signed in is not an error');
});
