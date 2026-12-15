// Your coach (/coach/): the hands the coach has reviewed, the habits it sees across them, each
// hand's full review, and a chat to ask about your game. Members only once the switch is on.

import { coachById } from '/welcome/welcome-model.js';
import { loadHands, mergeHands, overview, whenText, resultText, slipCount, isAmerican } from './store.js';
import { requireCoach, coachMe, cachedMe, fetchHands } from './access.js';
import { el } from './review-view.js';
import { coachGame } from './games.js';
import { createChat, moveQuestion } from './chat.js';
import { saveButton } from './save.js';

const root = document.querySelector('#coach-root');
let hands = [];
let me = cachedMe();
let signedIn = false;
let open = null;            // the hand whose review is showing
let chat = null;
let goMove = null;         // takes the open replay's board to a move

// The practice table for the game this player last chose in the lobby.
const playHref = () => { try { return localStorage.getItem('cm:game') === 'american' ? '/american/play/' : '/play/'; } catch { return '/play/'; } };

const openId = () => new URLSearchParams(location.hash.slice(1)).get('hand');

function stat(value, label) {
  return el('div', { class: 'co-stat' }, el('b', {}, value), el('span', {}, label));
}

function hero(coach, o) {
  const trend = o.trend === null ? null : o.trend > 0 ? `Up ${o.trend} points over your last five hands` : o.trend < 0 ? `Down ${-o.trend} points over your last five hands` : 'Steady over your last five hands';
  return el('section', { class: 'co-hero kit-card' },
    el('img', { class: 'co-portrait', src: coach.img, alt: '', width: 120, height: 120 }),
    el('div', { class: 'co-hello' },
      el('p', { class: 'eyebrow' }, 'YOUR COACH'),
      el('h2', {}, coach.name),
      el('p', {}, o.hands ? coach.line : `${coach.line} Play a hand and I will go through it with you, move by move.`)),
    o.hands ? el('div', { class: 'co-stats' },
      stat(`${o.accuracy}%`, 'accuracy'), stat(String(o.hands), o.hands === 1 ? 'hand reviewed' : 'hands reviewed'), stat(String(o.wins), o.wins === 1 ? 'win' : 'wins'),
      trend ? el('p', { class: 'co-trend' }, trend) : null) : null);
}

function habits(o) {
  if (!o.hands) return null;
  if (!o.habits.length) return el('section', { class: 'co-card kit-card' }, el('h2', {}, 'What to work on'), el('p', { class: 'co-soft' }, 'Nothing stands out yet. Keep playing and I will tell you what I see.'));
  return el('section', { class: 'co-card kit-card' }, el('h2', {}, 'What to work on'),
    el('ol', { class: 'co-habits' }, o.habits.slice(0, 3).map((h) => el('li', {},
      el('b', {}, h.label), el('span', { class: 'co-times' }, `${h.count} time${h.count === 1 ? '' : 's'} in ${o.hands} hand${o.hands === 1 ? '' : 's'}`),
      el('p', {}, h.advice)))));
}

function handList() {
  if (!hands.length) {
    return el('section', { class: 'co-card kit-card co-empty' }, el('h2', {}, 'No hands reviewed yet'),
      el('p', { class: 'co-soft' }, 'Play a practice game. When each hand ends, choose "Learn more" and it will be kept here.'),
      el('a', { class: 'button button-jade', href: playHref() }, 'Play a practice game'));
  }
  const both = hands.some(isAmerican) && !hands.every(isAmerican);
  const row = (h) => {
    const slips = slipCount(h.sum);
    return el('li', {}, el('a', { href: `#hand=${h.id}` },
      el('span', { class: 'co-when' }, whenText(h.at)),
      el('b', {}, h.saved ? '★ ' : null, resultText(h)),
      both ? el('span', { class: 'co-game' }, isAmerican(h) ? 'American' : 'Hong Kong') : null,
      el('span', { class: `co-slips ${slips ? 'has' : ''}` }, slips ? `${slips} to review` : 'Clean'),
      el('span', { class: 'co-acc' }, `${h.sum.accuracy}%`),
      el('span', { class: 'go', 'aria-hidden': 'true' }, '›')));
  };
  const saved = hands.filter((h) => h.saved), rest = hands.filter((h) => !h.saved);
  return [
    el('section', { class: 'co-card kit-card', id: 'saved-replays' }, el('h2', {}, 'Saved replays'),
      saved.length ? el('ul', { class: 'co-hands' }, saved.map(row))
        : el('p', { class: 'co-soft' }, 'Open a hand and press "Save replay" to keep it here for as long as you like.')),
    rest.length ? el('section', { class: 'co-card kit-card' }, el('h2', {}, 'Recent hands'),
      el('ul', { class: 'co-hands' }, rest.map(row)),
      el('p', { class: 'co-soft co-note' }, signedIn ? 'Recent hands make room for newer ones. Save a replay to keep it.'
        : 'These hands are kept on this device. Log in to keep them on your account and to talk with your coach.')) : null,
  ];
}

