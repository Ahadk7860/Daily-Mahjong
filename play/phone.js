// The phone table shell, shared by the Hong Kong and American tables (see phone.css).
// A phone gets html.phone: a flat (2D) table with big hand tiles, one status line, one large
// action button and a tray that shows the tiles picked. The table is always upright: a web page
// cannot stop a phone from turning, so a phone held sideways (html.phone.turn) sees a "turn your
// phone upright" screen over the table until it is turned back. Play goes on underneath.
// This file owns the parts both games share: when the layout is on, the menu sheet, the tools
// row, the tray, the countdown, the panels a player can hide or open (players, discards, tips),
// the small buzz on a tap, and the record of where phone players leave the table.

const params = new URLSearchParams(location.search);
const forced = params.get('phone');                      // ?phone=1 or ?phone=0, for tests
const upright = matchMedia('(orientation:portrait) and (max-width:700px)');
// Sideways: a short screen on a touch device (every phone is under 500px tall held this way).
const sideways = matchMedia('(orientation:landscape) and (max-height:500px) and (pointer:coarse)');
const root = document.documentElement;
const $ = id => document.getElementById(id);
const listeners = [];

export const phone = { on: false };

/** True on a phone-sized touch screen, held either way: such devices never get the 3D table. */
export function phoneSized() {
  const s = Math.min(screen.width || innerWidth, screen.height || innerHeight);
  return s <= 500 && matchMedia('(pointer: coarse)').matches;
}

function turnScreen(show) {
  let el = $('pturn');
  if (show && !el) {
    el = document.createElement('div');
    el.id = 'pturn'; el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-label', 'Turn your phone upright');
    const icon = document.createElement('div'); icon.className = 'icon'; icon.setAttribute('aria-hidden', 'true');
    el.append(icon, Object.assign(document.createElement('p'), { textContent: 'Turn your phone upright to play' }),
      Object.assign(document.createElement('small'), { textContent: 'The table is made for holding your phone upright.' }));
    document.body.append(el);
  }
  if (el) el.hidden = !show;
}

function apply() {
  const turned = forced === '0' ? false : sideways.matches || (forced === '1' && matchMedia('(orientation:landscape)').matches);
  const on = forced === '1' ? true : forced === '0' ? false : upright.matches || sideways.matches;
  const was = phone.on;
  phone.on = on;
  root.classList.toggle('phone', on);
  root.classList.toggle('turn', on && turned);
  turnScreen(on && turned);
  if (on === was) return;
  if (!on) closeMenu();
  for (const f of listeners) { try { f(on); } catch (e) { console.warn('[phone]', e); } }
}
/** Call fn(on) whenever the phone layout turns on or off (the phone is turned, the window resized). */
export function onPhoneChange(fn) { listeners.push(fn); }

// ---- A small buzz under the thumb. Android only: iPhones have no vibration for web pages. ----
const HAPTIC_KEY = 'cm:haptics';
export const hapticsOn = () => { try { return localStorage.getItem(HAPTIC_KEY) !== 'off'; } catch { return true; } };
const BUZZ = { tap: 8, act: 14, turn: [14, 50, 14], win: [20, 40, 20, 40, 60] };
export function haptic(kind = 'tap') {
  if (!phone.on || !hapticsOn() || navigator.userActivation?.hasBeenActive === false) return;
  try { navigator.vibrate?.(BUZZ[kind] ?? 8); } catch { /* not allowed before a tap */ }
}

