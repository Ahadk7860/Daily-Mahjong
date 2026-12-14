// Members-only pages: Learn (/learn/...) and practice against bots on the table page.
//
// One small call to public.membership_gate() says whether the members-only switch is on
// (app.config.membership_required) and whether this visitor is a member. While the switch is off
// everyone gets in, so this can ship before checkout is live. A visitor who is not a member goes to
// the membership offer at /welcome/ and comes back here afterwards.
//
// It reads the saved sign-in straight from localStorage, so it does not wait for the account code.
// If the check cannot be made (offline, an outage), the page stays open: practice is never lost to
// a network problem.

import { resolveConfig } from './account/config.js';

/** Where a visitor who is not a member is sent: the offer, then back to `path`. */
export const offerUrl = (path) => `/welcome/?offer&next=${encodeURIComponent(path)}`;

/**
 * The saved sign-in of a player (not a guest): { token, fresh }, where fresh says the token is
 * still good for at least a minute. null when nobody is signed in on this device.
 */
export function savedSession(storage = globalThis.localStorage, now = Date.now()) {
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!/^sb-.+-auth-token$/.test(key)) continue;
      const s = JSON.parse(storage.getItem(key));
      if (!s?.access_token || s.user?.is_anonymous === true) continue;
      return { token: s.access_token, fresh: Number(s.expires_at) * 1000 > now + 60_000 };
    }
  } catch { /* private mode or a broken entry */ }
  return null;
}

/** Whether to send this visitor to the offer, from membership_gate()'s answer. */
export function mustJoin(answer) {
  const row = Array.isArray(answer) ? answer[0] : answer;
  return !!row?.required && !row.member;
}

/** Local development and tests skip the gate unless the address has ?gate. */
export function gateSkipped(loc = globalThis.location) {
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(loc.hostname) || loc.hostname.endsWith('.test');
  return local && !new URLSearchParams(loc.search).has('gate');
}

export async function checkMembership({ fetchImpl = fetch, storage = globalThis.localStorage } = {}) {
  const { supabaseUrl, supabaseAnonKey } = resolveConfig();
  const saved = savedSession(storage);
  if (saved && !saved.fresh) {
    // An old sign-in: let the account code refresh it, then ask through it.
    const account = await (await import('./account/index.js')).initAccount();
    const m = await account.membership.get();
    return { required: m.required, member: m.isMember };
  }
  const token = saved?.token;
  const res = await fetchImpl(`${supabaseUrl}/rest/v1/rpc/membership_gate`, {
    method: 'POST',
    headers: { apikey: supabaseAnonKey, authorization: `Bearer ${token ?? supabaseAnonKey}`, 'content-type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) throw new Error(`membership_gate ${res.status}`);
  return res.json();
}

/** Sends a visitor who is not a member to the offer. Resolves true when the page may stay. */
export async function requireMembership(path = location.pathname + location.search) {
  if (gateSkipped()) return true;
  try {
    if (!mustJoin(await checkMembership())) return true;
  } catch (err) {
    console.warn('[membership]', err);
    return true;
  }
  location.replace(offerUrl(path));
  return false;
}
