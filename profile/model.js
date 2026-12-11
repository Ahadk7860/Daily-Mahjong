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

/** The tabs on your own profile. Other players see only the card: games and figures are private. */
export const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'stats', label: 'Stats' },
  { id: 'games', label: 'Games' },
];

/** The tab a link asks for (?tab=games), or 'overview'. */
export function wantedTab(search) {
  const tab = new URLSearchParams(search).get('tab') ?? '';
  return TABS.some((t) => t.id === tab) ? tab : 'overview';
}

/** The page's own address for a tab: straight to /profile/, which skips the /u/ redirect. */
export function tabHref(name, tab = 'overview') {
  const u = `/profile/?u=${encodeURIComponent(name)}`;
  return tab === 'overview' ? u : `${u}&tab=${tab}`;
}

export const gamesLink = (name) => tabHref(name, 'games');

/** Every figure, for the Stats tab, in groups. */
export function statGroups(stats) {
  const pct = (n) => `${Math.round((n ?? 0) * 100)}%`;
  const s = stats ?? {};
  const avg = Number(s.averageFaan ?? 0);
  return [
    { title: 'Hands', tiles: [
      { label: 'Hands played', value: String(s.hands ?? 0) },
      { label: 'Hands won', value: String(s.wins ?? 0) },
      { label: 'Win rate', value: pct(s.winRate) },
      { label: 'Dealt in', value: pct(s.dealInRate), note: `${s.dealIns ?? 0} times you threw the winning tile` },
    ] },
    { title: 'Winning hands', tiles: [
      { label: 'Biggest hand', value: `${s.biggestFaan ?? 0} faan` },
      { label: 'Average win', value: `${Number.isInteger(avg) ? avg : avg.toFixed(1)} faan` },
      { label: 'Self-drawn', value: pct(s.selfDrawRate), note: `${s.selfDraws ?? 0} of your wins` },
      { label: 'Points', value: `${(s.points ?? 0) > 0 ? '+' : ''}${s.points ?? 0}` },
    ] },
    { title: 'Streaks', tiles: [
      { label: 'Current streak', value: String(s.currentStreak ?? 0), note: 'hands won in a row' },
      { label: 'Best streak', value: String(s.bestStreak ?? 0), note: 'hands won in a row' },
    ] },
  ];
}

/** The three numbers beside the name, like a social profile's counts. */
export function headerCounts(stats) {
  const s = stats ?? {};
  return [
    { label: (s.hands ?? 0) === 1 ? 'hand' : 'hands', value: String(s.hands ?? 0) },
    { label: (s.wins ?? 0) === 1 ? 'win' : 'wins', value: String(s.wins ?? 0) },
    { label: 'faan best', value: String(s.biggestFaan ?? 0) },
  ];
}
