// The coach's review and replay for American hands. The Hong Kong ones are review-view.js and
// replay.js; this file draws the same two things for a game played from the card: Charleston
// passes, the vote, calls, joker trades and discards, each with the hands the tiles were nearest to.

import { CARD, showHand, amKindName, faceName, faceOf, FLOWER, JOKER, JOKER_KIND } from '/american/rules/engine.js';
import { replayAmHand } from '/american/rules/review.js';
import { TAGS } from './store.js';
import { el, GRADE_LABEL, reviewHead } from './review-view.js';

const SLIPS = new Set(['inaccuracy', 'mistake', 'blunder']);
const SIZE = { 3: 'Pung', 4: 'Kong', 5: 'Quint', 6: 'Sextet' };
const DIR = { right: 'to the right', across: 'across', left: 'to the left' };
const SUIT_FILE = ['dot', 'bam', 'crak'];
const SUIT_CLASS = { a: 'am-sa', b: 'am-sb', c: 'am-sc' };

function tileFile(kind) {
  if (kind < 27) return `${SUIT_FILE[Math.floor(kind / 9)]}-${(kind % 9) + 1}`;
  if (kind < 31) return `wind-${'eswn'[kind - 27]}`;
  if (kind < 34) return ['dragon-red', 'dragon-green', 'dragon-soap'][kind - 31];
  if (kind < JOKER_KIND) return `flower-${kind - 33}`;
  return 'joker';
}
// A face (what a tile means to the card) as a tile picture.
const kindOfFace = (face) => (face === JOKER ? JOKER_KIND : face === FLOWER ? 34 : face);
// Ivory or white faces, as picked on the Settings page.
const AM_TILES = (() => { try { return JSON.parse(localStorage.getItem('mahjong3d') || '{}').amTiles === 'white' ? '/american/tiles/white/' : '/american/tiles/'; } catch { return '/american/tiles/'; } })();
const tile = (kind, cls = 'cr-tile') => el('img', { class: cls, src: `${AM_TILES}${tileFile(kind)}.webp`, alt: amKindName(kind), title: amKindName(kind), width: 52, height: 68, decoding: 'async' });
const back = () => el('span', { class: 'rp-tile rp-back', 'aria-hidden': 'true' });
const awayWord = (n) => (n <= 0 ? 'Mahjong' : `${n} away`);

/** What the player did or should have done, in a word or two. */
export function amMoveWord(m) {
  return m.type === 'discard' ? `Throw ${faceName(m.face)}` : m.type === 'pass3' ? (m.faces.length ? `Pass ${m.faces.map(faceName).join(', ')}` : 'Pass none of your own')
    : m.type === 'vote' ? (m.go ? 'Second Charleston' : 'Stop') : m.type === 'call' ? `${SIZE[m.size]}${m.jokers ? ` with ${m.jokers} joker${m.jokers === 1 ? '' : 's'}` : ''}`
    : m.type === 'swap' ? `Trade ${faceName(m.face)} for a joker` : m.type === 'win' ? 'Mahjong' : 'Pass';
}

/** Where in the hand a decision came. */
export function momentText(d, names) {
  if (d.when === 'charleston') return d.pass.courtesy ? 'Courtesy pass, across' : `${d.pass.step < 3 ? 'First' : 'Second'} Charleston, pass ${DIR[d.pass.dir]}${d.pass.blind ? ' (blind pass allowed)' : ''}`;
  if (d.when === 'vote') return 'A second Charleston?';
  if (d.when === 'claim') return `${names?.[d.offered.from] ?? 'An opponent'} threw the ${amKindName(d.offered.kind)}`;
  return 'Your turn';
}

// The faces to mark in the hand: [played faces, the coach's faces].
function marks(d) {
  const of = (m) => (m.type === 'discard' || m.type === 'swap' ? [m.face] : m.type === 'pass3' ? m.faces.slice() : []);
  return [of(d.played), of(d.best)];
}