// ---- The menu: every button of the top bar, as one sheet behind one button ----
function closeMenu() { const m = $('pmenu'); if (m) m.hidden = true; $('pmenuBtn')?.setAttribute('aria-expanded', 'false'); }
function openMenu() {
  let m = $('pmenu');
  if (!m) { m = document.createElement('div'); m.id = 'pmenu'; document.body.append(m); m.onclick = e => { if (e.target === m) closeMenu(); }; }
  const sheet = document.createElement('div'); sheet.className = 'sheet'; sheet.setAttribute('role', 'menu');
  sheet.append(Object.assign(document.createElement('h2'), { textContent: 'Menu' }));
  for (const b of document.querySelectorAll('.bar .tools > button')) {
    if (b.id === 'pmenuBtn' || b.id === 'help' || b.hidden) continue;
    const row = document.createElement('button');
    row.type = 'button'; row.setAttribute('role', 'menuitem');
    row.textContent = b.getAttribute('aria-label') || b.textContent.trim();
    row.onclick = () => { closeMenu(); b.click(); };
    sheet.append(row);
  }
  if ('vibrate' in navigator) {
    const v = document.createElement('button'); v.type = 'button';
    const paint = () => { v.replaceChildren('Vibration', Object.assign(document.createElement('small'), { textContent: hapticsOn() ? 'On' : 'Off' })); };
    v.onclick = () => { try { localStorage.setItem(HAPTIC_KEY, hapticsOn() ? 'off' : 'on'); } catch { /* ignore */ } paint(); haptic('act'); };
    paint(); sheet.append(v);
  }
  const home = document.querySelector('.bar .brand');
  if (home) sheet.append(Object.assign(document.createElement('a'), { href: '/lobby/', textContent: 'Leave the table' }));
  const close = Object.assign(document.createElement('button'), { type: 'button', className: 'close', textContent: 'Close' });
  close.onclick = closeMenu;
  sheet.append(close);
  m.replaceChildren(sheet);
  m.hidden = false;
  $('pmenuBtn')?.setAttribute('aria-expanded', 'true');
}

// ---- The tools row: a few small buttons above the status line ----
/** buttons: [{ label, onClick, pressed? }] */
export function setTools(buttons) {
  const box = $('ptools');
  if (!box) return;
  box.replaceChildren(...buttons.filter(Boolean).map(b => {
    const el = document.createElement('button');
    el.type = 'button'; el.textContent = b.label;
    if (b.pressed !== undefined) el.setAttribute('aria-pressed', String(!!b.pressed));
    el.onclick = () => { haptic('tap'); b.onClick(); };
    return el;
  }));
}

// ---- The tray beside the action button: the tiles picked, and empty places still to fill ----
let trayKey = '';
/** tiles: elements to show. places: how many places the tray has in all (empty ones are drawn dashed). key: skip redraws. */
export function setTray(tiles, places = tiles.length, key = null) {
  const box = $('tray');
  if (!box) return;
  if (key !== null && key === trayKey) return;
  trayKey = key ?? '';
  const out = [...tiles];
  for (let i = tiles.length; i < places; i++) out.push(Object.assign(document.createElement('span'), { className: 'slot' }));
  box.replaceChildren(...out);
}

/** Lay the hand out: one row up to eight tiles, two rows above that. */
export function rackCols(n) {
  const cols = n <= 8 ? Math.max(n, 1) : Math.ceil(n / 2);
  $('rack')?.style.setProperty('--cols', String(cols));
}

// ---- Panels the player can hide or open: the other players' sets, the discards, the tips ----
// Each choice is kept on the device, and every tap is recorded (table_panel) so the team can see
// what phone players hide. The discards can also open full screen, with big tiles.
const PANEL_KEY = 'cm:phone-panels';
const panelState = (() => { try { return JSON.parse(localStorage.getItem(PANEL_KEY) || '{}'); } catch { return {}; } })();
export const panelOpen = name => panelState[name] !== false;
const PANELS = { players: 'Players', discards: 'Discards', tips: 'Tips' };
function setPanel(name, open, how = 'tap') {
  panelState[name] = open;
  try { localStorage.setItem(PANEL_KEY, JSON.stringify(panelState)); } catch { /* ignore */ }
  root.classList.toggle(`hide-${name}`, !open);
  for (const b of document.querySelectorAll(`[data-panel="${name}"]`)) b.setAttribute('aria-expanded', String(open));
  track('table_panel', { panel: name, open, how });
  for (const f of panelListeners) { try { f(name, open); } catch (e) { console.warn('[phone]', e); } }
}
const panelListeners = [];
/** Hide or open a panel from the table's own controls. */
export const showPanel = (name, open) => setPanel(name, open);
/** Call fn(name, open) when a panel is hidden or opened, so the table can redraw. */
export function onPanelChange(fn) { panelListeners.push(fn); }
for (const name of Object.keys(PANELS)) root.classList.toggle(`hide-${name}`, !panelOpen(name));

