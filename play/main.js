// Controller for the table page. The 2.5D table is the default view; the 3D
// "Enhanced table" loads only when chosen, and the two swap in place mid-game: both draw
// the same ClientTable, so switching never touches the hand being played. It never touches the rules engine: a driver
// (LocalDriver for offline practice, NetDriver for a room on the game server)
// sends it the same messages either way, and it keeps a ClientTable, tells the
// view what changed, and sends back what the player chose.
// Test switches: ?auto=1 (a bot plays your seat) ?speed=0 (no pauses) ?seed=7 ?hands=5
// Online: ?room=CODE (&server=wss://host/ws), ?new makes a room at once   View: ?view=3d or ?view=2d
import { ClientTable, LocalDriver, NetDriver, kindName, WINDS, WIND_CHARS, PAY } from '../rules/engine.js';
import { FlatView, TILE_SETS, faceStyle } from './view2d.js';
import { adviseDiscard, adviseClaim } from './hints.js';
import { quickWait } from './quick-wait.js';
import { phone, phoneSized, onPhoneChange, onPanelChange, haptic, setTools, setTray, rackCols, myTurn, clock, clockStop, setFloorHead, setDiscardsFull, playersTool, tipsTool, tableVisit, tableStage, tableTurn, tableHand } from './phone.js';
import { LAYOUTS } from '../table3d/layout.js';
import { isMember, memberBadge } from '../lib/member-badge.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const AUTO = params.has('auto');
const SPEED = params.has('speed') ? Number(params.get('speed')) : 1;
const MAX_HANDS = Number(params.get('hands') || 0);
const STOP_AT = Number(params.get('stopAt') || 0);   // freeze after this many discards (for screenshots)
let ROOM = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '') || null;
// Where the game server lives: ?server=wss://host/ws, or <meta name="mahjong8:game-server">, or MAHJONG8_CONFIG.gameServer.
const SERVER = params.get('server') || window.MAHJONG8_CONFIG?.gameServer || document.querySelector('meta[name="mahjong8:game-server"]')?.content || '';
// With no game server, a room with friends runs in its host's browser and the others reach it through a relay
// (see relay.js and host.js). ?relay=local keeps the relay inside this browser, for development and tests.
const PEER = !SERVER;
// /play/?quick: Play online. The game server seats this player with others near their rating (see quick.ts);
// the page says hello to the queue, then to the table it is given. With no game server it makes a room instead.
const QUICK = params.has('quick') && !PEER && !ROOM;
if (QUICK) ROOM = 'QUICK';
const RELAY_LOCAL = params.get('relay') === 'local';
const WS_URL = SERVER || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
const API_URL = WS_URL.replace(/^ws/, 'http').replace(/\/ws\/?$/, '');
let HUMAN = 1;
let NAMES = ['Jo', 'You', 'Leon', 'May'];
// Table sounds live in ./sound.js. A long catch-up backlog plays silently.
const sound = { play: (...a) => { try { if (typeof tableSound !== 'undefined' && (queue.length <= 14 || dealing)) tableSound.play(...a); } catch { /* sound is optional */ } } };
// Where a seat sits from this player's chair (0 you, 1 right, 2 across, 3 left), and how long until a tile lands on screen,
// so each knock is heard where and when the tile arrives.
const rel = p => (p - HUMAN + 4) % 4;
const landsIn = uid => { try { return uid == null ? 0 : view.landsIn?.(uid) || 0; } catch { return 0; } };
const uidOf = tile => (tile && game ? game.idOf(tile[0]) : null);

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

const settings = { tiles: 'neon', layout: 'render', faan: 3, skill: 1, view: '2d', large: false };
let hadSettings = false;
try { const saved = localStorage.getItem('mahjong3d'); hadSettings = !!saved; Object.assign(settings, JSON.parse(saved || '{}')); } catch { /* storage may be unavailable */ }
delete settings.look;            // the old classic/premium 3D choice; there is one 3D look now
for (const k of ['tiles', 'layout', 'faan', 'skill']) if (params.has(k)) settings[k] = k === 'tiles' || k === 'layout' ? params.get(k) : Number(params.get(k));
if (!TILE_SETS[settings.tiles]) settings.tiles = 'neon';
if (!LAYOUTS[settings.layout]) settings.layout = 'render';
let settingsSync = null;         // set further down, once we know whether this browser holds an account
const save = () => { try { localStorage.setItem('mahjong3d', JSON.stringify(settings)); } catch { /* ignore */ } settingsSync?.changed(); };

class Cancelled extends Error {}
let run = 0;
let ticks = 0;
let queue = [];                // messages from the driver, played back one at a time
const pause = ms => new Promise((resolve, reject) => {
  const id = run;
  // With ?speed=0 most pauses resolve at once; every 40th yields so the page can still paint.
  // A long backlog (after a reconnect, or a slow tab) is played back without pauses to catch up.
  // Solo play sends a whole deal at once; that is not a backlog, so the shuffle and dice keep their pace there.
  const quick = SPEED === 0 || (queue.length > 14 && !(dealing && !ROOM));
  if (quick && ++ticks % 40) { resolve(); return; }
  setTimeout(() => (id === run ? resolve() : reject(new Cancelled())), quick ? 0 : ms * SPEED);
});

// The 3D table is offered only where the browser has real graphics hardware, and its code is fetched only when chosen.
function hardwareGraphics() {
  try { return !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }); } catch { return false; }
}
const forced = params.get('view');
// Phones and tablets (touch only, no mouse or trackpad) always get the flat 2D table: no 3D button,
// and ?view=3d or a 3D choice remembered from before is ignored there. A phone-sized touch screen
// never gets 3D either, even one that also reports a mouse.
const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
const canEnhance = !touchOnly && !phoneSized() && (forced === '3d' || hardwareGraphics());

// ---- Loading screen ----
// Shows real progress while the chosen table's art is fetched, then fades out. Nothing waits on purpose.
const loader = { steps: 0, done: 0 };
function step(promise) {
  loader.steps++;
  const bar = $('loadbar');
  return Promise.resolve(promise).finally(() => { loader.done++; if (bar) bar.style.transform = `scaleX(${loader.done / loader.steps})`; });
}
function loaded() {
  const el = $('loading');
  if (!el) return;
  el.classList.add('done');
  setTimeout(() => el.remove(), 260);
}

// ---- The two views ----
// The 2.5D table always exists. The 3D table is built the first time it is wanted (its code and
// art are prefetched while the player is idle) and then kept: switching back and forth only
// shows one and stops the other's drawing.
const flat = new FlatView($('stage2d'), { instant: SPEED === 0 });
flat.setLarge(settings.large);
flat.zoomNames = kindName;
let view = flat;
let is3d = false;
let table3d = null;
function load3d() {
  table3d ??= (async () => {
    const { TableView } = await import('../table3d/scene.js');
    const v = new TableView($('stage'), { instant: SPEED === 0 });
    v.setRunning(false);
    await v.setTileSet(settings.tiles);
    return v;
  })();
  table3d.catch(() => { table3d = null; });
  return table3d;
}
// Warm the 3D code and art in the browser's cache without building anything.
// Skipped on phones and tablets (3D is a desktop extra) and on slow or data-saving connections.
function prefetch3d() {
  if (!canEnhance || table3d) return;
  const net = navigator.connection;
  if (net && (net.saveData || /(^|-)2g|3g/.test(net.effectiveType || ''))) return;
  if (matchMedia('(pointer: coarse)').matches) return;
  const idle = window.requestIdleCallback || (f => setTimeout(f, 1500));
  idle(() => {
    import('../table3d/scene.js').then(m => fetch(m.TILE_SETS[settings.tiles].faces3d)).catch(() => {});
  }, { timeout: 4000 });
}

// Show the same moment of the same game in the other view, without animating anything there.
async function useView(name) {
  const want3d = name === '3d';
  let next = flat;
  if (want3d) {
    try { next = await load3d(); } catch (e) { console.warn('3D table unavailable, using the standard table', e); next = flat; }
  }
  if (next.setName !== settings.tiles) await next.setTileSet(settings.tiles);
  next.setLayout(settings.layout);
  next.setSeat(HUMAN);
  next.onTileClick = tileClicked;
  next.onHover = hovered;
  next.onLongPress = uid => showTag(uid, null, true);
  const prev = view;
  view = next;
  is3d = next !== flat;
  document.documentElement.dataset.view = is3d ? '3d' : '2d';
  if (prev !== next) prev.setRunning?.(false);
  next.setRunning?.(true);
  next.resize();
  if (window.__mj) window.__mj.view = view;
  next.setInstant(true);
  for (const d of next.dice) d.mesh.visible = false;
  if (game && game.dice.length && game.phase !== 'deal' && game.phase !== 'idle') next.rollDice(game.dice, game.dealer);
  if (game && game.wall) refresh();
  // Let one frame show the new positions before tiles animate again.
  requestAnimationFrame(() => requestAnimationFrame(() => next.setInstant(SPEED === 0)));
  viewButtons();
  return is3d;
}

