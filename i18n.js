// The language switch: English, 简体中文, 廣東話.
//
// Pages are written in English. For the other two languages this file swaps each piece of text
// for its translation, looked up by the English text itself (lang/zh-Hans.js, lang/yue.js). It
// watches the page, so text that scripts add later is swapped as it arrives. Pictures are left
// alone. Text with no translation stays in English.
//
// A translation's key may hold numbered gaps for the parts that change: 'Starts in {0} min'.
// What fills a gap is translated too when the dictionary knows it (a month name, say), and is
// otherwise kept as it is (a number, a player's name).
//
// The choice is kept on this device ('cm:lang'). With no choice made, the browser's own language
// decides (see pickLanguage). i18n-boot.js makes the same choice before first paint.

export const LANGS = Object.freeze([
  { code: 'en', name: 'English', short: 'EN', tag: 'en' },
  { code: 'zh-Hans', name: '简体中文', short: '简体', tag: 'zh-Hans' },
  { code: 'yue', name: '廣東話', short: '廣東話', tag: 'yue-Hant-HK' },
]);
const KEY = 'cm:lang';
const CODES = LANGS.map((l) => l.code);

/** The language to show: the saved choice, else the first browser language we have, else English. */
export function pickLanguage(saved, browserLanguages = []) {
  if (CODES.includes(saved)) return saved;
  for (const raw of browserLanguages) {
    const l = String(raw).toLowerCase();
    if (/^(yue|zh-(hk|mo|tw|hant))/.test(l)) return 'yue';
    if (/^zh/.test(l)) return 'zh-Hans';
    if (/^en/.test(l)) return 'en';
  }
  return 'en';
}

const squash = (text) => text.replace(/\s+/g, ' ').trim();
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A dictionary ready for use: exact entries, and entries with gaps compiled to patterns
 * (longest first, so the most specific pattern wins).
 */
