// The coach at the table: after a hand against the house, grade it, keep it in the notebook, and
// offer "Would you like to learn more?" in the result dialog. The table loads this file only when
// a solo hand ends, so the table itself starts no slower.

import { coachById } from '/welcome/welcome-model.js';
import { saveHand, summarize, hookText, newHandId } from './store.js';
import { requireCoach, coachMe, cachedMe, uploadHand } from './access.js';
import { renderReview, el } from './review-view.js';

let styled = false;
function styles() {
  if (styled) return;
  styled = true;
  document.head.append(el('link', { rel: 'stylesheet', href: '/coach/review.css' }));
}

/**
 * Grades a finished hand and saves it. Resolves { entry, review }, or null when the log does not replay.
 * @param {{ log: object, seat: number, names: string[], level?: number }} hand
 */
export async function reviewFinishedHand({ log, seat, names, level }) {
  const { reviewHand } = await import('/rules/review.js');
  let review;
  try { review = reviewHand(log, seat, names); } catch (err) { console.warn('[coach] hand did not replay', err); return null; }
  const entry = { id: newHandId(), at: new Date().toISOString(), seat, names: names.slice(), level: level ?? null, log, sum: summarize(review) };
  saveHand(entry);
  uploadHand(entry);          // signed-in players only; best effort
  coachMe();                  // refresh which coach this player picked, for next time
  return { entry, review };
}

/** The strip for the result dialog. `onOpen` runs when the player asks for the review. */
export function coachTeaser({ entry }, onOpen) {
  styles();
  const coach = coachById(cachedMe().coach);
  const hook = hookText(entry.sum);
  return el('div', { class: 'cr cr-teaser' },
    el('img', { src: coach.img, alt: '', width: 52, height: 52 }),
    el('div', {}, el('b', {}, hook.title), el('small', {}, hook.line)),
    el('button', { type: 'button', onclick: onOpen }, 'Learn more'));
}

/**
 * Opens the review over the table. Members only once the switch is on: others go to the offer
 * (`beforeLeave` runs first, so the table can save the game).
 */
export async function openCoach({ entry, review }, { beforeLeave } = {}) {
  styles();
  try { beforeLeave?.(); } catch { /* the review matters more */ }
  if (!await requireCoach('/coach/')) return;
  const me = await coachMe();
  const coach = coachById(me.coach);
  const dlg = el('dialog', { class: 'cr cr-dialog', 'aria-label': `${coach.name}'s review of your hand` });
  const body = el('div', {});
  const { createChat, moveQuestion } = await import('./chat.js');
  const chat = createChat({ coach, me, focus: () => entry, ideas: ['What was my biggest mistake this hand?', 'What should I practise next?'] });
  renderReview(body, { entry, review, coach, onAsk: (d) => chat.ask(moveQuestion(d)) });
  dlg.append(el('button', { class: 'cr-close', type: 'button', 'aria-label': 'Close the review', onclick: () => dlg.close() }, '×'), body, chat.node,
    el('div', { class: 'cr-foot' }, el('a', { href: '/coach/', target: '_blank', rel: 'noopener' }, 'All my reviewed hands ↗'),
      el('button', { type: 'button', onclick: () => dlg.close() }, 'Back to the table')));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}
