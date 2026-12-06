// The menu and the status line shared by every page with a .site-header.
//
// Every width has one button at the left of the header: two mahjong tiles, ivory over green,
// that cross into an X. It opens a side panel with tonight's event, the main pages, and the
// account at the bottom. Under 900 px the header's links and Log in / Sign up give way to it;
// at 900 px and wider the links stay in the header beside it. The status line under the header says when tonight's
// tournament is, in the visitor's own time.
//
// Sign-in belongs to account-ui.js; this file only follows its `account:change` event.

import { eventLine } from '/site-nav-model.js';
import { avatarTile, isGuestName } from '/account/form-model.js';
import { languageSwitch } from '/i18n.js';

const header = document.querySelector('.site-header');

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
};
const tiles = () => [el('i', { class: 't', 'aria-hidden': 'true' }), el('i', { class: 'b', 'aria-hidden': 'true' })];

const here = location.pathname.replace(/index\.html$/, '');
const PAGES = [
  { href: '/play/', label: 'Play' },
  { href: '/tournaments/', label: 'Tournaments' },
  { href: '/learn/', label: 'Learn' },
  { href: '/settings/', label: 'Settings' },
];

// Rows only signed-in players see, placed after Tournaments.
const MEMBER_PAGES = [
  { href: '/friends/', label: 'Friends' },
  { href: '/inbox/', label: 'Mailbox', count: true },
];

let signedIn = false;
let profile = null;
let account = null;
let unread = 0;

