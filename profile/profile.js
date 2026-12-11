// A player's public profile: who they are, and what the viewer can do about it (add them, answer
// their request, invite them to a table). Anyone can open it; the name, tile and joining date are
// public. A player's own page adds three tabs, Overview, Stats and Games, which only they can
// read (the database lets a player read only their own figures and games).

import { el, setStatus, hasSavedSession } from '/account/dom.js';
import { avatarImg } from '/account/avatar.js';
import { resolveConfig } from '/lib/account/config.js';
import { friendMessage, requestOutcome } from '/friends/model.js';
import { wantedName, profileLink, sinceText, relation, statTiles, TABS, wantedTab, tabHref, statGroups, headerCounts } from '/profile/model.js';
import { readCache, writeCache, savedUserId } from '/account/page-cache.js';
import { gameHistory } from '/home/home-model.js';
import { historyTable, historyRow, historyEmpty } from '/account/game-history.js';
import { artIcon } from '/lib/icons.js';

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

const state = (title, text, ...actions) => root.replaceChildren(el('section', { class: 'acct-card acct-state' },
  el('h2', {}, title), el('p', {}, text), actions.length ? el('div', { class: 'acct-state-actions' }, actions) : null));

// The public part is read without signing in, with the site's public key.
async function findPlayer(name) {
  const cfg = resolveConfig();
  const url = `${cfg.supabaseUrl}/rest/v1/profiles?select=id,display_name,avatar,is_guest,created_at&display_name=ilike.${encodeURIComponent(name)}&limit=1`;
  const res = await fetch(url, { headers: { apikey: cfg.supabaseAnonKey, accept: 'application/json' } });
  if (!res.ok) throw new Error(`profiles ${res.status}`);
  const row = (await res.json())[0];
  return row && !row.is_guest ? { id: row.id, displayName: row.display_name, avatar: row.avatar, createdAt: row.created_at } : null;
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

function render() {
  drawn = JSON.stringify([player, viewer, social, stats, tab]);
  document.title = `${player.displayName} — Cloud Mahjong`;
  status = el('p', { class: 'acct-status', role: 'status' });
  const card = el('section', { class: 'acct-card profile-card' },
    avatarImg(player.avatar, { size: 120, user: player.id }),
    el('div', { class: 'profile-id' }, el('h1', {}, player.displayName), el('p', {}, sinceText(player.createdAt)),
      viewer === player.id && stats ? el('ul', { class: 'profile-counts' },
        headerCounts(stats).map((c) => el('li', {}, el('b', {}, c.value), ' ', el('span', {}, c.label)))) : null),
    el('div', { class: 'profile-actions' }, actions(), status));
  if (viewer !== player.id) return root.replaceChildren(card);
  root.replaceChildren(card, tabBar(), el('div', { class: 'profile-panel', id: 'profile-panel', role: 'tabpanel',
    'aria-labelledby': `tab-${tab}`, tabindex: '-1' }, panel()));
  if (tab !== 'stats') loadGames();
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

function overviewPanel() {
  return [
    el('section', { class: 'acct-card', 'aria-labelledby': 'card-stats' },
      el('div', { class: 'history-head' }, artIcon('results', 44, 'history-head-icon'), el('h2', { id: 'card-stats' }, 'Your figures'),
        el('button', { class: 'text-link', type: 'button', onclick: () => pick('stats') }, 'All stats')),
      el('p', { class: 'acct-card-note' }, 'Only you can see these.'),
      stats ? tiles(statTiles(stats)) : el('p', { class: 'acct-card-note' }, 'Loading your figures…')),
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
    el('h2', { id: 'card-games' }, full ? 'All your games' : 'Recent games'),
    full ? null : el('button', { class: 'text-link', type: 'button', onclick: () => pick('games') }, 'View all games'));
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
function renderIfChanged() {
  const key = JSON.stringify([player, viewer, social, stats, tab]);
  if (key !== drawn) render();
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
  } catch (error) {
    console.error('[profile]', error);       // the public card still shows; actions fall back to Add friend
  }
  renderIfChanged();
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
  if (!player) {
    return state(`No player called ${wanted}.`, 'They may have changed their username. Ask them for a new link.',
      el('a', { class: 'button button-outline', href: '/friends/' }, 'Go to Friends'));
  }
  renderIfChanged();
  const api = globalThis.dailyMahjongAccount;
  if (api && hasSavedSession()) { const loaded = await api.ensure(); if (loaded) showViewer(loaded); }
})();