export function compile(dict, dateFormats = []) {
  const exact = new Map();
  const patterns = [];
  for (const [key, value] of Object.entries(dict)) {
    if (!/\{\d#?\}/.test(key)) { exact.set(squash(key), value); continue; }
    const order = [];
    const src = squash(key).split(/(\{\d#?\})/).map((part) => {
      const gap = /^\{(\d)(#?)\}$/.exec(part);
      if (!gap) return escapeRe(part);
      order.push(Number(gap[1]));
      return gap[2] ? '(\\d[\\d,.:]*)' : '(.+?)';
    }).join('');
    patterns.push({ re: new RegExp(`^${src}$`, 's'), order, value, size: key.length });
  }
  patterns.sort((a, b) => b.size - a.size);
  return { exact, patterns, formats: dateFormats };
}

// Dates and times, which reach the page already written out in English ("Tue, Dec 8", "3:00 AM").
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = { mon: '一', tue: '二', wed: '三', thu: '四', fri: '五', sat: '六', sun: '日' };
const MONTH = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
const month = (name) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
export function formats(code) {
  const week = code === 'yue' ? '星期' : '周';
  return [
    [/^(\d{1,2}):(\d{2})\s?(AM|PM)$/i, (m) => `${m[3].toUpperCase() === 'AM' ? '上午' : '下午'} ${m[1]}:${m[2]}`],
    [new RegExp(`^(mon|tue|wed|thu|fri|sat|sun)[a-z]*,? ${MONTH} (\\d{1,2})$`, 'i'), (m) => `${month(m[2])}月${m[3]}日 ${week}${DAYS[m[1].toLowerCase()]}`],
    [new RegExp(`^${MONTH} (\\d{4})$`, 'i'), (m) => `${m[2]}年${month(m[1])}月`],
    [new RegExp(`^${MONTH} (\\d{1,2})$`, 'i'), (m) => `${month(m[1])}月${m[2]}日`],
    [new RegExp(`^(\\d{1,2}) ${MONTH} (\\d{4})$`, 'i'), (m) => `${m[3]}年${month(m[2])}月${m[1]}日`],
  ];
}

/** `text` in the dictionary's language, or null when the dictionary has nothing for it. */
export function translate(text, compiled) {
  const key = squash(text);
  if (!key) return null;
  const hit = compiled.exact.get(key);
  if (hit !== undefined) return hit;
  for (const [re, write] of compiled.formats ?? []) { const m = re.exec(key); if (m) return write(m); }
  for (const { re, order, value } of compiled.patterns) {
    const m = re.exec(key);
    if (!m) continue;
    const parts = [];
    order.forEach((n, i) => { parts[n] = translate(m[i + 1], compiled) ?? m[i + 1]; });
    return value.replace(/\{(\d)\}/g, (_, n) => parts[Number(n)] ?? '');
  }
  return null;
}

// ---- The page ---------------------------------------------------------------------------------
const inBrowser = typeof document !== 'undefined';
const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
const SKIP = 'script,style,noscript,textarea,code,[data-no-i18n],[contenteditable]';
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

let current = 'en';
let compiled = null;
let watcher = null;
const sourceText = new WeakMap();   // text node -> its English
const sourceAttr = new WeakMap();   // element -> { attr: English }
const missing = new Set();
let titleSource = null;

export const language = () => current;

function swapText(node) {
  const parent = node.parentElement;
  if (!parent || parent.closest(SKIP)) return;
  const known = sourceText.get(node);
  // A script changed this text after we swapped it: what is there now is new English.
  const english = known && node.data === known.shown ? known.english : node.data;
  if (!squash(english)) return;
  let shown = english;
  if (compiled) {
    const t = translate(english, compiled);
    // Chinese is set without the spaces that separate English words from their neighbours.
    if (t !== null) shown = t;
    else if (/[A-Za-z]{2}/.test(english)) missing.add(squash(english));
  }
  sourceText.set(node, { english, shown });
  if (node.data !== shown) node.data = shown;
}

function swapAttrs(el) {
  if (el.closest(SKIP)) return;
  for (const attr of ATTRS) {
    if (!el.hasAttribute(attr)) continue;
    const value = el.getAttribute(attr);
    const store = sourceAttr.get(el) ?? {};
    const known = store[attr];
    const english = known && value === known.shown ? known.english : value;
    if (!squash(english)) continue;
    let shown = english;
    if (compiled) {
      const t = translate(english, compiled);
      if (t !== null) shown = t;
      else if (/[A-Za-z]{2}/.test(english)) missing.add(squash(english));
    }
    store[attr] = { english, shown };
    sourceAttr.set(el, store);
    if (value !== shown) el.setAttribute(attr, shown);
  }
}

function swapTree(root) {
  if (root.nodeType === Node.TEXT_NODE) { swapText(root); return; }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  swapAttrs(root);
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) swapText(n); else swapAttrs(n);
  }
}

function swapTitle() {
  if (titleSource === null || (document.title !== titleSource.shown)) titleSource = { english: document.title, shown: document.title };
  const t = compiled ? translate(titleSource.english, compiled) : null;
  titleSource.shown = t ?? titleSource.english;
  if (document.title !== titleSource.shown) document.title = titleSource.shown;
}

function watch() {
  if (watcher) return;
  watcher = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') swapText(r.target);
      else if (r.type === 'attributes') swapAttrs(r.target);
      else for (const n of r.addedNodes) swapTree(n);
    }
    swapTitle();
  });
  watcher.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

async function load(code) {
  if (code === 'en') return null;
  // A page with a lot of text of its own (the policy pages) names a folder holding one more
  // dictionary per language, so that text is not downloaded by every other page.
  const extra = inBrowser ? document.querySelector('meta[name="cm:lang-extra"]')?.content : null;
  const [mod, more] = await Promise.all([
    import(`/lang/${code}.js`),
    extra && /^\/[\w/-]+$/.test(extra) ? import(`${extra}/${code}.js`).catch(() => null) : null,
  ]);
  return compile(more ? { ...mod.default, ...more.default } : mod.default, formats(code));
}

/** Show the page in `code`, and (unless told not to) remember the choice on this device. */
export async function setLanguage(code, { remember = true } = {}) {
  if (!CODES.includes(code)) code = 'en';
  if (remember) { try { localStorage.setItem(KEY, code); } catch { /* storage blocked */ } }
  let next = null;
  try { next = await load(code); } catch (e) { console.warn('[i18n] language not loaded', e); code = 'en'; }
  current = code; compiled = next;
  const root = document.documentElement;
  root.lang = LANGS.find((l) => l.code === code).tag;
  root.dataset.lang = code;
  if (document.body) swapTree(document.body);
  swapTitle();
  if (code === 'en') { watcher?.disconnect(); watcher = null; } else watch();
  root.classList.remove('i18n-wait');
  for (const box of document.querySelectorAll('.lang-switch')) paintSwitch(box);
  document.dispatchEvent(new CustomEvent('language:change', { detail: { language: code } }));
}

// ---- The switch -------------------------------------------------------------------------------
function paintSwitch(box) {
  for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.lang === current));
  const now = box.querySelector('summary .lang-now');
  if (now) now.textContent = (LANGS.find((l) => l.code === current) ?? LANGS[0]).name;
}

const GLOBE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z"/></svg>';

/** One small globe button that opens a list of the three languages (visitors' rail and header). */
function languageMenu() {
  const box = document.createElement('details');
  box.className = 'lang-switch lang-menu';
  box.dataset.noI18n = '';
  const summary = document.createElement('summary');
  summary.setAttribute('aria-label', 'Language');
  summary.innerHTML = `${GLOBE}<span class="lang-now"></span><i aria-hidden="true"></i>`;
  const list = document.createElement('div');
  list.className = 'lang-menu-list';
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', 'Language');
  for (const l of LANGS) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.lang = l.code; b.lang = l.tag; b.textContent = l.name;
    b.addEventListener('click', () => { box.open = false; setLanguage(l.code); });
    list.append(b);
  }
  box.append(summary, list);
  if (inBrowser) {
    document.addEventListener('pointerdown', (e) => { if (box.open && !box.contains(e.target)) box.open = false; });
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && box.open) { box.open = false; summary.focus(); } });
  }
  paintSwitch(box);
  return box;
}

