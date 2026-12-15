// A player's public profile: who they are, and what the viewer can do about it (add them, answer
// their request, invite them to a table). Anyone can open it; the name, tile and joining date are
// public. A player's own page adds three tabs, Overview, Stats and Games, which only they can
// read (the database lets a player read only their own figures and games).

import { el, setStatus, hasSavedSession } from '/account/dom.js';
import { avatarImg } from '/account/avatar.js';
import { resolveConfig } from '/lib/account/config.js';
import { friendMessage, requestOutcome } from '/friends/model.js';
import { wantedName, profileLink, sinceText, relation, statTiles, TABS, wantedTab, tabHref, statGroups, headerCounts,
  showcaseCards, cleanShowcase } from '/profile/model.js';
import { deriveStats, fromProfileGames } from '/lib/account/stats.js';
import { readCache, writeCache, savedUserId } from '/account/page-cache.js';
import { gameHistory, nightsInARow, recentResults, weekOfNights, ordinal } from '/lib/tonight-model.js';
import { historyTable, historyRow, historyEmpty } from '/account/game-history.js';
import { artIcon } from '/lib/icons.js';
import { HOUSE_RATINGS, HOUSE_PICTURES } from '/lib/tournaments/house-names.js';
import { awards as allAwards } from '/profile/model.js';
import { isMember, memberBadge } from '/lib/member-badge.js';
import { gamesToUnlock, unlockText, newlyUnlocked, celebrate } from '/lib/rating-unlock.js';
import { ratingsToShow, houseVariant } from '/lib/rating-display.js';

const root = document.querySelector('#profile-root');
const wanted = wantedName(location.search);

let player = null;        // the public profile on the page
let account = null;
let viewer = null;        // the signed-in viewer's id, or null
let social = { friends: [], requests: [], blocked: [] };
let stats = null;
let status = null;
let tab = wantedTab(location.search);
const PAGE = 20;          // games per "Show more"
let games = null;         // your games so far on the Games tab (raw rows, newest first)
let gamesDone = false;    // true once a page came back short: there are no more
let gamesLoading = false;
let theirStats;           // another player's figures: undefined while loading, null when hidden
let theirGames;           // another player's last games: undefined while loading, null when hidden
let entries = null;       // your own tournament entries (streak and results moved here from Home)
let ratings;              // the player's ratings: undefined while loading, null if unavailable, [] if none shown

const state = (title, text, ...actions) => root.replaceChildren(el('section', { class: 'acct-card acct-state' },
  el('h2', {}, title), el('p', {}, text), actions.length ? el('div', { class: 'acct-state-actions' }, actions) : null));

// The public part is read without signing in, with the site's public key.
async function findPlayer(name) {
  const cfg = resolveConfig();
  // Every column: the showcase and visibility columns may not exist yet on an older database.
  const url = `${cfg.supabaseUrl}/rest/v1/profiles?select=*&display_name=ilike.${encodeURIComponent(name)}&limit=1`;
  const res = await fetch(url, { headers: { apikey: cfg.supabaseAnonKey, accept: 'application/json' } });
  if (!res.ok) throw new Error(`profiles ${res.status}`);
  const row = (await res.json())[0];
  return row && !row.is_guest ? { id: row.id, displayName: row.display_name, avatar: row.avatar, createdAt: row.created_at,
    showcase: cleanShowcase(row.showcase), statsVisibility: row.stats_visibility ?? 'everyone', showRating: row.show_rating ?? true,
    gamesVisibility: row.games_visibility ?? 'friends', banner: row.banner ?? 'gold', ratingDisplay: row.rating_display ?? 'auto' } : null;
}

// A visitor who is not signed in reads another player's figures and games with the public key.
async function publicRpc(name, args) {
  const cfg = resolveConfig();
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: cfg.supabaseAnonKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(args),
  });
  if (!res.ok) return null;
  return res.json();
}

// A house player has no account: their card comes from the roster, their figures and games from the
// matches the game server records for them (house_profile).
const houseName = (name) => [...HOUSE_RATINGS.keys()].find((n) => n.toLowerCase() === String(name).toLowerCase()) ?? null;
const houseCard = (name) => ({ id: `house:${name}`, displayName: name, avatar: HOUSE_PICTURES.get(name) ?? null, createdAt: null, house: true,
  showcase: cleanShowcase(['best_hand', 'average_faan', 'hands_won']), statsVisibility: 'everyone', gamesVisibility: 'everyone', showRating: true });
