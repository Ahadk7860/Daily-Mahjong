// Controller for the American table page (/american/play/). Like the Hong Kong
// table page it never touches the rules: a driver (AmLocalDriver for practice
// against bots, NetDriver for a room on the game server or in a friend's browser)
// sends it the same messages either way; it keeps an AmClientTable, draws it, and
// sends back what the player chose.
// Test switches: ?auto=1 (a bot plays your seat) ?speed=0 (no pauses) ?seed=7 ?hands=5 ?charleston=0
// Online: ?room=CODE (&server=wss://host/ws), ?new makes a room at once, ?relay=local keeps a hosted room in this browser
import { quickWait } from '/play/quick-wait.js';
import { isMember, memberBadge } from '/lib/member-badge.js';
import { phone, onPhoneChange, onPanelChange, haptic, setTools, setTray, rackCols, myTurn, clock, clockStop, setFloorHead, setDiscardsFull, playersTool, panelOpen, showPanel, tableVisit, tableStage, tableTurn, tableHand } from '/play/phone.js';
import { AmClientTable, AmLocalDriver, NetDriver, CARD, SECTIONS, showHand, variants, tilesAway, faceOf, amKindName, amBotAction, JOKER, JOKER_KIND, readDiscards, readCalls, readPass, readSwap, readVote, faceName } from '../rules/engine.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const AUTO = params.has('auto');
const SPEED = params.has('speed') ? Number(params.get('speed')) : 1;
const MAX_HANDS = Number(params.get('hands') || 0);
let ROOM = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '') || null;
const SERVER = params.get('server') || window.MAHJONG8_CONFIG?.gameServer || document.querySelector('meta[name="mahjong8:game-server"]')?.content || '';
const PEER = !SERVER || params.has('relay');
// /american/play/?quick: Play online. The game server seats this player with others near their American
// rating; house players make up the table when nobody near is waiting. 'QUICKAM' is the American queue.
const QUICK = params.has('quick') && !ROOM && !PEER;
if (QUICK) ROOM = 'QUICKAM';
tableVisit('american', QUICK ? 'online' : ROOM ? 'friends' : 'bots');
const RELAY_LOCAL = params.get('relay') === 'local';
const WS_URL = SERVER || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
const API_URL = WS_URL.replace(/^ws/, 'http').replace(/\/ws\/?$/, '');
const WIND = ['E', 'S', 'W', 'N'];
const WIND_NAME = ['East', 'South', 'West', 'North'];
const DIR_TEXT = { right: 'to the right', across: 'across', left: 'to the left' };
const SIZE_NAME = { 3: 'Pung', 4: 'Kong', 5: 'Quint', 6: 'Sextet' };

let HUMAN = 0;
let seats = [];
let game = null;
let driver = null;
let pending = null;            // the decision in front of the player: { options, until }
let selected = [];             // public ids lifted in the rack
let sortDiscards = false;
let lobby = null, lobbyModule = null, tournament = null, chat = null, freshRoom = false;

const sound = { play: (...a) => { try { if (typeof tableSound !== 'undefined' && queue.length <= 14) tableSound.play(...a); } catch { /* sound is optional */ } } };
const rel = p => (p - HUMAN + 4) % 4;

const audit = window.__audit = { hands: 0, results: [], errors: [], done: false };
function fail(e) {
  audit.errors.push(String(e && e.stack || e));
  const box = $('error');
  box.textContent = 'Something went wrong: ' + (e && e.message || e);
  box.style.display = 'block';
  console.error(e);
}
window.addEventListener('error', e => fail(e.error || e.message));
window.addEventListener('unhandledrejection', e => { if (!(e.reason instanceof Cancelled)) fail(e.reason); });

const settings = { skill: 1, charleston: true, hints: true };
try { Object.assign(settings, JSON.parse(localStorage.getItem('mahjong-am') || '{}')); } catch { /* storage may be unavailable */ }
if (params.has('skill')) settings.skill = Number(params.get('skill'));
if (params.has('charleston')) settings.charleston = params.get('charleston') !== '0';
if (![0, 1, 2].includes(settings.skill)) settings.skill = 1;
const save = () => { try { localStorage.setItem('mahjong-am', JSON.stringify(settings)); } catch { /* ignore */ } };

class Cancelled extends Error {}
let run = 0;
let ticks = 0;
let queue = [];
const pause = ms => new Promise((resolve, reject) => {
  const id = run;
  const quick = SPEED === 0 || queue.length > 14;
  if (quick && ++ticks % 40) { resolve(); return; }
  setTimeout(() => (id === run ? resolve() : reject(new Cancelled())), quick ? 0 : ms * SPEED);
});

// ---- Tiles ----
// Ivory or white faces, picked on the Settings page (amTiles in the table settings, 'mahjong3d').
const TILE_DIR = (() => { try { return JSON.parse(localStorage.getItem('mahjong3d') || '{}').amTiles === 'white' ? '../tiles/white/' : '../tiles/'; } catch { return '../tiles/'; } })();
const SUIT_FILE = ['dot', 'bam', 'crak'];
function tileFile(kind) {
  if (kind < 27) return `${SUIT_FILE[Math.floor(kind / 9)]}-${(kind % 9) + 1}`;
  if (kind < 31) return `wind-${'eswn'[kind - 27]}`;
  if (kind < 34) return ['dragon-red', 'dragon-green', 'dragon-soap'][kind - 31];
  if (kind < JOKER_KIND) return `flower-${kind - 33}`;
  return 'joker';
}
function tileEl(tile, { button = false, cls = '' } = {}) {
  const el = document.createElement(button ? 'button' : 'span');
  el.className = 't ' + cls;
  if (button) el.type = 'button';
  if (tile) {
    el.style.backgroundImage = `url(${TILE_DIR}${tileFile(tile[1])}.webp)`;
    el.dataset.pid = tile[0];
    el.dataset.kind = tile[1];
    el.title = amKindName(tile[1]);
    el.setAttribute('aria-label', amKindName(tile[1]));
  } else el.classList.add('back');
  return el;
}
// Preload the faces so the first deal does not flicker.
for (let k = 0; k <= JOKER_KIND; k++) { const i = new Image(); i.src = `${TILE_DIR}${tileFile(k)}.webp`; }
const byKind = (a, b) => a[1] - b[1] || a[0] - b[0];

// ---- Small helpers ----
function name(p, possessive) {
  if (p === HUMAN) return possessive ? 'Your' : 'You';
  const n = seats[p]?.name || WIND_NAME[game ? game.seatWind(p) : p];
  return possessive ? `${n}'s` : n;
}
const setStatus = text => { $('status').textContent = text; };
function callout(text, sub) {
  const el = $('callout');
  el.textContent = text;
  if (sub) { const s = document.createElement('small'); s.textContent = sub; el.append(s); }
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
}
function setActions(buttons) {
  const box = $('actions');
  box.replaceChildren();
  for (const b of buttons) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = b.label;
    if (b.primary) el.className = 'primary';
    if (b.disabled) el.disabled = true;
    if (b.id) el.id = b.id;
    el.onclick = b.run;
    box.append(el);
  }
}
let timerId = 0;
function stopTimer() { clearTimeout(timerId); $('timer').style.visibility = 'hidden'; clockStop(); }
function startTimer(ms) {
  stopTimer();
  if (!ms) return;
  const bar = $('timer').firstElementChild;
  $('timer').style.visibility = 'visible';
  bar.style.transition = 'none'; bar.style.transform = 'scaleX(1)'; void bar.offsetWidth;
  bar.style.transition = `transform ${ms}ms linear`; bar.style.transform = 'scaleX(0)';
  timerId = setTimeout(stopTimer, ms);
  clock(ms);
}

