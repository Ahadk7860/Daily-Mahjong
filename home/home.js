// Home for signed-in players (/home/): who you are, tonight's event, where to play, your results.
// Visitors do not see this page; they are sent to the landing page.

import { el, hasSavedSession } from '/account/dom.js';
import { avatarTile, isGuestName } from '/account/form-model.js';
import { tonight, nightsInARow, recentResults, calendarFile, ordinal } from '/home/home-model.js';

const root = document.querySelector('#home-root');
const FLAG = 'cm:home';
const toLanding = () => { try { localStorage.removeItem(FLAG); localStorage.removeItem('cm:home-entries'); } catch { /* nothing to clear */ } location.replace('/?landing'); };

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
  const node = el('section', { class: 'home-tonight', 'aria-live': 'polite', 'aria-label': 'Tonight’s tournament' },
    el('div', {}, label, title, detail, when, last),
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

const row = (href, title, note) => el('li', {}, el('a', { href },
  el('b', {}, title), el('small', {}, note), el('span', { 'aria-hidden': 'true' }, '›')));

function render() {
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
          row('/play/', 'Practice', 'A quick game against bots, any time'),
          row('/new', 'Play with friends', 'Open a private table and share the link'),
          row('/tournaments/', 'Tournaments', 'Schedule, standings and rules')))),
      el('div', {},
        el('section', { class: 'acct-card', 'aria-labelledby': 'home-results' },
          el('h2', { id: 'home-results' }, 'Your results'),
          results.length
            ? el('ol', { class: 'home-results' }, results.map((r) => el('li', {},
                el('span', {}, r.name, el('small', {}, day.format(r.start))),
                el('b', {}, ordinal(r.place)), el('span', { class: 'home-points' }, `${r.points} pts`))))
            : el('p', { class: 'acct-card-note' }, 'No finished tournaments yet. Your places and points will show here after your first Nightly 7.')),
        el('a', { class: 'acct-card home-learn', href: '/learn/hong-kong/' },
          el('img', { src: '/tiles/winds-east.webp', alt: '', width: '100', height: '125', loading: 'lazy' }),
          el('span', {}, el('b', {}, 'New to Hong Kong rules?'), el('small', {}, 'Faan, calls and winning hands in ten minutes.'))))));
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
    root.replaceChildren(el('section', { class: 'acct-card acct-state' }, el('h2', {}, 'Your home did not load.'),
      el('p', {}, 'This is usually a connection problem.'),
      el('div', { class: 'acct-state-actions' },
        el('button', { class: 'button button-jade', type: 'button', onclick: () => location.reload() }, 'Try again'),
        el('a', { class: 'button button-quiet', href: '/play/' }, 'Practice meanwhile'))));
    shown = null;
    return;
  }
  render();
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
  if (!api || !hasSavedSession()) return toLanding();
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