async function loadHouse() {
  const name = player.displayName;
  const rating = HOUSE_RATINGS.get(name);
  const data = await publicRpc('house_profile', { p_name: name, p_limit: 10 }).catch(() => null);
  if (player?.displayName !== name) return;
  const matches = Number(data?.matches ?? 0);
  // Most house players show a Hong Kong rating, about one in five an American one (lib/rating-display.js).
  ratings = [{ variant: houseVariant(name), rating, rd: 60, matches, provisional: false, shown: true, recent: [] }];
  if (data?.since) player = { ...player, createdAt: data.since };
  theirStats = data?.stats ? deriveStats(data.stats) : deriveStats({});
  const kind = { quick: 'Quick match', tournament: 'Tournament' };
  theirGames = (data?.games ?? []).map((g) => ({
    id: g.match_key, kind: g.kind, kindLabel: kind[g.kind] ?? 'Game', ended: g.played_at ? new Date(g.played_at) : null,
    place: g.place, points: g.points, won: g.place === 1, bestFaan: g.best_faan ?? 0, handsPlayed: g.hands,
    players: [{ me: true, name, points: g.points, house: true }, ...(g.opponents ?? []).map((o) => ({ me: false, name: o, points: '', house: !!houseName(o) }))],
    ready: true,
  }));
  renderIfChanged();
}

// Another player's figures and games, as far as they allow the viewer.
async function loadTheirs() {
  if (player?.house) return loadHouse();
  if (!player || viewer === player.id) return;
  const id = player.id;
  try {
    if (account?.stats?.getProfileStats && viewer) {
      [theirStats, theirGames, ratings] = await Promise.all([account.stats.getProfileStats(id), account.stats.getProfileGames(id, { limit: 5 }),
        account.stats.getProfileRating ? account.stats.getProfileRating(id) : null]);
    } else {
      const [st, gm, rt] = await Promise.all([publicRpc('profile_stats', { p_user: id }), publicRpc('profile_games', { p_user: id, p_limit: 5 }), publicRpc('profile_rating', { p_user: id })]);
      ratings = Array.isArray(rt) ? rt : null;
      theirStats = Array.isArray(st) && st[0] ? deriveStats(st[0]) : null;
      theirGames = Array.isArray(gm) ? fromProfileGames(gm) : null;
    }
  } catch (error) {
    console.error('[profile]', error);
    theirStats = theirStats ?? null; theirGames = theirGames ?? null;
  }
  if (player?.id === id) renderIfChanged();
}

// One action: the button shows it is working, the page is refreshed, the result is said once.
function button(text, cls, work, done) {
  const b = el('button', { class: `button ${cls}`, type: 'button' }, text);
  b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      // Drawn from the last visit's copy: sign-in may still be loading.
      account ??= await globalThis.dailyMahjongAccount?.ensure();
      if (!account) throw new Error('Sign-in did not load.');
      const result = await work();
      await loadSocial();
      render();
      setStatus(status, 'ok', typeof done === 'function' ? done(result) : done);
      document.dispatchEvent(new CustomEvent('mail:changed'));
    } catch (error) {
      console.error('[profile]', error);
      b.disabled = false;
      setStatus(status, 'error', friendMessage(error));
    }
  });
  return b;
}

