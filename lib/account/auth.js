// Sign-in for Mahjong8: guests, Google, email link, and guest upgrade.
//
// Email links are asked for without a PKCE challenge (email-link.js), so the link signs the
// player in wherever it is opened: another browser, a phone, a mail app. Google keeps PKCE.
//
// Every visitor gets a session. On first visit `ready()` creates a Supabase anonymous user (a
// guest), so play and saved progress work immediately. Signing in later *upgrades* that same
// user (linkIdentity for Google, updateUser for email), so the user id, hands and stats stay.
//
// If the Google account or email already belongs to an existing account, upgrading is not
// possible. The UI then offers "sign in to that account and bring your guest progress", which
// calls `continueWithExistingAccount()`: it saves a one-time merge token while still a guest,
// signs in, and `ready()` finishes the merge after the redirect.
//
// Usage:
//   const supabase = await getSupabase();
//   const auth = createAuth(supabase, { getCaptchaToken: createTokenSource({...}) });
//   const state = await auth.ready();      // { user, isGuest, merged, conflict, error }
//   auth.onChange(render);
//   ws.send(JSON.stringify({ type: 'hello', token: await auth.getAccessToken(), ... }));

import { AccountError, toAccountError, unwrap } from './errors.js';
import { requestSignInLink, requestEmailChangeLink } from './email-link.js';
import { recordTerms } from './terms.js';

const MERGE_KEY = 'mahjong8:pending-guest-merge';
const MERGE_TTL_MS = 55 * 60 * 1000;   // server tokens live 60 minutes

/**
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {object} [opts]
 * @param {() => Promise<string|null>} [opts.getCaptchaToken] Turnstile token source
 * @param {string} [opts.redirectTo] where Google and email links return
 * @param {Storage} [opts.storage] where the pending merge token is kept (localStorage)
 * @param {Location} [opts.location]
 * @param {History} [opts.history]
 * @param {object} [opts.redirect] what takeAuthRedirect (client.js) found on this page load
 * @param {{url: string, key: string, fetch?: Function}} [opts.emailApi] Supabase URL and public
 *   key, for email links that work in any browser. Without it, email goes through supabase-js.
 */