/** The header of a panel: a button that hides or opens it. */
function panelButton(name, label) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'pnl'; b.dataset.panel = name; b.dataset.track = `panel ${name}`;
  b.setAttribute('aria-expanded', String(panelOpen(name)));
  b.append(Object.assign(document.createElement('span'), { className: 'lbl', textContent: label }), Object.assign(document.createElement('i'), { 'aria-hidden': 'true' }));
  b.onclick = () => { haptic('tap'); setPanel(name, !panelOpen(name)); };
  return b;
}
/** Set the discards header: the summary line (a button that hides or opens the pool), then any
 *  extra small buttons (extras: [{ label, onClick, pressed? }]) and one that opens it full screen. */
export function setFloorHead(text, extras = []) {
  const note = $('floorNote');
  if (!note) return;
  let head = note.querySelector('.pnl');
  if (!head) { head = panelButton('discards', ''); note.replaceChildren(head); }
  head.querySelector('.lbl').textContent = text;
  const btns = extras.filter(Boolean).map(x => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pbtn'; b.textContent = x.label;
    if (x.pressed !== undefined) b.setAttribute('aria-pressed', String(!!x.pressed));
    b.onclick = () => { haptic('tap'); x.onClick(); };
    return b;
  });
  const big = document.createElement('button');
  big.type = 'button'; big.className = 'pbtn pbig'; big.dataset.track = 'panel discards full';
  big.setAttribute('aria-label', 'Show the discards full screen'); big.textContent = '⤢';
  big.onclick = () => { haptic('tap'); openDiscards(); };
  note.replaceChildren(head, ...btns, big);
}
/** Add the players toggle to the tools row's start (sets shown under each player, or names only). */
export const playersTool = () => ({ label: panelOpen('players') ? 'Hide sets' : 'Show sets', pressed: !panelOpen('players'), onClick: () => setPanel('players', !panelOpen('players')) });
/** The tips panel: shown or hidden from the tools row. */
export const tipsTool = () => ({ label: panelOpen('tips') ? 'Hide tips' : 'Show tips', pressed: !panelOpen('tips'), onClick: () => setPanel('tips', !panelOpen('tips')) });

// The discards full screen: a copy of the pool at a size you can read, grouped by player.
let fullDraw = null;
/** fn() returns the elements to show full screen; called again on each redraw while open. */
export function setDiscardsFull(fn) { fullDraw = fn; const s = $('pfull'); if (s && !s.hidden) paintFull(); }
function paintFull() { const body = $('pfull')?.querySelector('.body'); if (body && fullDraw) body.replaceChildren(...fullDraw()); }
function openDiscards() {
  let s = $('pfull');
  if (!s) {
    s = document.createElement('div'); s.id = 'pfull'; s.setAttribute('role', 'dialog'); s.setAttribute('aria-label', 'Discards');
    const head = document.createElement('header');
    const close = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Back to the table' });
    close.onclick = () => { s.hidden = true; track('table_panel', { panel: 'discards_full', open: false, how: 'tap' }); };
    head.append(Object.assign(document.createElement('h2'), { textContent: 'Discards' }), close);
    s.append(head, Object.assign(document.createElement('div'), { className: 'body' }));
    s.onclick = e => { if (e.target === s) close.click(); };
    document.body.append(s);
  }
  s.hidden = false;
  paintFull();
  track('table_panel', { panel: 'discards_full', open: true, how: 'tap' });
}