// ---- Drawing the table ----
function plate(el, p) {
  const s = seats[p] || {};
  const wind = game.seatWind(p);
  el.className = 'plate' + (game.turn === p && (game.phase === 'discard' || game.phase === 'draw') ? ' active' : '');
  el.replaceChildren();
  const add = (tag, text, cls) => { const n = document.createElement(tag); n.textContent = text; if (cls) n.className = cls; el.append(n); return n; };
  add('b', WIND[wind]).title = WIND_NAME[wind];
  const nameEl = add('span', p === HUMAN ? 'You' : s.name || WIND_NAME[wind], 'name');
  if (p !== HUMAN && s.kind === 'human' && s.name && memberSeats.get(s.name)) nameEl.append(memberBadge());
  add('span', String(game.scores[p]), 'score');
  if (wind === 0) add('em', 'East');
  // The phone table shows how many tiles a player holds as a number, not a row of backs.
  if (p !== HUMAN && game.phase !== 'over') add('span', String(game.seats[p].count), 'count').title = 'Tiles in hand';
  if (s.away) add('span', 'away', 'tag');
  else if (ROOM && s.connected === false && p !== HUMAN) add('span', 'offline', 'tag');
  if (game.charleston && game.charleston.waiting.includes(p) && p !== HUMAN) add('small', 'choosing…');
}
function meldsEl(box, p) {
  box.replaceChildren();
  const swaps = pending?.options.swaps ?? [];
  game.seats[p].melds.forEach((m, i) => {
    const g = document.createElement('div');
    g.className = 'meld';
    for (const t of m.tiles) {
      const canSwap = t[1] === JOKER_KIND && swaps.some(s => s.seat === p && s.meld === i);
      const el = tileEl(t, { button: canSwap, cls: canSwap ? 'swap' : '' });
      if (canSwap) { el.title = 'Trade your tile for this joker'; el.onclick = () => answer({ type: 'swap', ...swaps.find(s => s.seat === p && s.meld === i) }); }
      g.append(el);
    }
    box.append(g);
  });
}
function render() {
  if (!game) return;
  const east = game.dealer;
  $('round').textContent = game.handCount ? `Hand ${game.handCount} · East: ${name(east)}` : 'Table';
  $('wall').textContent = `Wall ${game.wallCount}`;
  for (const sec of document.querySelectorAll('.opp')) {
    const p = (HUMAN + Number(sec.dataset.rel)) % 4;
    let pl = sec.querySelector('.plate'), backs = sec.querySelector('.backs'), melds = sec.querySelector('.melds');
    if (!pl) {
      pl = document.createElement('div'); backs = document.createElement('div'); backs.className = 'backs'; melds = document.createElement('div'); melds.className = 'melds';
      sec.append(pl, backs, melds);
    }
    plate(pl, p);
    const s = game.seats[p];
    backs.replaceChildren();
    if (game.phase === 'over' && s.tiles.length) for (const t of s.tiles.slice().sort(byKind)) backs.append(tileEl(t));
    else for (let i = 0; i < s.count; i++) backs.append(tileEl(null));
    meldsEl(melds, p);
  }
  plate($('myplate'), HUMAN);
  meldsEl($('mymelds'), HUMAN);
  // The discards: in the order thrown, or grouped by tile to count what is gone.
  const all = [];
  for (let p = 0; p < 4; p++) for (const t of game.seats[p].discards) all.push(t);
  const box = $('discards');
  box.replaceChildren();
  const last = game.lastDiscard?.tile;
  if (sortDiscards) {
    const groups = new Map();
    for (const t of all) { const f = faceOf(t[1]); if (!groups.has(f)) groups.set(f, []); groups.get(f).push(t); }
    for (const f of [...groups.keys()].sort((a, b) => a - b)) {
      const g = document.createElement('div'); g.className = 'grp';
      for (const t of groups.get(f)) g.append(tileEl(t, { cls: t[0] === last ? 'new' : '' }));
      box.append(g);
    }
  } else {
    all.sort((a, b) => order.get(a[0]) - order.get(b[0]));
    for (const t of all) box.append(tileEl(t, { cls: t[0] === last ? 'new pop' : '' }));
  }
  const note = game.phase === 'charleston' ? charlestonTitle() : all.length ? `${all.length} thrown` : game.phase === 'over' ? '' : 'Nothing thrown yet';
  if (phone.on) {
    setFloorHead(note ? `Discards · ${note}` : 'Discards', [{ label: sortDiscards ? 'By tile' : 'In order', pressed: sortDiscards, onClick: () => $('sortBtn').click() }]);
    setDiscardsFull(() => [1, 2, 3, 0].flatMap(r => {
      const p = (HUMAN + r) % 4, mine = game.seats[p].discards;
      return [Object.assign(document.createElement('div'), { className: 'who', textContent: `${p === HUMAN ? 'You' : name(p)} · ${mine.length}` }), ...mine.map(t => tileEl(t, { cls: t[0] === last ? 'new' : '' }))];
    }));
  } else $('floorNote').textContent = note;
  renderRack();
  renderPhone();
  if (!$('card').hidden) renderClosest();
}
const order = new Map();       // public id -> when it was thrown, so the pile keeps its order
let thrown = 0;
function noteDiscards() {
  order.clear(); thrown = 0;
  // After a snapshot the true order is not known: seat by seat is close enough.
  for (let p = 0; p < 4; p++) for (const t of game.seats[p].discards) order.set(t[0], thrown++);
}
// The short line the phone shows: "First Charleston · pass 3 right".
function charlestonShort(c) {
  return `${c.step < 3 ? 'First' : 'Second'} Charleston · pass ${c.blind ? 'up to 3' : '3'} ${c.dir}`;
}
function charlestonTitle() {
  const c = game.charleston;
  if (!c) return '';
  if (c.stage === 'vote') return 'A second Charleston?';
  if (c.stage === 'courtesy') return 'Courtesy pass, across';
  return `${c.step < 3 ? 'First' : 'Second'} Charleston, pass ${(c.step % 3) + 1} of 3: ${DIR_TEXT[c.dir]}${c.blind ? ' (blind pass allowed)' : ''}`;
}
function renderRack() {
  const rack = $('rack');
  rack.replaceChildren();
  const mine = game.seats[HUMAN].tiles.slice().sort(byKind);
  const o = pending?.options;
  const passable = o?.charleston ? new Set(o.charleston.tiles) : null;
  const fresh = new Set(game.lastPass?.got.map(t => t[0]) ?? []);
  for (const t of mine) {
    const el = tileEl(t, { button: true });
    if (selected.includes(t[0])) el.classList.add('sel');
    if (game.justDrew === t[0]) el.classList.add('new');
    if (hintFaces.has(faceOf(t[1]))) el.classList.add('tip');
    if (game.phase === 'charleston' && fresh.has(t[0])) el.classList.add('new');
    if (passable && !passable.has(t[0])) el.classList.add('dim');
    if (game.result?.tile && game.result.tile[0] === t[0]) el.classList.add('win');
    el.setAttribute('aria-pressed', String(selected.includes(t[0])));
    el.onclick = () => tileClicked(t[0]);
    rack.append(el);
  }
}