if (header) {
  // ---- The button -------------------------------------------------------------------------
  const toggle = el('button', { class: 'menu-toggle', type: 'button', 'aria-haspopup': 'dialog',
    'aria-expanded': 'false', 'aria-controls': 'site-menu', 'aria-label': 'Menu' }, tiles());
  // The envelope: shown to signed-in players (site-nav.css), with the number of unread letters.
  const mailCount = el('b');
  const mailLink = el('a', { class: 'mail-link', href: '/inbox/', 'aria-label': 'Mailbox' },
    mailCount);
  mailLink.insertAdjacentHTML('afterbegin', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7.5 8.5 6 8.5-6"/></svg>');
  // The language switch. On phones it shows for visitors only; signed-in players get the envelope
  // there and find the switch in the menu and the footer.
  const headerLang = languageSwitch();
  headerLang.classList.add('lang-header');
  header.append(headerLang, mailLink, toggle);
  // On wide screens the switch sits with Log in / Sign up, where the header has them.
  const accountNav = header.querySelector('.account-nav');
  if (accountNav) { const wide = languageSwitch(); wide.classList.add('lang-wide'); accountNav.prepend(wide); }
  // The envelope joins the account button there too, so the header stays one row. Left loose in
  // a three-column header grid, it wrapped onto a second row under the logo. account-ui.js
  // redraws that group on every sign-in change, so the envelope is put back after each redraw.
  if (accountNav) {
    const wideMail = matchMedia('(min-width:900px)');
    const placeMail = () => {
      if (!wideMail.matches) { if (mailLink.parentNode !== header) headerLang.after(mailLink); return; }
      if (mailLink.parentNode === accountNav) return;
      const button = [...accountNav.children].find((node) => node.matches('.button'));
      accountNav.insertBefore(mailLink, button ?? null);
    };
    placeMail();
    wideMail.addEventListener('change', placeMail);
    new MutationObserver(placeMail).observe(accountNav, { childList: true });
  }

  // ---- The panel --------------------------------------------------------------------------
  const closeButton = el('button', { class: 'menu-toggle menu-close', type: 'button', 'aria-label': 'Close menu' }, tiles());
  const eventText = el('b');
  const eventDetail = el('span');
  const eventLabel = el('p', { class: 'site-menu-eyebrow' }, 'TONIGHT');
  const eventButton = el('a', { class: 'button button-jade', href: '/tournaments/' }, 'Join tonight');
  const foot = el('div', { class: 'site-menu-foot' });
  const rows = el('ul', { class: 'site-menu-rows' });
  // The dialog covers the screen and dims it; the panel inside slides in from the left. The X sits
  // outside the panel, exactly over the header's button, so the two tiles seem to cross in place
  // while the panel arrives underneath them.
  const panel = el('div', { class: 'site-menu-panel' },
    el('div', { class: 'site-menu-top' },
      el('a', { class: 'site-menu-brand', href: '/', 'aria-label': 'Cloud Mahjong home' },
        el('span', {}, 'Cloud Mahjong'))),
    el('div', { class: 'site-menu-scroll' },
      el('section', { class: 'site-menu-event', 'aria-label': 'Tonight’s tournament' },
        eventLabel, el('p', { class: 'site-menu-event-text' }, eventText, eventDetail), eventButton),
      el('nav', { 'aria-label': 'Menu' }, rows),
      el('div', { class: 'site-menu-lang' }, languageSwitch({ full: true }))),
    foot);
  const menu = el('dialog', { class: 'site-menu', id: 'site-menu', 'aria-label': 'Menu' }, closeButton, panel);
  document.body.append(menu);
  function renderRows() {
    const pages = signedIn ? [...PAGES.slice(0, 2), ...MEMBER_PAGES, ...PAGES.slice(2)] : PAGES;
    rows.replaceChildren(...pages.map((p) => el('li', {},
      el('a', { href: p.href, 'aria-current': here.startsWith(p.href) ? 'page' : null },
        el('b', {}, p.label, p.count ? el('i', { 'aria-label': unread ? `${unread} unread` : null }, unread ? String(unread) : '') : null),
        el('span', { 'aria-hidden': 'true' }, '›')))));
  }
  function renderMail() {
    mailCount.textContent = unread ? (unread > 99 ? '99+' : String(unread)) : '';
    mailLink.setAttribute('aria-label', unread ? `Mailbox, ${unread} unread` : 'Mailbox');
    renderRows();
  }
  // Asks the account how many letters are unread. Quietly gives up: the menu must never break
  // because the mailbox could not be reached.
  async function countMail() {
    if (!signedIn || !account?.friends) { unread = 0; return renderMail(); }
    try { unread = Number(await account.friends.unreadCount()) || 0; } catch { unread = 0; }
    renderMail();
  }
  renderRows();
  document.addEventListener('mail:changed', countMail);

  let closing = null;
  const isOpen = () => menu.open && !closing;
  function open() {
    if (menu.open) return;
    tick();
    renderFoot();
    // Put the X where the header's button is. Scrolled out of view, it takes the top-left corner.
    const at = toggle.getBoundingClientRect();
    const seen = at.width > 0 && at.top >= 0 && at.bottom <= innerHeight;
    menu.style.setProperty('--menu-x', `${seen ? Math.round(at.left) : 12}px`);
    menu.style.setProperty('--menu-y', `${seen ? Math.round(at.top) : 12}px`);
    menu.showModal();
    toggle.setAttribute('aria-expanded', 'true');
    document.documentElement.classList.add('menu-open');
    // The next frame, so the panel slides and the tiles cross instead of jumping.
    requestAnimationFrame(() => menu.classList.add('is-open'));
  }
  function close({ instant = false } = {}) {
    if (!isOpen()) return;
    menu.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    document.documentElement.classList.remove('menu-open');
    const finish = () => { clearTimeout(closing); closing = null; if (menu.open) menu.close(); };
    const still = instant || matchMedia('(prefers-reduced-motion:reduce)').matches;
    if (still) { closing = 0; return finish(); }
    closing = setTimeout(finish, 320);      // a little longer than the slide
  }
  toggle.addEventListener('click', () => (isOpen() ? close() : open()));
  closeButton.addEventListener('click', () => close());
  // Escape: slide shut instead of vanishing.
  menu.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  // A tap on the dimmed page beside the panel.
  menu.addEventListener('click', (event) => { if (event.target === menu) close(); });
  // A link to a part of this same page: close first so the page can scroll there.
  menu.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href]');
    if (link && new URL(link.href).pathname === location.pathname) close({ instant: true });
  });
  // Turning a phone or widening the window past the point where the links fit.

  // ---- The account, at the bottom of the panel ------------------------------------------------
  function renderFoot() {
    const account = globalThis.dailyMahjongAccount;
    const openSheet = (kind) => () => { close({ instant: true }); account?.open(kind); };
    if (signedIn) {
      const named = profile && !isGuestName(profile.displayName);
      foot.replaceChildren(el('a', { class: 'site-menu-account', href: '/account/' },
        el('img', { src: `/tiles/${avatarTile(profile?.avatar)}.webp`, alt: '', width: '100', height: '125' }),
        el('span', {}, el('b', {}, named ? profile.displayName : 'Pick your table name'), el('small', {}, 'Account')),
        el('span', { 'aria-hidden': 'true' }, '›')));
    } else {
      // Pages without the sign-in sheet (the guides) send the visitor to the Account page.
      if (!account) {
        foot.replaceChildren(
          el('a', { class: 'button button-outline', href: '/account/' }, 'Log in'),
          el('a', { class: 'button button-ivory', href: '/account/' }, 'Sign up'));
        return;
      }
      foot.replaceChildren(
        el('button', { class: 'button button-outline', type: 'button', onclick: openSheet('login') }, 'Log in'),
        el('button', { class: 'button button-ivory', type: 'button', onclick: openSheet('signup') }, 'Sign up'));
    }
  }
  document.addEventListener('account:change', (event) => {
    const { state, profile: next, account: client } = event.detail ?? {};
    signedIn = Boolean(state?.signedIn && !state.isGuest);
    account = client ?? account;
    document.documentElement.classList.toggle('signed-in', signedIn);
    // The front page reads this to send returning players straight to Home.
    try { if (signedIn) localStorage.setItem('cm:home', '1'); else localStorage.removeItem('cm:home'); } catch { /* storage blocked */ }
    profile = signedIn ? next ?? null : null;
    renderFoot();
    countMail();
  });
  document.addEventListener('account:profile', (event) => {
    if (event.detail?.profile) { profile = event.detail.profile; renderFoot(); }
  });
  renderFoot();

  // ---- Tonight, in the panel and in the status line under the header --------------------------
  const line = document.querySelector('.status-line');
  const lineText = line?.querySelector('[data-status-text]');
  function tick() {
    let now;
    try { now = eventLine(new Date()); } catch { return; }    // a browser without time zones keeps the plain text
    eventLabel.textContent = now.live ? 'LIVE NOW' : 'TONIGHT';
    eventText.textContent = now.live ? 'Nightly 7 is live' : now.text;
    eventDetail.textContent = now.detail;
    eventButton.textContent = now.live ? 'Go to the tournament' : 'Join tonight';
    if (lineText) lineText.textContent = `${now.text} · ${now.detail}`;
    if (line) line.classList.toggle('is-live', now.live);
  }
  tick();
  setInterval(() => { if (!document.hidden) tick(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
}
