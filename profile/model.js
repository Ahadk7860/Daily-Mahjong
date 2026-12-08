// Decisions for the public profile page (/profile/?u=name), kept apart from the page so they can
// be tested without a browser.

const SHAPE = /^(?=.{1,16}$)[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/;

/** The username a profile link asks for, or '' when it is not a possible username. */
export function wantedName(search) {
  const raw = new URLSearchParams(search).get('u') ?? '';
  const name = raw.trim().replace(/^@/, '');
  return SHAPE.test(name) ? name : '';
}

export const profileLink = (name, origin = 'https://cloudmahjong.com') => `${origin}/u/${encodeURIComponent(name)}`;

/** "Playing since December 2026" */
export function sinceText(createdAt, locale) {
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return '';
  return `Playing since ${new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(d)}`;
}

/**
 * How the viewer stands to the player on the page.
 * @returns {{kind: 'visitor'|'self'|'friends'|'incoming'|'outgoing'|'blocked'|'none', since?: string, requestId?: number}}
 */
export function relation({ viewerId, target, friends = [], requests = [], blocked = [] }) {
  if (!viewerId) return { kind: 'visitor' };
  if (viewerId === target.id) return { kind: 'self' };
  if (blocked.some((b) => b.id === target.id)) return { kind: 'blocked' };
  const friend = friends.find((f) => f.id === target.id);
  if (friend) return { kind: 'friends', since: friend.since };
  const request = requests.find((r) => r.id === target.id);
  if (request) return { kind: request.incoming ? 'incoming' : 'outgoing', requestId: request.requestId };
  return { kind: 'none' };
}

/** The figures shown on a player's own profile. */
export function statTiles(stats) {
  const pct = (n) => `${Math.round((n ?? 0) * 100)}%`;
  return [
    { label: 'Hands played', value: String(stats?.hands ?? 0) },
    { label: 'Hands won', value: String(stats?.wins ?? 0) },
    { label: 'Win rate', value: pct(stats?.winRate) },
    { label: 'Best streak', value: String(stats?.bestStreak ?? 0) },
    { label: 'Biggest hand', value: `${stats?.biggestFaan ?? 0} faan` },
  ];
}
