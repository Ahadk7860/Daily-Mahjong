// Runtime configuration, host-neutral: nothing here depends on Vercel or Cloudflare.
//
// Resolution order for each key: explicit options > globalThis.MAHJONG8_CONFIG > <meta> tags.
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
  const pick = (key) => options[key] ?? global[key] ?? fromMeta(META[key]);
  const location = globalThis.location;
  return {
    supabaseUrl: pick('supabaseUrl') ?? LOCAL_SUPABASE_URL,
    supabaseAnonKey: pick('supabaseAnonKey'),
    turnstileSiteKey: pick('turnstileSiteKey') ?? null,
    supabaseJsUrl: pick('supabaseJsUrl') ?? SUPABASE_JS_URL,
    // Where Google and email links return to. Defaults to the current page without its hash.
    redirectTo: options.redirectTo ?? global.redirectTo
      ?? (location ? `${location.origin}${location.pathname}` : undefined),
  };
}
