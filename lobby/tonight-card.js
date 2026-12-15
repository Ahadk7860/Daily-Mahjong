// Tonight's Nightly 7: the big hero at the top of the Play page, over the table picture.
// Visitors see the schedule; a signed-in player also sees whether they are in, and last night's place.
import { tonight, ordinal, calendarFile } from '/lib/tonight-model.js';
import { heroCopy } from '/lobby/hero-copy.js';

function make(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  n.append(...kids);
  return n;
}

/** Draws the hero copy into `node` and keeps it current. Returns { update, setEntries }. */
export function mountTonightCard(node) {
  if (!node) return null;
  const stage = node.closest('.lobby-stage');
  let entries = [];
  const label = make('p', { class: 'eyebrow' });
  const title = make('h2');
  const when = make('p', { class: 'lobby-hero-when' });
  const note = make('p', { class: 'lobby-hero-last' });
  const last = make('p', { class: 'lobby-hero-last' });
  const chips = make('div', { class: 'lobby-hero-chips' });
  const main = make('a', { class: 'button button-jade' });
  const calendar = make('a', { download: 'nightly-7.ics' }, 'Add to calendar');
  const rules = make('a', { href: '/tournaments/' }, 'Field and rules');
  node.replaceChildren(
    make('div', {}, label, title, when, note, last, chips),
    make('div', { class: 'lobby-hero-act' }, main, make('div', { class: 'lobby-hero-links' }, calendar, rules)));
  node.setAttribute('aria-live', 'polite');

  let fileFor = 0;
  let chipsFor = '';
  function update() {
    // The Nightly 7 is Hong Kong rules: on American the page shows its own hero copy instead.
    const american = document.documentElement.dataset.game === 'american';
    let t;
    try { t = tonight({ now: new Date(), entries }); } catch { node.hidden = true; return; }
    node.hidden = american;
    if (stage) stage.dataset.state = american ? '' : t.state;
    const copy = heroCopy(t);
    label.textContent = copy.eyebrow;
    title.textContent = copy.title;
    const m = /^(Starts in |Ends in )(.+)$/.exec(copy.first);
    if (m) when.replaceChildren(m[1], make('b', { class: 'count' }, m[2]), ` · ${t.when}`);
    else when.textContent = `${copy.first} · ${t.when}`;
    note.textContent = copy.note;
    note.hidden = !copy.note;
    if (chipsFor !== copy.chips.join()) {
      chipsFor = copy.chips.join();
      chips.replaceChildren(...copy.chips.map((c) => make('span', { class: 'chip' }, c)));
    }
    chips.hidden = !copy.chips.length;
    main.hidden = !t.action;
    if (t.action) { main.textContent = t.action.text; main.href = t.action.href; }
    calendar.hidden = t.state === 'live';
    if (fileFor !== t.start.getTime()) {
      fileFor = t.start.getTime();
      calendar.href = `data:text/calendar;charset=utf-8,${encodeURIComponent(calendarFile(t))}`;
    }
    last.hidden = !t.last;
    if (t.last) last.textContent = `Last night you finished ${ordinal(t.last.place)} with ${t.last.points} ${t.last.points === 1 ? 'point' : 'points'}.`;
  }
  update();
  setInterval(() => { if (!document.hidden) update(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) update(); });
  return { update, setEntries(list) { entries = Array.isArray(list) ? list : []; update(); } };
}
