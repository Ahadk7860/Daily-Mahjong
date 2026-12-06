// Creates the one Supabase client the page uses.
//
// There is no bundler yet, so supabase-js is loaded as an ES module from a pinned CDN URL by
// default. Once the client moves to a build step (Phase 0 TypeScript work), pass `createClient`
// from the npm package instead and nothing else changes.

import { resolveConfig } from './config.js';
import { AccountError } from './errors.js';

let clientPromise = null;

// What each client's page load found in the address bar (see takeAuthRedirect).
const redirects = new WeakMap();

/**
 * Reads the result of a sign-in redirect out of the address bar and removes it, before
 * supabase-js sees the page.
 *
 * Email links come back with the session in the hash (`#access_token=...&refresh_token=...`), so
 * the link works in any browser or device, not only the one that asked for it. The client itself
 * runs the PKCE flow for Google, and supabase-js would reject those hash tokens and sign the
 * visitor out, so they are taken here and handed to `auth.ready()`, which signs in with them.
 *
 * A failed link (`error_code=otp_expired`, in the query and the hash) is taken the same way, so a
 * used or expired link shows a message instead of also discarding the guest session.
 *
 * A PKCE `?code=` is left for supabase-js to exchange; `code: true` only reports that it was there.
 *
 * @returns {{tokens: {access_token: string, refresh_token: string}|null,
 *   error: {code: string, description: string}|null, type: string|null, code: boolean}}
 */
export function takeAuthRedirect(location = globalThis.location, history = globalThis.history) {
  const result = { tokens: null, error: null, type: null, code: false };
  if (!location) return result;
  const query = new URLSearchParams(location.search ?? '');
  const hash = new URLSearchParams(String(location.hash ?? '').replace(/^#/, ''));
  const get = (key) => query.get(key) ?? hash.get(key);
  result.code = query.has('code');
  result.type = get('type');

  const access = hash.get('access_token');
  const refresh = hash.get('refresh_token');
  if (access && refresh) result.tokens = { access_token: access, refresh_token: refresh };

  const failed = get('error_code') ?? get('error');
  if (failed) {
    result.error = {
      code: get('error_code') ?? 'auth_redirect_failed',
      description: get('error_description') ?? failed,
    };
  }

  if (result.tokens || result.error) {
    for (const key of ['error', 'error_code', 'error_description']) query.delete(key);
    const rest = query.toString();
    // The whole hash goes: it holds nothing but the tokens or the error.
    history?.replaceState?.(history.state, '', `${location.pathname}${rest ? `?${rest}` : ''}`);
  }
  return result;
}

/** The redirect result taken when this client was created, or null for a client made elsewhere. */
export function redirectFor(supabase) {
  return redirects.get(supabase) ?? null;
}

/**
 * @param {object} [options] see resolveConfig, plus:
 * @param {Function} [options.createClient] supabase-js createClient (skips the CDN import)
 * @param {object} [options.storage] custom storage for the session (defaults to localStorage)
 */
export async function createSupabase(options = {}) {
  const config = resolveConfig(options);
  if (!config.supabaseAnonKey) {
    throw new AccountError('not_configured',
      'Supabase anon key missing: set MAHJONG8_CONFIG.supabaseAnonKey or the meta tag');
  }
  const createClient = options.createClient
    ?? (await import(/* @vite-ignore */ config.supabaseJsUrl)).createClient;
  // Before the client exists: it reads the address bar as soon as it is created.
  const redirect = takeAuthRedirect(options.location, options.history);
  const supabase = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,   // finishes the Google redirect (?code=)
      flowType: 'pkce',
      ...(options.storage ? { storage: options.storage } : {}),
    },
  });
  redirects.set(supabase, redirect);
  return supabase;
}

// Shared instance for the page. The first call's options win.
export function getSupabase(options) {
  clientPromise ??= createSupabase(options).catch((err) => {
    clientPromise = null;
    throw err;
  });
  return clientPromise;
}

// For tests.
export function resetSupabaseForTests() {
  clientPromise = null;
}
