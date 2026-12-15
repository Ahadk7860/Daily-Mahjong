// The coach at the table: after a hand against the house, grade it, keep it in the notebook, and
// offer "Would you like to learn more?" in the result dialog. The table loads this file only when
// a solo hand ends, so the table itself starts no slower.

import { coachById } from '/welcome/welcome-model.js';
import { saveHand, summarize, hookText, newHandId } from './store.js';
import { requireCoach, coachMe, cachedMe, uploadHand } from './access.js';
import { el } from './review-view.js';
import { coachGame } from './games.js';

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
  const game = await coachGame(log);
  let review;
  try { review = game.review(log, seat, names); } catch (err) { console.warn('[coach] hand did not replay', err); return null; }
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
 * Opens replay mode over the table: the board at each of the player's mistakes with the coach's
 * feedback and the chat beside it. Members only once the switch is on: others see the members page
 * (`beforeLeave` runs first, so the table can save the game).
 */
export async function openCoach({ entry, review }, { beforeLeave } = {}) {
  styles();
  try { beforeLeave?.(); } catch { /* the review matters more */ }
  const me = await coachMe();
  const coach = coachById(me.coach);
  if (!await requireCoach()) {
    // Not a member: the members page, over the table, with this hand's hook on top.
    const { lockedView } = await import('./locked.js');
    const lock = el('dialog', { class: 'cr cr-dialog cl-dialog', 'aria-label': 'The AI coach is part of the Cloud Mahjong membership' });
    lock.append(el('button', { class: 'cr-close', type: 'button', 'aria-label': 'Close', onclick: () => lock.close() }, '×'),
      lockedView({ coach, next: `/coach/#hand=${entry.id}`, hook: hookText(entry.sum).title, compact: true }));
    lock.addEventListener('close', () => lock.remove());
    document.body.append(lock);
    lock.showModal();
    return;
  }
  const dlg = el('dialog', { class: 'cr cr-dialog rp-dialog', 'aria-label': `${coach.name}'s review of your hand` });
  const [{ createChat, moveQuestion }, { createReplay, reviewHead }, { saveButton }] = await Promise.all([import('./chat.js'), coachGame(entry.log), import('./save.js')]);
  let replay = null;
  const chat = createChat({ coach, me, focus: () => entry, onMove: (n) => replay?.goMove(n),
    ideas: ['What was my biggest mistake this hand?', 'What should I practise next?'] });
  replay = createReplay({ entry, review, coach, chat, onAsk: (d) => chat.ask(moveQuestion(d)), endActions: () => [saveButton(entry)] });
  dlg.append(reviewHead({ review, coach }), replay.node,
    el('div', { class: 'cr-foot' }, saveButton(entry), el('a', { href: `/coach/#hand=${entry.id}`, target: '_blank', rel: 'noopener' }, 'Full move list ↗'),
      el('button', { type: 'button', onclick: () => dlg.close() }, 'Back to the table')));
  dlg.prepend(el('button', { class: 'cr-close', type: 'button', 'aria-label': 'Close the review', onclick: () => dlg.close() }, '×'));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  replay.focus();
}