function actions() {
  const name = player.displayName;
  const how = relation({ viewerId: viewer, target: player, ...social });
  // House players: Add friend like anyone, but they never answer (the request just waits).
  if (player.house && how.kind === 'none') {
    return [button('Add friend', 'button-jade', () => account.friends.requestHouse(name), (result) => requestOutcome(result, name))];
  }
  const open = (kind) => () => globalThis.dailyMahjongAccount?.open(kind);
  switch (how.kind) {
    case 'visitor':
      return [el('button', { class: 'button button-jade', type: 'button', onclick: open('signup') }, `Sign up to add ${name}`),
        el('button', { class: 'button button-outline', type: 'button', onclick: open('login') }, 'Log in')];
    case 'self': {
      const copy = el('button', { class: 'button button-quiet', type: 'button' }, 'Share profile');
      copy.addEventListener('click', async () => {
        const link = profileLink(name, location.origin);
        try {
          if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ title: `${name} on Cloud Mahjong`, url: link }); return; }
          await navigator.clipboard.writeText(link); setStatus(status, 'ok', 'Your profile link is copied.');
        }
        catch { setStatus(status, 'info', `Copy this link by hand: ${link}`); }
      });
      return [el('a', { class: 'button button-quiet', href: '/account/' }, 'Edit profile'), copy];
    }
    case 'friends':
      return [el('p', { class: 'profile-note' }, 'You are friends.'),
        el('a', { class: 'button button-jade', href: `/play/?new&invite=${encodeURIComponent(player.id)}` }, 'Invite to a table'),
        el('a', { class: 'button button-outline', href: '/friends/' }, 'All friends')];
    case 'incoming':
      return [el('p', { class: 'profile-note' }, `${name} wants to be friends.`),
        button('Accept', 'button-jade', () => account.friends.answer(how.requestId, true), `You and ${name} are now friends.`),
        button('Decline', 'button-quiet', () => account.friends.answer(how.requestId, false), 'Request declined. They are not told.')];
    case 'outgoing':
      return [el('p', { class: 'profile-note' }, 'Request sent. Waiting for an answer.'),
        button('Cancel request', 'button-quiet', () => account.friends.cancel(how.requestId), 'Request cancelled.')];
    case 'blocked':
      return [el('p', { class: 'profile-note' }, 'You have blocked this player.'),
        button('Unblock', 'button-quiet', () => account.friends.unblock(player.id), `${name} is unblocked.`)];
    default:
      return [button('Add friend', 'button-jade', () => account.friends.request(name), (result) => requestOutcome(result, name))];
  }
}

// "Member" under the name, with the gold check, for anyone with a Cloud Mahjong membership.
// Members also get the gold frame on their picture, and the gold tile header unless they picked plain.
function memberSlot(name, pic, gold) {
  const slot = el('p', { class: 'pf-member', hidden: true });
  isMember(name).then((on) => {
    if (!on) return;
    pic.classList.add('is-member');
    // Their gold tile header, unless they picked the plain one in Edit profile.
    if (gold) pic.closest('.pf-banner')?.classList.add('pf-gold');
    slot.replaceChildren(el('span', { class: 'member-chip' }, memberBadge(), 'Member'));
    slot.hidden = false;
  });
  return slot;
}

function render() {
  drawn = drawnKey();
  document.title = `${player.displayName} — Cloud Mahjong`;
  status = el('p', { class: 'acct-status', role: 'status' });
  const own = viewer === player.id;
  const figures = own ? stats : theirStats;
  const meds = figures ? medallions(player.showcase ?? cleanShowcase(), figures) : null;
  // A plain frame; members' turns gold once the check comes back.
  const pic = el('div', { class: 'pf-av' }, avatarImg(player.avatar, { size: 120, user: player.id }));
  const card = el('section', { class: 'profile-card pf-banner', 'aria-label': 'Player' },
    pic,
    el('div', { class: 'profile-id' },
      el('div', { class: 'pf-name' }, el('h1', {}, player.displayName), ratingPills()),
      player.house ? null : memberSlot(player.displayName, pic, player.banner !== 'plain'),
      el('p', {}, sinceText(player.createdAt)),
      own && stats ? el('ul', { class: 'profile-counts' },
        headerCounts(stats).map((c) => el('li', {}, el('b', {}, c.value), ' ', el('span', {}, c.label)))) : null,
      el('div', { class: 'profile-actions' }, actions(), status)),
    meds ? el('div', { class: 'pf-meds-wrap' }, meds,
      own ? el('a', { class: 'pf-edit', href: '/account/#showcase' }, 'Edit showcase') : null) : null);
  if (viewer !== player.id) return root.replaceChildren(card, ...theirSections());
  root.replaceChildren(card, tabBar(), el('div', { class: 'profile-panel', id: 'profile-panel', role: 'tabpanel',
    'aria-labelledby': `tab-${tab}`, tabindex: '-1' }, panel()));
  if (tab !== 'stats') loadGames();
}