async function reviewSection(entry, coach) {
  const box = el('section', { class: 'co-card kit-card cr', id: 'coach-review' });
  const back = el('a', { class: 'co-back', href: '#' }, '‹ All hands');
  try {
    const { review: grade, createReplay, renderReview, reviewHead } = await coachGame(entry.log);
    const review = grade(entry.log, entry.seat, entry.names);
    const replay = createReplay({ entry, review, coach, chat, onAsk: (d) => chat?.ask(moveQuestion(d)), endActions: () => [saveButton(entry)] });
    goMove = replay.goMove;
    const body = el('div', {});
    renderReview(body, { entry, review, coach, onAsk: (d) => chat?.ask(moveQuestion(d)), onShow: (d) => replay.goMove(d.n) });
    body.querySelector('.cr-head')?.remove();
    box.append(el('div', { class: 'co-review-top' }, back, saveButton(entry)),
      el('p', { class: 'co-soft co-when-line' }, `${whenText(entry.at)} · ${resultText(entry)}`),
      reviewHead({ review, coach }), replay.node, el('h3', { class: 'co-moves-title' }, 'Every move'), body);
  } catch (err) {
    console.warn('[coach]', err);
    box.append(back, el('p', { class: 'co-soft' }, 'This hand was played on an older version of the table and can no longer be replayed.'));
  }
  return box;
}

async function render() {
  const coach = coachById(me.coach);
  const o = overview(hands);
  open = hands.find((h) => h.id === openId()) ?? null;
  goMove = null;
  chat = createChat({ coach, me, focus: () => open, onMove: open ? (n) => goMove?.(n) : null,
    ideas: open ? ['What was my biggest mistake this hand?', 'What should I have been playing for?']
      : o.hands ? ['What is my biggest weakness?', hands.every(isAmerican) ? 'How do I choose a hand from the card?' : 'Why do I keep dealing in?', 'What should I practise next?'] : [] });
  const parts = open ? [await reviewSection(open, coach)]
    : [hero(coach, o), habits(o), o.hands ? el('div', { class: 'cr' }, chat.node) : null, handList()].flat();
  root.replaceChildren(...parts.filter(Boolean));
  if (open) window.scrollTo({ top: 0 });
}

(async function boot() {
  const access = await requireCoach();
  if (!access) {
    // Not a member: the members page, with the coach this player picked.
    const { lockedView } = await import('./locked.js');
    document.querySelector('.pg-head')?.remove();
    const o = overview(loadHands());   // hands already reviewed in this browser, for the "waiting for you" line
    const show = () => root.replaceChildren(lockedView({ coach: coachById(me.coach), next: '/coach/' + location.hash, stats: { hands: o.hands, slips: o.slips } }));
    show();
    const mine = await coachMe();
    if (mine.coach !== me.coach) { me = mine; show(); }
    return;
  }
  signedIn = access.signedIn;
  hands = loadHands();
  await render();
  addEventListener('hashchange', render);
  // Then what the account knows: the coach this player chose, and hands from other devices.
  const [mine, remote] = await Promise.all([coachMe(), fetchHands()]);
  const merged = mergeHands(hands, remote);
  if (mine.coach !== me.coach || merged.length !== hands.length || merged.some((h, i) => !!h.saved !== !!hands[i]?.saved)) { me = mine; hands = merged; await render(); }
  else me = mine;
})().catch((err) => {
  console.error('[coach]', err);
  root.replaceChildren(el('section', { class: 'co-card kit-card' }, el('h2', {}, 'Your coach could not open.'), el('p', { class: 'co-soft' }, 'Reload the page to try again.')));
});
