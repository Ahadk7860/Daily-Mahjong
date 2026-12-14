// Replay mode: the table as it stood at each moment of a finished hand, with the coach's feedback
// beside it. The hand is rebuilt from its log by the same engine that ran it (replayHand), so the
// board shows exactly what the player saw when they made each move.
//
// The player steps through the hand, or jumps from mistake to mistake. At each of their own
// decisions the board marks the tile they threw and the one the coach prefers, and the panel says
// why. The chat sits under the feedback: "move 9" in an answer is a link that takes the board there.

import { KINDS, WIND_CHARS, kindName, replayHand } from '/rules/engine.js';
import { el, GRADE_LABEL, optionsTable, moveWord } from './review-view.js';

const WIND_NAMES = ['East', 'South', 'West', 'North'];
const SLIPS = new Set(['inaccuracy', 'mistake', 'blunder']);
const face = (kind, cls = '') => el('img', { class: `rp-tile ${cls}`.trim(), src: `/tiles/${KINDS[kind]}.webp`, alt: kindName(kind), title: kindName(kind), width: 56, height: 70, decoding: 'async' });
const back = () => el('span', { class: 'rp-tile rp-back', 'aria-hidden': 'true' });
// A tile in a view is [public id, kind].
const byKind = (tiles) => tiles.map((t) => t[1]).sort((a, b) => a - b);

/**
 * The places the replay stops: the deal, every move anyone made that changed the table, and the
 * moment before each of the player's own decisions. Each is an index into replay.steps.
 */
export function replayStops(log, decisions) {
  const stops = new Set([0, log.actions.length]);
  log.actions.forEach(([, action], i) => { if (action.type !== 'pass') stops.add(i + 1); });
  for (const d of decisions) stops.add(d.step);
  return [...stops].sort((a, b) => a - b);
}

/** What the move that led to this step was, in words. */
export function stepText(step, names, seat) {
  if (!step.action) return 'The tiles are dealt.';
  const who = step.by === seat ? 'You' : names[step.by];
  const a = step.action;
  if (a.type === 'discard') {
    const thrown = step.events.find((e) => e.e === 'discard');
    return thrown ? `${who} threw the ${kindName(thrown.tile[1])}.` : `${who} threw a tile.`;
  }
  if (a.type === 'pung') return `${who} called pung.`;
  if (a.type === 'chow') return `${who} called chow.`;
  if (a.type === 'kong') return `${who} declared a kong.`;
  if (a.type === 'win') return step.by === seat ? 'You won the hand.' : `${who} won the hand.`;
  return `${who} passed.`;
}

function meldTiles(m) {
  return el('span', { class: 'rp-meld' }, m.tiles.map((t) => m.concealed && m.type === 'kong' ? back() : face(t[1])));
}

/**
 * @param {{ entry: object, review: object, coach: {name: string, img: string}, chat?: {node: HTMLElement, ask: Function}|null,
 *           onAsk?: (decision: object) => void, endActions?: () => (Node|null)[] }} p
 * @returns {{ node: HTMLElement, goMove: (n: number) => boolean, focus: () => void }}
 */