// The player's tiles with "You" and "Coach" over the ones the move was about.
function markedHand(d, slotClass, tileClass) {
  const [mine, coach] = marks(d);
  const drawnAt = d.drawn !== null && d.drawn !== undefined ? d.hand.lastIndexOf(d.drawn) : -1;
  const order = drawnAt >= 0 ? [...d.hand.slice(0, drawnAt), ...d.hand.slice(drawnAt + 1), d.hand[drawnAt]] : d.hand;
  return order.map((k, i) => {
    const f = faceOf(k);
    const a = mine.indexOf(f), b = coach.indexOf(f);
    let cls = '', label = null;
    if (a >= 0 && b >= 0) { mine.splice(a, 1); coach.splice(b, 1); cls = 'is-best'; label = 'You ✓'; }
    else if (a >= 0) { mine.splice(a, 1); cls = 'is-played'; label = 'You'; }
    else if (b >= 0) { coach.splice(b, 1); cls = 'is-best'; label = 'Coach'; }
    return el('span', { class: `${slotClass} ${cls} ${drawnAt >= 0 && i === order.length - 1 ? 'is-drawn' : ''}`.trim() }, tile(k, tileClass), label ? el('b', {}, label) : null);
  });
}

/** One hand of the card, as the card prints it. */
export function cardLine(id, extra = null) {
  const h = CARD.find((x) => x.id === id);
  if (!h) return null;
  return el('span', { class: 'am-line' },
    el('span', { class: 'am-pat' }, showHand(h).map((g) => el('span', { class: SUIT_CLASS[g.suit] ?? 'am-sn' }, g.text))),
    el('small', {}, `${h.section} ${h.id} · ${h.concealed ? 'C' : 'X'} ${h.value}${extra ? ` · ${extra}` : ''}`));
}

function nearList(d) {
  if (!d.near?.length) return null;
  return el('div', { class: 'am-near' }, el('b', {}, 'Nearest hands'), d.near.map((n) => cardLine(n.id, awayWord(n.away))));
}

function youCoach(d) {
  const same = d.grade === 'best';
  return el('p', { class: 'cr-offer' }, d.offered ? tile(d.offered.kind, 'cr-tile is-offer') : null,
    el('span', {}, el('b', { class: same ? 'cr-ok' : 'cr-no' }, `You: ${amMoveWord(d.played)}`), same ? null : [' · ', el('b', { class: 'cr-ok' }, `Coach: ${amMoveWord(d.best)}`)]));
}

export function amOptionsTable(d) {
  if (d.options.length < 2 || d.grade === 'best') return null;
  const played = d.played.face, best = d.best.face;
  const wanted = { none: 'None', some: 'Some', much: 'Most' };
  return el('table', { class: 'cr-options' },
    el('thead', {}, el('tr', {}, el('th', {}, 'If you throw'), el('th', {}, 'From Mahjong'), el('th', {}, 'Near hands that use it'), el('th', {}, 'Left unseen'))),
    el('tbody', {}, d.options.map((o) => el('tr', { class: o.face === best ? 'is-best' : o.face === played ? 'is-played' : null },
      el('td', {}, tile(kindOfFace(o.face), 'cr-tile is-small'), el('span', {}, faceName(o.face), o.face === best ? el('i', {}, 'Coach') : o.face === played ? el('i', {}, 'You') : null)),
      el('td', {}, awayWord(o.away)),
      el('td', { class: o.hot ? 'cr-danger-high' : null }, o.hot ? `${wanted[o.wanted]} · an opponent may need it` : wanted[o.wanted]),
      el('td', {}, String(o.left))))));
}

function decisionCard(d, names, onAsk, onShow) {
  const slip = SLIPS.has(d.grade);
  return el('article', { class: `cr-move cr-${d.grade}`, id: `cr-move-${d.n}` },
    el('header', {},
      el('span', { class: 'cr-n' }, `Move ${d.n}`),
      el('span', { class: `cr-grade cr-grade-${d.grade}` }, GRADE_LABEL[d.grade]),
      d.tags.includes('dealt-in') ? el('span', { class: 'cr-chip' }, 'Dealt in') : null,
      el('span', { class: 'cr-wall' }, d.when === 'charleston' || d.when === 'vote' ? momentText(d, names) : `${momentText(d, names)} · ${d.wallLeft} tiles left in the wall`)),
    el('div', { class: 'cr-hand', role: 'img', 'aria-label': `Your hand: ${d.hand.map(amKindName).join(', ')}` },
      markedHand(d, 'cr-slot', 'cr-tile'),
      d.melds.length ? [el('span', { class: 'cr-gap' }), d.melds.map((m) => el('span', { class: 'cr-meld' }, m.kinds.map((k) => tile(k, 'cr-tile is-shown'))))] : null),
    d.played.type === 'discard' && d.best.type === 'discard' ? null : youCoach(d),
    el('p', { class: 'cr-text' }, d.text),
    slip ? nearList(d) : null,
    amOptionsTable(d),
    el('div', { class: 'cr-acts' },
      onShow ? el('button', { class: 'cr-ask', type: 'button', onclick: () => onShow(d) }, 'Show on the board') : null,
      slip && onAsk ? el('button', { class: 'cr-ask', type: 'button', onclick: () => onAsk(d) }, 'Ask the coach about this move') : null));
}

