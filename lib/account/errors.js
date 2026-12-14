// One error type for everything in lib/account, with a stable `code` the UI can switch on.

export class AccountError extends Error {
  /**
   * @param {string} code    stable machine code, e.g. 'name_taken', 'guest_not_allowed'
   * @param {string} message human-readable message
   * @param {unknown} [cause] original Supabase / Postgres error
   */
  constructor(code, message, cause) {
    super(message);
    this.name = 'AccountError';
    this.code = code;
    this.cause = cause;
  }
}

// Maps a Supabase/PostgREST/Postgres error to an AccountError. `hints` lets callers translate
// specific constraint names (e.g. profiles_display_name_key -> 'name_taken').
export function toAccountError(error, hints = {}) {
  if (!error) return null;
  if (error instanceof AccountError) return error;
  const text = `${error.message ?? ''} ${error.details ?? ''}`;
  for (const [needle, code] of Object.entries(hints)) {
    if (text.includes(needle)) return new AccountError(code, error.message, error);
  }
  const pg = error.code;
  const msg = String(error.message ?? 'Unknown error');
  if (pg === '23505') return new AccountError('duplicate', msg, error);
  if (pg === '23514') return new AccountError('invalid', msg, error);
  if (pg === '23502') return new AccountError('missing_details', msg, error);
  if (pg === 'P0002') return new AccountError('not_found', msg, error);
  if (pg === '55000') return new AccountError('not_open', msg, error);
  if (pg === '42501' || pg === 'PGRST301') {
    if (/membership/i.test(msg) || error.hint === 'membership') return new AccountError('membership_required', msg, error);
    if (/guest/i.test(msg)) return new AccountError('guest_not_allowed', msg, error);
    if (/two-factor/i.test(msg)) return new AccountError('mfa_required', msg, error);
    if (/sign in/i.test(msg)) return new AccountError('signed_out', msg, error);
    return new AccountError('forbidden', msg, error);
  }
  // supabase-js AuthError codes (identity_already_exists, email_exists, captcha_failed, ...)
  if (typeof error.code === 'string' && error.code) return new AccountError(error.code, msg, error);
  return new AccountError('unknown', msg, error);
}

// Unwraps a supabase-js `{ data, error }` result, throwing an AccountError on failure.
export function unwrap(result, hints) {
  if (result?.error) throw toAccountError(result.error, hints);
  return result?.data;
}