// ---- The phone table (play/phone.js): tools row, the tray of picked tiles, the gold status line ----
function renderPhone() {
  if (!phone.on) return;
  const o = pending?.options, mine = game.seats[HUMAN].tiles;
  rackCols(mine.length);
  setTools([
    { label: 'Card', onClick: () => toggleCard() },
    playersTool(),
    !ROOM && { label: settings.hints !== false ? 'Tips on' : 'Tips off', pressed: settings.hints !== false, onClick: () => { $('hintsBtn').click(); if (settings.hints !== false && !panelOpen('tips')) showPanel('tips', true); render(); } },
  ]);
  const picked = selected.map(pid => mine.find(t => t[0] === pid)).filter(Boolean);
  if (o?.charleston) setTray(picked.map(t => tileEl(t)), 3, `c${selected.join()}`);
  else if (o?.discard) setTray(picked.map(t => tileEl(t)), 1, `d${selected.join()}`);
  else if (o && game.claim?.tile) setTray([tileEl(game.claim.tile)], 1, `k${game.claim.tile[0]}`);
  else setTray([], 0, '');
  myTurn(!!o, !!o && !o.discard && !o.charleston && !o.vote);
  if (!sortDiscards) { const f = $('floor'); f.scrollTop = f.scrollHeight; }
}
onPhoneChange(() => { if (game) { if (pending) showPrompt(pending, true); else render(); } });
onPanelChange(() => { if (game) render(); });

