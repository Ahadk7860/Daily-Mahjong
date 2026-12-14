// Tonight's Nightly 7 at the top of the Play page (it used to be the first thing on Home).
// Visitors see the schedule; a signed-in player also sees whether they are in, and last night's place.
import { tonight, ordinal, calendarFile } from '/lib/tonight-model.js';

const ART = '/assets/home/nightly-table-720.26e44d1b.webp';
const ART_WIDE = '/assets/home/nightly-table-1280.bdad5fc7.webp';

function make(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  n.append(...kids);
  return n;
}

/** Draws the card into `node` and keeps it current. Returns { update, setEntries }. */
export function mountTonightCard(node) {
  if (!node) return null;
  let entries = [];
  const label = make('p', { class: 'eyebrow' });
  const title = make('h2');
  const detail = make('p');
  const when = make('p', { class: 'lobby-tonight-when' });
  const last = make('p', { class: 'lobby-tonight-last' });
  const main = make('a', { class: 'button button-jade' });
  const calendar = make('a', { class: 'text-link', download: 'nightly-7.ics' }, 'Add to calendar');
  const rules = make('a', { class: 'text-link', href: '/tournaments/' }, 'See the field and rules');
  node.replaceChildren(
    make('img', { src: ART, srcset: `${ART} 720w, ${ART_WIDE} 1280w`, sizes: '(min-width: 900px) 360px, 100vw',
      alt: '', width: '720', height: '403', decoding: 'async', fetchpriority: 'low' }),
    make('div', {}, label, title, detail, when, last),
    make('div', { class: 'lobby-tonight-actions' }, main, calendar, rules));
  node.setAttribute('aria-label', 'Tonight’s tournament');
  node.setAttribute('aria-live', 'polite');

  let fileFor = 0;
  function update() {
    // The Nightly 7 is Hong Kong rules: the card hides while American is picked.
    node.hidden = document.documentElement.dataset.game === 'american';
    let t;
    try { t = tonight({ now: new Date(), entries }); } catch { node.hidden = true; return; }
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
  }
  update();
  setInterval(() => { if (!document.hidden) update(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) update(); });
  return { update, setEntries(list) { entries = Array.isArray(list) ? list : []; update(); } };
}
