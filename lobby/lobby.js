// The Play page: tonight's Nightly 7 card and the Hong Kong / American switch.
import { pickGame, GAME_KEY, GAMES } from '/lobby/game-model.js';
import { mountTonightCard } from '/lobby/tonight-card.js';
import { markSeason } from '/lib/holiday.js';

markSeason();

const card = mountTonightCard(document.querySelector('[data-tonight-card]'));

// Which game the page shows: the link's ?game= first, then the last choice on this device.
// Every link and line that differs carries both versions (data-hk / data-am), so a switch is
// instant and works the same with or without the page's translations.
const radios = [...document.querySelectorAll('.game-seg input[name=game]')];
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
  for (const n of document.querySelectorAll('[data-am-only]')) n.hidden = !am;
  const img = document.querySelector('.lobby-stage picture img');
  const sources = document.querySelectorAll('.lobby-stage source');
  if (img) {
    if (!img.dataset.hkSrc) { img.dataset.hkSrc = img.getAttribute('src'); img.dataset.hkSrcset = img.getAttribute('srcset') ?? ''; img.dataset.hkAlt = img.alt; }
    for (const s of sources) {
      if (!s.dataset.hkSrcset) s.dataset.hkSrcset = s.getAttribute('srcset') ?? '';
      s.srcset = am ? (g.pictureAvif ?? s.dataset.hkSrcset) : s.dataset.hkSrcset;
      s.media = am && !g.pictureAvif ? 'not all' : '';
    }
    if (am) { img.src = g.picture; img.srcset = g.pictureSet ?? ''; img.alt = g.alt; }
    else { img.src = img.dataset.hkSrc; img.srcset = img.dataset.hkSrcset; img.alt = img.dataset.hkAlt; }
  }
  const url = new URL(location.href);
  if (url.searchParams.get('game') !== g.id && (url.searchParams.has('game') || am)) {
    url.searchParams.set('game', g.id);
    history.replaceState(null, '', url);
  }
  if (save) { try { localStorage.setItem(GAME_KEY, g.id); } catch { /* private mode */ } }
  card?.update();
}

show(pickGame(location.search, stored), { save: false });
for (const r of radios) r.addEventListener('change', () => { if (r.checked) show(r.value); });

// A signed-in player's entries: "You're in", "Take your seat" and last night's place.
let entriesFor = null;
async function loadEntries(account) {
  const state = account?.auth?.state?.();
  if (!state?.signedIn || state.isGuest || !account.tournaments?.myEntries) return;
  if (entriesFor === state.user.id) return;
  entriesFor = state.user.id;
  try { card?.setEntries(await account.tournaments.myEntries()); } catch { entriesFor = null; }
}
// Play online needs an account. A visitor who taps it gets the Sign up sheet instead of a table
// (the game server turns guests away from Play online too, and sends them back here with ?signup).
// No sign-in news at all means a visitor: this page loads sign-in's code only for returning players.
let signIn = null;
const signedOut = () => !signIn?.signedIn || !!signIn.isGuest;
const askToSignUp = () => { globalThis.dailyMahjongAccount?.open?.('signup'); };
const online = document.querySelector('.lobby-options .is-main a');
online?.addEventListener('click', (event) => {
  if (!signedOut()) return;
  event.preventDefault();
  askToSignUp();
});
document.addEventListener('account:change', (event) => {
  signIn = event.detail?.state ?? null;
  if (event.detail?.account) loadEntries(event.detail.account);
});
if (new URLSearchParams(location.search).has('signup')) {
  // Give a returning player's session a moment to arrive before asking.
  setTimeout(() => { if (signedOut()) askToSignUp(); }, 1200);
}