// ---- The card ----
// Two ways to read it: tiles (one example of each hand, drawn as the real tiles) or the printed
// shorthand. Tiles is the default; the choice is kept in settings.cardView.
const SUIT_CLASS = { a: 'sa', b: 'sb', c: 'sc' };
const tileView = () => settings.cardView !== 'text';
// One example of each hand: the first way the card lists it (dots, bams, craks in that order).
let EXAMPLES = null;
function examples() {
  if (EXAMPLES) return EXAMPLES;
  EXAMPLES = CARD.map(() => []);
  for (const v of variants()) {
    const ex = EXAMPLES[v.hand];
    // One example per written line of the hand ("or" lines give a second one).
    if (ex.length < CARD[v.hand].groups.length && !ex.some(e => sameShape(e, v.groups))) ex.push(v.groups);
  }
  return EXAMPLES;
}
const sameShape = (a, b) => a.length === b.length && a.every((g, i) => g[1] === b[i][1]);
// The tiles of one example. With `have` (face counts of the player's tiles) the tiles they hold
// show bright and the rest dim; jokers they hold fill gaps in groups of three or more.
function tilesRow(groups, have) {
  const row = document.createElement('div');
  row.className = 'htiles';
  const left = have && have.slice();
  let jokers = left ? left[JOKER] : 0;
  const plan = groups.map(([face, n]) => {
    const got = left ? Math.min(left[face], n) : n;
    if (left) left[face] -= got;
    return got;
  });
  groups.forEach(([face, n], gi) => {
    const grp = document.createElement('span');
    grp.className = 'grp';
    const kind = face;            // faces 0-33 are tile kinds; 34 (flower) draws as the first flower
    const got = plan[gi];
    for (let k = 0; k < n; k++) {
      if (!left || k < got) grp.append(tileEl([-1, kind]));
      else if (n >= 3 && jokers > 0) { jokers--; grp.append(tileEl([-1, JOKER_KIND], { cls: 'joker' })); }
      else grp.append(tileEl([-1, kind], { cls: 'need' }));
    }
    row.append(grp);
  });
  return row;
}
function handEl(h, extra, { groups, have } = {}) {
  const row = document.createElement('div');
  row.className = 'hand' + (tileView() ? ' tv' : '');
  const val = document.createElement('div');
  val.className = 'val';
  val.append(Object.assign(document.createElement('i'), { textContent: h.concealed ? 'C' : 'X', title: h.concealed ? 'Concealed: no calls except the winning tile' : 'May be exposed' }), String(h.value));
  if (tileView()) {
    const shown = groups ? [groups] : examples()[CARD.indexOf(h)];
    shown.forEach((g, which) => {
      if (which) row.append(Object.assign(document.createElement('div'), { className: 'or', textContent: 'or' }));
      row.append(tilesRow(g, have));
      if (!which) row.append(val);
    });
  } else {
    h.groups.forEach((_, which) => {
      const pat = document.createElement('div');
      pat.className = 'pat' + (which ? ' alt' : '');
      if (which) pat.append(Object.assign(document.createElement('span'), { className: 'sn', textContent: 'or' }));
      for (const g of showHand(h, which)) pat.append(Object.assign(document.createElement('span'), { className: SUIT_CLASS[g.suit] || 'sn', textContent: g.text }));
      row.append(pat);
      if (!which) row.append(val);
    });
  }
  const note = [extra, h.note].filter(Boolean).join(' · ');
  if (note) row.append(Object.assign(document.createElement('div'), { className: 'note', textContent: note }));
  return row;
}
function renderCard() {
  const body = $('cardBody');
  const view = tileView() ? 'tiles' : 'text';
  if (body.dataset.view === view) return;
  body.dataset.view = view;
  body.replaceChildren();
  for (const sec of SECTIONS) {
    body.append(Object.assign(document.createElement('div'), { className: 'cardsec', textContent: sec }));
    for (const h of CARD.filter(x => x.section === sec)) body.append(handEl(h));
  }
}
// The hands the player's own tiles are closest to. Help for learning the card; it reads only this seat's tiles.
function renderClosest() {
  const box = $('closest');
  box.replaceChildren();
  if (!game || !game.seats[HUMAN].tiles.length || game.phase === 'over') return;
  const counts = new Array(36).fill(0);
  for (const t of game.seats[HUMAN].tiles) counts[faceOf(t[1])]++;
  const exposures = game.seats[HUMAN].melds.map(m => ({ face: m.face, n: m.tiles.length }));
  const have = counts.slice();     // everything the player holds, exposed groups included, for bright/faded tiles
  for (const e of exposures) have[e.face] += e.n;
  const best = new Map();
  for (const v of variants()) {
    const away = tilesAway(v, counts, exposures);
    if (away !== Infinity && (!best.has(v.hand) || away < best.get(v.hand).away)) best.set(v.hand, { away, v });
  }
  const top = [...best.entries()].sort((a, b) => a[1].away - b[1].away || CARD[b[0]].value - CARD[a[0]].value).slice(0, 4);
  if (!top.length) return;
  box.append(Object.assign(document.createElement('h3'), { textContent: 'Closest to your tiles' }));
  if (tileView()) box.append(Object.assign(document.createElement('p'), { className: 'key', textContent: 'Bright tiles are ones you hold. Faded tiles are the ones you still need.' }));
  for (const [i, { away, v }] of top) {
    const row = handEl(CARD[i], away === 0 ? 'Mahjong' : `${away} ${away === 1 ? 'tile' : 'tiles'} away`, { groups: v.groups, have });
    row.querySelector('.note')?.classList.add('away');
    box.append(row);
  }
}
function setCardView(view) {
  settings.cardView = view;
  save();
  for (const b of document.querySelectorAll('#cardView button')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  $('legendTiles').hidden = view === 'text';
  $('legendText').hidden = view !== 'text';
  renderCard();
  renderClosest();
}
function toggleCard(open = $('card').hidden) {
  $('card').hidden = !open;
  $('cardBtn').setAttribute('aria-expanded', String(open));
  if (open) setCardView(tileView() ? 'tiles' : 'text');
}

// ---- Hints ----
// Tips against bots: what to pass, throw, call and trade. They read only what this seat can see
// (advice.ts in the engine, the same reading the coach uses).
const hintsOn = () => !ROOM && !AUTO && settings.hints !== false;
function sight() {
  const counts = new Array(36).fill(0), seen = new Array(36).fill(0);
  for (const t of game.seats[HUMAN].tiles) { counts[faceOf(t[1])]++; seen[faceOf(t[1])]++; }
  for (let p = 0; p < 4; p++) {
    for (const t of game.seats[p].discards) seen[faceOf(t[1])]++;
    for (const m of game.seats[p].melds) for (const t of m.tiles) seen[faceOf(t[1])]++;
  }
  const ex = p => game.seats[p].melds.map(m => ({ face: m.face, n: m.tiles.length }));
  return { counts, exposures: ex(HUMAN), seen, others: [1, 2, 3].map(d => ex((HUMAN + d) % 4)) };
}
const handLabel = id => { const h = CARD.find(x => x.id === id); return h ? `${h.section} ${h.id}` : 'a hand'; };
const awayText = n => n <= 0 ? 'Mahjong' : n === 1 ? 'one tile from Mahjong' : `${n} tiles from Mahjong`;
let hintFaces = new Set();
function setHint(text, faces = []) {
  const el = $('hint');
  hintFaces = new Set(faces);
  el.hidden = !text;
  el.textContent = text;
  for (const t of $('rack').children) t.classList.toggle('tip', hintFaces.has(faceOf(Number(t.dataset.kind))));
}
function hintFor(o) {
  if (!hintsOn() || !game) return setHint('');
  try {
    const s = sight();
    if (o.vote) {
      const v = readVote(s);
      return setHint(v.go ? `Tip: say yes. Your hand is still ${v.away} tiles from anything, so three more passes can only help.` : `Tip: stop here. You are ${awayText(v.away)}, and more passing could cost you tiles you need.`);
    }
    if (o.charleston) {
      const c = o.charleston, r = readPass(s, c.min, c.blind);
      const names = r.best.map(faceName);
      if (!r.best.length) return setHint(c.step === 6 ? 'Tip: offer none. Your nearest hands use every tile you hold.' : 'Tip: pass blind. Your nearest hands use every tile you hold, so send on what you are handed.');
      const why = r.hand ? ` Your nearest hand is ${handLabel(r.hand)}, and it does not use them.` : '';
      return setHint(`Tip: pass ${names.join(', ')}.${why}`, r.best);
    }
    if (o.discard) {
      if (o.win !== undefined) return setHint('Tip: press Mahjong now.');
      for (const sw of o.swaps ?? []) {
        const t = game.seats[HUMAN].tiles.find(x => x[0] === sw.tile);
        if (t && readSwap(s, faceOf(t[1])).take) return setHint(`Tip: trade your ${amKindName(t[1])} for the joker first. A joker fits any group of three or more.`, [faceOf(t[1])]);
      }
      const list = readDiscards(s);
      const best = list[0];
      if (!best) return setHint('');
      const where = best.hand ? `${awayText(best.away)} (${handLabel(best.hand)})` : awayText(best.away);
      return setHint(best.keep < 0.05 ? `Tip: throw ${faceName(best.face)}. None of your near hands use it. You stay ${where}.` : `Tip: throw ${faceName(best.face)}. It helps your hand the least. You stay ${where}.`, [best.face]);
    }
    if (o.calls?.length || o.win !== undefined) {
      if (o.win !== undefined) return setHint('Tip: press Mahjong now.');
      const face = faceOf(game.claim.tile[1]);
      const r = readCalls(s, face, o.calls);
      if (r.best) return setHint(`Tip: call it for a ${SIZE_NAME[r.best.size].toLowerCase()}. That puts you ${awayText(r.best.away)}${r.best.hand ? ` on ${handLabel(r.best.hand)}` : ''}.`);
      return setHint('Tip: pass. Calling would not bring you closer, and it would show your tiles.');
    }
  } catch (e) { console.warn('[hint]', e); }
  setHint('');
}

// ---- Player input ----
function clearPrompt() {
  pending = null;
  selected = [];
  stopTimer();
  setActions([]);
  if ($('hint')) setHint('');
}
function answer(action) {
  if (!pending) return;
  const o = pending.options;
  // A joker trade leaves the turn open: the table sends the options again.
  clearPrompt();
  haptic('act');
  if (action.type === 'discard') tableTurn();
  if (action.type === 'pass3') setStatus(`Waiting for the others to choose…`);
  driver.act(action);
  render();
  void o;
}
function tileClicked(pid) {
  const o = pending?.options;
  if (!o) return;
  if (o.charleston) {
    if (!o.charleston.tiles.includes(pid)) { setStatus('Jokers are never passed.'); return; }
    if (selected.includes(pid)) selected = selected.filter(x => x !== pid);
    else if (selected.length < o.charleston.max) selected.push(pid);
    else { selected.shift(); selected.push(pid); }
    sound.play('select'); haptic('tap');
    showPrompt(pending, true);
    return;
  }
  if (o.discard) {
    // On a phone a second tap puts the tile back; only the Discard button throws it.
    if (selected[0] === pid) { if (!phone.on) { answer({ type: 'discard', tile: pid }); return; } selected = []; }
    else selected = [pid];
    sound.play('select'); haptic('tap');
    showPrompt(pending, true);
  }
}
function showPrompt(msg, again = false) {
  const o = msg.options;
  if (!again) {
    selected = [];
    pending = { options: o, ms: msg.ms || 0, bank: msg.bank || 0 };
    startTimer(pending.ms ? pending.ms + pending.bank : 0);
  }
  const buttons = [];
  if (o.vote) {
    setStatus('The first Charleston is done. Play a second one? It only happens if all four players say yes.');
    buttons.push({ label: 'Stop here', run: () => answer({ type: 'vote', go: false }) }, { label: 'Second Charleston', primary: true, run: () => answer({ type: 'vote', go: true }) });
  } else if (o.charleston) {
    const c = o.charleston, n = selected.length;
    const courtesy = c.step === 6;
    if (phone.on) setStatus(courtesy ? `Courtesy pass · offer up to 3 across · ${n} picked` : `${charlestonShort(c)} · ${n} picked`);
    else setStatus(courtesy ? 'Courtesy pass: offer up to three tiles to the player across. You trade as many as you both offer.'
      : c.blind ? `Choose up to three tiles to pass ${DIR_TEXT[c.dir]}. Blind pass: for any you leave out, tiles you are handed are passed on unseen.`
      : `Choose three tiles to pass ${DIR_TEXT[c.dir]}.`);
    const label = courtesy ? (n ? `Offer ${n}` : 'Offer none') : c.blind && n < 3 ? `Pass ${n} + ${3 - n} blind` : `Pass ${n} ${c.dir}`;
    buttons.push({ label, primary: true, id: 'passBtn', disabled: n < c.min || n > c.max, run: () => answer({ type: 'pass3', tiles: selected.slice() }) });
  } else if (o.discard) {
    if (!game.seats[HUMAN].discards.length) tableStage('my_first_turn');
    setStatus(o.win !== undefined ? 'You have Mahjong!' : phone.on ? (selected.length ? 'Your turn · tap Discard to throw it' : 'Your turn · pick 1 tile to discard') : matchMedia('(pointer: coarse)').matches ? 'Your turn: tap a tile to lift it, tap again to throw it.' : 'Your turn: click a tile to lift it, click again to throw it.');
    if (o.win !== undefined) buttons.push({ label: `Mahjong! (${o.win})`, primary: true, id: 'winBtn', run: () => answer({ type: 'win' }) });
    for (const s of o.swaps ?? []) {
      const t = game.seats[HUMAN].tiles.find(x => x[0] === s.tile);
      buttons.push({ label: `Trade ${amKindName(t[1])} for ${name(s.seat, true).toLowerCase()} joker`, run: () => answer({ type: 'swap', ...s }) });
    }
    buttons.push({ label: 'Discard', id: 'discardBtn', primary: o.win === undefined, disabled: !selected.length, run: () => answer({ type: 'discard', tile: selected[0] }) });
  } else {
    const t = game.claim?.tile;
    setStatus(`${name(game.claim?.from ?? 0)} threw ${t ? amKindName(t[1]) : 'a tile'}. Call it?`);
    if (o.win !== undefined) buttons.push({ label: `Mahjong! (${o.win})`, primary: true, id: 'winBtn', run: () => answer({ type: 'win' }) });
    for (const c of o.calls ?? []) {
      const uses = c.minJokers ? ` with ${c.minJokers} joker${c.minJokers > 1 ? 's' : ''}` : '';
      buttons.push({ label: `${SIZE_NAME[c.size]}${uses}`, primary: o.win === undefined, run: () => answer({ type: 'call', size: c.size, jokers: c.minJokers }) });
    }
    buttons.push({ label: 'Pass', id: 'passClaim', run: () => answer({ type: 'pass' }) });
  }
  setActions(buttons);
  render();
  if (!again) hintFor(o); else setHint($('hint').textContent, [...hintFaces]);
  if (AUTO) autoAnswer();
}
// ?auto=1: a Medium bot answers for the player, for tests and demos. It sees what the page sees.
function autoAnswer() {
  const o = pending?.options;
  if (!o) return;
  let a;
  if (o.vote) a = { type: 'vote', go: false };
  else if (o.charleston) a = { type: 'pass3', tiles: o.charleston.min ? o.charleston.tiles.slice(0, 3) : [] };
  else if (o.win !== undefined) a = { type: 'win' };
  else if (o.calls?.length) a = { type: 'call', size: o.calls[0].size, jokers: o.calls[0].minJokers };
  else if (o.pass) a = { type: 'pass' };
  else {
    // Keep jokers and pairs: throw the loneliest tile.
    const mine = game.seats[HUMAN].tiles, n = new Map();
    for (const t of mine) n.set(faceOf(t[1]), (n.get(faceOf(t[1])) || 0) + 1);
    const pick = mine.filter(t => t[1] !== JOKER_KIND).sort((x, y) => n.get(faceOf(x[1])) - n.get(faceOf(y[1])))[0] ?? mine[0];
    a = { type: 'discard', tile: pick[0] };
  }
  setTimeout(() => { if (pending?.options === o) answer(a); }, 0);
}
void amBotAction; void JOKER;

// ---- Playing back what the table sends ----
// Members among the real players at the table get a gold check beside their name (house seats never do).
const memberSeats = new Map();
function setSeats(list) {
  seats = list;
  if (game) render();
  for (const s of list) {
    if (s?.kind !== 'human' || !s.name || memberSeats.has(s.name)) continue;
    memberSeats.set(s.name, false);
    isMember(s.name).then(on => { memberSeats.set(s.name, on); if (on && game) render(); });
  }
}

async function play(ev) {
  switch (ev.e) {
    case 'start':
      tableStage('dealing');
      clearPrompt();
      if ($('result').open) $('result').close();
      game.apply(ev);
      order.clear(); thrown = 0;
      render();
      setStatus(`${name(ev.dealer)} ${ev.dealer === HUMAN ? 'are' : 'is'} East. Dealing…`);
      sound.play('wash');
      await pause(500);
      break;
    case 'deal':
      game.apply(ev);
      render();
      sound.play('deal', { seat: rel(ev.p), n: ev.n });
      await pause(70);
      break;
    case 'charleston':
      game.apply(ev);
      render();
      if (ev.step === 0) callout('The Charleston', 'Pass three tiles right, across, then left');
      else if (ev.step === 3) callout('Second Charleston', 'Left, across, then right');
      else if (ev.step === 6) callout('Courtesy pass', 'Trade up to three across');
      setStatus(charlestonTitle());
      await pause(ev.step % 3 === 0 ? 700 : 150);
      break;
    case 'waiting':
      game.apply(ev);
      render();
      break;
    case 'ask':
      game.apply(ev);
      render();
      break;
    case 'voted':
      game.apply(ev);
      if (!ev.go) setStatus('No second Charleston.');
      await pause(300);
      break;
    case 'passed': {
      game.apply(ev);
      const mine = ev.seats[HUMAN];
      render();
      sound.play('claim');
      if (mine?.got) setStatus(mine.got.length ? `You were passed ${mine.got.map(t => amKindName(t[1])).join(', ')}.` : 'You were passed nothing.');
      await pause(900);
      break;
    }
    case 'play':
      game.apply(ev);
      render();
      callout('Play', `${name(ev.p)} ${ev.p === HUMAN ? 'start' : 'starts'}`);
      setStatus(`${name(ev.p)} ${ev.p === HUMAN ? 'throw' : 'throws'} first.`);
      await pause(500);
      break;
    case 'draw':
      if (pending && !pending.options.discard) clearPrompt();
      game.apply(ev);
      render();
      sound.play('draw', { seat: rel(ev.p) });
      if (ev.p !== HUMAN) setStatus(`${name(ev.p)} picks a tile.`);
      await pause(ev.p === HUMAN ? 120 : 380);
      break;
    case 'discard':
      if (ev.p === HUMAN) clearPrompt();
      game.apply(ev);
      order.set(ev.tile[0], thrown++);
      render();
      sound.play('discard', { soft: ev.p !== HUMAN, seat: rel(ev.p) });
      setStatus(`${name(ev.p)} ${ev.p === HUMAN ? 'throw' : 'throws'} ${amKindName(ev.tile[1])}.`);
      await pause(520);
      break;
    case 'expose':
      clearPrompt();
      game.apply(ev);
      render();
      sound.play(ev.tiles.length >= 4 ? 'kong' : 'claim', { seat: rel(ev.p) });
      callout(SIZE_NAME[ev.tiles.length] || 'Call', `${name(ev.p)} ${ev.p === HUMAN ? 'call' : 'calls'} ${amKindName(ev.tiles[0][1])}`);
      setStatus(`${name(ev.p)} ${ev.p === HUMAN ? 'expose' : 'exposes'} a ${(SIZE_NAME[ev.tiles.length] || 'group').toLowerCase()} of ${amKindName(ev.tiles[0][1])}.`);
      await pause(800);
      break;
    case 'swap':
      game.apply(ev);
      render();
      sound.play('claim', { seat: rel(ev.p) });
      setStatus(`${name(ev.p)} ${ev.p === HUMAN ? 'trade' : 'trades'} ${amKindName(ev.tile[1])} for a joker.`);
      await pause(600);
      break;
    case 'end': {
      clearPrompt();
      game.apply(ev);
      render();
      const r = ev.result;
      audit.hands++;
      tableHand();
      audit.results.push({ type: r.type, winner: r.winner ?? null, hand: r.hand ?? null, deltas: r.deltas });
      if (r.type === 'win') { callout('Mahjong!', `${name(r.winner)} ${r.winner === HUMAN ? 'win' : 'wins'}`); sound.play('win', { seat: rel(r.winner) }); }
      else { callout('Wall game', 'Nobody wins this hand'); sound.play('reveal'); }
      coachHand = driver instanceof AmLocalDriver && !AUTO ? coachAfter(driver.table.game.handLog()) : null;
      await pause(1100);
      showResult();
      if (MAX_HANDS && audit.hands >= MAX_HANDS && !ROOM) audit.done = true;
      else if (AUTO) setTimeout(() => $('again').click(), 30 * SPEED);
      break;
    }
  }
}

async function handle(msg) {
  if (msg.t === 'event') { await play(msg.ev); return; }
  if (msg.t === 'prompt') { if (game) showPrompt(msg); return; }
  if (msg.t === 'seats') { setSeats(msg.seats); return; }
  if (msg.t === 'snapshot') {
    if (msg.view.variant !== 'american') { wrongGame(); return; }
    HUMAN = msg.view.seat;
    clearPrompt();
    game = AmClientTable.fromView(msg.view);
    window.__mj = { game, driver };
    noteDiscards();
    seats = msg.seats;
    render();
    if (msg.over) showOver(msg.over);
    else if (msg.prompt) showPrompt(msg.prompt);
    else if (game.phase === 'idle') setStatus('Waiting for the table to start…');
    else if (game.phase === 'over') showResult();
    return;
  }
  if (msg.t === 'over') { audit.done = true; tableStage('game_over'); showOver(msg.standings); afterRatedGame(); return; }
  if (msg.t === 'error') { setStatus(msg.message); driver.resync(); return; }
  if (msg.t === 'reload') { setStatus('This page is out of date. Reloading…'); setTimeout(() => location.reload(), 1200); }
}
function wrongGame() {
  driver?.close();
  setStatus('That table is playing Hong Kong mahjong.');
  const box = $('error');
  box.replaceChildren('That table is a Hong Kong table. ', Object.assign(document.createElement('a'), { href: `/play/?room=${ROOM}`, textContent: 'Open it on the Hong Kong page' }), '.');
  box.style.display = 'block';
}
function showOver(standings) {
  clearPrompt();
  setStatus('Session over: ' + standings.map(s => `${s.place}. ${s.seat === HUMAN ? 'You' : s.name} ${s.points > 0 ? '+' : ''}${s.points}`).join('   '));
}

let pumping = false;
async function pump() {
  if (pumping) return;
  pumping = true;
  const id = run;
  try {
    while (queue.length && id === run) await handle(queue.shift());
  } catch (e) {
    if (!(e instanceof Cancelled)) fail(e);
  } finally {
    if (id === run) pumping = false;
    else if (queue.length) { pumping = false; pump(); }
  }
}

// The coach grades each hand played against the house and offers its review in the result dialog.
// Its code (coach/after-hand.js, american/rules/review.js) is fetched when the first hand ends, not before.
let coachHand = null;
function coachAfter(log) {
  const hand = { log, seat: HUMAN, names: [0, 1, 2, 3].map(p => (p === HUMAN ? 'You' : name(p))), level: settings.skill };
  return import('/coach/after-hand.js')
    .then(async m => ({ m, hand: await m.reviewFinishedHand(hand) }))
    .catch(e => { console.warn('[coach]', e); return null; });
}

// ---- The result of a hand ----
function showResult() {
  const r = game.result;
  if (!r) return;
  const body = $('resultBody');
  body.replaceChildren();
  const add = (tag, text, parent = body) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; parent.append(n); return n; };
  if (r.type === 'win') {
    const h = CARD.find(x => x.id === r.hand);
    add('h2', `${name(r.winner)} ${r.winner === HUMAN ? 'win' : 'wins'} with Mahjong`);
    if (r.scoring === 'tournament') {
      const lost = -r.deltas[r.from ?? 0];
      add('p', r.selfDraw ? 'Self-picked: 10 extra points.' : `On ${name(r.from, true).toLowerCase()} tile: ${name(r.from) === 'You' ? 'you lose' : name(r.from) + ' loses'} ${lost} points.`);
      if (h) body.append(handEl(h, `${h.section}${r.jokerless ? ' · no jokers: 20 extra points' : ''}`));
    } else {
      add('p', r.selfDraw ? 'Self-picked: everyone pays double.' : `On ${name(r.from, true).toLowerCase()} tile: ${name(r.from) === 'You' ? 'you pay' : name(r.from) + ' pays'} double, the others single.`);
      if (h) body.append(handEl(h, `${h.section}${r.jokerless ? ' · no jokers: doubled' : ''}`));
    }
  } else {
    add('h2', 'Wall game');
    add('p', r.scoring === 'tournament' ? 'The wall ran out with no Mahjong. Everyone scores 10 points.' : 'The wall ran out with no Mahjong. Nobody pays.');
  }
  for (let p = 0; p < 4; p++) {
    const s = game.seats[p];
    add('h3', `${name(p)}${game.seatWind(p) === 0 ? ' (East)' : ''}`);
    const row = add('div');
    row.className = 'tilesrow';
    for (const m of s.melds) { for (const t of m.tiles) row.append(tileEl(t)); row.append(Object.assign(document.createElement('span'), { className: 'gap' })); }
    for (const t of s.tiles.slice().sort(byKind)) row.append(tileEl(t, { cls: r.tile && r.tile[0] === t[0] ? 'win' : '' }));
  }
  const table = add('table');
  for (let p = 0; p < 4; p++) {
    const tr = add('tr', undefined, table);
    add('td', name(p), tr);
    const d = r.deltas[p];
    const td = add('td', `${d > 0 ? '+' : ''}${d}  (${game.scores[p]})`, tr);
    td.className = d > 0 ? 'plus' : d < 0 ? 'minus' : '';
  }
  if (coachHand) {
    // "Would you like to learn more?": the coach's strip arrives once the hand is graded.
    const slot = add('div'), mine = coachHand;
    mine.then(c => { if (c?.hand && mine === coachHand) slot.replaceWith(c.m.coachTeaser(c.hand, () => c.m.openCoach(c.hand, { beforeLeave: saveSolo }))); });
  }
  if (game.seed != null) {
    const fair = add('details');
    fair.className = 'fair';
    add('summary', game.dealChecked ? 'Fair deal: checked' : 'About this deal', fair);
    add('p', game.commit ? 'The deal was fixed before the hand: the hash below was shown first, and the seed now revealed matches it.' : 'This practice hand was dealt in your browser from the seed below.', fair);
    if (game.commit) add('p', 'Hash: ' + game.commit, fair).className = 'mono';
    add('p', 'Seed: ' + game.seed, fair).className = 'mono';
  }
  $('again').textContent = ROOM ? 'Ready for the next hand' : 'Next hand';
  $('again').disabled = false;
  if (!$('result').open && !AUTO) $('result').showModal();
  setStatus(r.type === 'win' ? `${name(r.winner)} ${r.winner === HUMAN ? 'win' : 'wins'} ${r.scoring === 'tournament' ? r.deltas[r.winner] : `${r.value}${r.jokerless ? ' x2' : ''}`}.` : 'Wall game.');
}
$('again').onclick = () => {
  if ($('result').open) $('result').close();
  if (ROOM) { $('again').disabled = true; setStatus('Waiting for the others…'); }
  driver.next();
};

