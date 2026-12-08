// Home for signed-in players (/home/): who you are, tonight's event, where to play, your results.
// Visitors do not see this page; they are sent to the landing page.

import { el, hasSavedSession } from '/account/dom.js';
import { avatarTile, isGuestName } from '/account/form-model.js';
import { tonight, nightsInARow, recentResults, calendarFile, ordinal, gameHistory, weekOfNights, landingUrl } from '/home/home-model.js';
import { artIcon } from '/lib/icons.js';
import { readCache, writeCache } from '/account/page-cache.js';

const ART = '/assets/home/nightly-table-720.26e44d1b.webp';
const ART_WIDE = '/assets/home/nightly-table-1280.bdad5fc7.webp';

const root = document.querySelector('#home-root');
const FLAG = 'cm:home';
const toLanding = () => { try { localStorage.removeItem(FLAG); localStorage.removeItem('cm:home-entries'); } catch { /* nothing to clear */ } location.replace(landingUrl(location)); };

let account = null;
let profile = null;
let entries = [];
let shown = null;
let card = null;          // { update() } once the page is drawn

function tonightCard() {
  const label = el('p', { class: 'eyebrow' });
  const title = el('h2');
  const detail = el('p', { class: 'home-tonight-detail' });
  const when = el('p', { class: 'home-tonight-when' });
  const main = el('a', { class: 'button button-jade button-large' });
  const calendar = el('a', { class: 'button button-quiet', download: 'nightly-7.ics' }, 'Add to calendar');
  const manage = el('a', { class: 'text-link', href: '/tournaments/' }, 'See the field and rules');
  const last = el('p', { class: 'home-tonight-last' });
  const art = el('img', { class: 'home-tonight-art', src: ART, srcset: `${ART} 720w, ${ART_WIDE} 1280w`,
    sizes: '(min-width: 900px) 640px, 100vw', alt: '', width: '720', height: '403', decoding: 'async', fetchpriority: 'low' });
  const node = el('section', { class: 'home-tonight', 'aria-live': 'polite', 'aria-label': 'Tonight’s tournament' },
    art,
    el('div', { class: 'home-tonight-copy' }, label, title, detail, when, last),
    el('div', { class: 'home-tonight-actions' }, main, calendar, manage));
  let fileFor = 0;
  const update = () => {
    const t = tonight({ now: new Date(), entries });
    node.dataset.state = t.state;
    label.textContent = t.label; title.textContent = t.title; detail.textContent = t.detail; when.textContent = t.when;
    main.hidden = !t.action;
    if (t.action) { main.textContent = t.action.text; main.href = t.action.href; }
    calendar.hidden = t.state === 'live';
    if (fileFor !== t.start.getTime()) {
      fileFor = t.start.getTime();
      calendar.href = `data:text/calendar;charset=utf-8,${encodeURIComponent(calendarFile(t))}`;
    }
    last.hidden = !t.last;
    if (t.last) last.textContent = `Last night you finished ${ordinal(t.last.place)} with ${t.last.points} points.`;
  };
  update();
  return { node, update };
}

const row = (href, title, note, icon) => el('li', {}, el('a', { href },
  artIcon(icon, 48, 'home-row-icon'), el('b', {}, title), el('small', {}, note), el('span', { 'aria-hidden': 'true' }, '›')));

// Seven boxes for the last seven nights, filled on the nights the player entered.
function streakCard(streak) {
  const week = weekOfNights(entries);
  return el('section', { class: 'acct-card home-streak', 'aria-labelledby': 'home-streak' },
    el('div', { class: 'home-card-head' }, artIcon('streak', 44, 'home-card-icon'),
      el('div', {}, el('h2', { id: 'home-streak' }, streak > 0 ? `${streak}-night streak` : 'Start your streak'),
        el('p', {}, streak > 0 ? 'Play tonight to keep it going.' : 'Play the Nightly 7 to light the first box.'))),
    el('ol', { class: 'home-week', 'aria-label': 'The last seven nights' }, week.map((d) => el('li', {
      class: [d.played ? 'is-played' : '', d.today ? 'is-today' : ''].join(' ').trim() || null,
      'aria-label': `${d.today ? 'Tonight' : d.letter}: ${d.played ? 'played' : 'not played'}` },
      el('span', { 'aria-hidden': 'true' }, d.letter), el('i', { 'aria-hidden': 'true' })))));
}