// The rating: a small pill beside the name with a mini tile for the game (東 Hong Kong, a joker for
// American). Nothing when the player hides it from others. While it is provisional, others see "992?";
// the player sees how many more rated games it takes to unlock instead (lib/rating-unlock.js).
const VARIANT_TILE = { hk: ['東', ''], american: ['J', ' joker'] };
function ratingPill(r) {
  if (r.shown === false && viewer !== player.id) return null;
  const [face, cls] = VARIANT_TILE[r.variant] ?? VARIANT_TILE.hk;
  const name = VARIANT_NAME[r.variant] ?? r.variant;
  const tile = el('span', { class: `mini-tile${cls}`, 'aria-hidden': 'true' }, face);
  if (r.provisional && viewer === player.id && !player.house) {
    const n = gamesToUnlock(r);
    return el('span', { class: 'rpill is-provisional is-locked',
      title: `${name} rating: unlocks after ${n} more rated game${n === 1 ? '' : 's'} (Play online or tournaments)${r.shown === false ? ' · hidden from others' : ''}` },
      tile, el('span', { class: 'visually-hidden' }, `${name} rating: `), `${unlockText(n, (r.matches ?? 0) > 0)}`);
  }
  const matches = r.matches != null ? ` · ${r.matches} rated match${r.matches === 1 ? '' : 'es'}` : '';
  return el('span', { class: `rpill${r.provisional ? ' is-provisional' : ''}`,
    title: `${name} rating${matches}${r.provisional ? ' · provisional, settles after a few more rated matches' : ''}${r.shown === false ? ' · hidden from others' : ''}` },
    tile,
    el('span', { class: 'visually-hidden' }, `${name} rating `),
    `${Number(r.rating).toLocaleString('en-US')}${r.provisional ? '?' : ''}`);
}
// The pills for the games the player shows (their choice in Edit profile, lib/rating-display.js): by
// default the game they have a settled rating in, or play more. On your own page a game you chose but have
// not played rated yet shows still to unlock.
function ratingPills() {
  const own = viewer === player.id && !player.house;
  if (!Array.isArray(ratings) || (!ratings.length && !own)) return null;
  if (player.house) return ratings.map(ratingPill).filter(Boolean);
  const choice = ratings.find((r) => r.display)?.display ?? player.ratingDisplay ?? 'auto';
  const rows = ratingsToShow(ratings, choice, { own });
  return rows.length ? rows.map(ratingPill).filter(Boolean) : null;
}

// The showcase as three medallions on the banner: an icon, the big number, what it is.
const SHOWCASE_ICON = { best_hand: 'tiles', best_streak: 'streak', hands_won: 'results', hands_played: 'online',
  self_draw_rate: 'bots', average_faan: 'learn', awards: 'tournaments', member_since: 'calendar' };
function medallions(ids, figures) {
  const cards = showcaseCards(ids, figures, { createdAt: player.createdAt });
  if (!cards.length) return null;
  return el('ul', { class: 'pf-meds', 'aria-label': 'Showcase' }, cards.map((c) => el('li', { class: `med showcase-${c.id}` },
    artIcon(SHOWCASE_ICON[c.id] ?? 'results', 46), el('b', {}, c.value), el('small', {}, c.label))));
}

// Awards as badges. Your own page also shows the ones still to earn, dimmed, with how to get them.
function awardsSection(figures, { own }) {
  if (!figures) return null;
  const list = allAwards(figures).filter((a) => own || a.earned);
  if (!list.length) return null;
  const earned = list.filter((a) => a.earned).length;
  return el('section', { class: 'acct-card pf-awards', 'aria-labelledby': 'card-awards' },
    el('div', { class: 'sec-h' }, el('h2', { id: 'card-awards' }, 'Awards'),
      own ? el('span', { class: 'pf-count' }, `${earned} of ${list.length}`) : null),
    el('ul', { class: 'badges' }, list.map((a) => el('li', { class: `bdg${a.earned ? '' : ' lock'}`, title: a.earned ? a.how : `To earn: ${a.how}` },
      el('span', { 'aria-hidden': 'true' }, a.earned ? '★' : '?'), a.name, a.earned ? null : el('span', { class: 'visually-hidden' }, ' (not earned yet)')))));
}