// ---- Who is playing: an account, a guest pass, or this browser's own key ----
const guest = { token: '', name: '' };
try { Object.assign(guest, JSON.parse(localStorage.getItem('mahjong-guest') || '{}')); } catch { /* storage may be unavailable */ }
const saveGuest = () => { try { localStorage.setItem('mahjong-guest', JSON.stringify({ token: guest.token, name: guest.name })); } catch { /* ignore */ } };
const givenToken = () => { try { return params.get('token') || localStorage.getItem('mahjong-token') || ''; } catch { return params.get('token') || ''; } };
function hasAccount() {
  try { for (let i = 0; i < localStorage.length; i++) if (/^sb-.+-auth-token$/.test(localStorage.key(i))) return true; } catch { /* no storage, no account */ }
  return false;
}
const needsAccount = () => /^EV[A-Z0-9]+$/.test(ROOM || '');
// Quick match and tournament tables are rated. After one, a rating that has just settled gets its
// one-time celebration (lib/rating-unlock.js); during a tournament, when the rating there loses its "?".
const ratedTable = () => (QUICK || needsAccount()) && hasAccount() && !params.get('token');
function afterRatedGame() {
  if (!ratedTable()) return;
  import('../../lib/rating-unlock.js').then(m => m.checkRatingUnlock(() => getAccount())).catch(e => console.warn('[rating]', e));
}
let tourRatingLabel = null;
function tourRating(tour) {
  const label = tour?.myRating?.label ?? null;
  if (label && label !== tourRatingLabel && !label.endsWith('?') && tourRatingLabel?.endsWith('?')) afterRatedGame();
  if (label) tourRatingLabel = label;
}
const guestMode = () => !window.mahjongToken && !givenToken() && !hasAccount() && !needsAccount();
let account = null;
const getAccount = () => (account ??= (async () => {
  const a = await (await import('/lib/account/index.js')).initAccount();
  await a.auth.ready();
  return a;
})());
async function sessionToken() {
  if (window.mahjongToken) return window.mahjongToken();
  const given = givenToken();
  if (given) return given;
  if (hasAccount() || needsAccount()) {
    try {
      const { data } = await (await getAccount()).supabase.auth.getSession();
      if (data?.session) return data.session.access_token;
    } catch (e) { account = null; if (needsAccount()) throw e; }
    if (needsAccount()) throw new Error('Not signed in');
  }
  return guest.token;
}
function roomLink(code, share = false) {
  const q = new URLSearchParams({ room: code });
  if (params.get('server')) q.set('server', params.get('server'));
  if (!share && params.get('token')) q.set('token', params.get('token'));
  if (params.has('relay')) q.set('relay', params.get('relay'));
  return `${location.origin}${location.pathname}?${q}`;
}
const roomRules = () => ({ variant: 'american', botLevel: settings.skill });

