// The coach's front door for players who are not members yet: who their coach is, what the
// membership opens, a look at replay mode, the price, and one button to start. Shown on /coach/ and
// over the table when a non-member asks for a review, once the members-only switch is on.
// (`/coach/?locked` shows it to anyone, to preview the page.)

import { PLANS, TRIAL_DAYS, price, yearlySaving } from '../lib/account/membership.js';
import { offerUrl } from './access.js';

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v; else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
};

/** What a member gets, in the order the page shows it. */
export const FEATURES = Object.freeze([
  { icon: '🎯', title: 'Every mistake, found', text: 'After each practice hand your coach grades every move you made and marks the ones that cost you.' },
  { icon: '🀄', title: 'Replay mode', text: 'Go back to the exact moment, with the board open: the tile you threw, the tile your coach would throw, and why.' },
  { icon: '💬', title: 'Ask your coach anything', text: 'Chat about your own hands. Ask why a move was wrong and jump straight to it on the board.' },
  { icon: '📈', title: 'Know what to work on', text: 'Accuracy for every hand and the habits that cost you most, tracked across your games.' },
  { icon: '⭐', title: 'Saved replays', text: 'Keep your best and worst hands and come back to them whenever you like.' },
  { icon: '🏆', title: 'Every tournament', text: 'The same membership opens every Cloud Mahjong tournament.' },
]);

/**
 * @param {{ coach: {name: string, img: string, line: string}, next?: string, hook?: string|null }} p
 *   `next` is where the player lands after joining; `hook` is a line about the hand they just played.
 * @returns {HTMLElement}
 */
export function lockedView({ coach, next = '/coach/', hook = null }) {
  const trial = TRIAL_DAYS === 7 ? '1 week free' : `${TRIAL_DAYS} days free`;
  const join = offerUrl(next);
  return el('section', { class: 'cl', 'aria-label': 'The AI coach is part of the Cloud Mahjong membership' },
    el('div', { class: 'cl-hero' },
      el('div', { class: 'cl-portrait' }, el('img', { src: coach.img, alt: '', width: 148, height: 148 }), el('span', { class: 'cl-lock', 'aria-hidden': 'true' }, '🔒')),
      el('div', { class: 'cl-pitch' },
        el('p', { class: 'cl-eyebrow' }, 'MEMBERS ONLY'),
        el('h2', {}, hook ?? `Subscribe to train with ${coach.name}`),
        el('p', { class: 'cl-line' }, `“${coach.line}”`),
        el('p', { class: 'cl-sub' }, hook ? `${coach.name} has gone through your hand move by move. Join to see what your coach found.`
          : 'Your own AI coach reviews every practice hand, shows you where it went wrong on the board, and answers your questions.'),
        el('div', { class: 'cl-cta' },
          el('a', { class: 'cl-go', href: join }, `Start ${trial}`),
          el('span', { class: 'cl-price' }, `then ${price(PLANS.monthly.cents)}/month or ${price(PLANS.yearly.cents)}/year (save ${yearlySaving()}%). Cancel anytime.`)))),
    el('figure', { class: 'cl-shot' },
      el('img', { src: '/assets/coach/replay-preview.webp', alt: 'Replay mode: the board at the moment of a mistake, with the coach\'s feedback beside it', width: 1400, height: 946, loading: 'lazy', decoding: 'async' }),
      el('figcaption', {}, 'Replay mode: the board at the moment of your mistake, with your coach beside it.')),
    el('h3', { class: 'cl-h' }, 'What you get'),
    el('ul', { class: 'cl-features' }, FEATURES.map((f) => el('li', {}, el('span', { class: 'cl-icon', 'aria-hidden': 'true' }, f.icon), el('div', {}, el('b', {}, f.title), el('p', {}, f.text))))),
    el('div', { class: 'cl-foot' },
      el('a', { class: 'cl-go', href: join }, `Start ${trial}`),
      el('p', {}, 'Practice games and Learn stay free. ', el('a', { href: '/play/' }, 'Keep playing'))));
}
