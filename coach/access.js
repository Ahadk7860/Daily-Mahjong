// Who may use the coach, and the signed-in player's token, without loading the account code.
//
// The coach is part of the Cloud Mahjong membership. The members-only switch
// (app.config.membership_required) is off until checkout is live, and while it is off everyone
// gets in. If the check cannot be made (offline, an outage) the coach stays open: a review is
// never lost to a network problem.

import { resolveConfig } from '../lib/account/config.js';

export const offerUrl = (path) => `/welcome/?offer&next=${encodeURIComponent(path)}`;
const ME_KEY = 'cm:coach-me';

/** The saved sign-in of a player (not a guest): { token, userId, fresh }, or null. */
export function savedSession(storage = globalThis.localStorage, now = Date.now()) {
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!/^sb-.+-auth-token$/.test(key)) continue;
      const s = JSON.parse(storage.getItem(key));
      if (!s?.access_token || s.user?.is_anonymous === true) continue;
      return { token: s.access_token, userId: s.user?.id ?? null, fresh: Number(s.expires_at) * 1000 > now + 60_000 };
    }
  } catch { /* private mode or a broken entry */ }
  return null;
}

/** A token good for a request now, refreshed through the account code when the saved one is old. null when signed out. */
export async function sessionToken() {
  const saved = savedSession();
  if (!saved) return null;
  if (saved.fresh) return saved.token;
  try {
    const account = await (globalThis.dailyMahjongAccount?.ensure?.() ?? (await import('/lib/account/index.js')).initAccount());
    const { data } = await account.supabase.auth.getSession();
    return data?.session?.user?.is_anonymous ? null : data?.session?.access_token ?? null;
  } catch { return null; }
}