// ---- Rooms with no game server: this browser hosts, or joins a friend who does ----
const hostKey = code => `mjhost:${code}:owner`;
const isHost = code => { try { return !!localStorage.getItem(hostKey(code)); } catch { return false; } };
const holds = new Map();
function holdHost(code) {
  if (!holds.has(code)) {
    holds.set(code, !navigator.locks ? Promise.resolve(true) : new Promise(resolve => {
      navigator.locks.request(`mjhost:${code}`, { ifAvailable: true }, lock => { resolve(!!lock); return lock ? new Promise(() => {}) : undefined; }).catch(() => resolve(true));
    }));
  }
  return holds.get(code);
}
let peerHost = null;
let hosting = false;
async function peerSocket(code) {
  const relay = await import('/play/relay.js');
  const me = await relay.identity();
  let channel = { room: code, local: true };
  if (!RELAY_LOCAL) {
    const cfg = (await import('/lib/account/config.js')).resolveConfig();
    channel = { room: code, url: cfg.supabaseUrl, key: cfg.supabaseAnonKey };
  }
  hosting = isHost(code) && await holdHost(code);
  if (!hosting) return relay.guestSocket(channel, me);
  if (peerHost?.code !== code) {
    const { PeerServer, StorageStore } = await import('./host.js');
    const server = await PeerServer.open({ code, owner: me.id, store: new StorageStore(localStorage, `mjhost:${code}:`), rules: roomRules() });
    peerHost = { code, server, relay: relay.hostRelay(channel, me, sock => server.accept(sock)) };
  }
  return relay.loopbackSocket(sock => peerHost.server.accept(sock), me.id);
}
async function makePeerRoom() {
  const { newRoomCode } = await import('/play/relay.js');
  const code = newRoomCode();
  try { localStorage.setItem(hostKey(code), String(Date.now())); }
  catch { throw new Error('This browser is blocking storage, which the host of a table needs. Try a normal (not private) window.'); }
  return code;
}
let making = null;
function makeRoom() {
  return making ??= (async () => {
    if (PEER) return makePeerRoom();
    const { createRoom } = await import('./lobby.js');
    const rules = roomRules();
    const ask = async () => createRoom({ api: API_URL, token: await sessionToken(), name: guest.name, rules });
    let made;
    try { made = await ask(); } catch (e) {
      if (e.code !== 'bad_token' || !guest.token) throw e;
      guest.token = ''; saveGuest();
      made = await ask();
    }
    if (made.token) { guest.token = made.token; saveGuest(); }
    return made.code;
  })();
}
async function openRoom() {
  if (ROOM) return;
  const buttons = [$('friends'), $('friends2')];
  for (const b of buttons) b.disabled = true;
  setStatus('Making your table…');
  try {
    const code = await makeRoom().finally(() => { making = null; });
    if (ROOM) return;
    ROOM = code;
    freshRoom = true;
    history.replaceState(null, '', roomLink(code));
    if ($('start').open) $('start').close();
    $('newgame').hidden = $('friends').hidden = $('friends2').hidden = true;
    session();
  } catch (e) {
    setStatus(e.message || 'The room could not be made.');
    const box = $('error');
    box.textContent = e.message || 'The room could not be made. Try again in a moment.';
    box.style.display = 'block';
    setTimeout(() => { box.style.display = 'none'; }, 6000);
  } finally { for (const b of buttons) b.disabled = false; }
}