const DENSE = (window.devicePixelRatio || 1) > 1.3;       // sharper face art on high-density screens only
function faceEl(kind, cls) {
  const el = document.createElement('span');
  el.className = cls ? `face ${cls}` : 'face';
  Object.assign(el.style, faceStyle(settings.tiles, kind, DENSE));
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', kindName(kind));
  return el;
}
let game = null;               // the ClientTable: this seat's picture of the table
let driver = null;
let chat = null;              // table chat (play/chat.js), once a room or tournament table is joined
const ui = { selected: null, hover: null, reveal: false };
let pending = null;            // the decision the table is waiting on from the player
let echo = null;               // public id of a discard already shown, awaiting the table's confirmation
let timerId = 0;

function name(p, possessive) {
  if (p === HUMAN) return possessive ? 'your' : 'You';
  return NAMES[p] + (possessive ? '’s' : '');
}
const setStatus = text => { $('status').textContent = text; };
// Hints: games against bots only, on unless switched off in Settings.
const hintsOn = () => !ROOM && !AUTO && settings.hints !== false;
// The tip is a button: tapping it makes the tiles it names glow in the hand (and lifts a tile to throw;
// a second tap throws it). It shows a small picture of the tile it is about.
let tip = null;   // { kinds, discard, button } for the tip on show
function setHint(text, about = {}) {
  const el = $('hint');
  el.hidden = !text;
  el.replaceChildren();
  tip = text ? { kinds: about.kinds || [], discard: about.discard ?? null, button: about.button || null } : null;
  if (!text) return;
  if (tip.kinds.length) el.append(faceEl(tip.kinds[0], 'mini'));
  el.append(document.createTextNode(text));
  el.classList.toggle('can', tip.kinds.length > 0 || !!tip.button);
}
function handUidsOf(kinds) {
  const { hand, drawn } = sortedHand();
  const pool = [drawn, ...hand].filter(u => u !== null), out = [];
  for (const k of kinds) { const i = pool.findIndex(u => game.kindOf(u) === k && !out.includes(u)); if (i >= 0) out.push(pool[i]); }
  return out;
}
function useTip() {
  if (!tip || !pending) return;
  if (tip.discard !== null && pending.kind === 'turn') {
    const [uid] = handUidsOf([tip.discard]);
    if (uid === undefined) return;
    ui.glow = [uid];
    if (ui.selected === uid) { answer({ type: 'discard', tile: game.pidOf(uid) }); return; }
    tileClicked(uid);
    return;
  }
  ui.glow = handUidsOf(tip.kinds);
  for (const b of $('actions').children) b.classList.toggle('pulse', !!tip.button && (b.dataset.act || '').startsWith(tip.button));
  refresh();
}
$('hint').onclick = useTip;

// Your own hand: pointing at a tile (or a long press, or moving with the keys) shows a small name tag
// over it. The big preview stays for tiles on the table.
const tag = Object.assign(document.createElement('div'), { id: 'handTag' });
tag.setAttribute('aria-hidden', 'true');
document.body.append(tag);
let tagTimer = 0;
function showTag(uid, at, linger) {
  clearTimeout(tagTimer);
  if (uid === null || uid === undefined || !game || game.kindOf(uid) < 0) { tag.classList.remove('on'); return; }
  tag.textContent = kindName(game.kindOf(uid));
  let x = at?.x, y = at?.y;
  const el = document.querySelector(`#stage2d .t[data-uid="${uid}"] b`);
  if (el) { const r = el.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top; }
  tag.style.left = `${Math.round(x ?? innerWidth / 2)}px`;
  tag.style.top = `${Math.round((y ?? innerHeight * 0.7) - 8)}px`;
  tag.classList.add('on');
  if (linger) tagTimer = setTimeout(() => tag.classList.remove('on'), 1600);
}
let pointerAt = null;
addEventListener('pointermove', e => { pointerAt = { x: e.clientX, y: e.clientY - 40 }; }, { passive: true });
function tableSeen() {
  const seen = new Array(34).fill(0);
  const add = id => { const k = game.kindOf(id); if (k >= 0 && k < 34) seen[k]++; };
  for (let p = 0; p < 4; p++) {
    for (const id of game.discards[p]) add(id);
    for (const m of game.melds[p]) for (const id of m.tiles) add(id);
  }
  return seen;
}
const myKinds = () => game.hands[HUMAN].map(id => game.kindOf(id));

function callout(text, sub) {
  const el = $('callout');
  el.innerHTML = '';
  el.append(text);
  if (sub) { const s = document.createElement('small'); s.textContent = sub; el.append(s); }
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
}

// ---- Keyboard controls (changeable in Settings > Controls) ----
const KEY_ACTIONS = [
  ['discard', 'Discard the lifted tile', 'j'], ['left', 'Move left along your hand', 'a'], ['right', 'Move right along your hand', 'd'],
  ['tip', 'Use the tip', 'h'], ['win', 'Win', 'w'], ['pung', 'Pung', 'p'], ['chow', 'Chow', 'c'], ['kong', 'Kong', 'k'],
  ['pass', 'Pass', ' '], ['help', 'How to play', '?'], ['settings', 'Settings', 's'],
];
const DEFAULT_KEYS = Object.fromEntries(KEY_ACTIONS.map(([a, , k]) => [a, k]));
const keyMap = () => ({ ...DEFAULT_KEYS, ...(settings.keys || {}) });
const keyName = k => k === ' ' ? 'Space' : k.length === 1 ? k.toUpperCase() : k.replace(/^Arrow/, '');
const hasKeyboard = () => matchMedia('(hover: hover) and (pointer: fine)').matches;
// Which key belongs to a table button, by its English label ("Discard 9 of dots", "Win · 4 faan", "Chow 3-4-5").
function keyFor(label) {
  const act = { Discard: 'discard', Win: 'win', Pung: 'pung', Chow: 'chow', Kong: 'kong', Pass: 'pass' }[String(label).split(/[ ·]/)[0]];
  return act ? keyMap()[act] : null;
}

function setActions(buttons) {
  $('actions').replaceChildren(...buttons.map(b => {
    const el = document.createElement('button');
    el.type = 'button'; el.dataset.act = b.label; el.disabled = !!b.disabled;
    el.append(Object.assign(document.createElement('span'), { textContent: b.label }));
    const key = keyFor(b.label);
    if (key && hasKeyboard()) el.append(Object.assign(document.createElement('kbd'), { textContent: keyName(key) }));
    if (b.primary) el.className = 'primary';
    if (b.id) el.id = b.id;
    el.onclick = b.onClick;
    return el;
  }));
}

let timerEnd = 0, timerDone = null, timerLeft = 0, timerTotal = 0;
function stopTimer() { clearTimeout(timerId); timerDone = null; timerLeft = 0; $('timer').style.visibility = 'hidden'; clockStop(); }
function startTimer(ms, onDone) {
  stopTimer();
  const bar = $('timer').firstElementChild;
  $('timer').style.visibility = 'visible';
  bar.style.transition = 'none'; bar.style.transform = 'scaleX(1)'; void bar.offsetWidth;
  runTimer(ms, ms, onDone);
}
function runTimer(left, total, onDone) {
  const bar = $('timer').firstElementChild;
  bar.style.transition = `transform ${left}ms linear`; bar.style.transform = 'scaleX(0)';
  timerEnd = Date.now() + left; timerDone = onDone; timerTotal = total;
  clock(left);
  timerId = setTimeout(() => { timerDone = null; onDone(); }, left);
}
// A paused game against bots also stops the claim countdown, and gives the rest back on resume.
function holdTimer() {
  if (!timerDone) return;
  clearTimeout(timerId);
  clockStop();
  timerLeft = Math.max(0, timerEnd - Date.now());
  const bar = $('timer').firstElementChild;
  bar.style.transition = 'none'; bar.style.transform = `scaleX(${timerTotal ? timerLeft / timerTotal : 0})`;
}
function resumeTimer() {
  if (!timerDone || !timerLeft) return;
  const done = timerDone, left = Math.max(timerLeft, 1500);
  timerLeft = 0;
  void $('timer').offsetWidth;
  runTimer(left, timerTotal, done);
}

const byKind = (a, b) => game.kindOf(a) - game.kindOf(b) || a - b;
function sortedHand() {
  const jd = game.justDrew && game.justDrew.p === HUMAN ? game.justDrew.uid : null;
  const hand = game.hands[HUMAN].filter(u => u !== jd).sort(byKind);
  return { hand, drawn: jd };
}