// The tabs: buttons that swap the panel in place and keep the address in step, so a reload or a
// shared link opens the same tab. Arrow keys move between them, as in any tab list.
function tabBar() {
  const bar = el('div', { class: 'profile-tabs', role: 'tablist', 'aria-label': 'Your profile' },
    TABS.map((t) => el('button', { type: 'button', role: 'tab', id: `tab-${t.id}`, 'aria-controls': 'profile-panel',
      'aria-selected': t.id === tab ? 'true' : 'false', tabindex: t.id === tab ? '0' : '-1', onclick: () => pick(t.id) }, t.label)));
  bar.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const i = (TABS.findIndex((t) => t.id === tab) + step + TABS.length) % TABS.length;
    pick(TABS[i].id);
    document.getElementById(`tab-${TABS[i].id}`)?.focus();
  });
  return bar;
}

function pick(next) {
  if (next === tab) return;
  tab = next;
  history.replaceState(null, '', tabHref(player.displayName, tab));
  render();
}

function panel() {
  if (tab === 'stats') return statsPanel();
  if (tab === 'games') return gamesPanel();
  return overviewPanel();
}

const tiles = (list) => el('ul', { class: 'stat-tiles' }, list.map((t) => el('li', {},
  el('b', {}, t.value), el('span', {}, t.label), t.note ? el('small', {}, t.note) : null)));

function theirSections() {
  const name = player.displayName;
  const out = [];
  if (theirStats === undefined) out.push(el('section', { class: 'acct-card' }, el('p', { class: 'acct-card-note' }, 'Loading…')));
  else if (theirStats) { const aw = awardsSection(theirStats, { own: false }); if (aw) out.push(aw); }
  else out.push(el('section', { class: 'acct-card' }, el('p', { class: 'acct-card-note' }, `${name} keeps their figures private.`)));
  if (theirGames === undefined) return out;
  if (theirGames && theirGames.length) {
    const body = el('div', { class: 'history-body' }, historyTable(theirGames[0]?.ready ? theirGames : gameHistory(theirGames)));
    out.push(el('section', { class: 'history profile-history', 'aria-labelledby': 'card-their-games' },
      el('div', { class: 'history-head' }, artIcon('tiles', 44, 'history-head-icon'), el('h2', { id: 'card-their-games' }, 'Recent games')), body));
  } else if (theirGames === null) {
    const who = player.gamesVisibility === 'friends' ? `Only ${name}'s friends can see their games.` : `${name} keeps their games private.`;
    out.push(el('section', { class: 'acct-card' }, el('p', { class: 'acct-card-note' }, who)));
  }
  return out;
}

// Game names for the rating pill's tooltip.
const VARIANT_NAME = { hk: 'Hong Kong', american: 'American' };
// The Nightly 7 streak and your last results (these used to be on Home).
function nightlySection() {
  if (!entries) return null;
  const streak = nightsInARow(entries);
  const week = weekOfNights(entries);
  const results = recentResults(entries);
  const day = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return el('section', { class: 'acct-card profile-nightly', 'aria-labelledby': 'card-nightly' },
    el('div', { class: 'history-head' }, artIcon('streak', 44, 'history-head-icon'),
      el('h2', { id: 'card-nightly' }, streak > 0 ? `${streak}-night streak` : 'Start your streak')),
    el('p', { class: 'acct-card-note' }, streak > 0 ? 'Play the Nightly 7 tonight to keep it going.' : 'Play the Nightly 7 to light the first box.'),
    el('ol', { class: 'profile-week', 'aria-label': 'The last seven nights' }, week.map((d) => el('li', {
      class: [d.played ? 'is-played' : '', d.today ? 'is-today' : ''].join(' ').trim() || null,
      'aria-label': `${d.today ? 'Tonight' : d.letter}: ${d.played ? 'played' : 'not played'}` },
      el('span', { 'aria-hidden': 'true' }, d.letter), el('i', { 'aria-hidden': 'true' })))),
    el('h3', {}, 'Your results'),
    results.length
      ? el('ol', { class: 'profile-results' }, results.map((r) => el('li', {},
          el('span', {}, r.name, el('small', {}, day.format(r.start))),
          el('b', {}, ordinal(r.place)), el('span', { class: 'profile-points' }, `${r.points} pts`))))
      : el('p', { class: 'acct-card-note' }, 'No finished tournaments yet. Your places and points will show here after your first Nightly 7.'));
}

