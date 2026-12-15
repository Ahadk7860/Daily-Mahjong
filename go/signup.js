// Sign-up for the ad landing page (/go/). The page fetches this file only once it is on screen, so
// sign-in's code never slows the first paint. Built into build/go/ by scripts/build-pages.mjs.

import { initAccount } from '/lib/account/index.js';
import { handoff, gamePath, friendly } from '/go/go-model.js';

const game = document.documentElement.dataset.game ?? '';

let accountPromise = null;
function account() {
  accountPromise ??= initAccount({
    turnstileContainer: '#go-turnstile',
    redirectTo: handoff(new URLSearchParams(location.search), location.origin, game),
  }).catch((error) => { accountPromise = null; throw error; });
  return accountPromise;
}

async function run(work) {
  try { return await work(await account()); }
  catch (error) {
    console.error('[go]', error);
    throw Object.assign(new Error(error?.message ?? 'failed'), { friendly: friendly(error) });
  }
}

/** Emails the sign-in link (a new address gets an account). It opens on any device. */
export function sendEmail(address) {
  return run((a) => a.auth.sendEmailLink(address));
}

/** Leaves for Google; the return trip lands on the welcome. */
export function google() {
  return run((a) => a.auth.signInWithGoogle());
}

/** Where to send someone who already has an account on this browser, or null. */
export async function signedInPath() {
  let saved = false;
  try { saved = Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k)); } catch { /* storage blocked */ }
  if (!saved) return null;
  const state = await (await account()).auth.ready({ guest: false });
  return state.signedIn && !state.isGuest ? gamePath(game) : null;
}
