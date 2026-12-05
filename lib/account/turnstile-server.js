// Server-side Turnstile check for the game server (Node 18+ or any runtime with fetch).
// Supabase Auth already checks tokens for sign-up and guest creation; use this for other
// protected actions such as room creation. Keep the secret in the server's environment.

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/**
 * @param {string} token      token from the browser
 * @param {object} opts
 * @param {string} opts.secret TURNSTILE_SECRET_KEY
 * @param {string} [opts.remoteIp] client IP (CF-Connecting-IP behind Cloudflare)
 * @param {string} [opts.expectedAction] reject tokens minted for another action
 * @param {string[]} [opts.expectedHostnames] reject tokens from other sites
 * @param {typeof fetch} [opts.fetch]
 * @returns {Promise<{ok: boolean, reason?: string, raw?: object}>}
 */
export async function verifyTurnstileToken(token, opts) {
  const { secret, remoteIp, expectedAction, expectedHostnames, fetch: f = fetch } = opts ?? {};
  if (!secret) throw new Error('verifyTurnstileToken: secret is required');
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
    return { ok: false, reason: 'missing-input-response' };
  }
  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.set('remoteip', remoteIp);
  let raw;
  try {
    const res = await f(VERIFY_URL, { method: 'POST', body });
    raw = await res.json();
  } catch {
    return { ok: false, reason: 'verify-unreachable' };
  }
  if (!raw.success) return { ok: false, reason: (raw['error-codes'] ?? []).join(',') || 'failed', raw };
  if (expectedAction && raw.action !== expectedAction) return { ok: false, reason: 'action-mismatch', raw };
  if (expectedHostnames?.length && !expectedHostnames.includes(raw.hostname)) {
    return { ok: false, reason: 'hostname-mismatch', raw };
  }
  return { ok: true, raw };
}
