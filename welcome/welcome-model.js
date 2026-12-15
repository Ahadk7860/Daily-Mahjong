// The new-player welcome: name, mahjong experience, a coach, a goal, then the membership offer
// (first week free). Pure data and decisions, so they can be tested without a page.

export const STEPS = ['name', 'experience', 'coach', 'goal', 'offer', 'done'];

// The ids are profiles.experience, which also sets where a new player's rating starts.
export const EXPERIENCE = [
  { id: 'new', label: "I don't know how to play", tile: 'dots-1' },
  { id: 'casual', label: 'I know the rules and basics', tile: 'bamboo-3' },
  { id: 'experienced', label: 'I know strategy and scoring', tile: 'characters-6' },
  { id: 'expert', label: "I'm a tournament player", tile: 'dragons-red' },
];

// "How did you hear about Cloud Mahjong?": optional, kept with the other answers as onboarding.heard.
// "ai" catches AI-assistant visits that arrive with no referrer, which the analytics can't see.
export const HEARD = [
  { id: 'search', label: 'Google or another search engine' },
  { id: 'ai', label: 'ChatGPT or another AI assistant' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'reddit', label: 'Reddit' },
  { id: 'friend', label: 'A friend or family member' },
  { id: 'other', label: 'Somewhere else' },
];

// The AI coach's personalities. Pictures: assets/coaches/ (illustrated, made in Higgsfield).
export const COACHES = [
  { id: 'mei', name: 'Auntie Mei', img: '/assets/coaches/mei.90b8a8a8.webp', line: 'Forty years at the table in Mong Kok. I will tell you the truth about your discards, kindly.' },
  { id: 'wong', name: 'Master Wong', img: '/assets/coaches/wong.324eac3b.webp', line: 'Patience wins more hands than luck. Let us study every one of yours.' },
  { id: 'kai', name: 'Kai', img: '/assets/coaches/kai.58f92db7.webp', line: 'Numbers, odds, waits. I will show you which tiles are really still live.' },
  { id: 'jade', name: 'Jade', img: '/assets/coaches/jade.bfc26e0d.webp', line: 'New to mahjong? Perfect. We will go one tile at a time.' },
  { id: 'ruby', name: 'Ruby', img: '/assets/coaches/ruby.5e44932a.webp', line: 'I play to win tournaments. I will coach you to do the same.' },
  { id: 'lau', name: 'Professor Lau', img: '/assets/coaches/lau.b993fe70.webp', line: 'Every hand tells a story. Together we will read yours.' },
];

export const GOALS = [
  { id: 'improve', label: 'Get better at mahjong', icon: '/assets/icons/streak.d67355c8.webp' },
  { id: 'hobby', label: 'Enjoy a fun hobby', icon: '/assets/icons/tiles.2a93319e.webp' },
  { id: 'play', label: 'Just here to play', icon: '/assets/icons/online.796fc809.webp' },
  { id: 'tournaments', label: 'Win tournaments', icon: '/assets/icons/tournaments.9997f67e.webp' },
  { id: 'friends', label: 'Play with friends', icon: '/assets/icons/friends.3be18b8e.webp' },
  { id: 'sharp', label: 'Keep my mind sharp', icon: '/assets/icons/learn.30a31808.webp' },
  { id: 'learn', label: 'Learn to play', icon: '/assets/icons/bots.69814603.webp' },
];

const NAME_PARTS = [
  ['Lucky', 'Jade', 'Red', 'Golden', 'Quiet', 'Bold', 'Swift', 'Calm', 'Clever', 'Happy'],
  ['Dragon', 'Bamboo', 'Wind', 'Pung', 'Tile', 'Lotus', 'Tiger', 'Crane', 'Plum', 'Kong'],
];

/** A few free-looking names to pick from (the page checks each one with the database). */
export function suggestNames(random = Math.random, count = 5) {
  const out = new Set();
  while (out.size < count) {
    const a = NAME_PARTS[0][Math.floor(random() * NAME_PARTS[0].length)];
    const b = NAME_PARTS[1][Math.floor(random() * NAME_PARTS[1].length)];
    const n = random() < 0.5 ? String(Math.floor(random() * 90) + 10) : '';
    out.add(`${a}${b}${n}`.slice(0, 16));
  }
  return [...out];
}

/** Where to go when the welcome is over: a path on this site only. */
export function nextPath(params) {
  const next = params.get('next');
  return next && /^\/(?![/\\])[^\s]*$/.test(next) && !next.startsWith('/welcome') ? next : '/lobby/';
}

/**
 * The step to open on.
 * @param {URLSearchParams} params  ?checkout=done (back from Stripe), ?offer or ?step=offer
 * @param {{experience?: string, coach?: string, goal?: string, doneAt?: string}} saved
 * @param {{isMember: boolean}} membership
 */
export function startStep(params, saved = {}, membership = { isMember: false }) {
  if (params.get('checkout') === 'done') return 'done';
  if (params.has('offer') || params.get('step') === 'offer') return membership.isMember ? 'done' : 'offer';
  if (saved.doneAt) return membership.isMember ? 'done' : 'offer';
  if (!saved.named) return 'name';
  if (!saved.experience) return 'experience';
  if (!saved.coach) return 'coach';
  if (!saved.goal && !saved.goalSkipped) return 'goal';
  return membership.isMember ? 'done' : 'offer';
}

export const coachById = (id) => COACHES.find((c) => c.id === id) ?? COACHES[0];

/** The line under the plan switch, chess.com style. */
export function offerLine(plan, trialAvailable, { plans, trialDays, price }) {
  const p = plans[plan];
  const cost = `${price(p.cents)}/${p.per}`;
  return trialAvailable ? `${trialDays === 7 ? '1 week' : `${trialDays} days`} free, then ${cost} · Cancel anytime` : `${cost} · Cancel anytime`;
}

/** "Sunday, December 21" from an ISO date. */
export function longDate(iso, locale = 'en-US') {
  if (!iso) return '';
  return new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(iso));
}

/**
 * Whether a player who just signed in should be sent to the welcome: a new account (made in the
 * last three days) that has not finished it, on a page where leaving is harmless.
 */
export function shouldWelcome({ profile, path, now = Date.now(), skipped = false }) {
  if (skipped || !profile || profile.isGuest) return false;
  if (profile.private?.settings?.onboarding?.doneAt) return false;
  const made = Date.parse(profile.createdAt ?? '');
  if (!Number.isFinite(made) || now - made > 3 * 86400e3) return false;
  return /^\/(lobby|tournaments|account|settings|friends|inbox|learn)?\/?$/.test(path) && !path.startsWith('/welcome');
}
