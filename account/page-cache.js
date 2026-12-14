// What the signed-in pages showed last time, kept in this browser so a page draws at once and
// then catches up with the database in the background (stale-while-revalidate).
//
// Supabase is in US East; from Asia every read is 0.4 to 2 s. Without this, Mailbox, Friends,
// Home and the rest showed a skeleton for that long on every click. Each entry is tied to the
// player it belongs to (the saved session's user id), so a different player on the same browser
// never sees someone else's mail, and every entry is removed on sign-out (clearPageCache).
//
// Also used to warm the cache: once a signed-in page has settled, the mailbox and friends lists
// are fetched quietly (warmPageCache), so the first click on those tabs has something to show.

const PREFIX = 'cm:cache:';
const WEEK = 7 * 24 * 3600 * 1000;

/** The signed-in (non-guest) player of the saved Supabase session, or null. No network. */
export function savedUserId() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!/^sb-.+-auth-token$/.test(key ?? '')) continue;
      const saved = JSON.parse(localStorage.getItem(key));
      if (saved?.user && saved.user.is_anonymous !== true) return saved.user.id ?? null;
    }
  } catch { /* storage blocked or unreadable */ }
  return null;
}

/**
 * The saved entry `{ at, data }` for `name`, or null. Private entries (the default) must belong to
 * the saved session's player; `{ shared: true }` is for public data such as the tournament list.
 */
export function readEntry(name, { shared = false, maxAge = WEEK } = {}) {
  try {
    const entry = JSON.parse(localStorage.getItem(PREFIX + name));
    if (!entry || typeof entry.at !== 'number' || Date.now() - entry.at > maxAge) return null;
    if (!shared && (!entry.user || entry.user !== savedUserId())) return null;
    return entry;
  } catch { return null; }
}

export const readCache = (name, options) => readEntry(name, options)?.data ?? null;

/** Saves `data` for `name`. Returns true when it differs from what was saved before. */
export function writeCache(name, data, { shared = false, user = savedUserId() } = {}) {
  if (!shared && !user) return false;
  try {
    const before = localStorage.getItem(PREFIX + name);
    const json = JSON.stringify(data);
    const prev = before ? JSON.stringify(JSON.parse(before).data) : null;
    localStorage.setItem(PREFIX + name, JSON.stringify({ at: Date.now(), user: shared ? null : user, data }));
    return prev !== json;
  } catch { return true; }
}

/** Removes every private entry (sign-out, or a different player signed in). */
export function clearPageCache({ all = false } = {}) {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFIX)) keys.push(key);
    }
    for (const key of keys) {
      if (all) { localStorage.removeItem(key); continue; }
      try { if (JSON.parse(localStorage.getItem(key))?.user) localStorage.removeItem(key); } catch { localStorage.removeItem(key); }
    }
  } catch { /* storage blocked */ }
}

// What the other tabs need, and how to fetch it. Each saves the same shapes the page itself saves.
// The key is also the cache entry whose age says whether a warm-up is due.
export const WARM = {
  mail: async (account, user) => { writeCache('mail', await account.friends.mail(), { user }); },
  friends: async (account, user) => {
    const [friends, requests, blocked, profile] = await Promise.all([account.friends.list(), account.friends.requests(),
      account.friends.blocked(), account.profiles.getMyProfile()]);
    writeCache('friends', { friends, requests, blocked, profile: friendsProfile(profile) }, { user });
  },
  // The player's own public card (the rail's name links there) and their figures.
  stats: async (account, user) => {
    const [profile, stats] = await Promise.all([account.profiles.getMyProfile(), account.stats.getMyStats()]);
    if (profile?.displayName) writeCache(`player:${profile.displayName.toLowerCase()}`, publicCard(profile), { shared: true });
    writeCache('stats', stats, { user });
  },
  // The schedule (public): the Tournaments page adds player counts when it opens.
  tournaments: async (account) => {
    const prior = readCache('tournaments', { shared: true }) ?? {};
    const since = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();
    const { data, error } = await account.supabase.from('tournaments')
      .select('id,name,status,start_at,reg_opens_at,format,entry_cents,max_players')
      .neq('status', 'draft').gte('start_at', since).order('start_at', { ascending: true }).limit(80);
    if (!error && data) writeCache('tournaments', { rows: data, counts: prior.counts ?? {} }, { shared: true });
  },
};

/** The public part of a profile, as the profile page reads it. */
export const publicCard = (p) => ({ id: p.id, displayName: p.displayName, avatar: p.avatar ?? null, createdAt: p.createdAt ?? null });

/** The part of the profile the Friends page draws. */
export const friendsProfile = (p) => (p ? { displayName: p.displayName, avatar: p.avatar ?? null,
  private: { friendRequests: p.private?.friendRequests ?? 'everyone' } } : null);

const inFlight = new Map();
/**
 * Fetches the named entries into the cache unless they were saved less than `fresh` ms ago.
 * Quiet: a failure leaves the old copy.
 */
export function warmPageCache(account, names = Object.keys(WARM), { fresh = 120000 } = {}) {
  const state = account?.auth?.state?.();
  if (!state?.signedIn || state.isGuest) return Promise.resolve();
  const user = state.user.id;
  return Promise.all(names.map((name) => {
    if (!WARM[name] || inFlight.has(name)) return inFlight.get(name);
    const entry = readEntry(name, { shared: name === 'tournaments' });
    if (entry && Date.now() - entry.at < fresh) return null;
    const run = WARM[name](account, user).catch(() => {}).finally(() => inFlight.delete(name));
    inFlight.set(name, run);
    return run;
  }));
}
