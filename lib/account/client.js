// Creates the one Supabase client the page uses.
//
// There is no bundler yet, so supabase-js is loaded as an ES module from a pinned CDN URL by
// default. Once the client moves to a build step (Phase 0 TypeScript work), pass `createClient`
// from the npm package instead and nothing else changes.

import { resolveConfig } from './config.js';
import { AccountError } from './errors.js';

let clientPromise = null;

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
  return createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,   // finishes Google and email-link redirects
      flowType: 'pkce',
      ...(options.storage ? { storage: options.storage } : {}),
    },
  });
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
