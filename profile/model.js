// Decisions for the public profile page (/profile/?u=name), kept apart from the page so they can
// be tested without a browser.

import { HOUSE_NAMES } from '../lib/tournaments/house-names.js';

const SHAPE = /^(?=.{1,16}$)[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/;

/** The username a profile link asks for, or '' when it is not a possible username. */
export function wantedName(search) {
  const raw = new URLSearchParams(search).get('u') ?? '';
  const name = raw.trim().replace(/^@/, '');
  // House players keep the dots and underscores in their names; real usernames never have them.
  return SHAPE.test(name) || HOUSE_NAMES.some((n) => n.toLowerCase() === name.toLowerCase()) ? name : '';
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

// ---- Showcase: what a player picks to show at the top of their profile ----------------------

/** Everything a player can put in their showcase (the database accepts these ids, up to 3). */
export const SHOWCASE = [
  { id: 'best_hand', label: 'Biggest hand' },
  { id: 'win_rate', label: 'Win rate' },
  { id: 'best_streak', label: 'Best win streak' },
  { id: 'hands_won', label: 'Hands won' },
  { id: 'hands_played', label: 'Hands played' },
  { id: 'self_draw_rate', label: 'Self-drawn wins' },
  { id: 'average_faan', label: 'Average win' },
  { id: 'awards', label: 'Awards' },
  { id: 'member_since', label: 'Member since' },
];
export const DEFAULT_SHOWCASE = ['best_hand', 'win_rate', 'best_streak'];
export const SHOWCASE_MAX = 3;

/** Who may see a part of the profile. */
export const VISIBILITY = [
  { id: 'everyone', label: 'Everyone' },
  { id: 'friends', label: 'Friends only' },
  { id: 'only_me', label: 'Only me' },
];

/** A showcase as saved, cleaned: known ids, no repeats, at most three. */
export function cleanShowcase(list) {
  const known = new Set(SHOWCASE.map((s) => s.id));
  const out = [];
  for (const id of Array.isArray(list) ? list : DEFAULT_SHOWCASE) {
    if (known.has(id) && !out.includes(id)) out.push(id);
    if (out.length === SHOWCASE_MAX) break;
  }
  return out;
}

/**
 * Awards, earned from the lifetime figures. Each has a short name and how it was earned; the
 * ones not yet earned come back too (earned: false) so a player's own page can show what is next.
 */
export function awards(stats) {
  const s = stats ?? {};
  const list = [
    { id: 'first-win', name: 'First win', how: 'Won a hand', earned: (s.wins ?? 0) >= 1 },
    { id: 'ten-wins', name: 'Ten wins', how: 'Won 10 hands', earned: (s.wins ?? 0) >= 10 },
    { id: 'century', name: 'Century', how: 'Played 100 hands', earned: (s.hands ?? 0) >= 100 },
    { id: 'self-made', name: 'Self-made', how: 'Won 10 hands on your own draw', earned: (s.selfDraws ?? 0) >= 10 },
    { id: 'hot-hand', name: 'Hot hand', how: 'Won 3 hands in a row', earned: (s.bestStreak ?? 0) >= 3 },
    { id: 'big-hand', name: 'Big hand', how: 'Won a hand of 8 faan or more', earned: (s.biggestFaan ?? 0) >= 8 },
    { id: 'limit-hand', name: 'Limit hand', how: 'Won a 13-faan hand', earned: (s.biggestFaan ?? 0) >= 13 },
  ];
  return list;
}

/** The showcase cards to draw: label, the big value, and a line under it. */
export function showcaseCards(ids, stats, { createdAt, locale } = {}) {
  const s = stats ?? {};
  const pct = (n) => `${Math.round((n ?? 0) * 100)}%`;
  const avg = Number(s.averageFaan ?? 0);
  const won = awards(s).filter((a) => a.earned);
  const label = (id) => SHOWCASE.find((x) => x.id === id)?.label ?? id;
  const card = {
    best_hand: () => ({ value: `${s.biggestFaan ?? 0} faan`, note: 'in one winning hand' }),
    win_rate: () => ({ value: pct(s.winRate), note: `${s.wins ?? 0} of ${s.hands ?? 0} hands` }),
    best_streak: () => ({ value: String(s.bestStreak ?? 0), note: 'hands won in a row' }),
    hands_won: () => ({ value: String(s.wins ?? 0), note: 'winning hands' }),
    hands_played: () => ({ value: String(s.hands ?? 0), note: 'hands finished' }),
    self_draw_rate: () => ({ value: pct(s.selfDrawRate), note: `${s.selfDraws ?? 0} wins off the wall` }),
    average_faan: () => ({ value: `${Number.isInteger(avg) ? avg : avg.toFixed(1)} faan`, note: 'per winning hand' }),
    awards: () => ({ value: String(won.length), note: won.length ? won.map((a) => a.name).join(' · ') : 'none yet', awards: won }),
    member_since: () => {
      const d = new Date(createdAt);
      const ok = !Number.isNaN(d.getTime());
      return { value: ok ? new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric' }).format(d) : '—', note: 'first sat down' };
    },
  };
  return cleanShowcase(ids).map((id) => ({ id, label: label(id), ...card[id]() }));
}
