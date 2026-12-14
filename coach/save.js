// The Save replay button: keeps a reviewed hand until the player removes it, on this device and,
// for signed-in players, on their account. Part of the membership once the switch is on (the
// replay itself is already behind the same check, and the database checks again).

import { setSaved, loadHands, MAX_SAVED } from './store.js';
import { saveReplay, offerUrl } from './access.js';
import { el } from './review-view.js';

/**
 * @param {object} entry the hand
 * @param {{ onChange?: (saved: boolean) => void }} [o]
 * @returns {HTMLElement} the button with its status line
 */
export function saveButton(entry, { onChange } = {}) {
  let saved = !!(loadHands().find((h) => h.id === entry.id)?.saved ?? entry.saved);
  const note = el('small', { class: 'rp-save-note', role: 'status' });
  const button = el('button', { type: 'button', class: 'rp-save' });
  const paint = () => {
    button.textContent = saved ? '★ Replay saved' : '☆ Save replay';
    button.setAttribute('aria-pressed', String(saved));
    button.title = saved ? 'Remove this replay from your saved replays' : 'Keep this replay in your saved replays';
  };
  const say = (...parts) => note.replaceChildren(...parts);
  button.addEventListener('click', async () => {
    const want = !saved;
    button.disabled = true;
    const local = setSaved(entry, want);
    if (local === 'full') say(`You have ${MAX_SAVED} saved replays. Remove one on your coach page to save another.`);
    else if (local === 'failed') say('This device has no room to save the replay.');
    else {
      const remote = await saveReplay(entry, want);
      if (remote === 'membership') {
        setSaved(entry, false);
        say('Saving replays is part of the Cloud Mahjong membership. ', el('a', { href: offerUrl(location.pathname + location.search + location.hash) }, 'See the membership'));
      } else if (remote === 'full') {
        setSaved(entry, false);
        say('Your saved replays are full. Remove one on your coach page to save another.');
      } else {
        saved = want;
        if (saved) entry.saved = true; else delete entry.saved;
        say(!saved ? 'Removed from your saved replays.'
          : remote === 'ok' ? ['Saved. Find it under Saved replays on ', el('a', { href: '/coach/' }, 'your coach page'), '.']
          : remote === 'signed_out' ? 'Saved on this device. Log in to keep it on your account.'
          : 'Saved on this device. It could not reach your account just now.');
        onChange?.(saved);
        // The same hand can have a second button on the page (the foot of the replay): keep them in step.
        globalThis.dispatchEvent?.(new CustomEvent('coach-replay-saved', { detail: { id: entry.id, saved, from: button } }));
      }
    }
    paint();
    button.disabled = false;
  });
  globalThis.addEventListener?.('coach-replay-saved', (e) => {
    if (e.detail.id !== entry.id || e.detail.from === button || !button.isConnected) return;
    saved = e.detail.saved; note.replaceChildren(); paint();
  });
  paint();
  return el('span', { class: 'rp-save-wrap' }, button, note);
}
