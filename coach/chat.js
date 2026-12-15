// Ask the coach: a small chat that answers from the engine's facts about the player's own hands.
//
// The page sends the question with fact sheets of recent hands (every tile already named and every
// move already graded by the engine) to the `coach` Edge Function, which checks sign-in, membership
// and limits and asks Claude to explain. The model never works out tiles itself.

import { resolveConfig } from '../lib/account/config.js';
import { sessionToken, offerUrl } from './access.js';
import { loadHands, overview } from './store.js';
import { el } from './review-view.js';
import { coachGame } from './games.js';

const MAX_HANDS = 8;

/** Fact sheets for the newest hands, plus the picture across all of them. `focus` is the hand being looked at. */
export async function coachContext({ focus = null, hands = loadHands() } = {}) {
  const shown = [focus, ...hands.filter((h) => h.id !== focus?.id).slice(0, MAX_HANDS)].filter(Boolean);
  const games = new Map();
  for (const h of shown) { const key = h.log?.variant === 'american'; if (!games.has(key)) games.set(key, await coachGame(h.log)); }
  const sheet = (h) => {
    const g = games.get(h.log?.variant === 'american');
    try { return { played: h.at, ...(g.american ? {} : { game: 'Hong Kong mahjong' }), ...g.facts(g.review(h.log, h.seat, h.names), h.names) }; } catch { return null; }
  };
  const o = overview(hands);
  return {
    focus: focus ? sheet(focus) : null,
    hands: hands.filter((h) => h.id !== focus?.id).slice(0, MAX_HANDS).map(sheet).filter(Boolean),
    overall: { handsReviewed: o.hands, accuracy: o.accuracy, wins: o.wins, dealIns: o.dealIns,
      habits: o.habits.slice(0, 5).map((h) => ({ habit: h.label, times: h.count })) },
  };
}

export async function askCoach({ question, history, context, coach, me, fetchImpl = (...a) => fetch(...a) }) {
  const token = await sessionToken();
  if (!token) return { error: 'signed_out' };
  const { supabaseUrl, supabaseAnonKey } = resolveConfig();
  let res;
  try {
    res = await fetchImpl(`${supabaseUrl.replace(/\/$/, '')}/functions/v1/coach`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, apikey: supabaseAnonKey, 'content-type': 'application/json' },
      body: JSON.stringify({ question, history, context, coach, me }),
    });
  } catch { return { error: 'network' }; }
  const data = await res.json().catch(() => ({}));
  if (res.status === 404) return { error: 'not_configured' };
  if (!res.ok) return { error: data.error ?? 'failed', message: data.message };
  return { answer: String(data.answer ?? '') };
}

const NOTES = {
  signed_out: () => ['Log in to talk with your coach. ', el('a', { href: '/coach/' }, 'Open your coach page to log in')],
  membership: () => ['Talking with your coach is part of the Cloud Mahjong membership. ', el('a', { href: offerUrl(location.pathname + location.search) }, 'See the membership')],
  not_configured: () => ['Your coach\'s voice is not switched on yet. The review above already shows everything the coach found in your hands.'],
  network: () => ['Could not reach your coach. Check your connection and try again.'],
  rate: (m) => [m ?? 'That is a lot of questions for one day. Your coach will be back tomorrow.'],
  cap: (m) => [m ?? 'The coach is resting for the rest of this month.'],
  failed: (m) => [m ?? 'Your coach could not answer just now. Try again in a moment.'],
};

/**
 * @param {{ coach: {id: string, name: string, img: string}, me?: object, focus?: () => object|null, ideas?: string[],
 *           onMove?: ((n: number) => boolean)|null }} p  onMove takes the board to a move the answer names
 * @returns {{ node: HTMLElement, ask: (question: string) => void }}
 */
export function createChat({ coach, me = {}, focus = () => null, ideas = [], onMove = null }) {
  const history = [];
  const log = el('div', { class: 'cc-log', role: 'log', 'aria-live': 'polite' });
  const input = el('textarea', { rows: 1, maxlength: 600, placeholder: `Ask ${coach.name} about your game`, 'aria-label': `Ask ${coach.name} a question` });
  const send = el('button', { type: 'submit' }, 'Ask');
  const ideaRow = ideas.length ? el('div', { class: 'cc-ideas' }, ideas.map((q) => el('button', { type: 'button', onclick: () => ask(q) }, q))) : null;
  let busy = false;

  async function ask(question) {
    question = String(question ?? '').trim();
    if (!question || busy) return;
    busy = true; send.disabled = true; input.value = '';
    ideaRow?.remove();
    log.append(el('p', { class: 'cc-msg cc-q' }, question));
    const wait = el('p', { class: 'cc-note' }, `${coach.name} is looking at your hands…`);
    log.append(wait); log.scrollTop = log.scrollHeight;
    let out;
    try {
      const context = await coachContext({ focus: focus() });
      out = await askCoach({ question, history: history.slice(-6), context, coach: coach.id, me });
    } catch (err) { console.error('[coach]', err); out = { error: 'failed' }; }
    wait.remove();
    if (out.error) log.append(el('p', { class: 'cc-note' }, (NOTES[out.error] ?? NOTES.failed)(out.message)));
    else { history.push({ q: question, a: out.answer }); log.append(el('p', { class: 'cc-msg cc-a' }, onMove ? moveLinks(out.answer, onMove) : out.answer)); }
    log.scrollTop = log.scrollHeight;
    busy = false; send.disabled = false;
  }

  const form = el('form', { class: 'cc-form', onsubmit: (e) => { e.preventDefault(); ask(input.value); } }, input, send);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(input.value); } });
  const node = el('section', { class: 'cc', 'aria-label': `Ask ${coach.name}` },
    el('div', { class: 'cc-head' }, el('img', { src: coach.img, alt: '', width: 36, height: 36 }),
      el('div', {}, el('b', {}, `Ask ${coach.name}`), el('small', {}, 'Answers come from your own hands, checked by the game engine.'))),
    log, ideaRow ?? '', form);
  return { node, ask: (q) => { node.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); ask(q); } };
}

/**
 * An answer with each "move 9" turned into a button that takes the replay board to that move.
 * @returns {(string|HTMLElement)[]}
 */
export function moveLinks(text, onMove) {
  const parts = [];
  let from = 0;
  for (const m of String(text).matchAll(/\bmoves? (\d{1,2})\b/gi)) {
    parts.push(text.slice(from, m.index), el('button', { type: 'button', class: 'cc-move', title: 'Show this move on the board', onclick: () => onMove(Number(m[1])) }, m[0]));
    from = m.index + m[0].length;
  }
  parts.push(text.slice(from));
  return parts.filter((p) => p !== '');
}

/** The question a "Ask the coach about this move" button sends. */
export const moveQuestion = (d) => `In move ${d.n}, why was my play ${d.grade === 'blunder' ? 'a blunder' : d.grade === 'mistake' ? 'a mistake' : 'not the best'}? What should I look for next time?`;