export function createAuth(supabase, opts = {}) {
  const getCaptchaToken = opts.getCaptchaToken ?? (async () => null);
  const storage = opts.storage ?? globalThis.localStorage;
  const location = opts.location ?? globalThis.location;
  const history = opts.history ?? globalThis.history;
  const redirectTo = opts.redirectTo
    ?? (location ? `${location.origin}${location.pathname}` : undefined);

  const emailApi = opts.emailApi?.url && opts.emailApi?.key ? opts.emailApi : null;

  let session = null;
  const listeners = new Set();
  // Which kind of email went out last, so the 6-digit code in it is checked the right way:
  // 'email' for a sign-in or new account, 'email_change' for a guest adding an address.
  let lastEmail = null;

  // One place for the two kinds of email link, with or without the direct API.
  async function emailSignInLink(address, { createUser, data = {} }) {
    const captchaToken = await getCaptchaToken();
    if (emailApi) {
      await requestSignInLink(emailApi, { email: address, redirectTo, createUser, captchaToken, data });
      return;
    }
    unwrap(await supabase.auth.signInWithOtp({
      email: address,
      options: { emailRedirectTo: redirectTo, shouldCreateUser: createUser, data,
                 ...(captchaToken ? { captchaToken } : {}) },
    }));
  }
  async function emailChangeLink(address) {
    if (emailApi) {
      try {
        await requestEmailChangeLink(emailApi, {
          email: address, redirectTo, accessToken: await getAccessToken() });
        return { error: null };
      } catch (error) { return { error }; }
    }
    return supabase.auth.updateUser({ email: address }, { emailRedirectTo: redirectTo });
  }

  const snapshot = () => {
    const user = session?.user ?? null;
    return { user, session, isGuest: Boolean(user?.is_anonymous), signedIn: Boolean(user) };
  };
  const emit = () => { const s = snapshot(); for (const fn of listeners) fn(s); };

  supabase.auth.onAuthStateChange((_event, next) => {
    session = next;
    emit();
    recordTerms(supabase, next);
  });

  // ---- pending merge token -------------------------------------------------------------
  const readMerge = () => {
    try {
      const v = JSON.parse(storage?.getItem(MERGE_KEY) ?? 'null');
      if (v && Date.now() - v.at < MERGE_TTL_MS) return v;
    } catch { /* ignore */ }
    storage?.removeItem(MERGE_KEY);
    return null;
  };
  const saveMerge = (token) => storage?.setItem(MERGE_KEY, JSON.stringify({ token, at: Date.now() }));
  const clearMerge = () => storage?.removeItem(MERGE_KEY);

  // ---- redirect result (errors come back as query or hash params) ----------------------
  function takeRedirectError() {
    // The page's own client already took it out of the address bar (client.js).
    if (opts.redirect) {
      const e = opts.redirect.error;
      return e ? new AccountError(e.code, e.description) : null;
    }
    if (!location) return null;
    const params = new URLSearchParams(location.search);
    const hash = new URLSearchParams(String(location.hash ?? '').replace(/^#/, ''));
    const code = params.get('error_code') ?? hash.get('error_code');
    if (!code && !params.get('error') && !hash.get('error')) return null;
    const description = params.get('error_description') ?? hash.get('error_description') ?? code;
    for (const k of ['error', 'error_code', 'error_description']) params.delete(k);
    const query = params.toString();
    history?.replaceState?.(history.state, '',
      `${location.pathname}${query ? `?${query}` : ''}`);
    return new AccountError(code ?? 'auth_redirect_failed', description);
  }

  let redirectUsed = false;
  function dropCodeFromUrl() {
    if (!location) return;
    const params = new URLSearchParams(location.search ?? '');
    if (!params.has('code')) return;
    params.delete('code');
    const query = params.toString();
    history?.replaceState?.(history.state, '', `${location.pathname}${query ? `?${query}` : ''}`);
  }

  async function startGuest() {
    const captchaToken = await getCaptchaToken();
    const data = unwrap(await supabase.auth.signInAnonymously(
      captchaToken ? { options: { captchaToken } } : undefined));
    session = data.session;
    emit();
    return snapshot();
  }

  /**
   * Call once on page load. Finishes any sign-in redirect, completes a pending guest merge,
   * and makes sure there is a session (creating a guest if needed, unless `guest: false`).
   * @returns {Promise<{user, session, isGuest, signedIn, merged?: object, conflict?: string,
   *   error?: AccountError}>}
   */
  async function ready({ guest = true } = {}) {
    const redirectError = takeRedirectError();
    const extra = {};

    // An email link brought the player here with a session: sign in with it. This replaces a
    // guest session in this browser; a pending merge (below) then brings the guest's progress.
    const tokens = opts.redirect?.tokens;
    if (tokens && !redirectUsed) {
      redirectUsed = true;
      const { error } = await supabase.auth.setSession(tokens);
      if (error) {
        extra.error = new AccountError('link_not_finished',
          'That sign-in link could not be used. Send a new one.', error);
      } else {
        extra.signedInByLink = true;
      }
    }

    session = unwrap(await supabase.auth.getSession())?.session ?? null;

    if (redirectError) {
      if (redirectError.code === 'identity_already_exists') extra.conflict = 'google';
      else extra.error = redirectError;
    } else if (opts.redirect?.code && !extra.error && (!session || session.user.is_anonymous)) {
      // A `?code=` came back but no sign-in followed: an older email link opened in a different
      // browser than the one that asked for it, or a Google sign-in this browser did not start.
      extra.error = new AccountError('link_not_finished',
        'That sign-in link could not be finished in this browser. Send a new one.');
      dropCodeFromUrl();
    }

    const pending = readMerge();
    if (pending && session && !session.user.is_anonymous) {
      try {
        extra.merged = unwrap(await supabase.rpc('merge_guest_account', { p_token: pending.token }));
      } catch (err) {
        extra.error = toAccountError(err);
      }
      clearMerge();
    }

    if (!session && guest) await startGuest();
    emit();
    return { ...snapshot(), ...extra };
  }

  /**
   * Google. A guest links Google to the same account (progress kept); a signed-out visitor
   * signs in. Redirects the page. If Google is already used by another account, `ready()`
   * after the redirect returns `{ conflict: 'google' }`.
   */
  async function signInWithGoogle() {
    const options = { redirectTo };
    if (session?.user?.is_anonymous) {
      unwrap(await supabase.auth.linkIdentity({ provider: 'google', options }));
    } else {
      unwrap(await supabase.auth.signInWithOAuth({ provider: 'google', options }));
    }
  }

  /**
   * Emails a 6-digit code (and a link that does the same). For a guest, attaches the email to the
   * guest account (the code confirms it, and the guest becomes a full account). Returns
   * `{ status: 'sent' }`, or `{ status: 'conflict' }` when the email already has an account.
   * `data` goes into a new account's user metadata (for example its language).
   */
  async function sendEmailLink(email, { data } = {}) {
    const address = String(email ?? '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      throw new AccountError('invalid_email', 'Enter a valid email address');
    }
    if (session?.user?.is_anonymous) {
      const { error } = await emailChangeLink(address);
      if (error) {
        const e = toAccountError(error);
        if (e.code === 'email_exists' || /already/i.test(e.message)) return { status: 'conflict' };
        throw e;
      }
      lastEmail = { address, type: 'email_change' };
      return { status: 'sent' };
    }
    await emailSignInLink(address, { createUser: true, data });
    lastEmail = { address, type: 'email' };
    return { status: 'sent' };
  }

  /**
   * Signs in with the 6-digit code from the email that sendEmailLink (or a sign-in to an
   * existing account) sent. The same email also holds a link, so either one works.
   */
  async function verifyEmailCode(email, code) {
    const address = String(email ?? lastEmail?.address ?? '').trim();
    const token = String(code ?? '').replace(/\D/g, '');
    if (!/^\d{6,10}$/.test(token)) throw new AccountError('invalid_code', 'Enter the code from the email');
    const type = lastEmail?.address === address ? lastEmail.type : 'email';
    const data = unwrap(await supabase.auth.verifyOtp({ email: address, token, type }));
    if (data?.session) session = data.session;
    lastEmail = null;
    emit();
    return snapshot();
  }

  /**
   * After a conflict: sign in to the existing account and bring this guest's progress.
   * @param {{provider: 'google'} | {email: string}} method
   */
  async function continueWithExistingAccount(method) {
    if (session?.user?.is_anonymous) {
      saveMerge(unwrap(await supabase.rpc('create_guest_merge_token')));
    }
    if (method?.provider === 'google') {
      unwrap(await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } }));
      return { status: 'redirecting' };
    }
    if (method?.email) {
      await emailSignInLink(String(method.email).trim(), { createUser: false });
      lastEmail = { address: String(method.email).trim(), type: 'email' };
      return { status: 'sent' };
    }
    throw new AccountError('invalid', 'Pass { provider: "google" } or { email }');
  }

  /**
   * Starts a change of email address on a full account. The new address gets a link; the
   * address changes only once that link is opened. Returns `{ status: 'sent' }`.
   */
  async function changeEmail(email) {
    const address = String(email ?? '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      throw new AccountError('invalid_email', 'Enter a valid email address');
    }
    if (!session?.user || session.user.is_anonymous) throw new AccountError('signed_out', 'No session');
    unwrap(await emailChangeLink(address));
    return { status: 'sent' };
  }

  /**
   * Signs out. A guest who signs out loses access to their progress; warn first.
   * `everywhere` also ends this account's sessions on every other device.
   */
  async function signOut({ startNewGuest = false, everywhere = false } = {}) {
    unwrap(await supabase.auth.signOut(everywhere ? { scope: 'global' } : undefined));
    session = null;
    clearMerge();
    emit();
    if (startNewGuest) await startGuest();
  }

  /** The JWT for the game server's `hello` message. Refreshes if close to expiry. */
  async function getAccessToken() {
    const s = unwrap(await supabase.auth.getSession())?.session;
    if (!s) throw new AccountError('signed_out', 'No session');
    return s.access_token;
  }

  // ---- two-factor for admin and organizer roles ----------------------------------------
  const mfa = {
    /** { currentLevel: 'aal1'|'aal2', nextLevel } — staff need aal2 for admin functions. */
    async assurance() {
      return unwrap(await supabase.auth.mfa.getAuthenticatorAssuranceLevel());
    },
    /** Starts TOTP enrolment; show `totp.qr_code` and ask for a code, then verify(). */
    async enrollTotp(friendlyName = 'Authenticator app') {
      return unwrap(await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName }));
    },
    async factors() {
      return unwrap(await supabase.auth.mfa.listFactors());
    },
    /** Verifies a 6-digit code; on success the session becomes aal2. */
    async verify(factorId, code) {
      return unwrap(await supabase.auth.mfa.challengeAndVerify({ factorId, code: String(code) }));
    },
  };

  return {
    ready,
    startGuest,
    signInWithGoogle,
    sendEmailLink,
    verifyEmailCode,
    continueWithExistingAccount,
    changeEmail,
    signOut,
    getAccessToken,
    mfa,
    state: snapshot,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
