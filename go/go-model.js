// The ad landing page (/go/): where a new account goes next. Pure, so it can be tested without a page.

const TAGS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];

/** The first page after the welcome: the game the ad was about. */
export function gamePath(game) {
  return game === 'am' ? '/american/' : game === 'hk' ? '/play/' : '/lobby/';
}

/**
 * The address a Google sign-in or an emailed link returns to: the new-player welcome, then the game.
 *
 * It carries the ad's tags. Most people click the ad on a phone, inside Facebook or Instagram, and
 * open the emailed link somewhere else (their computer, or the phone's own browser). That browser
 * has never seen the ad, so without the tags the new account would count as a direct visit.
 * analytics.js reads them from this address as that browser's first touch.
 *
 * @param {URLSearchParams} params  the landing page's own query
 * @param {string} origin           e.g. https://cloudmahjong.com
 * @param {string} game             'hk', 'am' or ''
 */
export function handoff(params, origin, game) {
  const out = new URLSearchParams({ next: gamePath(game) });
  for (const tag of TAGS) {
    const value = String(params.get(tag) ?? '').slice(0, 120);
    if (value) out.set(tag, value);
  }
  // analytics.js only records that a Facebook click id was present, never the id itself.
  if (params.has('fbclid')) out.set('fbclid', '1');
  return `${origin}/welcome/?${out}`;
}

const MESSAGES = {
  invalid_email: 'Please enter your email address, like name@example.com.',
  captcha_failed: 'We could not check that you are human. Refresh the page and try again.',
  captcha_timeout: 'The human check took too long. Please try again.',
  captcha_unavailable: 'The human check could not load. Check your connection and try again.',
  over_email_send_rate_limit: 'Too many emails sent just now. Wait a few minutes and try again.',
  over_request_rate_limit: 'Too many tries. Wait a minute and try again.',
  rate_limited: 'Too many tries. Wait a minute and try again.',
  network: 'Could not reach the sign-in service. Check your connection and try again.',
};

/** A plain sentence for a sign-in error, or null when there is none worth showing. */
export function friendly(error) {
  return MESSAGES[error?.code] ?? null;
}