// "You started nearest to …, and finished …": the hand the player chose, said plainly.
function planNote(review) {
  const { start, end } = review.plan ?? {};
  if (!start?.length) return null;
  return el('aside', { class: 'cr-lesson am-plan' }, el('b', {}, 'Your hand choice'),
    el('p', {}, 'When play began your tiles were nearest to:'),
    el('div', { class: 'am-near' }, start.map((n) => cardLine(n.id, awayWord(n.away)))),
    end ? el('p', {}, review.result.won ? 'You made: ' : 'At the end you were nearest to: ', cardLine(end.id, awayWord(end.away))) : null);
}

/** The same head as a Hong Kong review, with what this reading cannot see under it. */
export function amReviewHead({ review, coach }) {
  const head = reviewHead({ review, coach });
  head.querySelector('.cr-verdict')?.append(el('p', { class: 'am-limits' }, review.limits));
  return head;
}

/** The full review: verdict, what to work on, key moments and every move. */
export function renderAmReview(root, { entry, review, coach, onAsk, onShow }) {
  const names = entry.names;
  const keys = review.keys.map((i) => review.decisions[i]);
  const habits = [...new Set(keys.flatMap((d) => d.tags))].filter((t) => TAGS[t]);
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
  root.replaceChildren(amReviewHead({ review, coach }), planNote(review) ?? '', lesson ?? '', tabs, list);
  show(keys.length ? 'key' : 'all');
}

// ---- Replay ----

// The events that change what the table shows; a seat choosing its Charleston tiles does not.
const SHOWN = new Set(['discard', 'expose', 'swap', 'end', 'passed', 'play', 'voted']);

/** The places the replay stops: the deal, every visible change, and the moment before each of the player's decisions. */
export function amReplayStops(replay, decisions) {
  const stops = new Set([0, replay.steps.length - 1]);
  replay.steps.forEach((s, i) => { if (s.events.some((e) => SHOWN.has(e.e))) stops.add(i); });
  for (const d of decisions) stops.add(d.step);
  return [...stops].sort((a, b) => a - b);
}

/** What the move that led to this step was, in words. */
export function amStepText(step, names, seat) {
  if (!step.action) return 'The tiles are dealt.';
  const who = step.by === seat ? 'You' : names[step.by];
  const ev = (name) => step.events.find((e) => e.e === name);
  const passed = ev('passed');
  if (passed) {
    const got = passed.seats[seat]?.got ?? [];
    const dir = passed.step === 6 ? 'Courtesy pass' : `Pass ${DIR[passed.dir]}`;
    return `${dir}. You received ${got.length ? got.map((t) => amKindName(t[1])).join(', ') : 'nothing'}.`;
  }
  if (ev('voted')) return ev('voted').go ? 'All four said yes: a second Charleston.' : 'No second Charleston.';
  if (ev('end')) { const r = ev('end').result; return r.type === 'win' ? `${r.winner === seat ? 'You' : names[r.winner]} made Mahjong.` : 'Wall game.'; }
  if (ev('expose')) { const x = ev('expose'); return `${x.p === seat ? 'You' : names[x.p]} called a ${SIZE[x.tiles.length].toLowerCase()} of ${faceName(x.face)}.`; }
  if (ev('swap')) return `${who} traded ${amKindName(ev('swap').tile[1])} for a joker.`;
  if (ev('discard')) return `${who} threw the ${amKindName(ev('discard').tile[1])}.`;
  if (ev('play')) return 'Play begins.';
  return `${who} chose.`;
}

/**
 * Replay mode for an American hand. Same shape as createReplay in replay.js.
 * @returns {{ node: HTMLElement, goMove: (n: number) => boolean, focus: () => void }}
 */
