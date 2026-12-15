// Hong Kong Mahjong faan calculator: scores a 14-tile hand with the same engine the tables use.
import { KINDS, kindName, scoreHand, PAY, LIMIT } from '/rules/engine.js';

const $ = (id) => document.getElementById(id);
const hand = [];           // tile kinds 0-33, in the order they were added
const el = (tag, attrs = {}, kids = []) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  for (const c of [].concat(kids)) n.append(c);
  return n;
};
const tileImg = (k) => el('img', { src: `/tiles/${KINDS[k]}.webp`, alt: kindName(k), title: kindName(k), width: 40, height: 50, loading: 'lazy', decoding: 'async' });
const count = (k) => hand.filter((h) => h === k).length;

function renderPicker() {
  const box = $('fc-picker');
  const groups = [['Dots', 0, 9], ['Bamboo', 9, 18], ['Characters', 18, 27], ['Winds and dragons', 27, 34]];
  for (const [label, a, b] of groups) {
    const row = el('div', { class: 'fc-row', role: 'group', 'aria-label': label });
    for (let k = a; k < b; k++) {
      const btn = el('button', { type: 'button', class: 'fc-tile', 'data-k': String(k), 'aria-label': `Add ${kindName(k)}` }, tileImg(k));
      btn.addEventListener('click', () => { if (hand.length < 14 && count(k) < 4) { hand.push(k); update(); } });
      row.append(btn);
    }
    box.append(row);
  }
}

function renderHand() {
  const box = $('fc-hand');
  box.replaceChildren();
  const order = hand.map((k, i) => [k, i]).sort((x, y) => x[0] - y[0]);
  const last = hand.length - 1;
  for (const [k, i] of order) {
    const btn = el('button', { type: 'button', class: 'fc-tile' + (i === last ? ' fc-win' : ''), 'aria-label': `Remove ${kindName(k)}` }, tileImg(k));
    btn.addEventListener('click', () => { hand.splice(i, 1); update(); });
    box.append(btn);
  }
  $('fc-count').textContent = `${hand.length} / 14`;
  for (const b of document.querySelectorAll('#fc-picker .fc-tile')) {
    const k = Number(b.dataset.k);
    b.disabled = hand.length >= 14 || count(k) >= 4;
  }
}

function flowerKinds(seat) {
  const n = Number($('fc-flowers').value);
  const out = [];
  if ($('fc-ownflower').checked) out.push(34 + seat);
  if ($('fc-ownseason').checked) out.push(38 + seat);
  // Fill with other players' flowers and seasons, at most three of each type, so no set of four forms by accident.
  const others = [];
  for (let d = 1; d < 4; d++) others.push(34 + (seat + d) % 4, 38 + (seat + d) % 4);
  for (const k of others) if (out.length < n) out.push(k);
  return out;
}

function update() {
  renderHand();
  const res = $('fc-result');
  if (hand.length !== 14) {
    res.replaceChildren(el('p', {}, hand.length < 14 ? `Add ${14 - hand.length} more tile${hand.length === 13 ? '' : 's'}.` : ''));
    return;
  }
  const counts = new Array(34).fill(0);
  for (const k of hand) counts[k]++;
  const seat = Number($('fc-seat').value);
  const self = document.querySelector('input[name="fc-win"]:checked').value === 'self';
  const s = scoreHand({
    concealedCounts: counts, melds: [], flowers: flowerKinds(seat), seatWind: seat, roundWind: Number($('fc-round').value),
    selfDraw: self, winKind: hand[hand.length - 1], lastTile: $('fc-last').checked, kongDraw: $('fc-kong').checked, robKong: $('fc-rob').checked,
  });
  if (!s.complete) {
    res.replaceChildren(el('p', { class: 'fc-bad' }, 'This is not a complete winning hand. A Hong Kong hand needs four sets (chows or pungs) and a pair, or thirteen orphans.'));
    return;
  }
  let parts = s.parts.slice();
  if ($('fc-exposed').checked) {
    parts = parts.filter(([n]) => n !== 'Concealed hand')
      .map(([n, f]) => (n === 'Four concealed pungs' ? ['All pungs', 3] : [n, f]));
  }
  const sum = parts.reduce((a, [, f]) => a + f, 0);
  const faan = Math.min(LIMIT, sum);
  const unit = PAY[faan];
  const list = el('ul', { class: 'fc-parts' }, parts.map(([n, f]) => el('li', {}, [el('span', {}, n), el('strong', {}, `${f} faan`)])));
  const pay = self ? `Self-drawn: each other player pays ${unit * 2} (${unit * 6} in total).` : `Discard win: the discarder pays ${unit * 4}.`;
  res.replaceChildren(
    el('p', { class: 'fc-total' }, [el('strong', {}, `${faan} faan`), sum > LIMIT ? ` (${sum}, paid at the ${LIMIT}-faan limit)` : '']),
    list,
    el('p', {}, `${pay} Unit value at ${faan} faan: ${unit}.`),
    el('p', { class: faan >= 3 ? 'fc-good' : 'fc-bad' }, faan >= 3 ? 'Enough to win in the Nightly 7 (3 faan minimum).' : 'Not enough to win in the Nightly 7, which needs 3 faan.'),
    el('p', { class: 'fc-note' }, 'The highlighted tile is taken as the winning tile.'),
  );
}

renderPicker();
$('fc-clear').addEventListener('click', () => { hand.length = 0; update(); });
$('fc-example').addEventListener('click', () => {
  hand.length = 0;
  hand.push(9, 10, 11, 12, 13, 14, 15, 16, 17, 31, 31, 31, 13, 13);
  update();
});
for (const id of ['fc-exposed', 'fc-seat', 'fc-round', 'fc-flowers', 'fc-ownflower', 'fc-ownseason', 'fc-last', 'fc-kong', 'fc-rob']) $(id).addEventListener('change', update);
for (const r of document.querySelectorAll('input[name="fc-win"]')) r.addEventListener('change', update);
update();
