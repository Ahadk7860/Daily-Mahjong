// The phone table shell, shared by the Hong Kong and American tables (see phone.css).
// An upright phone gets html.phone: the table becomes one column with big hand tiles, one status
// line, one large action button and a tray that shows the tiles picked. This file owns the parts
// both games share: when the layout is on, the menu sheet, the tools row, the tray, the countdown
// and the small buzz on a tap. Each table draws its own tiles.

const params = new URLSearchParams(location.search);
const forced = params.get('phone');                      // ?phone=1 or ?phone=0, for tests
const mq = matchMedia('(orientation:portrait) and (max-width:700px)');
const root = document.documentElement;
const $ = id => document.getElementById(id);
const listeners = [];

export const phone = { on: false };

function apply() {
  const on = forced === '1' ? true : forced === '0' ? false : mq.matches;
  if (on === phone.on) return;
  phone.on = on;
  root.classList.toggle('phone', on);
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
export function rackCols(n) { $('rack')?.style.setProperty('--cols', String(n <= 8 ? Math.max(n, 1) : Math.ceil(n / 2))); }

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

// ---- Set up ----
const tools = document.querySelector('.bar .tools');
if (tools && !$('pmenuBtn')) {
  const b = document.createElement('button');
  b.id = 'pmenuBtn'; b.type = 'button'; b.textContent = '☰';
  b.setAttribute('aria-label', 'Menu'); b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
  b.onclick = () => ($('pmenu') && !$('pmenu').hidden ? closeMenu() : openMenu());
  tools.append(b);
}
mq.addEventListener('change', apply);
apply();