function overviewPanel() {
  return [
    nightlySection(),
    el('section', { class: 'acct-card', 'aria-labelledby': 'card-stats' },
      el('div', { class: 'history-head' }, artIcon('results', 44, 'history-head-icon'), el('h2', { id: 'card-stats' }, 'Your figures')),
      el('p', { class: 'acct-card-note' }, 'Only you can see these.'),
      stats ? tiles(statTiles(stats)) : el('p', { class: 'acct-card-note' }, 'Loading your figures…')),
    awardsSection(stats, { own: true }),
    gamesSection({ limit: 5 }),
  ];
}

function statsPanel() {
  if (!stats) return el('section', { class: 'acct-card' }, el('p', { class: 'acct-card-note' }, 'Loading your figures…'));
  return el('section', { class: 'acct-card profile-stats', 'aria-labelledby': 'card-allstats' },
    el('div', { class: 'history-head' }, artIcon('results', 44, 'history-head-icon'), el('h2', { id: 'card-allstats' }, 'Your stats')),
    el('p', { class: 'acct-card-note' }, 'Every hand you have finished, at any table. Only you can see these.'),
    statGroups(stats).map((g) => el('div', { class: 'stat-group' }, el('h3', {}, g.title), tiles(g.tiles))));
}

const gamesPanel = () => gamesSection({ limit: Infinity });

// The games list. The Overview shows the last five with a link to the tab; the tab pages
// through every game, twenty at a time, adding rows below the ones already shown.
let gamesBody = null;
let moreButton = null;
function gamesSection({ limit }) {
  const full = limit === Infinity;
  gamesBody = el('div', { class: 'history-body', 'data-limit': full ? 'all' : String(limit) });
  moreButton = full ? el('button', { class: 'button button-outline', type: 'button', onclick: () => loadGames(true) }, 'Show more games') : null;
  const head = el('div', { class: 'history-head' }, artIcon('tiles', 44, 'history-head-icon'),
    el('h2', { id: 'card-games' }, full ? 'All your games' : 'Recent games'));
  const section = el('section', { class: 'history profile-history', 'aria-labelledby': 'card-games' },
    head, gamesBody, full ? el('div', { class: 'history-more' }, moreButton) : null);
  drawGames();
  return section;
}

function drawGames() {
  if (!gamesBody) return;
  const full = gamesBody.dataset.limit === 'all';
  const list = games ?? readCache('games');
  if (!list) {
    gamesBody.replaceChildren(el('p', { class: 'acct-card-note' }, 'Loading your games…'));
    if (moreButton) moreButton.hidden = true;
    return;
  }
  const rows = gameHistory(full ? list : list.slice(0, Number(gamesBody.dataset.limit)));
  gamesBody.replaceChildren(rows.length ? historyTable(rows) : historyEmpty());
  if (moreButton) { moreButton.hidden = !rows.length || (games !== null && gamesDone); moreButton.disabled = gamesLoading; }
}

// The first page once (twenty games: enough for the Overview too), then a page per "Show more".
async function loadGames(more = false) {
  if (gamesLoading || viewer !== player?.id || (!more && games !== null)) return;
  account ??= await globalThis.dailyMahjongAccount?.ensure();
  if (!account?.stats?.getRecentGames) return;
  gamesLoading = true;
  if (moreButton) { moreButton.disabled = true; moreButton.textContent = more ? 'Loading…' : moreButton.textContent; }
  try {
    const offset = more ? (games?.length ?? 0) : 0;
    const page = await account.stats.getRecentGames({ limit: PAGE, offset });
    gamesDone = page.length < PAGE;
    if (more) {
      games = [...games, ...page];
      gamesLoading = false;
      const tbody = gamesBody?.querySelector('tbody');
      if (tbody) {
        tbody.append(...gameHistory(page).map((g) => historyRow(g)));
        if (moreButton) { moreButton.hidden = gamesDone; moreButton.disabled = false; moreButton.textContent = 'Show more games'; }
        return;
      }
    } else {
      games = page;
      writeCache('games', page.slice(0, 10), { user: viewer });   // Home's copy: its last ten
    }
  } catch (error) {
    console.error('[profile]', error);
    if (moreButton) moreButton.textContent = 'Show more games';
    setStatus(status, 'error', 'Your games did not load. Check your connection and try again.');
  }
  gamesLoading = false;
  drawGames();
}

