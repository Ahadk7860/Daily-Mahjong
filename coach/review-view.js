// Draws one hand's review: the coach's verdict, the key moments, and every move with its tiles,
// the grade, the reason, and the numbers behind it. Used by the table (after a hand) and by /coach/.

import { KINDS, kindName } from '/rules/engine.js';
import { TAGS } from './store.js';

export const GRADE_LABEL = { best: 'Best', good: 'Good', inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder' };
const GRADE_ORDER = ['best', 'good', 'inaccuracy', 'mistake', 'blunder'];

export const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
};

export const tile = (kind, cls = '') => el('img', { class: `cr-tile ${cls}`.trim(), src: `/tiles/${KINDS[kind]}.webp`, alt: kindName(kind), title: kindName(kind), width: 56, height: 70, loading: 'lazy', decoding: 'async' });

export const moveWord = (m) => m.type === 'discard' ? null : m.type === 'chow' ? 'Chow' : m.type === 'kong' ? 'Kong' : m.type === 'pung' ? 'Pung' : m.type === 'win' ? 'Win' : 'Pass';
const awayWord = (n) => n <= 0 ? 'Ready' : `${n} away`;

function handRow(d) {
  const row = el('div', { class: 'cr-hand', role: 'img', 'aria-label': `Your hand: ${d.hand.map(kindName).join(', ')}` });
  const played = d.played.type === 'discard' ? d.played.kind : -1;
  const best = d.best.type === 'discard' ? d.best.kind : -1;
  let markedPlayed = false, markedBest = false;
  for (const k of d.hand) {
    let cls = '', label = null;
    if (k === played && !markedPlayed) { markedPlayed = true; cls = played === best ? 'is-best' : 'is-played'; label = played === best ? 'You' : 'You'; if (played === best) markedBest = true; }
    else if (k === best && !markedBest) { markedBest = true; cls = 'is-best'; label = 'Coach'; }
    row.append(el('span', { class: `cr-slot ${cls}`.trim() }, tile(k), label ? el('b', {}, label) : null));
  }
  if (d.melds.length) {
    row.append(el('span', { class: 'cr-gap' }));
    for (const m of d.melds) {
      const kinds = m.type === 'chow' ? [m.kind, m.kind + 1, m.kind + 2] : Array(m.type === 'kong' ? 4 : 3).fill(m.kind);
      row.append(el('span', { class: 'cr-meld' }, kinds.map((k) => tile(k, 'is-shown'))));
    }
  }
  return row;
}

function claimRow(d, names) {
  const who = names?.[d.offered.from] ?? 'An opponent';
  return el('p', { class: 'cr-offer' }, tile(d.offered.kind, 'is-offer'),
    el('span', {}, `${who} threw the ${kindName(d.offered.kind)}. `,
      el('b', { class: d.grade === 'best' ? 'cr-ok' : 'cr-no' }, `You: ${moveWord(d.played)}`),
      d.grade === 'best' ? null : [' · ', el('b', { class: 'cr-ok' }, `Coach: ${moveWord(d.best)}`)]));
}

export function optionsTable(d) {
  if (d.options.length < 2 || d.grade === 'best') return null;
  const played = d.played.kind, best = d.best.kind;
  return el('table', { class: 'cr-options' },
    el('thead', {}, el('tr', {}, el('th', {}, 'If you throw'), el('th', {}, 'From ready'), el('th', {}, 'Useful tiles'), el('th', {}, 'Danger'))),
    el('tbody', {}, d.options.map((o) => el('tr', { class: o.kind === best ? 'is-best' : o.kind === played ? 'is-played' : null },
      el('td', {}, tile(o.kind, 'is-small'), el('span', {}, kindName(o.kind), o.kind === best ? el('i', {}, 'Coach') : o.kind === played ? el('i', {}, 'You') : null)),
      el('td', {}, awayWord(o.away)),
      el('td', {}, o.waits ? `${o.waitTiles} to win` : String(o.useful)),
      el('td', { class: `cr-danger-${o.danger}` }, o.danger)))));
}