async function rpc(name, token, fetchImpl) {
  const { supabaseUrl, supabaseAnonKey } = resolveConfig();
  return fetchImpl(`${supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: supabaseAnonKey, authorization: `Bearer ${token ?? supabaseAnonKey}`, 'content-type': 'application/json' },
    body: '{}',
  });
}

/** From either membership answer: must this visitor join before using the coach? */
export function mustJoin(answer) {
  const row = Array.isArray(answer) ? answer[0] : answer;
  if (!row) return false;
  const required = row.required ?? row.membership_required;
  const member = row.member ?? row.is_member;
  return !!required && !member;
}

const isLocal = (loc = globalThis.location) =>
  (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(loc.hostname) || loc.hostname.endsWith('.test')) && !new URLSearchParams(loc.search).has('gate');

/**
 * May this visitor use the coach? Resolves { ok, signedIn }.
 * Asks membership_gate() (answers signed-out visitors too); where that is not in the database yet,
 * a signed-in player is checked with my_membership().
 */
export async function coachAccess({ fetchImpl = (...a) => fetch(...a), local = isLocal() } = {}) {
  const token = await sessionToken();
  const signedIn = !!token;
  if (local) return { ok: true, signedIn };
  try {
    let res = await rpc('membership_gate', token, fetchImpl);
    if (res.status === 404 && token) res = await rpc('my_membership', token, fetchImpl);
    if (!res.ok) return { ok: true, signedIn };
    return { ok: !mustJoin(await res.json()), signedIn };
  } catch (err) {
    console.warn('[coach] membership check failed', err);
    return { ok: true, signedIn };
  }
}

/** For previewing the members page: `/coach/?locked` shows it to anyone. */
const forcedLock = (loc = globalThis.location) => new URLSearchParams(loc?.search ?? '').has('locked');

/**
 * Resolves the access answer when the visitor may use the coach, else null: the caller then shows
 * the members page (coach/locked.js) in place of the coach.
 */
export async function requireCoach() {
  if (forcedLock()) return null;
  const access = await coachAccess();
  return access.ok ? access : null;
}

// ---- The player's own coach, level and goal (chosen in the welcome) ----

export function cachedMe(storage = globalThis.localStorage) {
  try { return JSON.parse(storage.getItem(ME_KEY) ?? 'null') ?? {}; } catch { return {}; }
}

/** { coach, experience, goal } from the account when signed in, remembered on this device. */
export async function coachMe({ fetchImpl = (...a) => fetch(...a) } = {}) {
  const cached = cachedMe();
  const token = await sessionToken();
  if (!token) return cached;
  try {
    const { supabaseUrl, supabaseAnonKey } = resolveConfig();
    const res = await fetchImpl(`${supabaseUrl}/rest/v1/profiles_private?select=settings`, {
      headers: { apikey: supabaseAnonKey, authorization: `Bearer ${token}` },
    });
    if (!res.ok) return cached;
    const o = (await res.json())?.[0]?.settings?.onboarding ?? {};
    const me = { coach: o.coach ?? cached.coach, experience: o.experience ?? cached.experience, goal: o.goal ?? cached.goal };
    try { localStorage.setItem(ME_KEY, JSON.stringify(me)); } catch { /* private mode */ }
    return me;
  } catch { return cached; }
}

// ---- The database copy of a signed-in player's hands ----

/** Best effort: a hand that does not upload stays on this device. */
export async function uploadHand(entry, { fetchImpl = (...a) => fetch(...a) } = {}) {
  const saved = savedSession();
  const token = await sessionToken();
  if (!token || !saved?.userId) return false;
  try {
    const { supabaseUrl, supabaseAnonKey } = resolveConfig();
    const res = await fetchImpl(`${supabaseUrl}/rest/v1/coach_hands`, {
      method: 'POST',
      headers: { apikey: supabaseAnonKey, authorization: `Bearer ${token}`, 'content-type': 'application/json', prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({ id: entry.id, user_id: saved.userId, played_at: entry.at, seat: entry.seat, names: entry.names, level: entry.level ?? null,
        log: entry.log, summary: entry.sum, saved: !!entry.saved }),
    });
    return res.ok;
  } catch { return false; }
}

/**
 * Keeps a hand as a saved replay on the account (or lets it go). The hand is uploaded first in case
 * it never reached the database. Resolves 'ok', 'signed_out', 'membership', 'full' or 'failed'.
 */
export async function saveReplay(entry, saved, { fetchImpl = (...a) => fetch(...a) } = {}) {
  const token = await sessionToken();
  if (!token) return 'signed_out';
  try {
    if (saved) await uploadHand({ ...entry, saved: false }, { fetchImpl });
    const { supabaseUrl, supabaseAnonKey } = resolveConfig();
    const res = await fetchImpl(`${supabaseUrl}/rest/v1/coach_hands?id=eq.${encodeURIComponent(entry.id)}`, {
      method: 'PATCH',
      headers: { apikey: supabaseAnonKey, authorization: `Bearer ${token}`, 'content-type': 'application/json', prefer: 'return=minimal' },
      body: JSON.stringify({ saved: !!saved }),
    });
    if (res.ok) return 'ok';
    const err = await res.json().catch(() => ({}));
    return err.hint === 'membership' ? 'membership' : err.hint === 'full' ? 'full' : 'failed';
  } catch { return 'failed'; }
}

/** The player's hands from the database (other devices), in the notebook's shape: every saved replay, then the newest others. [] when signed out or unavailable. */
export async function fetchHands({ fetchImpl = (...a) => fetch(...a), limit = 60 } = {}) {
  const token = await sessionToken();
  if (!token) return [];
  try {
    const { supabaseUrl, supabaseAnonKey } = resolveConfig();
    const get = (filter, n) => fetchImpl(`${supabaseUrl}/rest/v1/coach_hands?select=id,played_at,seat,names,level,log,summary,saved&${filter}&order=played_at.desc&limit=${n}`, {
      headers: { apikey: supabaseAnonKey, authorization: `Bearer ${token}` },
    }).then((res) => res.ok ? res.json() : []);
    const [saved, recent] = await Promise.all([get('saved=is.true', 200), get('saved=is.false', limit)]);
    return [...saved, ...recent].map((r) => ({ id: r.id, at: r.played_at, seat: r.seat, names: r.names, level: r.level, log: r.log, sum: r.summary, ...(r.saved ? { saved: true } : {}) }));
  } catch { return []; }
}