// ---- Practice games survive a reload ----
const SOLO = 'mahjong-am-solo';
let soloTimer = 0;
function saveSolo() {
  clearTimeout(soloTimer); soloTimer = 0;
  if (!(driver instanceof AmLocalDriver) || AUTO || params.has('seed')) return;
  try {
    const state = driver.save();
    if (state.over) localStorage.removeItem(SOLO); else localStorage.setItem(SOLO, JSON.stringify(state));
  } catch { /* storage may be unavailable or full */ }
}
const saveSoloSoon = () => { soloTimer ||= setTimeout(saveSolo, 1000); };
function loadSolo() {
  try { const s = JSON.parse(localStorage.getItem(SOLO) || 'null'); return s && !s.over && s.game && s.config?.variant === 'american' ? s : null; } catch { return null; }
}
addEventListener('pagehide', saveSolo);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveSolo(); });

function session(resume) {
  ++run;
  pumping = false;
  queue = [];
  clearPrompt();
  if (driver) driver.close();
  if ($('result').open) $('result').close();
  game = null;
  if (ROOM) {
    const id = run;
    const peer = PEER && !needsAccount();
    setStatus('Joining the table…');
    Promise.all([import('./lobby.js'), peer ? peerSocket(ROOM) : null, import('/play/chat.js')]).then(([m, Socket, chatModule]) => {
      if (id !== run) return;
      const net = driver = new NetDriver({ url: peer ? 'peer:' : WS_URL, room: ROOM, token: peer ? () => '' : sessionToken, name: () => guest.name, ...(Socket ? { WebSocket: Socket } : {}) });
      driver.onStatus = s => {
        if (s === 'connecting') setStatus('Joining the table…');
        else if (s === 'open') { if (/^(Joining the table|Waiting for the host|Connection lost)/.test($('status').textContent)) setStatus('Connected.'); }
        else if (s === 'reconnecting') setStatus(peer && !hosting ? 'Waiting for the host. The table runs in the host\'s browser, so they need to have it open.' : 'Connection lost. Reconnecting…');
        else if (s === 'closed' && !game && !lobbyShown) setStatus(needsAccount() && !hasAccount() ? 'Sign in on the main site to play in a tournament, then come back to this page.' : 'This table is not open.');
      };
      let lobbyShown = false;
      driver.onMessage = msg => {
        const chatMode = mode => { (chat ??= chatModule.createChat({ send: body => net.chat(body) })).setMode(mode); };
        if (msg.t === 'chat') { chat?.receive(msg); return; }
        if (msg.t === 'error' && msg.code === 'chat') { chat?.error(msg.message); return; }
        if (msg.t === 'lobby') {
          if (msg.room.rules.variant !== 'american') { wrongGame(); return; }
          lobbyShown = true;
          chatMode({ free: true, on: msg.room.chat !== false }); lobby?.update(msg.room); return;
        }
        if (msg.t === 'guest') { guest.token = msg.token; saveGuest(); return; }
        if (msg.t === 'quick') {
          if (!msg.room) { quickWait.show(msg); return; }
          // Seated: from now on this is an ordinary table, and a reconnect goes straight back to it.
          ROOM = msg.room;
          net.moveTo(msg.room);
          history.replaceState(null, '', roomLink(msg.room));
          quickWait.show({ count: 4 });
          setTimeout(() => quickWait.hide(), 700);
          lobbyShown = true;
          chatMode({ free: false, on: true });
          globalThis.cmTrack?.('quick_seated', { game: 'american', waited: Math.round((Date.now() - quickWait.since) / 1000) });
          return;
        }
        // Play online needs an account: back to the Play page, which opens Sign up.
        if (msg.t === 'error' && msg.code === 'account_needed') { setStatus(msg.message); location.replace(QUICK ? '/lobby/?game=american&signup=play' : '/lobby/?game=american'); return; }
        if (msg.t === 'error' && msg.code === 'bad_token' && guest.token && guestMode()) { guest.token = ''; saveGuest(); return; }
        if (msg.t === 'tournament') { lobbyShown = true; chatMode({ free: false, on: true }); (tournament ??= lobbyModule.createTournamentUI()).update(msg.tour); tourRating(msg.tour); return; }
        if (msg.t === 'error' && msg.code === 'lobby') { lobby?.error(msg.message); return; }
        queue.push(msg); pump();
      };
      lobbyModule = m;
      lobby = m.createLobbyUI({
        send: op => net.lobby(op),
        link: roomLink(ROOM, true),
        fresh: freshRoom,
        canRename: peer || guestMode(),
        keepOpen: peer && hosting,
        onName: n => { guest.name = n; saveGuest(); },
        onPlaying: () => { if ($('result').open) $('result').close(); },
      });
      driver.start();
    }, fail);
    return;
  }
  HUMAN = 0;
  const seed = params.has('seed') ? Number(params.get('seed')) : (Date.now() ^ (Math.random() * 2 ** 31)) >>> 0;
  const opts = { seat: HUMAN, skill: settings.skill, charleston: settings.charleston, auto: false, speed: SPEED, seed, maxHands: MAX_HANDS };
  try { driver = new AmLocalDriver({ ...opts, state: resume || undefined }); }
  catch (e) { console.warn('saved game could not be restored', e); driver = new AmLocalDriver(opts); }
  driver.onMessage = msg => { queue.push(msg); pump(); saveSoloSoon(); };
  driver.start();
}

