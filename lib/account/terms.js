// Keeps, with each account, which version of the Terms and Privacy Policy was in force when it
// last signed in, and when that was first noted (Supabase user metadata: terms_version,
// terms_recorded_at). The sign-in sheet says that continuing agrees to them, with links.
//
// This is a note, not proof: a player can edit their own metadata. It shows support staff what a
// player was shown, and lets a later version of the terms be announced to those who have not
// seen it. Guests are not recorded: they have not signed in.
import { LEGAL } from '../../legal/config.mjs';

export const TERMS_VERSION = LEGAL.version;

let busy = false;
export function recordTerms(supabase, session) {
  const user = session?.user;
  if (!user || user.is_anonymous || busy) return;
  if (user.user_metadata?.terms_version === TERMS_VERSION) return;
  busy = true;
  // After the sign-in event has finished: supabase-js must not be called from inside it.
  setTimeout(() => {
    Promise.resolve()
      .then(() => supabase.auth.updateUser({ data: { terms_version: TERMS_VERSION, terms_recorded_at: new Date().toISOString() } }))
      .catch(() => { /* tried again at the next sign-in */ })
      .finally(() => { busy = false; });
  }, 0);
}
