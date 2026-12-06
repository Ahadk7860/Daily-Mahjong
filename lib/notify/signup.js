// The browser half of "after sign-up": save the reminder choices made on the sign-up page, and
// ask for the welcome email.
//
// The choices are made before the account exists (Google and the email link both leave the page),
// so they wait in this browser's storage and, for the email link, in the new user's metadata too
// (the link may be opened on another device). Once a full account is signed in, finishSignup()
// saves them with set_notification_prefs() and calls the send-welcome function, which sends the
// email at most once per account and only for accounts made in the last two days.

const PENDING = 'cm:signup-prefs';
const NEXT = 'cm:signup-next';
const DONE = 'cm:signup-done:';

const read = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ } };
const drop = (key) => { try { localStorage.removeItem(key); } catch { /* storage blocked */ } };

// Text reminders need a number in +E.164 form. US and Canada numbers may be typed without +1.
export function normalizePhone(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const digits = s.replace(/[^\d]/g, '');
  if (s.startsWith('+')) return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  if (digits.length === 10 && /^[2-9]/.test(digits)) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

/** @param {{sms: boolean, phone: string|null, calendar: boolean, lang: string, consent: string|null}} prefs */
export function savePending(prefs) { write(PENDING, { ...prefs, at: Date.now() }); }
export function readPending() {
  const p = read(PENDING);
  return p && Date.now() - (p.at ?? 0) < 7 * 864e5 ? p : null;
}
export function saveNext(next) { write(NEXT, { next, at: Date.now() }); }
export function takeNext() {
  const n = read(NEXT);
  drop(NEXT);
  return n && Date.now() - (n.at ?? 0) < 864e5 ? n.next : null;
}

// What goes into the new user's metadata with the email link, so another device can finish.
export function metadataFor(prefs, next) {
  return { signup_prefs: { sms: !!prefs.sms, phone: prefs.sms ? prefs.phone : null, calendar: !!prefs.calendar,
    lang: prefs.lang, consent: prefs.sms ? prefs.consent : null }, signup_next: next ?? null };
}

/** True while this browser has not finished sign-up for the signed-in account. */
export function signupPending(account) {
  const state = account?.auth.state();
  return Boolean(state?.signedIn && !state.isGuest && !read(DONE + state.user.id));
}

/**
 * Call once a full account is signed in. Returns the choices that were saved (or null).
 * Safe to call on every page: it does its work once per account per browser.
 */
export async function finishSignup(account, { lang = 'en', extra = null } = {}) {
  const state = account?.auth.state();
  if (!state?.signedIn || state.isGuest) return null;
  const uid = state.user.id;
  if (read(DONE + uid)) return null;
  const meta = state.user.user_metadata?.signup_prefs ?? null;
  const base = readPending() ?? meta;
  // `extra`: choices made after signing in (the sign-up page's text-reminder step).
  const prefs = base || extra ? { lang, ...(base ?? {}), ...(extra ?? {}) } : null;
  let saved = !prefs;
  if (prefs) {
    const { error } = await account.supabase.rpc('set_notification_prefs', {
      p_sms: !!prefs.sms, p_phone: prefs.sms ? prefs.phone : null, p_calendar: !!prefs.calendar,
      p_lang: prefs.lang ?? lang, p_consent_text: prefs.sms ? prefs.consent : null,
    });
    if (error) console.warn('[signup] reminder choices not saved yet', error);
    else saved = true;
  }
  try {
    const { error } = await account.supabase.functions.invoke('send-welcome', { body: { lang: prefs?.lang ?? lang } });
    if (error) console.warn('[signup] welcome email not sent', error);
  } catch (error) { console.warn('[signup] welcome email not sent', error); }
  if (saved) { drop(PENDING); write(DONE + uid, Date.now()); }
  return prefs;
}