function hud() {
  if (!game || !game.wall) return;
  const streak = game.streak ? ` · dealer streak ${game.streak}` : '';
  $('round').textContent = `${WINDS[game.roundWind]} round · Hand ${game.handInRound}${streak}`;
  $('wall').textContent = `Wall ${game.wall.length}`;
  for (const el of document.querySelectorAll('.seat')) {
    // The page lays its four seat plates out for seat 1 at the bottom; turn them to this player's seat.
    const p = (Number(el.dataset.seat) - 1 + HUMAN + 4) % 4, w = game.seatWind(p);
    const score = game.scores[p];
    el.replaceChildren();
    const b = document.createElement('b'); b.textContent = WIND_CHARS[w];
    const small = document.createElement('small'); small.textContent = WINDS[w];
    el.append(b, ` ${NAMES[p]}`);
    if (seatMember[p]) el.append(memberBadge());
    el.append(' ');
    if (seatRating[p]) { const r = document.createElement('span'); r.className = 'rating'; r.textContent = `(${seatRating[p]})`; r.title = 'Rating'; el.append(r, ' '); }
    el.append(small);
    if (p === game.dealer) { const em = document.createElement('em'); em.textContent = 'Dealer'; el.append(' ', em); }
    if (seatNote[p]) { const em = document.createElement('em'); em.textContent = seatNote[p]; el.append(' ', em); }
    const s = document.createElement('span'); s.className = 'score'; s.textContent = `${score > 0 ? '+' : ''}${score}`;
    el.append(' ', s);
    el.classList.toggle('active', game.phase !== 'over' && game.phase !== 'deal' && game.phase !== 'flowers' && game.turn === p);
  }
  // The flat rack shown on narrow screens mirrors the standing hand.
  const rack = $('rack');
  const { hand, drawn } = sortedHand();
  const canPick = pending && pending.kind === 'turn';
  rack.replaceChildren(...[...hand, ...(drawn !== null ? [drawn] : [])].map(uid => {
    const b = document.createElement('button');
    b.type = 'button'; b.disabled = !canPick;
    b.setAttribute('aria-pressed', String(uid === ui.selected));
    b.setAttribute('aria-label', kindName(game.kindOf(uid)));
    if (uid === drawn) b.className = 'drawn';
    const face = faceEl(game.kindOf(uid)); face.removeAttribute('role'); face.removeAttribute('aria-label');
    b.append(face);
    b.onclick = () => tileClicked(uid);
    return b;
  }));
  renderPhone();
}

function refresh(extra) {
  view.sync(game, extra ? { ...ui, ...extra } : ui);
  hud();
}

// ---- The phone table (upright phones, see phone.js and phone.css) ----
// The same table as one column: the other players as three plates, every discard in one pool,
// your sets, and the tray beside the action button. It is drawn from the same ClientTable.
const thrownAt = new Map();    // tile -> when it was thrown, so the pool keeps the order of play
let thrownN = 0;
const DISCARD_VIEWS = [['order', 'In order'], ['tile', 'By tile'], ['player', 'By player']];
let discardView = 0;
function ptile(uid, cls) {
  const k = game.kindOf(uid);
  if (k < 0) return Object.assign(document.createElement('span'), { className: 'face back' });
  return faceEl(k, cls);
}
function pplate(el, p) {
  const w = game.seatWind(p), score = game.scores[p];
  const playing = game.phase !== 'over' && game.phase !== 'deal' && game.phase !== 'flowers';
  el.className = 'plate' + (playing && game.turn === p ? ' active' : '');
  const add = (tag, text, cls) => { const n = document.createElement(tag); n.textContent = text; if (cls) n.className = cls; return n; };
  const wind = add('b', WIND_CHARS[w]); wind.title = WINDS[w];
  const out = [wind, add('span', NAMES[p], 'name')];
  if (seatMember[p]) out[1].append(memberBadge());
  if (seatRating[p]) out.push(add('span', `(${seatRating[p]})`, 'rating'));
  if (p === HUMAN && p === game.dealer) out.push(add('em', 'Dealer'));
  if (seatNote[p]) out.push(add('span', 'away', 'tag'));
  out.push(add('span', `${score > 0 ? '+' : ''}${score}`, 'score'));
  if (p !== HUMAN && game.phase !== 'over') { const c = add('span', String(game.hands[p].length), 'count'); c.title = 'Tiles in hand'; out.push(c); }
  el.replaceChildren(...out);
}
function pmelds(box, p) {
  const groups = game.melds[p].map(m => m.tiles);
  if (game.flowers[p].length) groups.push(game.flowers[p]);
  box.replaceChildren(...groups.map(tiles => {
    const g = document.createElement('div'); g.className = 'meld';
    g.append(...tiles.map(u => ptile(u)));
    return g;
  }));
}
function renderPhone() {
  let total = 0;
  for (let p = 0; p < 4; p++) total += game.discards[p].length;
  if (!total) { thrownAt.clear(); thrownN = 0; }
  for (let p = 0; p < 4; p++) for (const u of game.discards[p]) if (!thrownAt.has(u)) thrownAt.set(u, thrownN++);
  if (!phone.on) return;
  for (const sec of document.querySelectorAll('#ptable .opp')) {
    const p = (HUMAN + Number(sec.dataset.rel)) % 4;
    if (!sec.firstChild) sec.append(document.createElement('div'), Object.assign(document.createElement('div'), { className: 'melds' }));
    pplate(sec.firstChild, p);
    pmelds(sec.lastChild, p);
  }
  pplate($('myplate'), HUMAN);
  pmelds($('mymelds'), HUMAN);
  // The discards: in the order thrown, grouped by tile to count what is gone, or by who threw them.
  const box = $('discards'), mode = DISCARD_VIEWS[discardView][0];
  const last = game.lastDiscard && game.discards[game.lastDiscard.p].includes(game.lastDiscard.uid) ? game.lastDiscard.uid : null;
  const all = game.discards.flat().sort((a, b) => thrownAt.get(a) - thrownAt.get(b));
  const face = u => ptile(u, u === last ? 'new' : '');
  if (mode === 'order') box.replaceChildren(...all.map(face));
  else if (mode === 'tile') {
    const by = new Map();
    for (const u of all) { const k = game.kindOf(u); if (!by.has(k)) by.set(k, []); by.get(k).push(u); }
    box.replaceChildren(...[...by.keys()].sort((a, b) => a - b).map(k => { const g = document.createElement('div'); g.className = 'grp'; g.append(...by.get(k).map(face)); return g; }));
  } else {
    box.replaceChildren(...[1, 2, 3, 0].flatMap(r => {
      const p = (HUMAN + r) % 4;
      return [Object.assign(document.createElement('div'), { className: 'who', textContent: p === HUMAN ? 'You' : NAMES[p] }), ...game.discards[p].map(face)];
    }));
  }
  setFloorHead(all.length ? `Discards · ${all.length} thrown · ${game.wall.length} left` : game.phase === 'over' ? 'Discards' : 'Discards · nothing thrown yet',
    [{ label: DISCARD_VIEWS[discardView][1], pressed: discardView > 0, onClick: () => { discardView = (discardView + 1) % DISCARD_VIEWS.length; hud(); } }]);
  setDiscardsFull(() => [1, 2, 3, 0].flatMap(r => {
    const p = (HUMAN + r) % 4;
    return [Object.assign(document.createElement('div'), { className: 'who', textContent: `${p === HUMAN ? 'You' : NAMES[p]} · ${game.discards[p].length}` }), ...game.discards[p].map(face)];
  }));
  if (mode === 'order') { const f = $('floor'); f.scrollTop = f.scrollHeight; }
  rackCols(game.hands[HUMAN].length);
  setTools([
    { label: phone.land ? 'Hands' : 'Winning hands', onClick: () => openGuide('scoring') },
    playersTool(),
    tipsTool(),
  ]);
  if (pending?.kind === 'turn') setTray(ui.selected !== null ? [ptile(ui.selected)] : [], 1, `d${ui.selected}`);
  else if (pending?.kind === 'claim' && game.claim) setTray([ptile(game.claim.uid)], 1, `k${game.claim.uid}`);
  else setTray([], 0, '');
  myTurn(!!pending, pending?.kind === 'claim');
}
onPhoneChange(() => { if (game && game.wall) hud(); });
onPanelChange(() => { if (game && game.wall) hud(); });

// ---- Player input ----
// A prompt stays up until the player answers or the table moves on without them.
function clearPrompt() {
  pending = null;
  ui.claim = false;
  ui.glow = null;
  setHint('');
  stopTimer();
  setActions([]);
}

function answer(action) {
  if (!pending) return;
  const wasTurn = pending.kind === 'turn';
  clearPrompt();
  haptic('act');
  if (wasTurn && action.type === 'discard') tableTurn();
  if (wasTurn && action.type === 'discard') {
    // Show the discard at once; the table's own event for it is then skipped.
    const uid = game.idOf(action.tile);
    echo = action.tile;
    showDiscard({ e: 'discard', p: HUMAN, tile: [action.tile, game.kindOf(uid)] });
  }
  ui.selected = null; ui.hover = null;
  driver.act(action);
}

function tileClicked(uid) {
  if (!pending || pending.kind !== 'turn' || !game.hands[HUMAN].includes(uid)) return;
  haptic('tap');
  if (ui.selected === uid) {
    // On a phone a second tap puts the tile back; only the Discard button throws it.
    if (!phone.on) { answer({ type: 'discard', tile: game.pidOf(uid) }); return; }
    ui.selected = null;
    refresh();
    const b = $('discard');
    if (b) { b.disabled = true; b.firstChild.textContent = 'Discard'; }
    if (!$('actions').querySelector('button.primary:not(#discard)')) setStatus('Your turn · pick 1 tile to discard');
    return;
  }
  if (ui.glow && !ui.glow.includes(uid)) ui.glow = null;
  ui.selected = uid;
  sound.play('select');
  refresh();
  const btn = $('discard');
  if (btn) { btn.disabled = false; btn.firstChild.textContent = phone.on ? 'Discard' : `Discard ${kindName(game.kindOf(uid))}`; }
  if (phone.on && !$('actions').querySelector('button.primary:not(#discard)')) setStatus(`${kindName(game.kindOf(uid))} · tap Discard to throw it`);
}
function hovered(uid) { ui.hover = pending && pending.kind === 'turn' ? uid : null; showTag(uid, pointerAt); if (game && game.wall) view.sync(game, ui); }