// ---- Top bar and dialogs ----
$('cardBtn').onclick = () => toggleCard();
$('cardClose').onclick = () => toggleCard(false);
for (const b of document.querySelectorAll('#cardView button')) b.onclick = () => setCardView(b.dataset.view);
$('sortBtn').onclick = () => { sortDiscards = !sortDiscards; $('sortBtn').setAttribute('aria-pressed', String(sortDiscards)); render(); };
// How to play: tabs with real tile pictures, drawn when the sheet opens. The Learn page ticks the
// parts this device has read (cm:am-guide-done).
const TABS = ['basics', 'card', 'charleston', 'jokers', 'paying', 'words'];
const GUIDE_KIND = { F: 34, J: JOKER_KIND };
function paintGuide() {
  for (const box of $('guide').querySelectorAll('[data-tiles]')) {
    if (box.childElementCount) continue;
    const lift = box.dataset.lift === undefined ? -1 : Number(box.dataset.lift);
    let i = 0;
    box.append(...box.dataset.tiles.split('|').map(g => {
      const grp = document.createElement('span');
      grp.className = 'grp';
      for (const k of g.split(',')) grp.append(tileEl([-1, GUIDE_KIND[k] ?? Number(k)], { cls: i++ === lift ? 'sel' : '' }));
      return grp;
    }));
  }
}
function showTab(name, focus) {
  if (!TABS.includes(name)) name = 'basics';
  for (const k of TABS) {
    const on = k === name;
    const t = $(`tab-${k}`);
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(`panel-${k}`).hidden = !on;
  }
  if (focus) $(`tab-${name}`).focus();
  $('guide').scrollTop = 0;
  try {
    localStorage.setItem('cm:am-help-tab', name);
    const done = new Set(JSON.parse(localStorage.getItem('cm:am-guide-done') ?? '[]'));
    if (!done.has(name)) { done.add(name); localStorage.setItem('cm:am-guide-done', JSON.stringify([...done])); }
  } catch { /* storage blocked */ }
}
for (const t of $('guide').querySelectorAll('[role=tab]')) {
  t.onclick = () => showTab(t.dataset.tab);
  t.onkeydown = e => {
    const i = TABS.indexOf(t.dataset.tab);
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (step) { showTab(TABS[(i + step + TABS.length) % TABS.length], true); e.preventDefault(); }
  };
}
for (const b of $('guide').querySelectorAll('[data-goto]')) b.onclick = () => showTab(b.dataset.goto, true);
$('guideCard').onclick = () => { $('guide').close(); toggleCard(true); };
function openGuide(tab) {
  paintGuide();
  let last = null;
  try { last = localStorage.getItem('cm:am-help-tab'); } catch { /* storage blocked */ }
  showTab(typeof tab === 'string' && tab ? tab : last || 'basics');
  if (!$('guide').open) $('guide').showModal();
  try { localStorage.setItem('cm:am-guide-seen', '1'); } catch { /* storage blocked */ }
}
$('help').onclick = () => openGuide();
// The first game against bots opens How to play by itself.
const firstGame = () => { try { return !localStorage.getItem('cm:am-guide-seen'); } catch { return false; } };
function paintHints() {
  const on = settings.hints !== false;
  $('hintsBtn').setAttribute('aria-checked', String(on));
  $('hintsBtn').textContent = on ? 'Hints on' : 'Hints off';
  $('hintsBtn').hidden = !!ROOM;
}
$('hintsBtn').onclick = () => { settings.hints = settings.hints === false; save(); paintHints(); if (pending) hintFor(pending.options); else setHint(''); };
paintHints();
$('friends').onclick = $('friends2').onclick = openRoom;
function openStart() {
  const d = $('start');
  d.querySelector(`input[name=skill][value="${settings.skill}"]`).checked = true;
  d.querySelector(`input[name=charleston][value="${settings.charleston ? 1 : 0}"]`).checked = true;
  d.returnValue = '';
  d.showModal();
}
$('newgame').onclick = openStart;
$('start').addEventListener('close', () => {
  const d = $('start');
  if (d.returnValue !== 'go') { if (!game && !ROOM) session(loadSolo()); return; }
  settings.skill = Number(d.querySelector('input[name=skill]:checked').value);
  settings.charleston = d.querySelector('input[name=charleston]:checked').value === '1';
  save();
  try { localStorage.removeItem(SOLO); } catch { /* ignore */ }
  session();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('card').hidden) toggleCard(false);
  if (e.key === 'Enter' && pending && !document.querySelector('dialog[open]')) { const b = $('actions').querySelector('button.primary:not(:disabled)'); if (b && document.activeElement?.tagName !== 'BUTTON') b.click(); }
});

// ---- Start ----
if (!ROOM) $('friends').hidden = $('friends2').hidden = false;
if (ROOM) { $('newgame').hidden = true; session(); if (QUICK) quickWait.show({}); }
else if (params.has('new') || params.has('quick')) openRoom();
else if (AUTO || params.has('seed')) session();
else { const saved = loadSolo(); if (saved) session(saved); else openStart(); }
// /american/play/?guide (Learn to play) opens How to play over the table; so does a first visit.
if (!ROOM && !AUTO && (params.has('guide') || (firstGame() && !params.has('new') && !params.has('seed')))) openGuide(params.get('guide') || 'basics');