// Last games, like a chess site's game history: filled in after the page is up.
const history = el('section', { class: 'home-history', 'aria-labelledby': 'home-history' },
  el('div', { class: 'home-card-head' }, artIcon('tiles', 44, 'home-card-icon'), el('h2', { id: 'home-history' }, 'Game history')),
  el('div', { class: 'home-history-body' }, el('p', { class: 'acct-card-note' }, 'Loading your games…')));
let historyFor = null;
let historyDrawn = null;  // the games on screen, as JSON, so an unchanged list is not redrawn
async function loadHistory() {
  if (historyDrawn === null) {
    const saved = readCache('games');
    if (saved) drawHistory(saved);
  }
  if (!account?.stats?.getRecentGames || historyFor === shown) return;
  historyFor = shown;
  let games = null;
  try { games = await account.stats.getRecentGames({ limit: 10 }); writeCache('games', games, { user: shown }); }
  catch (error) { console.error('[home]', error); historyFor = null; if (historyDrawn !== null) return; games = []; }
  drawHistory(games);
}
function drawHistory(games) {
  const json = JSON.stringify(games);
  if (json === historyDrawn) return;
  historyDrawn = json;
  const body = history.querySelector('.home-history-body');
  const rows = gameHistory(games);
  if (!rows.length) {
    body.replaceChildren(el('div', { class: 'home-history-empty' },
      el('p', {}, 'Your finished games will show here, with who you played and how you placed.'),
      el('a', { class: 'button button-jade', href: '/lobby/' }, 'Play a game')));
    return;
  }
  const when = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const kindIcon = { solo: 'bots', room: 'online', tournament: 'tournaments' };
  body.replaceChildren(el('table', { class: 'home-history-table' },
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Game'), el('th', { scope: 'col' }, 'Players'),
      el('th', { scope: 'col' }, 'Place'), el('th', { scope: 'col' }, 'Points'), el('th', { scope: 'col' }, 'Date'))),
    el('tbody', {}, rows.map((g) => el('tr', {},
      el('td', { class: 'home-history-kind' }, artIcon(kindIcon[g.kind] ?? 'tiles', 32, 'home-history-icon'), el('span', {}, g.kindLabel)),
      el('td', {}, el('ul', { class: 'home-history-players' }, g.players.map((p) => el('li', { class: p.me ? 'is-me' : null },
        el('img', { src: p.bot ? '/assets/icons/bots.69814603.webp' : `/tiles/${avatarTile(p.avatar)}.webp`, alt: '', width: '20', height: '25', loading: 'lazy' }),
        el('span', {}, p.name), el('small', {}, String(p.points)))))),
      el('td', { class: g.won ? 'home-history-place is-win' : 'home-history-place' }, ordinal(g.place)),
      el('td', { class: g.points >= 0 ? 'home-history-points is-up' : 'home-history-points is-down' }, `${g.points > 0 ? '+' : ''}${g.points}`),
      el('td', { class: 'home-history-date' }, g.ended ? when.format(g.ended) : ''))))));
}

let drawnKey = null;      // what render() last drew, so the same data is not drawn twice
const drawKey = () => JSON.stringify([profile?.displayName, profile?.avatar, entries]);
function render() {
  drawnKey = drawKey();
  const named = !isGuestName(profile.displayName);
  const streak = nightsInARow(entries);
  const results = recentResults(entries);
  const day = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  card = tonightCard();
  root.replaceChildren(
    el('a', { class: 'home-player', href: '/account/' },
      el('img', { src: `/tiles/${avatarTile(profile.avatar)}.webp`, alt: '', width: '100', height: '125' }),
      el('span', {}, el('b', {}, named ? profile.displayName : 'Pick your table name'),
        el('small', {}, streak > 1 ? `${streak} nights in a row` : streak === 1 ? '1 night played. Come back tomorrow to start a run.' : 'Play tonight to start a run.')),
      el('span', { class: 'home-player-edit' }, named ? 'Account' : 'Set it now')),
    el('div', { class: 'home-grid' },
      el('div', {}, card.node,
        el('nav', { 'aria-label': 'Play' }, el('ul', { class: 'home-rows' },
          row('/play/', 'Practice', 'A quick game against bots, any time', 'bots'),
          row('/new', 'Play with friends', 'Open a private table and share the link', 'friends'),
          row('/tournaments/', 'Tournaments', 'Schedule, standings and rules', 'tournaments')))),
      el('div', {},
        el('section', { class: 'acct-card', 'aria-labelledby': 'home-results' },
          el('div', { class: 'home-card-head' }, artIcon('results', 44, 'home-card-icon'), el('h2', { id: 'home-results' }, 'Your results')),
          results.length
            ? el('ol', { class: 'home-results' }, results.map((r) => el('li', {},
                el('span', {}, r.name, el('small', {}, day.format(r.start))),
                el('b', {}, ordinal(r.place)), el('span', { class: 'home-points' }, `${r.points} pts`))))
            : el('p', { class: 'acct-card-note' }, 'No finished tournaments yet. Your places and points will show here after your first Nightly 7.')),
        streakCard(streak),
        el('a', { class: 'acct-card home-learn', href: '/learn/hong-kong/' },
          artIcon('learn', 56, 'home-learn-icon'),
          el('span', {}, el('b', {}, 'New to Hong Kong rules?'), el('small', {}, 'Faan, calls and winning hands in ten minutes.'))))),
    history);
  loadHistory();
}

