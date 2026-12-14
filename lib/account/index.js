// lib/account — sign-in, profiles, stats and tournament entry on Supabase.
//
//   import { initAccount } from '/lib/account/index.js';
//   const account = await initAccount({ turnstileContainer: '#turnstile' });
//   const state = await account.auth.ready();
//
// Each piece can also be created on its own from a supabase client (see README).

import { getSupabase, redirectFor } from './client.js';
import { resolveConfig } from './config.js';
import { createAuth } from './auth.js';
import { createProfiles } from './profiles.js';
import { createStats } from './stats.js';
import { createTournaments } from './tournaments.js';
import { createFriends } from './friends.js';
import { createMembership } from './membership.js';
import { createTokenSource } from './turnstile.js';

export { AccountError } from './errors.js';
export { createSupabase, getSupabase, takeAuthRedirect } from './client.js';
export { resolveConfig } from './config.js';
export { createAuth } from './auth.js';
export { createProfiles, validateDisplayName, ageOn } from './profiles.js';
export { createStats, deriveStats } from './stats.js';
export { createTournaments } from './tournaments.js';
export { createFriends } from './friends.js';
export { createMembership, PLANS, TRIAL_DAYS, price, yearlySaving } from './membership.js';
export { createTokenSource, loadTurnstile } from './turnstile.js';

/**
 * @param {object} [options] config overrides (see config.js) plus:
 * @param {HTMLElement|string} [options.turnstileContainer] where Turnstile may show a checkbox
 * @param {Function} [options.createClient] supabase-js createClient, to skip the CDN import
 */
export async function initAccount(options = {}) {
  const config = resolveConfig(options);
  const supabase = await getSupabase(options);
  const getCaptchaToken = createTokenSource({
    siteKey: config.turnstileSiteKey,
    container: options.turnstileContainer ?? document.body,
  });
  return {
    supabase,
    auth: createAuth(supabase, {
      getCaptchaToken,
      redirectTo: config.redirectTo,
      redirect: redirectFor(supabase),
      emailApi: { url: config.supabaseUrl, key: config.supabaseAnonKey },
    }),
    profiles: createProfiles(supabase),
    stats: createStats(supabase),
    tournaments: createTournaments(supabase),
    friends: createFriends(supabase),
    membership: createMembership(supabase, { url: config.supabaseUrl, key: config.supabaseAnonKey }),
  };
}