window.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (document.querySelector('dialog[open]') || e.target.closest?.('input,textarea,select,[contenteditable]')) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const act = Object.entries(keyMap()).find(([, k]) => k === key)?.[0];
  if (!act) return;
  const press = label => { const b = [...$('actions').children].find(x => (x.dataset.act || '').split(/[ ·]/)[0] === label && !x.disabled); if (b) { b.click(); return true; } return false; };
  let done = false;
  if (act === 'help') { openGuide(); done = true; }
  else if (act === 'settings') { $('gear').click(); done = true; }
  else if (act === 'tip') { useTip(); done = true; }
  else if (act === 'discard') done = pending?.kind === 'turn' && ui.selected !== null && press('Discard');
  else if (act === 'left' || act === 'right') {
    if (pending?.kind === 'turn') {
      const { hand, drawn } = sortedHand();
      const order = drawn !== null ? [...hand, drawn] : hand;
      const i = order.indexOf(ui.selected);
      const next = i < 0 ? (act === 'left' ? order.length - 1 : 0) : (i + (act === 'left' ? -1 : 1) + order.length) % order.length;
      tileClicked(order[next]); showTag(order[next], null, true); done = true;
    }
  } else done = press({ win: 'Win', pung: 'Pung', chow: 'Chow', kong: 'Kong', pass: 'Pass' }[act]);
  if (done) { e.preventDefault(); e.stopImmediatePropagation(); }
});
window.addEventListener('keydown', e => {
  if (!pending || document.querySelector('dialog[open]')) return;
  if (pending.kind === 'turn') {
    const { hand, drawn } = sortedHand();
    const order = drawn !== null ? [...hand, drawn] : hand;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const i = order.indexOf(ui.selected);
      const next = i < 0 ? (e.key === 'ArrowLeft' ? order.length - 1 : 0) : (i + (e.key === 'ArrowLeft' ? -1 : 1) + order.length) % order.length;
      tileClicked(order[next]); showTag(order[next], null, true); e.preventDefault();
    } else if ((e.key === 'Enter' || e.key === ' ') && ui.selected !== null && document.activeElement.tagName !== 'BUTTON') {
      answer({ type: 'discard', tile: game.pidOf(ui.selected) }); e.preventDefault();
    }
  } else if (pending.kind === 'claim' && e.key === 'Escape') answer({ type: 'pass' });
});

function showPrompt(msg) {
  const o = msg.options;
  if (o.discard) {
    pending = { kind: 'turn' };
    if (game.discards[HUMAN].length === 0 && !game.melds[HUMAN].length) tableStage('my_first_turn');
    ui.selected = null;
    const buttons = [];
    if (o.win !== undefined) buttons.push({ label: `Win · ${o.win} faan`, primary: true, onClick: () => answer({ type: 'win' }) });
    for (const k of o.kongs || []) buttons.push({ label: `Kong ${kindName(k.kind)}`, onClick: () => answer({ type: 'kong', kind: k.kind }) });
    buttons.push({ id: 'discard', label: 'Discard', primary: o.win === undefined, disabled: true, onClick: () => ui.selected !== null && answer({ type: 'discard', tile: game.pidOf(ui.selected) }) });
    setActions(buttons);
    if (o.win !== undefined) setStatus('Your hand is complete. Declare the win, or keep playing.');
    else if (o.complete !== undefined) setStatus(`Your hand is complete but scores ${o.complete} faan; this table needs ${game.minFaan}. Discard to keep building.`);
    else setStatus(phone.on ? 'Your turn · pick 1 tile to discard' : touchOnly ? 'Your turn. Tap a tile, then tap it again to discard.' : 'Your turn. Pick a tile, then click it again to discard.');
    if (hintsOn()) {
      if (o.win !== undefined) setHint('Tip: press Win now.', { button: 'Win' });
      else {
        const a = adviseDiscard(myKinds(), game.melds[HUMAN].length, tableSeen());
        if (a) setHint(a.away === 0 ? `Tip: throw ${kindName(a.kind)}. Then you are one tile from winning.` : `Tip: throw ${kindName(a.kind)}. It helps your hand the least.`, { kinds: [a.kind], discard: a.kind });
      }
    }
    // Online the table plays for a player who runs out of time; show how long is left.
    if (msg.ms) startTimer(msg.ms + msg.bank, () => {});
  } else {
    const claim = game.claim;
    const kind = claim ? game.kindOf(claim.uid) : -1;
    pending = { kind: 'claim' };
    ui.claim = true;
    const buttons = [];
    if (o.win !== undefined) buttons.push({ label: `Win · ${o.win} faan`, primary: true, onClick: () => answer({ type: 'win' }) });
    if (o.kong) buttons.push({ label: 'Kong', primary: o.win === undefined, onClick: () => answer({ type: 'kong' }) });
    if (o.pung) buttons.push({ label: 'Pung', primary: o.win === undefined, onClick: () => answer({ type: 'pung' }) });
    for (const kinds of o.chows || []) {
      const run3 = [...kinds, kind].sort((a, b) => a - b).map(k => (k % 9) + 1).join('-');
      buttons.push({ label: `Chow ${run3}`, primary: o.win === undefined, onClick: () => answer({ type: 'chow', kinds }) });
    }
    buttons.push({ label: 'Pass', onClick: () => answer({ type: 'pass' }) });
    setActions(buttons);
    const rob = !o.pung && !o.kong && !o.chows && game.phase !== 'claim';
    setStatus(rob ? `${name(game.turn)} added a fourth tile to a pung. You can rob it to win.`
      : `${name(claim.from)} discarded ${kindName(kind)}. Claim it?`);
    if (hintsOn()) {
      if (o.win !== undefined) setHint('Tip: press Win now.', { button: 'Win' });
      else {
        const seen = tableSeen(), m = game.melds[HUMAN].length, hand = myKinds();
        const tries = [];
        if (o.pung) tries.push(['Pung', [kind, kind]]);
        for (const kinds of o.chows || []) tries.push(['Chow', kinds]);
        const good = tries.map(([label, use]) => ({ label, use, ...adviseClaim(hand, m, seen, use) })).find(t => t.take);
        const about = good && { kinds: [kind, ...good.use], button: good.label };
        if (good) setHint(good.ready ? `Tip: ${good.label} puts you one tile from winning.` : `Tip: ${good.label} helps your hand.`, about);
        else if (tries.length) setHint('Tip: Pass. Taking it would not help your hand.', { button: 'Pass' });
      }
    }
    startTimer(msg.ms || 10000, () => answer({ type: 'pass' }));
  }
  refresh();
}

// ---- Playing back what the table sends ----
const CLAIM_WORDS = { pung: ['碰', 'Pung'], kong: ['槓', 'Kong'], chow: ['上', 'Chow'] };
let seatNote = ['', '', '', ''];
let seatRating = ['', '', '', ''];   // rated tables: each player's rating beside their name
let seatMember = [false, false, false, false];   // a gold check beside members' names
let dealing = false;

function setSeats(seats) {
  NAMES = seats.map((s, p) => (p === HUMAN && !ROOM ? 'You' : s.name));
  seatNote = seats.map(s => (s.kind === 'human' && !s.connected ? 'Reconnecting' : ''));
  seatRating = seats.map(s => s.rating || '');
  hud();
  // Real players only (house seats never are); the answer is cached, so this is one request a table.
  seats.forEach((s, p) => {
    if (s.kind !== 'human' || !s.name || NAMES[p] !== s.name) { seatMember[p] = false; return; }
    isMember(s.name).then(on => {
      if (NAMES[p] !== s.name || seatMember[p] === on) return;
      seatMember[p] = on;
      hud();
      if (game?.wall && phone.on) renderPhone();
    });
  });
}

function showDiscard(ev) {
  const p = ev.p, kind = ev.tile[1];
  game.apply(ev);
  ui.selected = null; ui.hover = null;
  refresh();
  sound.play('discard', { soft: p !== HUMAN, seat: rel(p), delay: landsIn(uidOf(ev.tile)) });
  setStatus(`${name(p)} discarded ${kindName(kind)}.`);
}

