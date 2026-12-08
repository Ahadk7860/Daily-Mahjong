// The Play page: draws the table preview (CSS 3D, see lobby.css) and fills in tonight's line.
import { eventLine } from '/site-nav-model.js';

const NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const tile = (cls, face) => {
  const t = document.createElement('i');
  t.className = `mj-t ${cls}`;
  if (face) t.innerHTML = face;
  t.setAttribute('aria-hidden', 'true');
  return t;
};
// Faces drawn with characters, no pictures: numbers over 萬, the winds in ink, the dragons.
const wan = (n) => `<span><b class="ink">${NUM[n - 1]}</b><small>萬</small></span>`;
const FACES = [wan(1), wan(2), wan(3), wan(5), wan(5), wan(5), wan(7), wan(8), wan(9),
  '<b class="ink">東</b>', '<b class="ink">東</b>', '<b>中</b>', '<b>中</b>'];
const DISCARDS = ['<b class="ink">北</b>', wan(4), '<b class="jade">發</b>', wan(6), '<b class="ink">西</b>', wan(2), '<b class="ink">南</b>', wan(9)];

function row(className, count, make) {
  const box = document.createElement('div');
  box.className = className;
  for (let i = 0; i < count; i++) box.append(make(i));
  return box;
}

const felt = document.querySelector('.mj-felt');
if (felt) {
  felt.append(
    row('mj-wall n', 14, () => tile('back')), row('mj-wall s', 14, () => tile('back')),
    row('mj-wall e', 12, () => tile('back')), row('mj-wall w', 12, () => tile('back')),
    row('mj-discards', DISCARDS.length, (i) => tile('', DISCARDS[i])),
    row('mj-hand n', 13, () => tile('back')), row('mj-hand e', 13, () => tile('back')),
    row('mj-hand w', 13, () => tile('back')), row('mj-hand s', 13, (i) => tile('', FACES[i])));
}

const line = document.querySelector('[data-lobby-tonight]');
if (line) {
  try {
    const now = eventLine(new Date());
    line.textContent = now.live ? `Nightly 7 is live now. ${now.detail}.` : `${now.text}. ${now.detail}.`;
  } catch { /* no time zones: keep the plain text */ }
}
