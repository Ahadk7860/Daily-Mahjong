// Profile reads and writes. The database enforces every rule below; the client-side checks
// only give faster, friendlier errors.
//
//   public  (anyone):         displayName, avatar, isGuest, showcase, who sees stats and games
//   private (owner + staff):  venmoHandle, zelleContact, birthDate, country, state, settings

import { AccountError, unwrap } from './errors.js';

export const DISPLAY_NAME_RE = /^(?=.{1,16}$)[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/;
export const AVATAR_RE = /^[a-z0-9-]{1,32}$/;
export const VENMO_RE = /^@?[A-Za-z0-9_-]{5,30}$/;

const NAME_HINTS = {
  profiles_display_name_key: 'name_taken',
  'display name not allowed': 'name_not_allowed',
  profiles_display_name_format: 'name_invalid',
  'username change limit': 'name_change_limit',
  profiles_avatar_format: 'avatar_invalid',
};
const PRIVATE_HINTS = {
  profiles_private_venmo_key: 'venmo_taken',
  pp_venmo_format: 'venmo_invalid',
  pp_zelle_format: 'zelle_invalid',
  pp_birth_date_range: 'birth_date_invalid',
  'birth date can only be changed': 'birth_date_locked',
  pp_country_format: 'country_invalid',
  pp_state_format: 'state_invalid',
};

const fromPublic = (r) => r && ({
  id: r.id, displayName: r.display_name, avatar: r.avatar, isGuest: r.is_guest,
  createdAt: r.created_at, nameChangedAt: r.name_changed_at ?? null,
  // Older databases have no showcase columns yet: the page then shows the defaults.
  showcase: Array.isArray(r.showcase) ? r.showcase : null,
  statsVisibility: r.stats_visibility ?? 'everyone', gamesVisibility: r.games_visibility ?? 'friends',
  // Ratings (older databases have neither column: shown, no answer).
  showRating: r.show_rating ?? true, experience: r.experience ?? null,
  // Which game's rating the profile shows (older databases have no column: automatic).
  ratingDisplay: r.rating_display ?? 'auto',
  // The header picked for their public profile (older databases have no column: gold).
  banner: r.banner ?? 'gold',
});
const EXPERIENCES = ['new', 'casual', 'experienced', 'expert'];
const DISPLAYS = ['auto', 'hk', 'american', 'both'];
const SHOWCASE_RE = /^[a-z_]{1,24}$/;
const VISIBILITIES = ['everyone', 'friends', 'only_me'];
// Profile headers a player can pick. 'gold' shows only while they are a member.
export const BANNERS = ['plain', 'gold'];
const fromPrivate = (r) => r && ({
  venmoHandle: r.venmo_handle, zelleContact: r.zelle_contact, birthDate: r.birth_date,
  country: r.country, state: r.state, settings: r.settings ?? {},
  friendRequests: r.friend_requests ?? 'everyone',
});

export function validateDisplayName(name) {
  if (!DISPLAY_NAME_RE.test(String(name ?? ''))) {
    throw new AccountError('name_invalid', 'Use 1–16 letters, numbers or dashes');
  }
}

/** Age in whole years on `today` for an ISO birth date (YYYY-MM-DD). */
export function ageOn(birthDate, today = new Date()) {
  const [y, m, d] = String(birthDate).split('-').map(Number);
  let age = today.getUTCFullYear() - y;
  const beforeBirthday = today.getUTCMonth() + 1 < m
    || (today.getUTCMonth() + 1 === m && today.getUTCDate() < d);
  if (beforeBirthday) age -= 1;
  return age;
}

/** @param {import('@supabase/supabase-js').SupabaseClient} supabase */
export function createProfiles(supabase) {
  async function userId() {
    const session = unwrap(await supabase.auth.getSession())?.session;
    if (!session) throw new AccountError('signed_out', 'No session');
    return session.user.id;
  }

  // The header, the menu and the page itself all ask for the profile as a page opens. They share
  // one request, and its answer for a few seconds after, instead of three round trips each.
  // Any save through this module starts afresh.
  const FRESH_MS = 5000;
  let mine = null;   // { id, at, promise }
  const forget = () => { mine = null; };

  async function getMyProfile() {
    const id = await userId();
    if (mine && mine.id === id && (!mine.at || Date.now() - mine.at < FRESH_MS)) return mine.promise;
    const entry = { id, at: 0, promise: null };
    entry.promise = (async () => {
      const [pub, priv] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', id).single(),
        supabase.from('profiles_private').select('*').eq('user_id', id).single(),
      ]);
      return { ...fromPublic(unwrap(pub)), private: fromPrivate(unwrap(priv)) };
    })();
    mine = entry;
    entry.promise.then(() => { entry.at = Date.now(); }, () => { if (mine === entry) forget(); });
    return entry.promise;
  }

  /** Public profiles for seat plates, standings, etc. */
  async function getPublicProfiles(ids) {
    const unique = [...new Set(ids)].filter(Boolean);
    if (unique.length === 0) return [];
    const rows = unwrap(await supabase.from('profiles')
      .select('id, display_name, avatar, is_guest, created_at').in('id', unique));
    return rows.map(fromPublic);
  }

  /**
   * @param {{displayName?: string, avatar?: string, showcase?: string[],
   *          statsVisibility?: string, gamesVisibility?: string, banner?: string}} patch
   */
  async function updateProfile(patch) {
    forget();
    const id = await userId();
    const row = {};
    if (patch.displayName !== undefined) {
      validateDisplayName(patch.displayName);
      row.display_name = patch.displayName;
    }
    if (patch.avatar !== undefined) {
      if (!AVATAR_RE.test(patch.avatar)) throw new AccountError('avatar_invalid', 'Unknown avatar');
      row.avatar = patch.avatar;
    }
    if (patch.showcase !== undefined) {
      if (!Array.isArray(patch.showcase) || patch.showcase.length > 3 || !patch.showcase.every((x) => SHOWCASE_RE.test(x))) {
        throw new AccountError('showcase_invalid', 'Pick up to three things to show');
      }
      row.showcase = patch.showcase;
    }
    for (const [key, col] of [['statsVisibility', 'stats_visibility'], ['gamesVisibility', 'games_visibility']]) {
      if (patch[key] === undefined) continue;
      if (!VISIBILITIES.includes(patch[key])) throw new AccountError('visibility_invalid', 'Unknown choice');
      row[col] = patch[key];
    }
    if (patch.banner !== undefined) {
      if (!BANNERS.includes(patch.banner)) throw new AccountError('banner_invalid', 'Unknown profile header');
      row.banner = patch.banner;
    }
    if (Object.keys(row).length === 0) return getMyProfile();
    const data = unwrap(await supabase.from('profiles').update(row).eq('id', id)
      .select().single(), NAME_HINTS);
    return fromPublic(data);
  }

  /**
   * @param {{venmoHandle?: string|null, zelleContact?: string|null, birthDate?: string|null,
   *          country?: string|null, state?: string|null}} patch
   */
  async function updatePrivate(patch) {
    forget();
    const id = await userId();
    const map = { venmoHandle: 'venmo_handle', zelleContact: 'zelle_contact',
                  birthDate: 'birth_date', country: 'country', state: 'state' };
    const row = {};
    for (const [k, col] of Object.entries(map)) if (patch[k] !== undefined) row[col] = patch[k];
    if (row.venmo_handle && !VENMO_RE.test(row.venmo_handle)) {
      throw new AccountError('venmo_invalid', 'Venmo handles are 5–30 letters, numbers, - or _');
    }
    const data = unwrap(await supabase.from('profiles_private').update(row).eq('user_id', id)
      .select().single(), PRIVATE_HINTS);
    return fromPrivate(data);
  }

  /**
   * Saves the player's own photo (a square WebP the page has already cropped and shrunk) and makes
   * it their picture. Older photos of theirs are removed after the switch.
   * @param {Blob} blob
   */
  async function uploadPhoto(blob) {
    forget();
    const id = await userId();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const tag = `photo-${[...digest.slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    const bucket = supabase.storage.from('avatars');
    unwrap(await bucket.upload(`${id}/${tag}.webp`, blob, { contentType: 'image/webp', upsert: true, cacheControl: '31536000' }));
    const saved = await updateProfile({ avatar: tag });
    try {
      const listed = unwrap(await bucket.list(id)) ?? [];
      const old = listed.map((f) => f.name).filter((n) => n !== `${tag}.webp`).map((n) => `${id}/${n}`);
      if (old.length) await bucket.remove(old);
    } catch { /* an old file left behind is harmless */ }
    return saved;
  }

  async function getSettings() {
    return (await getMyProfile()).private.settings;
  }

  /** Shallow-merges `patch` into the saved settings (tile set, layout, sound, faan min, bots). */
  async function saveSettings(patch) {
    forget();
    const id = await userId();
    const current = unwrap(await supabase.from('profiles_private').select('settings')
      .eq('user_id', id).single())?.settings ?? {};
    const next = { ...current, ...patch };
    const data = unwrap(await supabase.from('profiles_private').update({ settings: next })
      .eq('user_id', id).select('settings').single());
    return data.settings;
  }

  /**
   * One-time move of settings from browser storage to the account (build plan, Phase 1).
   * Values already saved on the account win. Returns the merged settings.
   * @param {Record<string, unknown>} local settings read from localStorage by the caller
   */
  async function importLocalSettings(local) {
    const current = await getSettings();
    const missing = Object.fromEntries(Object.entries(local ?? {})
      .filter(([k, v]) => v !== undefined && !(k in current)));
    if (Object.keys(missing).length === 0) return current;
    return saveSettings(missing);
  }

  /**
   * Rating settings: whether others see your rating, and (before your first rated match) how much
   * mahjong you have played, which sets where your rating starts, and which game's rating your profile
   * shows ('auto', 'hk', 'american' or 'both').
   * @param {{show?: boolean, experience?: 'new'|'casual'|'experienced'|'expert', display?: 'auto'|'hk'|'american'|'both'}} prefs
   */
  async function setRatingPrefs({ show, experience, display } = {}) {
    if (experience !== undefined && !EXPERIENCES.includes(experience)) throw new AccountError('experience_invalid', 'Unknown choice');
    if (display !== undefined && !DISPLAYS.includes(display)) throw new AccountError('display_invalid', 'Unknown choice');
    forget();
    unwrap(await supabase.rpc('set_rating_prefs', { p_show: show ?? null, p_experience: experience ?? null,
      ...(display !== undefined ? { p_display: display } : {}) }));
  }

  return { getMyProfile, getPublicProfiles, updateProfile, updatePrivate, uploadPhoto, getSettings,
           saveSettings, importLocalSettings, setRatingPrefs };
}