export function createReplay({ entry, review, coach, chat = null, onAsk = null, endActions = null }) {
  const { log, seat, names } = entry;
  const replay = replayHand(log);
  const decisions = review.decisions;
  const byStep = new Map(decisions.map((d) => [d.step, d]));
  const stops = replayStops(log, decisions);
  const slips = decisions.filter((d) => SLIPS.has(d.grade));
  const last = stops.length - 1;
  let at = 0;             // index into stops
  let open = false;       // all four hands face up

  const board = el('div', { class: 'rp-board' });
  const panel = el('div', { class: 'rp-feedback', 'aria-live': 'polite' });
  const marks = el('div', { class: 'rp-marks' });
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
    marks.append(dot);
  }
  const fill = el('i', { class: 'rp-fill' });
  marks.prepend(fill);

  function jumpSlip(dir) {
    const target = dir > 0 ? slips.find((d) => stops.indexOf(d.step) > at) : [...slips].reverse().find((d) => stops.indexOf(d.step) < at);
    if (target) go(stops.indexOf(target.step));
  }

  function seatBox(view, p, where, d) {
    const s = view.seats[p];
    const you = p === seat;
    const wind = (p - view.dealer + 4) % 4;
    const head = el('div', { class: 'rp-name' },
      el('span', { class: 'rp-wind', title: `${WIND_NAMES[wind]} seat` }, WIND_CHARS[wind]),
      el('b', {}, you ? 'You' : names[p]),
      p === view.dealer ? el('i', {}, 'Dealer') : null,
      s.flowers.length ? el('small', {}, `${s.flowers.length} flower${s.flowers.length === 1 ? '' : 's'}`) : null);
    const kinds = byKind(s.tiles ?? []);
    const hand = el('div', { class: 'rp-hand' });
    if (you) {
      const played = d?.played.type === 'discard' ? d.played.kind : -1;
      const best = d?.best.type === 'discard' ? d.best.kind : -1;
      // The tile just drawn sits apart on the right, as it does at the table.
      const drawnAt = d?.drawn !== null && d?.drawn !== undefined ? kinds.lastIndexOf(d.drawn) : -1;
      const order = drawnAt >= 0 ? [...kinds.slice(0, drawnAt), ...kinds.slice(drawnAt + 1), kinds[drawnAt]] : kinds;
      let markedPlayed = false, markedBest = false;
      order.forEach((k, i) => {
        let cls = '', label = null;
        if (k === played && !markedPlayed) { markedPlayed = true; if (played === best) { markedBest = true; cls = 'is-best'; label = 'You ✓'; } else { cls = 'is-played'; label = 'You'; } }
        else if (k === best && !markedBest) { markedBest = true; cls = 'is-best'; label = 'Coach'; }
        hand.append(el('span', { class: `rp-slot ${cls} ${drawnAt >= 0 && i === order.length - 1 ? 'is-drawn' : ''}`.trim() }, face(k), label ? el('b', {}, label) : null));
      });
    } else if (open || view.phase === 'over') {
      hand.append(...kinds.map((k) => face(k)));
    } else {
      hand.append(...Array.from({ length: s.count }, back));
    }
    const lastDiscard = view.lastDiscard && view.lastDiscard.p === p ? view.lastDiscard.tile : null;
    const discards = el('div', { class: 'rp-discards', 'aria-label': `${you ? 'Your' : `${names[p]}'s`} discards` },
      s.discards.map((t) => face(t[1], t[0] === lastDiscard ? 'is-last' : '')));
    return el('section', { class: `rp-seat rp-${where} ${view.turn === p && view.phase !== 'over' ? 'is-turn' : ''}`.trim() },
      head, el('div', { class: 'rp-row' }, hand, s.melds.length ? el('div', { class: 'rp-melds' }, s.melds.map(meldTiles)) : null), discards);
  }

  function feedback(step, d) {
    if (d) {
      const slip = SLIPS.has(d.grade);
      const what = d.offered
        ? el('p', { class: 'rp-what' }, `${names[d.offered.from]} threw the ${kindName(d.offered.kind)}. `,
            el('b', { class: d.grade === 'best' ? 'cr-ok' : 'cr-no' }, `You: ${moveWord(d.played)}`),
            d.grade === 'best' ? null : [' · ', el('b', { class: 'cr-ok' }, `Coach: ${moveWord(d.best)}`)])
        : null;
      return [
        el('header', { class: 'rp-fb-head' },
          el('img', { src: coach.img, alt: '', width: 44, height: 44 }),
          el('div', {}, el('b', {}, `Move ${d.n}`), el('small', {}, `${d.wallLeft} tiles left in the wall`)),
          el('span', { class: `cr-grade cr-grade-${d.grade}` }, GRADE_LABEL[d.grade]),
          d.tags.includes('dealt-in') ? el('span', { class: 'cr-chip' }, 'Dealt in') : null),
        what,
        el('p', { class: 'rp-text' }, d.text),
        optionsTable(d),
        slip && onAsk ? el('button', { class: 'cr-ask', type: 'button', onclick: () => onAsk(d) }, 'Ask the coach about this move') : null,
      ];
    }
    const end = at === last;
    return [
      el('header', { class: 'rp-fb-head' },
        el('img', { src: coach.img, alt: '', width: 44, height: 44 }),
        el('div', {}, el('b', {}, end ? 'End of the hand' : at === 0 ? 'The deal' : stepText(step, names, seat)),
          el('small', {}, `${step.view.wall.count} tiles left in the wall`))),
      end ? el('p', { class: 'rp-text' }, review.summary) : at === 0
        ? el('p', { class: 'rp-text' }, slips.length ? `I marked ${slips.length} move${slips.length === 1 ? '' : 's'} to look at. Press ⏭ to go to the first one.` : 'Every move matched mine or came close. Step through to see each one.')
        : null,
      end && endActions ? el('div', { class: 'rp-end' }, endActions()) : null,
    ];
  }

  function draw() {
    const step = replay.steps[stops[at]];
    const d = byStep.get(stops[at]) ?? null;
    const view = step.view;
    const seats = [[(seat + 2) % 4, 'top'], [(seat + 3) % 4, 'left'], [(seat + 1) % 4, 'right'], [seat, 'me']];
    const centre = el('div', { class: 'rp-centre' },
      el('b', {}, `${view.wall.count}`), el('span', {}, 'tiles in the wall'),
      el('small', {}, `${WIND_NAMES[view.roundWind]} round`));
    board.replaceChildren(...seats.slice(0, 3).map(([p, where]) => seatBox(view, p, where, null)), centre, seatBox(view, seat, 'me', d));
    panel.replaceChildren(...feedback(step, d).flat().filter(Boolean));
    count.textContent = d ? `Move ${d.n} of ${decisions.length}` : at === last ? 'End' : at === 0 ? 'Deal' : `Step ${at} of ${last}`;
    fill.style.width = `${last ? (at / last) * 100 : 0}%`;
    for (const dot of marks.querySelectorAll('.rp-dot')) dot.classList.toggle('is-here', Number(dot.dataset.stop) === at);
    prev.disabled = at === 0; next.disabled = at === last;
    prevSlip.disabled = !slips.some((x) => stops.indexOf(x.step) < at);
    nextSlip.disabled = !slips.some((x) => stops.indexOf(x.step) > at);
  }

  function go(i) {
    at = Math.max(0, Math.min(last, i));
    draw();
  }

  /** Takes the board to the player's nth decision. False when the hand has no such move. */
  function goMove(n) {
    const d = decisions.find((x) => x.n === Number(n));
    if (!d) return false;
    go(stops.indexOf(d.step));
    node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return true;
  }

  const controls = el('div', { class: 'rp-controls' }, prevSlip, prev, count, next, nextSlip, reveal);
  const side = el('aside', { class: 'rp-side' }, panel, chat?.node ?? null);
  const node = el('div', { class: 'cr rp', tabindex: '0', 'aria-label': 'Replay of your hand' },
    el('div', { class: 'rp-main' }, board, marks, controls), side);
  node.addEventListener('keydown', (e) => {
    if (e.target.closest('textarea, input')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? jumpSlip(-1) : go(at - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); e.shiftKey ? jumpSlip(1) : go(at + 1); }
  });

  // Open on the first mistake: that is what the player came for.
  go(slips.length ? stops.indexOf(slips[0].step) : 0);
  return { node, goMove, focus: () => node.focus({ preventScroll: true }) };
}
