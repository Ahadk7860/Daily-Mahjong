// Asks Supabase Auth to send an email link without a PKCE challenge.
//
// The page's supabase-js client runs the PKCE flow, which is right for Google but wrong for email:
// a PKCE email link only finishes in the browser that asked for it (that browser holds the code
// verifier). People open email on their phone, in a mail app's own browser, or in another Chrome
// profile, and the link then lands on the site and signs nobody in.
//
// A request sent without a challenge makes Supabase put the session in the link's redirect
// (`#access_token=...`), which works wherever the link is opened. supabase-js has no per-call
// switch for this, so these two requests go to the Auth REST endpoints directly. The return trip
// is handled by takeAuthRedirect (client.js) and auth.ready().

import { AccountError } from './errors.js';

async function send(api, method, path, { redirectTo, bearer, body }) {
  const fetchFn = api.fetch ?? globalThis.fetch;
  const url = new URL(`${String(api.url).replace(/\/$/, '')}/auth/v1/${path}`);
  if (redirectTo) url.searchParams.set('redirect_to', redirectTo);
  let response;
  try {
    response = await fetchFn(url.toString(), {
      method,
      headers: {
        apikey: api.key,
        Authorization: `Bearer ${bearer ?? api.key}`,
        'Content-Type': 'application/json;charset=UTF-8',
        'X-Supabase-Api-Version': '2024-01-01',
      },
      body: JSON.stringify(body),
    });
  } catch (cause) {
    throw new AccountError('network', 'Could not reach the sign-in service. Check your connection.', cause);
  }
  let payload = null;
  try { payload = await response.json(); } catch { /* empty body */ }
  if (!response.ok) {
    const code = payload?.error_code ?? (typeof payload?.code === 'string' ? payload.code : null)
      ?? (response.status === 429 ? 'over_email_send_rate_limit' : 'unknown');
    const message = payload?.msg ?? payload?.message ?? payload?.error_description
      ?? `Sign-in service error (${response.status})`;
    throw new AccountError(code, message, payload);
  }
  return payload;
}

/**
 * Emails a sign-in link (or, for a new address, the confirm-your-email link).
 * @param {{url: string, key: string, fetch?: typeof fetch}} api
 */
export function requestSignInLink(api, { email, redirectTo, createUser = true, captchaToken = null, data = null }) {
  return send(api, 'POST', 'otp', {
    redirectTo,
    body: {
      email,
      data: data ?? {},
      create_user: createUser,
      gotrue_meta_security: { captcha_token: captchaToken ?? undefined },
    },
  });
}

/**
 * Emails a link that sets the signed-in user's email address (a guest becoming a full account, or
 * a change of address). `accessToken` is that user's current JWT.
 */
export function requestEmailChangeLink(api, { email, redirectTo, accessToken }) {
  return send(api, 'PUT', 'user', { redirectTo, bearer: accessToken, body: { email } });
}