export function createAmReplay({ entry, review, coach, chat = null, onAsk = null, endActions = null }) {
  const { log, seat, names } = entry;
  const replay = replayAmHand(log);
  const decisions = review.decisions;
  const byStep = new Map(decisions.map((d) => [d.step, d]));
  const stops = amReplayStops(replay, decisions);
  const slips = decisions.filter((d) => SLIPS.has(d.grade));
  const last = stops.length - 1;
  let at = 0, open = false;

  const board = el('div', { class: 'rp-board am-board' });
  const panel = el('div', { class: 'rp-feedback', 'aria-live': 'polite' });
  const marksBar = el('div', { class: 'rp-marks' });
  const count = el('span', { class: 'rp-count' });
  const btn = (label, title, fn) => el('button', { type: 'button', title, 'aria-label': title, onclick: fn }, label);
  const prevSlip = btn('⏮', 'Previous mistake', () => jumpSlip(-1));
  const prev = btn('◀', 'Back one move', () => go(at - 1));
  const next = btn('▶', 'Forward one move', () => go(at + 1));
  const nextSlip = btn('⏭', 'Next mistake', () => jumpSlip(1));
  const reveal = el('button', { type: 'button', class: 'rp-reveal', 'aria-pressed': 'false', onclick: () => { open = !open; reveal.setAttribute('aria-pressed', String(open)); reveal.textContent = open ? 'Hide other hands' : 'Show all hands'; draw(); } }, 'Show all hands');

  for (const d of decisions) {
    const i = stops.indexOf(d.step);
    const dot = el('button', { type: 'button', class: `rp-dot rp-dot-${d.grade}`, title: `Move ${d.n}: ${GRADE_LABEL[d.grade]}`, 'aria-label': `Move ${d.n}: ${GRADE_LABEL[d.grade]}`, onclick: () => go(i) });
    dot.style.left = `${last ? (i / last) * 100 : 0}%`;
    dot.dataset.stop = String(i);
    marksBar.append(dot);
  }
  const fill = el('i', { class: 'rp-fill' });
  marksBar.prepend(fill);

  function jumpSlip(dir) {
    const target = dir > 0 ? slips.find((d) => stops.indexOf(d.step) > at) : [...slips].reverse().find((d) => stops.indexOf(d.step) < at);
    if (target) go(stops.indexOf(target.step));
  }

  function seatBox(view, p, where, d) {
    const s = view.seats[p];
    const you = p === seat;
    const head = el('div', { class: 'rp-name' },
      el('b', {}, you ? 'You' : names[p]),
      p === view.dealer ? el('i', {}, 'East') : null,
      view.charleston?.waiting?.includes(p) && !you ? el('small', {}, 'choosing…') : null);
    const kinds = (s.tiles ?? []).map((t) => t[1]).sort((a, b) => a - b);
    const hand = el('div', { class: 'rp-hand' });
    if (you) hand.append(...(d ? markedHand({ ...d, hand: kinds }, 'rp-slot', 'rp-tile') : kinds.map((k) => el('span', { class: 'rp-slot' }, tile(k, 'rp-tile')))));
    else if (open || view.phase === 'over') hand.append(...kinds.map((k) => tile(k, 'rp-tile')));
    else hand.append(...Array.from({ length: s.count }, back));
    const lastDiscard = view.lastDiscard && view.lastDiscard.p === p ? view.lastDiscard.tile : null;
    const claimed = view.claim && view.claim.from === p ? view.claim.tile[0] : null;
    const discards = el('div', { class: 'rp-discards', 'aria-label': `${you ? 'Your' : `${names[p]}'s`} discards` },
      s.discards.map((t) => tile(t[1], `rp-tile ${t[0] === lastDiscard || t[0] === claimed ? 'is-last' : ''}`.trim())));
    const turn = view.turn === p && (view.phase === 'discard' || view.phase === 'draw');
    return el('section', { class: `rp-seat rp-${where} ${turn ? 'is-turn' : ''}`.trim() },
      head, el('div', { class: 'rp-row' }, hand, s.melds.length ? el('div', { class: 'rp-melds' }, s.melds.map((m) => el('span', { class: 'rp-meld' }, m.tiles.map((t) => tile(t[1], 'rp-tile'))))) : null), discards);
  }

  function feedback(step, d) {
    if (d) {
      const slip = SLIPS.has(d.grade);
      return [
        el('header', { class: 'rp-fb-head' },
          el('img', { src: coach.img, alt: '', width: 44, height: 44 }),
          el('div', {}, el('b', {}, `Move ${d.n}`), el('small', {}, momentText(d, names))),
          el('span', { class: `cr-grade cr-grade-${d.grade}` }, GRADE_LABEL[d.grade]),
          d.tags.includes('dealt-in') ? el('span', { class: 'cr-chip' }, 'Dealt in') : null),
        el('p', { class: 'rp-what' }, el('b', { class: d.grade === 'best' ? 'cr-ok' : 'cr-no' }, `You: ${amMoveWord(d.played)}`),
          d.grade === 'best' ? null : [' · ', el('b', { class: 'cr-ok' }, `Coach: ${amMoveWord(d.best)}`)]),
        el('p', { class: 'rp-text' }, d.text),
        nearList(d),
        amOptionsTable(d),
        slip && onAsk ? el('button', { class: 'cr-ask', type: 'button', onclick: () => onAsk(d) }, 'Ask the coach about this move') : null,
      ];
    }
    const end = at === last;
    return [
      el('header', { class: 'rp-fb-head' },
        el('img', { src: coach.img, alt: '', width: 44, height: 44 }),
        el('div', {}, el('b', {}, end ? 'End of the hand' : at === 0 ? 'The deal' : amStepText(step, names, seat)),
          el('small', {}, `${step.view.wall.count} tiles left in the wall`))),
      end ? el('p', { class: 'rp-text' }, review.summary) : at === 0
        ? el('p', { class: 'rp-text' }, slips.length ? `I marked ${slips.length} move${slips.length === 1 ? '' : 's'} to look at. Press ⏭ to go to the first one.` : 'Every move matched mine or came close. Step through to see each one.')
        : null,
      end && review.result.hand ? el('div', { class: 'am-near' }, cardLine(review.result.hand, review.result.jokerless ? 'no jokers: doubled' : null)) : null,
      end && endActions ? el('div', { class: 'rp-end' }, endActions()) : null,
    ];
  }

  function centreText(view) {
    const c = view.charleston;
    if (c) return c.stage === 'vote' ? 'Second Charleston?' : c.stage === 'courtesy' ? 'Courtesy pass' : `${c.step < 3 ? 'First' : 'Second'} Charleston: ${c.dir}`;
    return view.phase === 'over' ? 'Hand over' : 'Play';
  }

  function draw() {
    const step = replay.steps[stops[at]];
    const d = byStep.get(stops[at]) ?? null;
    const view = step.view;
    const seats = [[(seat + 2) % 4, 'top'], [(seat + 3) % 4, 'left'], [(seat + 1) % 4, 'right']];
    const centre = el('div', { class: 'rp-centre' }, el('b', {}, `${view.wall.count}`), el('span', {}, 'tiles in the wall'), el('small', {}, centreText(view)));
    board.replaceChildren(...seats.map(([p, where]) => seatBox(view, p, where, null)), centre, seatBox(view, seat, 'me', d));
    panel.replaceChildren(...feedback(step, d).flat().filter(Boolean));
    count.textContent = d ? `Move ${d.n} of ${decisions.length}` : at === last ? 'End' : at === 0 ? 'Deal' : `Step ${at} of ${last}`;
    fill.style.width = `${last ? (at / last) * 100 : 0}%`;
    for (const dot of marksBar.querySelectorAll('.rp-dot')) dot.classList.toggle('is-here', Number(dot.dataset.stop) === at);
    prev.disabled = at === 0; next.disabled = at === last;
    prevSlip.disabled = !slips.some((x) => stops.indexOf(x.step) < at);
    nextSlip.disabled = !slips.some((x) => stops.indexOf(x.step) > at);
  }

  function go(i) { at = Math.max(0, Math.min(last, i)); draw(); }

  function goMove(n) {
    const d = decisions.find((x) => x.n === Number(n));
    if (!d) return false;
    go(stops.indexOf(d.step));
    node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return true;
  }

  const controls = el('div', { class: 'rp-controls' }, prevSlip, prev, count, next, nextSlip, reveal);
  const side = el('aside', { class: 'rp-side' }, panel, chat?.node ?? null);
  const node = el('div', { class: 'cr rp', tabindex: '0', 'aria-label': 'Replay of your hand' }, el('div', { class: 'rp-main' }, board, marksBar, controls), side);
  node.addEventListener('keydown', (e) => {
    if (e.target.closest('textarea, input')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? jumpSlip(-1) : go(at - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); e.shiftKey ? jumpSlip(1) : go(at + 1); }
  });

  go(slips.length ? stops.indexOf(slips[0].step) : 0);
  return { node, goMove, focus: () => node.focus({ preventScroll: true }) };
}