function decisionCard(d, names, onAsk, onShow) {
  const slip = d.grade !== 'best' && d.grade !== 'good';
  return el('article', { class: `cr-move cr-${d.grade}`, id: `cr-move-${d.n}` },
    el('header', {},
      el('span', { class: 'cr-n' }, `Move ${d.n}`),
      el('span', { class: `cr-grade cr-grade-${d.grade}` }, GRADE_LABEL[d.grade]),
      d.tags.includes('dealt-in') ? el('span', { class: 'cr-chip' }, 'Dealt in') : null,
      el('span', { class: 'cr-wall' }, `${d.wallLeft} tiles left in the wall`)),
    handRow(d),
    d.offered ? claimRow(d, names) : null,
    el('p', { class: 'cr-text' }, d.text),
    optionsTable(d),
    el('div', { class: 'cr-acts' },
      onShow ? el('button', { class: 'cr-ask', type: 'button', onclick: () => onShow(d) }, 'Show on the board') : null,
      slip && onAsk ? el('button', { class: 'cr-ask', type: 'button', onclick: () => onAsk(d) }, 'Ask the coach about this move') : null));
}

/** The coach's verdict on the hand: who, the headline, accuracy and how many moves got each grade. */
export function reviewHead({ review, coach }) {
  const slips = review.keys.length;
  return el('header', { class: 'cr-head' },
    el('img', { class: 'cr-coach', src: coach.img, alt: '', width: 72, height: 72 }),
    el('div', { class: 'cr-verdict' },
      el('p', { class: 'cr-eyebrow' }, `${coach.name}'s review`),
      el('h2', {}, slips ? 'Here is what you could have done better' : 'Nothing to fix in this hand'),
      el('p', {}, review.summary),
      el('ul', { class: 'cr-counts' }, GRADE_ORDER.filter((g) => review.counts[g]).map((g) =>
        el('li', { class: `cr-grade-${g}` }, el('b', {}, String(review.counts[g])), ` ${GRADE_LABEL[g]}`)))),
    el('div', { class: 'cr-accuracy', title: 'How close your moves were to the coach\'s, across the whole hand' }, el('b', {}, `${review.accuracy}%`), el('span', {}, 'accuracy')));
}

/**
 * @param {HTMLElement} root
 * @param {{ entry: object, review: object, coach: {name: string, img: string}, onAsk?: (decision: object) => void, onShow?: (decision: object) => void }} p
 */
export function renderReview(root, { entry, review, coach, onAsk, onShow }) {
  const names = entry.names;
  const keys = review.keys.map((i) => review.decisions[i]);
  const habits = [...new Set(keys.flatMap((d) => d.tags))].filter((t) => TAGS[t]);
  const head = reviewHead({ review, coach });

  const list = el('div', { class: 'cr-list' });
  const tabs = el('div', { class: 'cr-tabs', role: 'tablist' });
  const show = (which) => {
    for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.tab === which));
    const moves = which === 'key' ? keys : review.decisions;
    list.replaceChildren(...(moves.length ? moves.map((d) => decisionCard(d, names, onAsk, onShow))
      : [el('p', { class: 'cr-empty' }, 'Every move matched the coach or came close. Open "All moves" to see each one.')]));
  };
  tabs.append(
    el('button', { type: 'button', role: 'tab', 'data-tab': 'key', onclick: () => show('key') }, `Key moments (${keys.length})`),
    el('button', { type: 'button', role: 'tab', 'data-tab': 'all', onclick: () => show('all') }, `All moves (${review.decisions.length})`));

  const lesson = habits.length ? el('aside', { class: 'cr-lesson' }, el('b', {}, 'Work on this next'), el('ul', {}, habits.slice(0, 2).map((t) => el('li', {}, el('strong', {}, `${TAGS[t][0]}. `), TAGS[t][1])))) : null;
  root.replaceChildren(head, lesson ?? '', tabs, list);
  show(keys.length ? 'key' : 'all');
}
