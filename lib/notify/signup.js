// The browser half of finishing sign-up (/join/).
//
//  * Where the player was going (?next=) waits in this browser while they are away at Google.
//  * suggestUsername() turns a Google name or an email address into a free-to-try username.
//  * finishSignup() stamps the account as finished (complete_signup), keeps the answer to "how
//    did you hear about us", logs signup_completed once, and asks for the welcome email. The
//    welcome email goes at most once per account (the server remembers).

const NEXT = 'cm:signup-next';
const METHOD = 'cm:signup-method';

const read = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ } };
const drop = (key) => { try { localStorage.removeItem(key); } catch { /* storage blocked */ } };

export function saveNext(next) { write(NEXT, { next, at: Date.now() }); }
export function takeNext() {
  const n = read(NEXT);
  drop(NEXT);
  return n && Date.now() - (n.at ?? 0) < 864e5 ? n.next : null;
}

// How they signed in (google, email or apple), kept across the trip to Google.
export function saveMethod(method) { write(METHOD, { method, at: Date.now() }); }
export function readMethod() {
  const m = read(METHOD);
  return m && Date.now() - (m.at ?? 0) < 864e5 ? m.method : null;
}

// The answers to "how did you hear about us". Keys match the database check (pp_heard_from).
export const HEARD_FROM = [
  ['friend', 'A friend'], ['club', 'A club or group'], ['instagram', 'Instagram'], ['facebook', 'Facebook'],
  ['tiktok', 'TikTok'], ['youtube', 'YouTube'], ['search', 'Google or another search'], ['reddit', 'Reddit'],
  ['ad', 'An ad'], ['other', 'Somewhere else'],
];

// Where a new player's rating starts (app.start_rating). Matches the picker on /account/.
export const LEVELS = [
  ['new', 'New to mahjong', 'I know a little or nothing yet'],
  ['casual', 'I play sometimes', 'Family games, the odd night out'],
  ['experienced', 'I play often', 'Weekly games, I know my faan'],
  ['expert', 'Expert', 'Tournaments, or decades at the table'],
];

/**
 * A username to offer: 1-16 letters, numbers or single dashes (the database rule), made from a
 * Google name ("Mei Wong" -> "Mei-Wong") or the start of an email address. Null when nothing
 * usable is left (for example a name written only in Chinese characters).
 */
export function suggestUsername({ fullName, email } = {}) {
  const clean = (s) => String(s ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-');
  for (const raw of [fullName, String(email ?? '').split('@')[0]]) {
    let name = clean(raw);
    if (name.length > 16) name = name.slice(0, 16).replace(/-+$/, '');
    if (name) return name;
  }
  return null;
}

/** The same name with a short number on the end, for when the first choice is taken. */
export function withNumber(name, n = Math.floor(Math.random() * 90) + 10) {
  const tail = `-${n}`;
  return `${String(name).slice(0, 16 - tail.length).replace(/-+$/, '')}${tail}`;
}

/**
 * Call when a new player finishes the last step. Returns { first } (true the first time).
 * Logs signup_completed and asks for the welcome email only the first time.
 */
export async function finishSignup(account, { heardFrom = null, detail = null, lang = 'en', method = null } = {}) {
  const { data, error } = await account.supabase.rpc('complete_signup', {
    p_heard_from: heardFrom, p_detail: detail, p_lang: lang });
  if (error) throw error;
  const first = Boolean(data?.first);
  if (first) {
    globalThis.cmTrack?.('signup_completed', { method: method ?? readMethod() ?? 'unknown', heard: heardFrom ?? 'skipped' });
    account.supabase.functions.invoke('send-welcome', { body: { lang } })
      .then(({ error: e }) => { if (e) console.warn('[signup] welcome email not sent', e); })
      .catch((e) => console.warn('[signup] welcome email not sent', e));
  }
  drop(METHOD);
  return { first };
}
