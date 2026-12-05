// Cloudflare Turnstile in the browser.
//
// Supabase Auth verifies the token itself when captcha is on in the project (config.jsonc
// "captcha"), so auth.js passes a fresh token to signInAnonymously / signInWithOtp. The game
// server can ask for a token too (e.g. room creation) and check it with turnstile-server.js.
// Tokens are single use and expire after 5 minutes, so get one right before each call.

import { AccountError } from './errors.js';

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let scriptPromise = null;

export function loadTurnstile(doc = globalThis.document) {
  if (globalThis.turnstile) return Promise.resolve(globalThis.turnstile);
  scriptPromise ??= new Promise((resolve, reject) => {
    const s = doc.createElement('script');
    s.src = SCRIPT_URL;
    s.async = true;
    s.onload = () => (globalThis.turnstile ? resolve(globalThis.turnstile)
      : reject(new AccountError('captcha_unavailable', 'Turnstile failed to initialise')));
    s.onerror = () => {
      scriptPromise = null;
      reject(new AccountError('captcha_unavailable', 'Could not load Turnstile'));
    };
    doc.head.appendChild(s);
  });
  return scriptPromise;
}

/**
 * Returns a function that yields a fresh Turnstile token each time it is called, or null when
 * no site key is configured (local development with captcha off).
 *
 * The widget is invisible unless Cloudflare needs the player to click a checkbox; then it
 * appears inside `container`, so give it a visible spot in the sign-in sheet.
 *
 * @param {{siteKey: string|null, container: HTMLElement|string, action?: string,
 *          timeoutMs?: number, turnstile?: object}} options
 */
export function createTokenSource({ siteKey, container, action = 'auth', timeoutMs = 60000,
                                    turnstile: injected } = {}) {
  if (!siteKey) return async () => null;
  let widgetId = null;
  let pending = null;
  let current = null;   // { resolve, reject } of the token request in flight

  const settle = (kind, value) => {
    const c = current;
    current = null;
    c?.[kind](value);
  };

  return async function getToken() {
    const ts = injected ?? await loadTurnstile();
    if (pending) return pending;
    pending = new Promise((resolve, reject) => {
      const timer = setTimeout(() => settle('reject', new AccountError('captcha_timeout',
        'Verification took too long, try again')), timeoutMs);
      current = {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      };
      if (widgetId === null) {
        widgetId = ts.render(container, {
          sitekey: siteKey, action, appearance: 'interaction-only', execution: 'execute',
          callback: (token) => settle('resolve', token),
          'error-callback': () => settle('reject', new AccountError('captcha_failed',
            'Verification failed, refresh and try again')),
          'expired-callback': () => {},
        });
      } else {
        ts.reset(widgetId);   // tokens are single use
      }
      ts.execute(widgetId);
    }).finally(() => { pending = null; });
    return pending;
  };
}
