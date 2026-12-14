// The Play page: the Hong Kong / American switch, and tonight's line in the visitor's own time.
import { eventLine } from '/site-nav-model.js';
import { pickGame, GAME_KEY, GAMES } from '/lobby/game-model.js';

const line = document.querySelector('[data-lobby-tonight]');
if (line) {
  try {
    const now = eventLine(new Date());
    line.textContent = now.live ? `Nightly 7 is live now. ${now.detail}.` : `${now.text}. ${now.detail}.`;
  } catch { /* no time zones: keep the plain text */ }
}

// Which game the page shows: the link's ?game= first, then the last choice on this device.
// Every link and line that differs carries both versions (data-hk / data-am), so a switch is
// instant and works the same with or without the page's translations.
const radios = [...document.querySelectorAll('.game-switch input[name=game]')];
let stored = null;
try { stored = localStorage.getItem(GAME_KEY); } catch { /* private mode */ }

function show(game, { save = true } = {}) {
  const g = GAMES[game] ?? GAMES['hong-kong'];
  const am = g.id === 'american';
  document.documentElement.dataset.game = g.id;
  for (const r of radios) r.checked = r.value === g.id;
  for (const a of document.querySelectorAll('a[data-hk][data-am]')) a.href = am ? a.dataset.am : a.dataset.hk;
  for (const n of document.querySelectorAll(':not(a)[data-hk][data-am]')) n.textContent = am ? n.dataset.am : n.dataset.hk;
  for (const n of document.querySelectorAll('[data-hk-only]')) n.hidden = am;
  const lineNode = document.querySelector('[data-game-line]');
  if (lineNode) lineNode.textContent = g.line;
  const img = document.querySelector('.lobby-stage img');
  const sources = document.querySelectorAll('.lobby-stage source');
  if (img) {
    if (!img.dataset.hkSrc) { img.dataset.hkSrc = img.getAttribute('src'); img.dataset.hkSrcset = img.getAttribute('srcset') ?? ''; img.dataset.hkAlt = img.alt; }
    if (am) { img.src = g.picture; img.srcset = ''; img.alt = g.alt; }
    else { img.src = img.dataset.hkSrc; img.srcset = img.dataset.hkSrcset; img.alt = img.dataset.hkAlt; }
    for (const s of sources) s.media = am ? 'not all' : '';
  }
  const url = new URL(location.href);
  if (url.searchParams.get('game') !== g.id && (url.searchParams.has('game') || am)) {
    url.searchParams.set('game', g.id);
    history.replaceState(null, '', url);
  }
  if (save) { try { localStorage.setItem(GAME_KEY, g.id); } catch { /* private mode */ } }
}

show(pickGame(location.search, stored), { save: false });
for (const r of radios) r.addEventListener('change', () => { if (r.checked) show(r.value); });