// The last visit's results, so Home draws at once for a returning player and then catches up.
const SAVED = 'cm:home-entries';
function readSaved(id) {
  try { const saved = JSON.parse(localStorage.getItem(SAVED)); return saved?.id === id ? saved.entries : null; } catch { return null; }
}
function keepSaved(id) {
  try { localStorage.setItem(SAVED, JSON.stringify({ id, entries })); } catch { /* storage full or blocked */ }
}
function drawFromLastVisit() {
  const last = globalThis.dailyMahjongAccount?.last?.();
  const saved = last && readSaved(last.id);
  if (!saved || shown) return;
  profile = last; entries = saved;
  render();
}

async function show(next) {
  const state = next?.auth.state();
  if (!state?.signedIn || state.isGuest) return toLanding();
  const key = state.user.id;
  if (shown === key) return;
  shown = key; account = next;
  try { localStorage.setItem(FLAG, '1'); } catch { /* the front page just will not skip ahead */ }
  try {
    [profile, entries] = await Promise.all([
      account.profiles.getMyProfile(),
      account.tournaments.myEntries().catch((error) => { console.error('[home]', error); return readSaved(key) ?? []; }),
    ]);
    keepSaved(key);
  } catch (error) {
    console.error('[home]', error);
    if (drawnKey) { shown = null; return; }   // keep the last visit's Home on screen
    root.replaceChildren(el('section', { class: 'acct-card acct-state' }, el('h2', {}, 'Your home did not load.'),
      el('p', {}, 'This is usually a connection problem.'),
      el('div', { class: 'acct-state-actions' },
        el('button', { class: 'button button-jade', type: 'button', onclick: () => location.reload() }, 'Try again'),
        el('a', { class: 'button button-quiet', href: '/play/' }, 'Practice meanwhile'))));
    shown = null;
    return;
  }
  if (drawKey() !== drawnKey) render(); else loadHistory();
}

async function refreshEntries() {
  if (!account || document.hidden) return;
  try { entries = await account.tournaments.myEntries(); keepSaved(shown); card?.update(); } catch { /* keep what we have */ }
}

document.addEventListener('account:change', (event) => { if (event.detail?.account) show(event.detail.account); });
setInterval(() => { if (!document.hidden) card?.update(); }, 15000);
setInterval(refreshEntries, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { card?.update(); refreshEntries(); } });

(async () => {
  const api = globalThis.dailyMahjongAccount;
  // A first sign-in arrives with its tokens in the address before any session is saved.
  const arriving = /[?&#](code|access_token)=/.test(location.search + location.hash);
  if (!api || (!hasSavedSession() && !arriving)) return toLanding();
  drawFromLastVisit();
  const loaded = await api.ensure();
  if (!loaded) {
    root.replaceChildren(el('section', { class: 'acct-card acct-state' }, el('h2', {}, 'Sign-in did not load.'),
      el('p', {}, 'Check your connection and try again.'),
      el('div', { class: 'acct-state-actions' }, el('button', { class: 'button button-jade', type: 'button', onclick: () => location.reload() }, 'Try again'))));
    return;
  }
  show(loaded);
})();