/** The status line turns gold while the table waits on this player. */
let wasMine = false;
export function myTurn(on, claiming = false) {
  root.classList.toggle('myturn', !!on);
  root.classList.toggle('claiming', !!on && claiming);
  if (on && !wasMine) haptic('turn');
  wasMine = !!on;
}

// ---- Seconds left, beside the status line ----
let clockId = 0, clockEnd = 0;
function tick() {
  const el = $('pclock');
  if (!el) return;
  const left = Math.max(0, Math.ceil((clockEnd - Date.now()) / 1000));
  el.textContent = String(left);
  el.classList.toggle('low', left <= 5);
}
export function clock(ms) {
  clockStop();
  if (!ms || ms > 120000) return;
  clockEnd = Date.now() + ms;
  tick();
  clockId = setInterval(tick, 250);
}
export function clockStop() { clearInterval(clockId); clockId = 0; const el = $('pclock'); if (el) { el.textContent = ''; el.classList.remove('low'); } }

// ---- Where players leave the table (for the team dashboard) ----
// The table reports its stage as play goes on; when the page is hidden or left, one table_exit
// event says where the player was: still loading, before their first discard, mid-hand (and how
// many turns in), between hands, or after the game ended. A player who comes back and leaves
// again sends another, marked with how many times they had left before. Desktop is recorded too,
// so phones can be compared with it.
const visit = { game: '', mode: '', stage: 'loading', hands: 0, turns: 0, start: Date.now(), left: 0, id: Math.random().toString(36).slice(2, 10) };
function track(name, props, unloading = false) {
  globalThis.cmTrack?.(name, { ...props, game: visit.game, layout: phone.on ? (root.classList.contains('turn') ? 'phone_sideways' : 'phone_upright') : 'desktop' }, unloading);
}
/** Say which table this is ('hk' or 'american') and how it is played ('bots', 'online', 'friends'...). */
export function tableVisit(game, mode) { visit.game = game; if (mode) visit.mode = mode; }
/** stage: 'dealing' | 'my_first_turn' | 'playing' | 'between_hands' | 'game_over'. */
export function tableStage(stage) {
  if (stage === 'playing' && visit.stage !== 'playing') visit.turns = 0;
  visit.stage = stage;
}
/** A turn of this player's was played (a discard): counts how far into the hand they got. */
export function tableTurn() { visit.turns++; if (visit.stage === 'my_first_turn' || visit.stage === 'dealing') visit.stage = 'playing'; }
/** A hand was finished. */
export function tableHand() { visit.hands++; visit.stage = 'between_hands'; }
let leftSinceShown = false;
function leave() {
  if (leftSinceShown) return;
  leftSinceShown = true;
  const stage = visit.stage === 'my_first_turn' || visit.stage === 'dealing' ? 'before_first_discard' : visit.stage === 'playing' ? 'mid_hand' : visit.stage;
  track('table_exit', { stage, mode: visit.mode, hands: visit.hands, turns: visit.turns, seconds: Math.round((Date.now() - visit.start) / 1000), times_left: visit.left, visit: visit.id }, true);
  visit.left++;
}
document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); else leftSinceShown = false; });
addEventListener('pagehide', leave);

// ---- Set up ----
const tools = document.querySelector('.bar .tools');
if (tools && !$('pmenuBtn')) {
  const b = document.createElement('button');
  b.id = 'pmenuBtn'; b.type = 'button'; b.textContent = '☰';
  b.setAttribute('aria-label', 'Menu'); b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
  b.onclick = () => ($('pmenu') && !$('pmenu').hidden ? closeMenu() : openMenu());
  tools.append(b);
}
upright.addEventListener('change', apply);
sideways.addEventListener('change', apply);
apply();
