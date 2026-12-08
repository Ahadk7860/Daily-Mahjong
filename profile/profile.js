// A player's public profile: who they are, and what the viewer can do about it (add them, answer
// their request, invite them to a table). Anyone can open it; the name, tile and joining date are
// public. A player's own page also shows their figures, which only they can read.

import { el, setStatus, hasSavedSession } from '/account/dom.js';
import { avatarTile } from '/account/form-model.js';
import { resolveConfig } from '/lib/account/config.js';
import { friendMessage, requestOutcome } from '/friends/model.js';
import { wantedName, profileLink, sinceText, relation, statTiles } from '/profile/model.js';
import { readCache, writeCache, savedUserId } from '/account/page-cache.js';

const root = document.querySelector('#profile-root');
const wanted = wantedName(location.search);

let player = null;        // the public profile on the page
let account = null;
let viewer = null;        // the signed-in viewer's id, or null
let social = { friends: [], requests: [], blocked: [] };
let stats = null;
let status = null;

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
      const copy = el('button', { class: 'button button-outline', type: 'button' }, 'Copy my profile link');
      copy.addEventListener('click', async () => {
        const link = profileLink(name, location.origin);
        try { await navigator.clipboard.writeText(link); setStatus(status, 'ok', 'Your profile link is copied.'); }
        catch { setStatus(status, 'info', `Copy this link by hand: ${link}`); }
      });
      return [el('a', { class: 'button button-jade', href: '/account/' }, 'Edit profile'), copy];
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
  drawn = JSON.stringify([player, viewer, social, stats]);
  document.title = `${player.displayName} — Cloud Mahjong`;
  status = el('p', { class: 'acct-status', role: 'status' });
  const card = el('section', { class: 'acct-card profile-card' },
    el('img', { src: `/tiles/${avatarTile(player.avatar)}.webp`, alt: '', width: '100', height: '125' }),
    el('h1', {}, player.displayName),
    el('p', {}, sinceText(player.createdAt)),
    el('div', { class: 'profile-actions' }, actions(), status));
  const mine = viewer === player.id && stats
    ? el('section', { class: 'acct-card', 'aria-labelledby': 'card-stats' },
        el('h2', { id: 'card-stats' }, 'Your figures'),
        el('p', { class: 'acct-card-note' }, 'Only you can see these.'),
        el('ul', { class: 'stat-tiles' }, statTiles(stats).map((t) => el('li', {}, el('b', {}, t.value), el('span', {}, t.label)))))
    : null;
  root.replaceChildren(...[card, mine].filter(Boolean));
}

let drawn = null;         // what is on screen, so the same data is not drawn twice
function renderIfChanged() {
  const key = JSON.stringify([player, viewer, social, stats]);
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
    return state('No player by that name.', 'Usernames are 3 to 16 letters, numbers or dashes. Check the link and try again.',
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
