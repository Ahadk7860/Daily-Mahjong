// Runtime configuration, host-neutral: nothing here depends on Vercel or Cloudflare.
//
// Resolution order for each key: explicit options > globalThis.MAHJONG8_CONFIG > <meta> tags
// > PRODUCTION_CONFIG (only when none of those names a Supabase URL).
//   <meta name="mahjong8:supabase-url" content="https://xyz.supabase.co">
//   <meta name="mahjong8:supabase-anon-key" content="...">       (publishable / anon key only)
//   <meta name="mahjong8:turnstile-site-key" content="...">
// The anon key is designed to be public; row-level security protects the data.
// Never put the service-role key in any file served to browsers.

export const SUPABASE_JS_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';

// Local `supabase start` defaults (the anon key is printed by `supabase status`).
export const LOCAL_SUPABASE_URL = 'http://127.0.0.1:54321';

// Cloudflare's documented always-pass test site key, for local development.
export const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA';

// The live project. All three values are public by design (the publishable key only reaches what
// row-level security allows; the Turnstile site key is shown to every visitor). They are used when
// a page sets no Supabase URL of its own. The site lives at https://cloudmahjong.com. The Turnstile
// widget must allow cloudmahjong.com, dailymahjong.vercel.app, mahjong8.vercel.app and localhost; add a new domain to the widget in Cloudflare before serving from it.
// To use a local stack instead: MAHJONG8_CONFIG = { supabaseUrl: LOCAL_SUPABASE_URL, supabaseAnonKey }.
export const PRODUCTION_CONFIG = Object.freeze({
  supabaseUrl: 'https://jmrtabokpufywnqryojw.supabase.co',
  supabaseAnonKey: 'sb_publishable_lYGCnU7awNXT1zk8YaFncA_H5m2YBaj',
  turnstileSiteKey: '0x4AAAAAAGhMutnxHFuRm6zI',
});

const META = {
  supabaseUrl: 'mahjong8:supabase-url',
  supabaseAnonKey: 'mahjong8:supabase-anon-key',
  turnstileSiteKey: 'mahjong8:turnstile-site-key',
  supabaseJsUrl: 'mahjong8:supabase-js-url',
};

function fromMeta(name) {
  const doc = globalThis.document;
  if (!doc?.querySelector) return undefined;
  return doc.querySelector(`meta[name="${name}"]`)?.getAttribute('content') || undefined;
}

/**
 * @param {Partial<{supabaseUrl: string, supabaseAnonKey: string, turnstileSiteKey: string,
 *   supabaseJsUrl: string, redirectTo: string}>} [options]
 */
export function resolveConfig(options = {}) {
  const global = globalThis.MAHJONG8_CONFIG ?? {};
  const explicit = (key) => options[key] ?? global[key] ?? fromMeta(META[key]);
  // A page that names its own Supabase project gets none of the production defaults, so a local
  // stack never receives the live Turnstile key.
  const defaults = explicit('supabaseUrl') ? {} : PRODUCTION_CONFIG;
  const pick = (key) => explicit(key) ?? defaults[key];
  const location = globalThis.location;
  return {
    supabaseUrl: pick('supabaseUrl'),
    supabaseAnonKey: pick('supabaseAnonKey'),
    turnstileSiteKey: pick('turnstileSiteKey') ?? null,
    supabaseJsUrl: pick('supabaseJsUrl') ?? SUPABASE_JS_URL,
    // Where Google and email links return to: the Play page, so a new or returning player never lands on
    // the front page. The table and tournaments keep their own page so a player is not pulled out
    // of a game or an entry.
    redirectTo: options.redirectTo ?? global.redirectTo ?? (location ? authReturnUrl(location) : undefined),
  };
}

const STAY_ON_PAGE = /^\/(play|tournaments)(\/|$)/;

/** Where a sign-in started on this page should come back to. */
export function authReturnUrl({ origin, pathname }) {
  return `${origin}${STAY_ON_PAGE.test(pathname) ? pathname : '/lobby/'}`;
}