async function play(ev) {
  if (STOP_AT && game && game.discardCount >= STOP_AT && game.phase !== 'claim' && ev.e !== 'claim') { audit.stopped = true; await new Promise(() => {}); }
  const s = p => (p === HUMAN ? '' : 's');
  switch (ev.e) {
    case 'start':
      tableStage('dealing');
      if (driver instanceof LocalDriver && !AUTO) soloPlay.handStart();
      if (!game) game = new ClientTable(HUMAN);
      game.apply(ev);
      window.__mj = { game, view, ui, driver };
      ui.selected = null; ui.hover = null; ui.reveal = false;
      clearPrompt();
      dealing = true;
      watchSpeed();
      for (const d of view.dice) d.mesh.visible = false;
      refresh({ stagger: SPEED ? 5 : 0 });
      setStatus('Shuffling and building the four walls…');
      sound.play('wash');
      await pause(1500);
      view.rollDice(game.dice, game.dealer);
      sound.play('dice', { dur: is3d ? 950 : 700 });
      setStatus(`${name(game.dealer)} roll${s(game.dealer)} ${game.dice.join(' + ')} = ${game.diceTotal}. The wall breaks in front of ${name(game.breakWall) === 'You' ? 'you' : name(game.breakWall)}.`);
      await pause(1500);
      setStatus('Dealing 13 tiles each, 14 to the dealer…');
      break;
    case 'deal':
      game.apply(ev); refresh();
      sound.play('deal', { seat: rel(ev.p), n: ev.n, delay: ev.tiles?.length ? landsIn(uidOf(ev.tiles[0])) : 180 });
      await pause(130);
      break;
    case 'flower':
      game.apply(ev); refresh(); sound.play('flower', { seat: rel(ev.p), delay: landsIn(uidOf(ev.tile)) });
      setStatus(ev.src === 'hand'
        ? `${name(ev.p)} show${s(ev.p)} ${kindName(ev.tile[1])} and take${s(ev.p)} a replacement.`
        : `${name(ev.p)} drew ${kindName(ev.tile[1])} and take${s(ev.p)} a replacement from the end of the wall.`);
      await pause(ev.src === 'hand' ? 300 : 520);
      break;
    case 'draw':
      game.apply(ev); refresh();
      sound.play('draw', { seat: rel(ev.p), delay: ev.tile ? landsIn(uidOf(ev.tile)) : 220 });
      if (ev.replacement) { await pause(160); break; }
      if (ev.p !== HUMAN) setStatus(`${NAMES[ev.p]} draws…`);
      await pause(ev.p === HUMAN ? 240 : 420);
      break;
    case 'play':
      game.apply(ev); refresh();
      dealing = false;
      if (view.layout.wall.regroup) { sound.play('push'); setStatus('The walls are pushed in to the middle.'); await pause(650); }
      break;
    case 'discard':
      if (echo !== null && ev.p === HUMAN && ev.tile[0] === echo) { echo = null; break; }
      clearPrompt();
      showDiscard(ev);
      await pause(ev.p === HUMAN ? 260 : 380);
      break;
    case 'claim': {
      clearPrompt();
      const kind = game.claim ? game.kindOf(game.claim.uid) : ev.tiles[0][1];
      const claimed = game.claim ? game.claim.uid : null;
      game.apply(ev);
      const [zh, en] = CLAIM_WORDS[ev.type];
      callout(zh, `${name(ev.p)} ${ev.p === HUMAN ? 'call' : 'calls'} ${en} on ${kindName(kind)}`);
      setStatus(`${name(ev.p)} claimed ${kindName(kind)} for a ${en.toLowerCase()}.`);
      refresh();
      sound.play(ev.type === 'kong' ? 'kong' : 'claim', { seat: rel(ev.p), delay: landsIn(claimed) });
      await pause(820);
      break;
    }
    case 'kong':
    case 'addkong':
      clearPrompt();
      game.apply(ev);
      ui.selected = null;
      callout('槓', `${name(ev.p)} declare${s(ev.p)} a kong of ${kindName(ev.kind)}`);
      refresh();
      sound.play('kong', { seat: rel(ev.p) });
      await pause(750);
      break;
    case 'end': {
      clearPrompt();
      echo = null;
      game.apply(ev);
      const r = game.result;
      ui.reveal = true;
      refresh();
      audit.hands++;
      tableHand();
      if (driver instanceof LocalDriver && !AUTO) { soloPlay.handEnd(); coachHand = coachAfter(driver.table.game.handLog()); }
      else coachHand = null;
      audit.results.push(r.type === 'win' ? `${NAMES[r.winner]} ${r.faan}f${r.selfDraw ? ' self' : ''}` : 'draw');
      sound.play(r.type === 'win' ? 'win' : 'reveal', { seat: r.type === 'win' ? rel(r.winner) : 0 });
      if (r.type === 'win') { callout(r.winner === HUMAN ? '食糊!' : '食糊', `${name(r.winner)} win${s(r.winner)} with ${r.faan} faan`); }
      else callout('流局', 'The wall is empty. Drawn hand.');
      setStatus(r.type === 'win' ? `${name(r.winner)} win${s(r.winner)} the hand.` : 'Drawn hand.');
      if (MAX_HANDS && audit.hands >= MAX_HANDS) { audit.done = true; break; }
      await pause(1400);
      if (AUTO) await pause(600); else { await showResult(); driver.next(); }
      break;
    }
  }
}

// The 3D table lowers its own resolution while frames run slow. If even its lightest setting cannot
// keep up in the first seconds of a deal, swap to the standard table in place (same game) and remember.
let speedChecked = false;
function watchSpeed() {
  if (!is3d || speedChecked || forced === '3d' || SPEED === 0) return;
  speedChecked = true;
  const v = view, f0 = v.frames || 0, t0 = performance.now();
  setTimeout(() => {
    if (view !== v) return;
    const fps = ((v.frames || 0) - f0) / ((performance.now() - t0) / 1000);
    if (fps >= 20) return;
    if (v.degrade()) { speedChecked = false; watchSpeed(); return; }
    settings.view = '2d'; save(); useView('2d');
  }, 3500);
}

async function handle(msg) {
  if (msg.t === 'event') { await play(msg.ev); return; }
  if (msg.t === 'prompt') { if (game && !AUTO) showPrompt(msg); return; }
  if (msg.t === 'seats') { setSeats(msg.seats); return; }
  if (msg.t === 'snapshot') {
    HUMAN = msg.view.seat;
    view.setSeat(HUMAN);
    clearPrompt();
    echo = null;
    game = ClientTable.fromView(msg.view);
    window.__mj = { game, view, ui, driver };
    ui.selected = null; ui.hover = null; ui.reveal = game.phase === 'over';
    setSeats(msg.seats);
    for (const d of view.dice) d.mesh.visible = false;
    if (game.dice.length && game.phase !== 'deal' && game.phase !== 'idle') view.rollDice(game.dice, game.dealer);
    refresh();
    if (msg.over) showOver(msg.over);
    else if (msg.prompt && !AUTO) showPrompt(msg.prompt);
    else if (game.phase === 'idle') setStatus('Waiting for the table to start…');
    return;
  }
  if (msg.t === 'over') { audit.done = true; tableStage('game_over'); showOver(msg.standings); afterRatedGame(); return; }
  if (msg.t === 'error') {
    setStatus(msg.message);
    // A refused move means this page is out of step with the table: take a fresh picture of it.
    if (echo !== null) { echo = null; driver.resync(); }
    return;
  }
  if (msg.t === 'reload') { setStatus('This page is out of date. Reloading…'); setTimeout(() => location.reload(), 1200); }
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
    while (queue.length && id === run) {
      if (paused) { await waitWhilePaused(); continue; }
      await handle(queue.shift());
    }
  } catch (e) {
    if (!(e instanceof Cancelled)) fail(e);
  } finally {
    if (id === run) pumping = false;
    else if (queue.length) { pumping = false; pump(); }
  }
}

const tileImg = (uid, cls) => faceEl(game.kindOf(uid), cls);

// The coach grades each hand played against the house and offers its review in the result dialog.
// Its code (coach/after-hand.js, rules/review.js) is fetched when the first hand ends, not before.
let coachHand = null;
function coachAfter(log) {
  const hand = { log, seat: HUMAN, names: NAMES.slice(), level: settings.skill };
  return import('../coach/after-hand.js')
    .then(async m => ({ m, hand: await m.reviewFinishedHand(hand) }))
    .catch(e => { console.warn('[coach]', e); return null; });
}
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

