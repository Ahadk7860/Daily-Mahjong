// The game history table: which game, who sat where, your place, points, best hand and date.
// Shared by Home (last 10 games) and the profile's Games tab (every game, a page at a time).

import { el } from '/account/dom.js';
import { avatarImg } from '/account/avatar.js';
import { artIcon } from '/lib/icons.js';
import { ordinal } from '/lib/tonight-model.js';

const KIND_ICON = { solo: 'bots', room: 'online', tournament: 'tournaments', quick: 'online' };
const BOT_ART = '/assets/icons/bots.69814603.webp';

/** "8 faan", or a dash when you did not win a hand (or the hands did not load). */
function bestCell(g) {
  if (!g.bestFaan) {
    return el('td', { class: 'history-best is-none', title: g.bestFaan === 0 ? 'No winning hand this game' : null }, '—');
  }
  return el('td', { class: 'history-best' }, el('b', {}, String(g.bestFaan)), el('small', {}, 'faan'));
}

/** A <table> of rows from gameHistory(). */
export function historyTable(rows) {
  const when = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  return el('table', { class: 'history-table' },
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Game'), el('th', { scope: 'col' }, 'Players'),
      el('th', { scope: 'col' }, 'Place'), el('th', { scope: 'col' }, 'Points'),
      el('th', { scope: 'col', title: 'Your biggest winning hand in the game' }, el('span', { class: 'history-wide' }, 'Best hand'), el('span', { class: 'history-narrow' }, 'Best')), el('th', { scope: 'col' }, 'Date'))),
    el('tbody', {}, rows.map((g) => historyRow(g, when))));
}

/** One <tr>, so a longer list can add rows without redrawing the ones on screen. */
export function historyRow(g, when = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })) {
  return el('tr', {},
    el('td', { class: 'history-kind' }, artIcon(KIND_ICON[g.kind] ?? 'tiles', 32, 'history-icon'), el('span', {}, g.kindLabel)),
    el('td', {}, el('ul', { class: 'history-players' }, g.players.map((p) => el('li', { class: p.me ? 'is-me' : null },
      p.bot ? el('img', { src: BOT_ART, alt: '', width: '20', height: '20', loading: 'lazy', class: 'avatar avatar-bot' }) : avatarImg(p.avatar, { size: 20, lazy: true, user: p.userId ?? p.name }),
      // Other players' names open their profile (house players' too).
      !p.me && !p.bot && p.name && (p.userId || p.house) ? el('a', { href: `/profile/?u=${encodeURIComponent(p.name)}` }, p.name) : el('span', {}, p.name),
      el('small', {}, String(p.points)))))),
    el('td', { class: g.won ? 'history-place is-win' : 'history-place' }, ordinal(g.place)),
    el('td', { class: g.points >= 0 ? 'history-points is-up' : 'history-points is-down' }, `${g.points > 0 ? '+' : ''}${g.points}`),
    bestCell(g),
    el('td', { class: 'history-date' }, g.ended ? when.format(g.ended) : ''));
}

/** The empty state: nothing finished yet. */
export const historyEmpty = () => el('div', { class: 'history-empty' },
  el('p', {}, 'Your finished games will show here, with who you played and how you placed.'),
  el('a', { class: 'button button-jade', href: '/lobby/' }, 'Play a game'));