let drawn = null;         // what is on screen, so the same data is not drawn twice
const drawnKey = () => JSON.stringify([player, viewer, social, stats, tab, theirStats, theirGames, entries, ratings]);
function renderIfChanged() {
  if (drawnKey() !== drawn) render();
}

async function loadSocial() {
  if (!viewer || viewer === player.id) { social = { friends: [], requests: [], blocked: [] }; return; }
  const [friends, requests, blocked] = await Promise.all([account.friends.list(), account.friends.requests(), account.friends.blocked()]);
  social = { friends, requests, blocked };
}

// Called once the player is known, and again whenever the viewer signs in or out.
async function showViewer(next) {
  if (!player) return;
  const s = next?.auth.state();
  const id = s?.signedIn && !s.isGuest ? s.user.id : null;
  account = next ?? account;
  viewer = id;
  try {
    await loadSocial();
    stats = viewer === player.id ? await account.stats.getMyStats().catch(() => readCache('stats')) : null;
    if (stats && viewer === player.id) writeCache('stats', stats, { user: viewer });
    entries = viewer === player.id && account.tournaments?.myEntries ? await account.tournaments.myEntries().catch(() => null) : null;
    if (viewer === player.id) ratings = account.stats.getProfileRating ? await account.stats.getProfileRating(viewer).catch(() => null) : null;
    // A rating that settled since the last visit and was not celebrated at the table (tab closed, other device).
    if (viewer === player.id) setTimeout(async () => { for (const r of newlyUnlocked(viewer, ratings)) await celebrate(r); }, 600);
  } catch (error) {
    console.error('[profile]', error);       // the public card still shows; actions fall back to Add friend
  }
  renderIfChanged();
  loadTheirs();
}

document.addEventListener('account:change', (event) => { if (event.detail?.account) showViewer(event.detail.account); });

(async () => {
  if (!wanted) {
    return state('No player by that name.', 'Usernames are 1 to 16 letters, numbers or dashes. Check the link and try again.',
      el('a', { class: 'button button-outline', href: '/friends/' }, 'Go to Friends'));
  }
  // The last visit's copy of this card draws at once; the live one follows.
  const cacheName = `player:${wanted.toLowerCase()}`;
  const saved = readCache(cacheName, { shared: true });
  if (saved) {
    player = saved;
    viewer = hasSavedSession() ? savedUserId() : null;
    if (viewer === player.id) stats = readCache('stats');
    else if (viewer) {
      const lists = readCache('friends');
      if (lists) social = { friends: lists.friends, requests: lists.requests, blocked: lists.blocked };
    }
    renderIfChanged();
  }
  try {
    const found = await findPlayer(wanted);
    if (found) writeCache(cacheName, found, { shared: true });
    player = found;
  } catch (error) {
    console.error('[profile]', error);
    if (!saved) {
      return state('This profile did not load.', 'This is usually a connection problem.',
        el('button', { class: 'button button-jade', type: 'button', onclick: () => location.reload() }, 'Try again'));
    }
  }
  if (!player && houseName(wanted)) player = houseCard(houseName(wanted));
  if (!player) {
    return state(`No player called ${wanted}.`, 'They may have changed their username. Ask them for a new link.',
      el('a', { class: 'button button-outline', href: '/friends/' }, 'Go to Friends'));
  }
  renderIfChanged();
  const api = globalThis.dailyMahjongAccount;
  if (api && hasSavedSession()) { const loaded = await api.ensure(); if (loaded) return showViewer(loaded); }
  loadTheirs();
})();