function showResult() {
  const r = game.result, body = $('resultBody');
  body.innerHTML = '';
  const h = document.createElement('h2'), sub = document.createElement('p');
  body.append(h, sub);
  if (r.type === 'draw') {
    h.textContent = 'Drawn hand';
    sub.textContent = `The wall ran out with no winner. No points change hands and ${name(game.dealer)} keep${game.dealer === HUMAN ? '' : 's'} the deal.`;
  } else {
    const w = r.winner;
    h.textContent = w === HUMAN ? 'You win!' : `${NAMES[w]} wins`;
    sub.textContent = r.selfDraw ? `Self-drawn ${kindName(game.kindOf(r.tile))}.` : `Won on ${name(r.from, true)} discard of ${kindName(game.kindOf(r.tile))}.`;
    const row = document.createElement('div'); row.className = 'tilesrow';
    const concealed = game.hands[w].filter(u => u !== r.tile).sort(byKind);
    for (const u of concealed) row.append(tileImg(u));
    row.append(Object.assign(document.createElement('span'), { className: 'gap' }), tileImg(r.tile, 'win'));
    for (const m of game.melds[w]) { row.append(Object.assign(document.createElement('span'), { className: 'gap' })); for (const u of m.tiles) row.append(tileImg(u)); }
    if (game.flowers[w].length) { row.append(Object.assign(document.createElement('span'), { className: 'gap' })); for (const u of game.flowers[w]) row.append(tileImg(u)); }
    body.append(row);
    // Each part of the hand as a badge, then the total; the link opens help on scoring.
    const parts = document.createElement('p'); parts.className = 'parts';
    for (const [label, faan] of r.parts) {
      const b = document.createElement('span'); b.className = 'badge';
      b.append(document.createTextNode(label), ' ', Object.assign(document.createElement('b'), { textContent: String(faan) }));
      parts.append(b, ' ');
    }
    body.append(parts);
    const t = document.createElement('table');
    t.insertAdjacentHTML('beforeend', `<tr class="total"><td>Total${r.parts.reduce((n, p) => n + p[1], 0) > r.faan ? ' (limit)' : ''}</td><td>${r.faan} faan · ${PAY[r.faan]} points</td></tr>`);
    body.append(t);
    const what = Object.assign(document.createElement('button'), { type: 'button', className: 'linkish', textContent: 'What is faan?' });
    what.onclick = () => openGuide('scoring');
    body.append(what);
  }
  const h3 = document.createElement('h3'); h3.textContent = 'Scores';
  const s = document.createElement('table');
  for (let p = 0; p < 4; p++) {
    const d = r.deltas[p];
    s.insertAdjacentHTML('beforeend', `<tr><td>${WIND_CHARS[game.seatWind(p)]} ${esc(NAMES[p])}</td><td><span class="${d > 0 ? 'plus' : d < 0 ? 'minus' : ''}">${d > 0 ? '+' : ''}${d}</span> &nbsp; ${game.scores[p]}</td></tr>`);
  }
  body.append(h3, s);
  if (coachHand) {
    // "Would you like to learn more?": the coach's strip arrives once the hand is graded.
    const slot = document.createElement('div'), mine = coachHand;
    body.append(slot);
    mine.then(c => { if (c?.hand && mine === coachHand) slot.replaceWith(c.m.coachTeaser(c.hand, () => c.m.openCoach(c.hand, { beforeLeave: saveSolo }))); });
  }
  if (game.commit) {
    // Online hands: the server showed this hash before dealing and the seed now, so the deal could not have been changed.
    const fair = document.createElement('details'); fair.className = 'fair';
    const ok = game.dealChecked === true;
    const sum = document.createElement('summary'); sum.textContent = ok ? 'Fair deal checked ✓' : 'Fair deal check failed';
    if (!ok) sum.classList.add('minus');
    const note = document.createElement('p'); note.className = 'hint';
    note.textContent = ok
      ? 'Before this hand was dealt the server sent the hash below. The seed it has now revealed matches that hash, and the whole deal is drawn from that seed, so the tiles were fixed before anyone played.'
      : 'The seed revealed for this hand does not match the hash sent before the deal. Please report this hand.';
    const rows = document.createElement('table');
    for (const [label, value] of [['Hash before the deal', game.commit], ['Seed after the hand', String(game.seed)]]) {
      const tr = document.createElement('tr'), a = document.createElement('td'), b = document.createElement('td');
      a.textContent = label; b.textContent = value; b.className = 'mono';
      tr.append(a, b); rows.append(tr);
    }
    fair.append(sum, note, rows);
    body.append(fair);
  }
  return new Promise((resolve, reject) => {
    const id = run, dlg = $('result');
    $('again').onclick = () => { dlg.close(); id === run ? resolve() : reject(new Cancelled()); };
    dlg.oncancel = e => e.preventDefault();
    dlg.showModal();
  });
}

// Who the player is to the game server.
//  - Local play can pass ?token=dev:<id>:<name>.
//  - Someone signed in on this browser plays as their account (and tournaments always need one).
//  - Anyone else plays rooms with friends on a guest pass: nothing to sign up for and nothing to load. The server
//    hands the pass out with the first reply; it is kept here so a refresh or a later visit is the same person.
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
  import('../lib/rating-unlock.js').then(m => m.checkRatingUnlock(() => getAccount())).catch(e => console.warn('[rating]', e));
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
  const a = await (await import('../lib/account/index.js')).initAccount();
  await a.auth.ready();
  return a;
})());
// Signed in on this browser: table settings are kept on the account too, so they follow the player.
// Left until the table has had time to load, and never for a visitor without an account.
if (hasAccount() && !params.get('token')) {
  setTimeout(() => import('./account-settings.js')
    .then(m => { settingsSync = m.startSettingsSync({ settings, hadSettings, getAccount: () => getAccount().catch(e => { account = null; throw e; }) }); })
    .catch(e => console.warn('[settings] sync unavailable', e)), 4000);
}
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
  return guest.token;          // '' asks the server for a guest pass
}

// The address of a room on this page, keeping any ?server= or ?token= in use.
function roomLink(code, share = false) {
  const q = new URLSearchParams({ room: code });
  if (params.get('server')) q.set('server', params.get('server'));
  if (!share && params.get('token')) q.set('token', params.get('token'));
  if (RELAY_LOCAL) q.set('relay', 'local');
  return `${location.origin}${location.pathname}?${q}`;
}

