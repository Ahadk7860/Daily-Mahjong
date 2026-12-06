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

function keepEdges(original, translated) {
  // Keep the spaces around a piece of text, which lay it out next to its neighbours.
  const lead = /^\s*/.exec(original)[0] ? ' ' : '';
  const tail = /\s*$/.exec(original)[0] ? ' ' : '';
  return lead + translated + tail;
}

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
    if (t !== null) shown = keepEdges(english, t);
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
  const mod = await import(`/lang/${code}.js`);
  return compile(mod.default, formats(code));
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
}

/** Three small buttons: EN, 简体, 廣東話. `full` shows the languages' whole names. */
export function languageSwitch({ full = false } = {}) {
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
:root:not([data-lang=en]) body{font-family:Arial,Helvetica,"PingFang SC","PingFang HK","Microsoft YaHei","Microsoft JhengHei","Noto Sans CJK SC","Noto Sans CJK TC",sans-serif}
`;

if (inBrowser) {
  const style = document.createElement('style');
  style.dataset.i18n = '';
  style.textContent = CSS;
  document.head.append(style);
  const start = () => {
    // Every page's footer carries the switch with the languages' full names.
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