/** Three small buttons: EN, 简体, 廣東話. `full` shows the languages' whole names; `menu` is one
 *  globe button with a drop-down list instead. Signed-in players find the switch in Settings only
 *  (`keep`): every other switch hides once someone is signed in. */
export function languageSwitch({ full = false, menu = false, keep = false } = {}) {
  if (menu) return languageMenu();
  const box = document.createElement('div');
  box.className = full ? 'lang-switch lang-switch-full' : 'lang-switch';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Language');
  box.dataset.noI18n = '';
  for (const l of LANGS) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.lang = l.code; b.lang = l.tag;
    b.textContent = full ? l.name : l.short;
    b.title = l.name;
    b.addEventListener('click', () => setLanguage(l.code));
    box.append(b);
  }
  if (keep) box.classList.add('lang-keep');
  paintSwitch(box);
  return box;
}

const CSS = `
.lang-switch{display:inline-flex;gap:2px;padding:2px;border:1px solid #9fd5af45;border-radius:99px;background:#0b1c13cc}
.lang-switch button{min-height:40px;min-width:44px;padding:0 12px;border:0;border-radius:99px;background:transparent;color:#cfdccf;font:600 13px/1 Arial,Helvetica,"PingFang HK","Microsoft JhengHei","Noto Sans CJK TC",sans-serif;cursor:pointer;white-space:nowrap}
.lang-switch button:hover{color:#fff}
.lang-switch button[aria-pressed=true]{background:#F3EEDC;color:#14291E}
.lang-switch button:focus-visible{outline:3px solid #4BE653;outline-offset:2px}
.lang-switch-full{flex-wrap:wrap;border-radius:14px}
.lang-switch-full button{min-height:44px;padding:0 16px;font-size:15px}
html.signed-in .lang-switch:not(.lang-keep){display:none!important}
.lang-menu{position:relative;display:inline-block;padding:0;border:0;background:none}
.lang-menu summary{display:flex;align-items:center;gap:8px;min-height:40px;padding:0 12px;border:1px solid #9fd5af45;border-radius:12px;background:#0b1c13cc;color:#f1ebd8;font:600 14px/1 var(--font-ui,Arial,sans-serif);cursor:pointer;list-style:none;white-space:nowrap}
.lang-menu summary::-webkit-details-marker{display:none}
.lang-menu summary svg{color:#83e4aa;flex:none}
.lang-menu summary i{width:7px;height:7px;margin-left:auto;border:solid #b9c7bb;border-width:0 1.8px 1.8px 0;transform:translateY(-2px) rotate(45deg)}
.lang-menu summary:focus-visible{outline:3px solid #4BE653;outline-offset:2px}
.lang-menu-list{position:absolute;z-index:40;right:0;top:calc(100% + 6px);min-width:180px;display:grid;gap:2px;padding:6px;border-radius:12px;background:#132219;border:1px solid #cfe8d640;box-shadow:0 18px 50px #000b}
.lang-menu-list button{display:flex;align-items:center;justify-content:space-between;min-height:40px;padding:0 12px;border:0;border-radius:8px;background:transparent;color:#dfe6d6;font:500 15px var(--font-ui,Arial,sans-serif);cursor:pointer;text-align:left}
.lang-menu-list button:hover{background:#1f3d2c88}
.lang-menu-list button[aria-pressed=true]{background:#1f3d2c;color:#f1ebd8;font-weight:700}
.lang-menu-list button[aria-pressed=true]:after{content:'✓';color:#4BE653}
.footer-legal{flex-basis:100%;display:flex;flex-wrap:wrap;gap:4px 20px;font-size:13px}
.footer-legal a{color:#a1b5a4;min-height:32px;display:inline-flex;align-items:center}
.footer-legal a:hover{color:#e2f6e3;text-decoration:underline}
:root:not([data-lang=en]) body{font-family:var(--font-ui,Arial,Helvetica,"PingFang SC","PingFang HK","Microsoft YaHei","Microsoft JhengHei","Noto Sans CJK SC","Noto Sans CJK TC",sans-serif)}
`;

if (inBrowser) {
  const style = document.createElement('style');
  style.dataset.i18n = '';
  style.textContent = CSS;
  document.head.append(style);
  const start = () => {
    // Every page's footer carries the switch with the languages' full names.
    for (const slot of document.querySelectorAll('[data-lang-switch]')) if (!slot.firstChild) slot.append(languageSwitch({ full: true }));
    const footer = document.querySelector('.site-footer');
    if (footer && !footer.querySelector('.lang-switch')) footer.append(languageSwitch({ full: true }));
    return setLanguage(pickLanguage(read(), navigator.languages ?? [navigator.language]), { remember: false });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
  // The choice made in another tab follows here.
  addEventListener('storage', (e) => { if (e.key === KEY && e.newValue && e.newValue !== current) setLanguage(e.newValue, { remember: false }); });
  // For checking coverage: the English text this page showed with no translation.
  globalThis.cloudMahjongI18n = { missing, setLanguage, language };
}