// ---- Rooms with no game server: this browser hosts, or joins a friend who does ----
const hostKey = code => `mjhost:${code}:owner`;
const isHost = code => { try { return !!localStorage.getItem(hostKey(code)); } catch { return false; } };
const roomRules = () => ({ minFaan: settings.faan, botLevel: [0, 1, 2].includes(settings.skill) ? settings.skill : 1, tiles: settings.tiles });
// One tab runs a hosted table. A second tab of the same browser joins it like any other player.
const holds = new Map();
function holdHost(code) {
  if (!holds.has(code)) {
    holds.set(code, !navigator.locks ? Promise.resolve(true) : new Promise(resolve => {
      navigator.locks.request(`mjhost:${code}`, { ifAvailable: true }, lock => { resolve(!!lock); return lock ? new Promise(() => {}) : undefined; }).catch(() => resolve(true));
    }));
  }
  return holds.get(code);
}
let peerHost = null;           // the table this page is running: { code, server, relay }
let hosting = false;
// The "WebSocket" NetDriver should use for this room: straight into the table when this page hosts it, the relay otherwise.
async function peerSocket(code) {
  const relay = await import('./relay.js');
  const me = await relay.identity();
  let channel = { room: code, local: true };
  if (!RELAY_LOCAL) {
    const cfg = (await import('../lib/account/config.js')).resolveConfig();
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
// Making a room here is instant: pick a code and remember that this browser hosts it.
async function makePeerRoom() {
  const { newRoomCode } = await import('./relay.js');
  const code = newRoomCode();
  try {
    // Tables this browser hosted more than two days ago are cleared away.
    const old = [];
    for (let i = 0; i < localStorage.length; i++) {
      const m = /^mjhost:([A-Z0-9]+):owner$/.exec(localStorage.key(i) || '');
      if (m && Date.now() - Number(localStorage.getItem(localStorage.key(i))) > 2 * 86400000) old.push(m[1]);
    }
    for (const gone of old) for (let i = localStorage.length - 1; i >= 0; i--) if ((localStorage.key(i) || '').startsWith(`mjhost:${gone}:`)) localStorage.removeItem(localStorage.key(i));
    localStorage.setItem(hostKey(code), String(Date.now()));
  } catch { throw new Error('This browser is blocking storage, which the host of a table needs. Try a normal (not private) window.'); }
  return code;
}

let lobby = null;
let lobbyModule = null;
let tournament = null;
let lobbySeen = false, tourSeen = false;
let freshRoom = false;         // this visitor has just made the room they are in

// One click: make a room and walk into it, with no page load in between.
let making = null;
// Arriving from the Friends page (/play/?new&invite=<player>): once the room has its code, the
// friend gets an invite in their mailbox. Signed-in players only; a failure never blocks the room.
const INVITE = params.get('invite');
let invited = false;
function inviteFromLink(code) {
  if (!INVITE || invited || !hasAccount()) return;
  invited = true;
  getAccount().then(a => a.friends.inviteToTable(INVITE, code)).catch(e => console.warn('[invite] not sent', e));
}
function makeRoom() {
  return making ??= (async () => {
    if (PEER) return makePeerRoom();
    const { createRoom } = await import('./lobby.js');
    const rules = roomRules();
    const ask = async () => createRoom({ api: API_URL, token: await sessionToken(), name: guest.name, rules });
    let made;
    try { made = await ask(); } catch (e) {
      // A guest pass the server no longer honours: start again as a new guest.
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
    inviteFromLink(code);
    if (ROOM) return;
    ROOM = code;
    freshRoom = true;
    playChoice(INVITE ? 'friends' : params.has('new') ? 'online' : 'friends');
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

// What the player sat down to play, for the team dashboard: bots, a new online table, a table
// for friends, a friend's room, or a tournament table, with the settings they chose.
tableVisit('hk');
function playChoice(mode, extra = {}) {
  tableVisit('hk', mode);
  globalThis.cmTrack?.('play_choice', { mode, skill: settings.skill, faan: settings.faan, tiles: settings.tiles,
    view: is3d ? '3d' : '2d', ...extra });
}

// ---- Solo play time, for the team dashboard (analytics.js) ----
// A sitting runs from the first hand dealt on this page to the last hand finished; it is reported
// when the page is left or hidden for good, and when the game itself ends.
const soloPlay = {
  game: '', first: 0, last: 0, hands: 0, sent: 0,
  handStart() {
    if (!this.first) { this.first = Date.now(); this.game = Math.random().toString(36).slice(2, 10); globalThis.cmTrack?.('game_started', { game: this.game, kind: 'solo' }); }
  },
  handEnd() {
    this.last = Date.now(); this.hands++;
    globalThis.cmTrack?.('hand_finished', { game: this.game, kind: 'solo' });
  },
  report(name) {
    if (!this.hands || this.hands === this.sent) return;
    this.sent = this.hands;
    globalThis.cmTrack?.(name, { game: this.game, kind: 'solo', hands: this.hands, seconds: Math.round((this.last - this.first) / 1000) });
  },
};
addEventListener('pagehide', () => soloPlay.report('game_left'));

// ---- Solo games survive a reload ----
// The table in this page is saved to the device as play goes on and when the page is left,
// and picked up again on the next visit. Test runs (?auto, ?seed) are never saved.
const SOLO = 'mahjong-solo';
let soloTimer = 0;
function saveSolo() {
  clearTimeout(soloTimer); soloTimer = 0;
  if (!(driver instanceof LocalDriver) || AUTO || params.has('seed')) return;
  try {
    const state = driver.save();
    if (state.over) localStorage.removeItem(SOLO); else localStorage.setItem(SOLO, JSON.stringify(state));
  } catch { /* storage may be unavailable or full */ }
}
const saveSoloSoon = () => { soloTimer ||= setTimeout(saveSolo, 1000); };
function loadSolo() {
  try { const s = JSON.parse(localStorage.getItem(SOLO) || 'null'); return s && !s.over && s.game ? s : null; } catch { return null; }
}
addEventListener('pagehide', saveSolo);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveSolo(); });

function session(resume) {
  ++run;
  pumping = false;
  queue = [];
  clearPrompt();
  echo = null;
  if (driver) driver.close();
  if ($('result').open) $('result').close();
  game = null;
  if (ROOM) {
    const id = run;
    const peer = PEER && !needsAccount();
    setStatus('Joining the table…');
    Promise.all([import('./lobby.js'), peer ? peerSocket(ROOM) : null, import('./chat.js')]).then(([m, Socket, chatModule]) => {
    if (id !== run) return;
    const net = driver = new NetDriver({ url: peer ? 'peer:' : WS_URL, room: ROOM, token: peer ? () => '' : sessionToken, name: () => guest.name, ...(Socket ? { WebSocket: Socket } : {}) });
    driver.onStatus = s => {
      if (s === 'connecting') setStatus('Joining the table…');
      else if (s === 'open') { if (/^(Joining the table|Waiting for the host|Connection lost)/.test($('status').textContent)) setStatus('Connected.'); }
      else if (s === 'reconnecting') setStatus(peer && !hosting ? 'Waiting for the host. The table runs in the host\'s browser, so they need to have it open.' : 'Connection lost. Reconnecting…');
    };
    driver.onMessage = msg => {
      // The lobby is not part of the hand being played back: show it at once.
      // Chat appears once the table says what kind it is: typing in a room with friends, quick phrases at a tournament table.
      const chatMode = mode => { (chat ??= chatModule.createChat({ send: body => net.chat(body) })).setMode(mode); };
      if (msg.t === 'chat') { chat?.receive(msg); return; }
      if (msg.t === 'error' && msg.code === 'chat') { chat?.error(msg.message); return; }
      if (msg.t === 'lobby' && !lobbySeen) { lobbySeen = true; globalThis.cmTrack?.('room_joined', { room: ROOM }); }
      if (msg.t === 'tournament' && !tourSeen) { tourSeen = true; globalThis.cmTrack?.('tournament_joined'); }
      if (msg.t === 'lobby') { chatMode({ free: true, on: msg.room.chat !== false }); lobby?.update(msg.room); return; }
      if (msg.t === 'guest') { guest.token = msg.token; saveGuest(); return; }
      if (msg.t === 'quick') {
        if (!msg.room) { quickWait.show(msg); return; }
        // Seated: from now on this is an ordinary table, and a reconnect goes straight back to it.
        ROOM = msg.room;
        net.moveTo(msg.room);
        history.replaceState(null, '', roomLink(msg.room));
        quickWait.show({ count: 4 });
        setTimeout(() => quickWait.hide(), 700);
        chatMode({ free: false, on: true });
        globalThis.cmTrack?.('quick_seated', { waited: Math.round((Date.now() - quickWait.since) / 1000) });
        return;
      }
      // A guest pass the server no longer honours: the next try arrives as a new guest.
      if (msg.t === 'error' && msg.code === 'bad_token' && guest.token && guestMode()) { guest.token = ''; saveGuest(); return; }
      if (msg.t === 'tournament') { chatMode({ free: false, on: true }); (tournament ??= lobbyModule.createTournamentUI()).update(msg.tour); tourRating(msg.tour); return; }
      if (msg.t === 'error' && msg.code === 'lobby') { lobby?.error(msg.message); return; }
      // Play online needs an account: back to the Play page, which opens Sign up.
      if (msg.t === 'error' && msg.code === 'account_needed') {
        setStatus(msg.message);
        location.replace(QUICK ? '/lobby/?signup=play' : '/lobby/');
        return;
      }
      queue.push(msg); pump();
    };
      lobbyModule = m;
      lobby = m.createLobbyUI({
        send: op => net.lobby(op),
        link: roomLink(ROOM, true),
        fresh: freshRoom,
        canRename: peer || guestMode(),
        keepOpen: peer && hosting,
        onName: name => { guest.name = name; saveGuest(); },
        // A newcomer with no preference of their own sees the room's tile set.
        onRules: async rules => { if (!hadSettings && TILE_SETS[rules.tiles] && rules.tiles !== settings.tiles) { settings.tiles = rules.tiles; tilesLabel(); await view.setTileSet(settings.tiles); hud(); } },
        onPlaying: () => { if ($('result').open) $('result').close(); },
      });
      driver.start();
    }, fail);
    return;
  } else {
    HUMAN = 1;
    view.setSeat(HUMAN);
    const seed = params.has('seed') ? Number(params.get('seed')) : (Date.now() ^ (Math.random() * 2 ** 31)) >>> 0;
    try {
      driver = new LocalDriver({ seat: HUMAN, skill: settings.skill, minFaan: settings.faan, auto: AUTO, speed: SPEED, seed, maxHands: MAX_HANDS, state: resume || undefined });
    } catch (e) {
      // A save from an older version of the table: start afresh.
      console.warn('saved game could not be restored', e);
      driver = new LocalDriver({ seat: HUMAN, skill: settings.skill, minFaan: settings.faan, auto: AUTO, speed: SPEED, seed, maxHands: MAX_HANDS });
    }
  }
  driver.onMessage = msg => { if (msg.t === 'over' && !AUTO) soloPlay.report('game_finished'); queue.push(msg); pump(); saveSoloSoon(); };
  driver.start();
}

// ---- Top bar and the Settings sheet ----
// The header keeps only: How to play (?), Settings (gear), Play with friends and New game.
// Everything about how the table looks lives in the Settings sheet. Against bots, opening it pauses
// the game; with friends the game keeps going (it only changes this screen).
const sheet = $('settings');
function tilesLabel() {
  for (const r of sheet.querySelectorAll('input[name="settiles"]')) r.checked = r.value === settings.tiles;
  for (const b of sheet.querySelectorAll('[data-layout]')) b.setAttribute('aria-pressed', String(b.dataset.layout === settings.layout));
}
for (const b of sheet.querySelectorAll('[data-layout]')) b.onclick = () => {
  if (!LAYOUTS[b.dataset.layout] || b.dataset.layout === settings.layout) return;
  settings.layout = b.dataset.layout;
  save(); tilesLabel();
  view.setLayout(settings.layout);
  flat.setLayout(settings.layout);
  for (const d of view.dice) d.mesh.visible = false;
  if (game && game.dice.length && !dealing && game.phase !== 'deal' && game.phase !== 'idle') view.rollDice(game.dice, game.dealer);
  refresh();
};
for (const r of sheet.querySelectorAll('input[name="settiles"]')) r.onchange = async () => {
  if (!r.checked || !TILE_SETS[r.value]) return;
  settings.tiles = r.value;
  save(); tilesLabel();
  await view.setTileSet(settings.tiles);      // the other set's art is fetched only now
  hud();
};
for (const el of document.querySelectorAll('#start .face')) Object.assign(el.style, faceStyle(el.dataset.set, 31, DENSE));
for (const b of sheet.querySelectorAll('[data-cam]')) b.onclick = () => { view.setCameraMode(b.dataset.cam); viewButtons(); };
function viewButtons() {
  const mode = view.rig?.mode === 'top' ? 'top' : 'seat';
  for (const b of sheet.querySelectorAll('[data-cam]')) b.setAttribute('aria-pressed', String(b.dataset.cam === mode));
  $('enhanced').setAttribute('aria-checked', String(is3d));
}
$('large').onclick = () => {
  settings.large = !settings.large;
  save();
  $('large').setAttribute('aria-checked', String(settings.large));
  flat.setLarge(settings.large);
  if (game) refresh();
};
$('large').setAttribute('aria-checked', String(settings.large));
$('hints').setAttribute('aria-checked', String(settings.hints !== false));
$('hintsRow').hidden = !!ROOM;
// Settings > Controls: click a key, press a new one. A key already in use swaps with it.
function paintControls(note) {
  const box = $('controls');
  const map = keyMap();
  box.replaceChildren(...KEY_ACTIONS.map(([act, label]) => {
    const row = document.createElement('div'); row.className = 'key-row';
    const name = Object.assign(document.createElement('span'), { textContent: label });
    const cap = Object.assign(document.createElement('button'), { type: 'button', className: 'keycap', textContent: keyName(map[act]) });
    cap.setAttribute('aria-label', `${label}: ${keyName(map[act])}. Change key`);
    cap.onclick = () => {
      cap.textContent = 'Press a key…'; cap.classList.add('wait');
      const take = ev => {
        ev.preventDefault(); ev.stopImmediatePropagation();
        removeEventListener('keydown', take, true);
        if (ev.key === 'Escape' || ev.key === 'Tab') { paintControls(); return; }
        const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
        const keys = keyMap();
        const other = Object.keys(keys).find(a => a !== act && keys[a] === k);
        if (other) keys[other] = keys[act];
        keys[act] = k;
        settings.keys = keys; save();
        const otherLabel = other && KEY_ACTIONS.find(([a]) => a === other)[1];
        paintControls(other ? `Swapped: ${otherLabel} is now ${keyName(keys[other])}.` : '');
        $('controls').querySelectorAll('.keycap')[KEY_ACTIONS.findIndex(([a]) => a === act)]?.focus();
      };
      addEventListener('keydown', take, true);
    };
    row.append(name, cap);
    return row;
  }));
  $('controlsNote').textContent = note || '';
  // Buttons already on the table show the new keys at once.
  for (const b of $('actions').children) {
    const k = keyFor(b.dataset.act || ''), cap = b.querySelector('kbd');
    if (cap && k) cap.textContent = keyName(k);
  }
}
$('controlsReset').onclick = () => { delete settings.keys; save(); paintControls('Keys are back to the defaults.'); };
$('controlsBox').hidden = !hasKeyboard();
paintControls();
$('hints').onclick = () => {
  settings.hints = settings.hints === false;
  save();
  $('hints').setAttribute('aria-checked', String(settings.hints));
  if (!settings.hints) setHint('');
};
if (canEnhance) {
  const btn = $('enhanced');
  $('enhancedRow').hidden = false;
  // Start building the 3D table as soon as the pointer heads for the switch.
  btn.addEventListener('pointerenter', () => { if (!is3d) load3d().catch(() => {}); }, { once: true });
  btn.onclick = async () => {
    if (btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    settings.view = is3d ? '2d' : '3d';
    btn.setAttribute('aria-checked', String(settings.view === '3d'));
    save();
    try { await useView(settings.view); } finally { btn.removeAttribute('aria-busy'); viewButtons(); }
  };
}

// Pausing: only a game against bots stops. The page plays back what the table sends one step at
// a time (pump); while paused it waits before each step, and a claim's countdown stops and resumes.
let paused = false;
let unpause = null;
const waitWhilePaused = () => paused ? new Promise(r => { unpause = r; }) : null;
function setPaused(on) {
  if (ROOM) on = false;
  if (on === paused) return;
  paused = on;
  if (on) holdTimer();
  else { resumeTimer(); const r = unpause; unpause = null; r?.(); }
}
const sheetOpeners = new Set();
function openSheet(dlg, opener) {
  if (dlg.open) return;
  sheetOpeners.add(dlg);
  dlg.showModal();
  setPaused(true);
  dlg.addEventListener('close', () => {
    sheetOpeners.delete(dlg);
    if (!sheetOpeners.size) setPaused(false);
    opener?.focus();
  }, { once: true });
}
$('pauseNote').hidden = !!ROOM;
$('liveNote').hidden = !ROOM;
$('setFoot').hidden = !!ROOM;
$('gear').onclick = () => { tilesLabel(); viewButtons(); openSheet(sheet, $('gear')); };
// How to play: real tile pictures in the current set, drawn when the sheet opens.
function paintGuide() {
  for (const box of $('guide').querySelectorAll('[data-tiles]')) {
    if (!box.dataset.tiles) { box.replaceChildren(); continue; }
    const lift = box.dataset.lift === undefined ? -1 : Number(box.dataset.lift);
    let i = 0;
    box.replaceChildren(...box.dataset.tiles.split('|').map(g => {
      const grp = document.createElement('span');
      grp.className = 'grp';
      for (const k of g.split(',')) grp.append(faceEl(Number(k), i++ === lift ? 'lift' : ''));
      return grp;
    }));
  }
  // The points ladder and the table's minimum come from the rules themselves.
  const need = game?.minFaan ?? settings.faan ?? 3;
  for (const el of $('guide').querySelectorAll('.minf')) el.textContent = String(need);
  const ladder = $('guide').querySelector('.ladder');
  const top = PAY[13];
  ladder.replaceChildren(...PAY.map((pts, f) => [pts, f]).filter(([, f]) => f >= Math.max(1, need)).map(([pts, f]) => {
    const bar = document.createElement('div');
    bar.className = f === need ? 'lb need' : 'lb';
    const fill = document.createElement('i');
    fill.style.height = `${Math.max(4, Math.round(pts / top * 100))}px`;
    const label = document.createElement('b'); label.textContent = String(pts);
    const fa = document.createElement('span'); fa.textContent = String(f);
    bar.append(label, fill, fa);
    bar.title = `${f} faan = ${pts} points`;
    return bar;
  }));
}
const TABS = ['basics', 'scoring', 'tiles', 'buttons', 'words'];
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
    localStorage.setItem('cm:help-tab', name);
    // Which parts of the guide this device has read: the Learn page shows them ticked.
    const done = new Set(JSON.parse(localStorage.getItem('cm:guide-done') ?? '[]'));
    if (!done.has(name)) { done.add(name); localStorage.setItem('cm:guide-done', JSON.stringify([...done])); }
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
$('guidePause').hidden = !!ROOM;
function openGuide(tab) {
  paintGuide();
  let last = null;
  try { last = localStorage.getItem('cm:help-tab'); } catch { /* storage blocked */ }
  showTab(typeof tab === 'string' ? tab : last || 'basics');
  openSheet($('guide'), $('help'));
  try { localStorage.setItem('cm:guide-seen', '1'); } catch { /* storage blocked */ }
}
$('help').onclick = () => openGuide();
$('faanHelp').onclick = () => openGuide('scoring');
// The first game against bots opens How to play by itself (the game waits behind it).
const firstGame = () => { try { return !localStorage.getItem('cm:guide-seen'); } catch { return false; } };
$('newgame').onclick = () => openStart();
if (ROOM) $('newgame').hidden = true;
// Rooms with friends are offered once the page knows where the game server is.
if (!ROOM) {
  $('friends').hidden = $('friends2').hidden = false;
  $('friends').onclick = $('friends2').onclick = () => openRoom();
  // /play/?new: the request leaves now, while the table art is still loading.
  if (params.has('new') || params.has('quick')) makeRoom().catch(() => {});
}

function openStart() {
  const dlg = $('start');
  for (const [field, value] of [['tiles', settings.tiles], ['faan', settings.faan], ['skill', settings.skill]]) {
    const input = dlg.querySelector(`input[name="${field}"][value="${value}"]`);
    if (input) input.checked = true;
  }
  dlg.querySelector('form').onsubmit = async () => {
    const data = new FormData(dlg.querySelector('form'));
    settings.tiles = data.get('tiles') || settings.tiles;
    settings.faan = Number(data.get('faan') ?? settings.faan);
    settings.skill = Number(data.get('skill') ?? settings.skill);
    save(); tilesLabel();
    playChoice('bots');
    await view.setTileSet(settings.tiles);
    session();
    if (firstGame() && !AUTO) openGuide('basics');
  };
  if (!dlg.open) dlg.showModal();
}

(async function boot() {
  try {
    tilesLabel();
    const want3d = canEnhance && (forced === '3d' || (forced !== '2d' && settings.view === '3d'));
    // The table's art (and, for 3D, the 3D code) load in parallel behind the loading screen.
    await step(want3d ? load3d().catch(() => null) : null);
    await step(useView(want3d ? '3d' : '2d'));
    // Show built walls behind the start sheet.
    game = new ClientTable(HUMAN);
    game.apply({ e: 'start', hand: 0, dealer: 0, roundWind: 0, dealerPasses: 0, streak: 0, dice: [1, 2, 3], scores: [0, 0, 0, 0], minFaan: settings.faan });
    refresh();
    loaded();
    if (!is3d) prefetch3d();
    if (ROOM && !AUTO) playChoice(QUICK ? 'online' : needsAccount() ? 'tournament' : 'join');
    if (QUICK) quickWait.show({});
    if (AUTO || ROOM || params.has('seed')) session();
    else if (params.has('new') || params.has('quick')) { openStart(); await openRoom(); }
    else if (loadSolo()) { playChoice('bots', { resumed: true }); session(loadSolo()); }
    else openStart();
    // /play/?guide (Learn to play): the How to play guide opens over the table, the start sheet waits behind it.
    if (params.has('guide') && !ROOM && !AUTO) { $('guidePause').hidden = true; openGuide(params.get('guide') || 'basics'); }
  } catch (e) { loaded(); fail(e); }
})();

// Repeat visits load from the device: a small service worker keeps the table's art, code and
// fonts once fetched (see sw.js). Skipped on localhost (unless ?sw) so development always sees fresh files.
if ('serviceWorker' in navigator && (params.has('sw') || !/^(localhost|127\.)/.test(location.hostname)) && !params.has('nosw')) {
  addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
    // On the first visit the page loaded before the worker existed: hand it the list of what
    // was fetched so it keeps those files now (from the browser's own cache), not a visit later.
    navigator.serviceWorker.ready.then(reg => {
      const urls = [location.href, ...performance.getEntriesByType('resource').map(e => e.name)].filter(u => u.startsWith(location.origin));
      reg.active?.postMessage({ keep: urls });
    }).catch(() => {});
  });
}
