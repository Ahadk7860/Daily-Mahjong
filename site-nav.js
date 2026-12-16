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
import { isGuestName } from '/account/form-model.js';
import { avatarImg } from '/account/avatar.js';
import { languageSwitch } from '/i18n.js';
import { ICON_ART, artIcon } from '/lib/icons.js';
import { isSelfMember, memberBadge, rimAvatar } from '/lib/member-badge.js';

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
  { href: '/lobby/', label: 'Play', icon: 'play' },
  { href: '/tournaments/', label: 'Tournaments', icon: 'tournaments' },
  { href: '/learn/', label: 'Learn', icon: 'learn' },
  { href: '/settings/', label: 'Settings', icon: 'settings' },
];

// Rows only signed-in players see, placed after Tournaments.
const MEMBER_PAGES = [
  { href: '/friends/', label: 'Friends', icon: 'friends' },
  { href: '/inbox/', label: 'Mailbox', count: true, icon: 'inbox' },
];

// A returning player's last profile (kept by account-ui.js), so the rail draws signed in at once
// instead of flashing the visitor's rows until sign-in has loaded. Checked against the saved session.
function lastPlayer() {
  try {
    if (localStorage.getItem('cm:home') !== '1') return null;
    const last = JSON.parse(localStorage.getItem('cm:last-profile'));
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!/^sb-.+-auth-token$/.test(key)) continue;
      const saved = JSON.parse(localStorage.getItem(key));
      if (last && saved?.user?.id === last.id && saved.user.is_anonymous !== true) return last;
    }
  } catch { /* storage blocked */ }
  return null;
}
let profile = lastPlayer();
let signedIn = Boolean(profile);
let account = null;
// The unread count from the last page, so the badge does not vanish and come back on every click.
const UNREAD = 'cm:unread';
let unread = (() => {
  try { const saved = JSON.parse(localStorage.getItem(UNREAD)); return profile && saved?.id === profile.id ? Number(saved.n) || 0 : 0; } catch { return 0; }
})();
let rail = null;

// ---- The side rail (master plan, phase 4) ----------------------------------------------------
// On screens 900 px and wider the rail replaces the header and the status line; phones keep the
// header and its drawer.

const ICONS = {
  home: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>',
  play: '<rect x="5" y="3.5" width="9" height="12.5" rx="1.8"/><path d="M10 8v12.5h9.5V8.6"/><path d="M14 8h5.5"/>',
  tournaments: '<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v1.5A3.5 3.5 0 0 0 7.5 11M17 6h3v1.5A3.5 3.5 0 0 1 16.5 11M12 14v4M8 20.5h8"/>',
  learn: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5zM20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z"/>',
  friends: '<circle cx="9" cy="8.5" r="3.5"/><path d="M3 20c.6-3.4 3-5.5 6-5.5s5.4 2.1 6 5.5"/><circle cx="17" cy="9.5" r="2.6"/><path d="M16 14.6c2.6-.2 4.5 1.6 5 4.4"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  person: '<circle cx="12" cy="8.5" r="4"/><path d="M4.5 20.5c.8-4 3.8-6.5 7.5-6.5s6.7 2.5 7.5 6.5"/>',
};
// Rail and menu names for the illustrated icons (lib/icons.js); anything else keeps its line icon.
const ART = { home: 'home', play: 'tiles', tournaments: 'tournaments', learn: 'learn', friends: 'friends',
  bell: 'bell', settings: 'settings', inbox: 'bell' };
const icon = (name) => {
  const span = document.createElement('span');
  if (ART[name] && ICON_ART[ART[name]]) {
    span.className = 'rail-icon is-art';
    span.setAttribute('aria-hidden', 'true');
    span.append(artIcon(ART[name], 28));
    return span;
  }
  span.className = 'rail-icon';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return span;
};

// The sign-up page, and back to this page afterwards (the front page sends people on to Play).
const joinUrl = (kind) => {
  const back = location.pathname === '/' ? '' : `next=${encodeURIComponent(location.pathname + location.search)}`;
  return `/join/?${[kind === 'login' ? 'mode=login' : '', back].filter(Boolean).join('&')}`.replace(/\?$/, '');
};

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
  const headerLang = languageSwitch({ menu: true });
  headerLang.classList.add('lang-header');
  // Phones: Sign up and Log in sit in the header's top right for visitors (site-nav.css hides
  // them once signed in, and at 900 px and wider where the rail has them).
  const headerAuth = el('div', { class: 'header-auth' },
    el('a', { class: 'button button-jade', href: joinUrl('signup') }, 'Sign up'),
    el('a', { class: 'button button-outline', href: joinUrl('login') }, 'Log in'));
  const brand = header.querySelector(':scope > .brand');
  if (brand && !brand.querySelector('.brand-name')) brand.append(el('span', { class: 'brand-name' }, 'Cloud Mahjong'));
  header.append(headerLang, mailLink, headerAuth, toggle);
  // On wide screens the switch sits with Log in / Sign up, where the header has them.
  const accountNav = header.querySelector('.account-nav');
  if (accountNav) { const wide = languageSwitch({ menu: true }); wide.classList.add('lang-wide'); accountNav.prepend(wide); }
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
      el('a', { class: 'site-menu-brand', href: '/lobby/', 'aria-label': 'Cloud Mahjong: Play' },
        el('span', {}, 'Cloud Mahjong'))),
    el('div', { class: 'site-menu-scroll' },
      el('nav', { 'aria-label': 'Menu' }, rows),
      el('div', { class: 'site-menu-lang' }, languageSwitch({ menu: true })),
      el('p', { class: 'site-menu-legal' },
        el('a', { href: '/contact/' }, 'Help'), el('a', { href: '/legal/' }, 'Policies'))),
    foot);
  const menu = el('dialog', { class: 'site-menu', id: 'site-menu', 'aria-label': 'Menu' }, closeButton, panel);
  document.body.append(menu);
  let rowsKey = null;
  function renderRows() {
    const key = JSON.stringify([signedIn, unread]);
    if (key === rowsKey) return;
    rowsKey = key;
    const pages = signedIn ? [...PAGES.slice(0, 2), ...MEMBER_PAGES, ...PAGES.slice(2)] : PAGES;
    rows.replaceChildren(...pages.map((p) => el('li', {},
      el('a', { href: p.href, 'aria-current': here.startsWith(p.href) ? 'page' : null },
        icon(p.icon),
        el('b', {}, p.label, p.count ? el('i', { 'aria-label': unread ? `${unread} unread` : null }, unread ? String(unread) : '') : null)))));
  }
  function renderMail() {
    mailCount.textContent = unread ? (unread > 99 ? '99+' : String(unread)) : '';
    mailLink.setAttribute('aria-label', unread ? `Mailbox, ${unread} unread` : 'Mailbox');
    renderRows();
    rail?.render();
  }
  // Asks the account how many letters are unread. Quietly gives up: the menu must never break
  // because the mailbox could not be reached.
  async function countMail() {
    if (!signedIn) { unread = 0; try { localStorage.removeItem(UNREAD); } catch { /* storage blocked */ } return renderMail(); }
    if (!account?.friends) return renderMail();      // sign-in still loading: keep the last count
    try { unread = Number(await account.friends.unreadCount()) || 0; } catch { return; }
    try { localStorage.setItem(UNREAD, JSON.stringify({ id: account.auth.state().user?.id, n: unread })); } catch { /* storage blocked */ }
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
      const member = isSelfMember(profile?.id);
      const pic = avatarImg(profile?.avatar, { size: 44, user: profile?.id });
      const link = el('a', { class: 'site-menu-account', href: named ? `/profile/?u=${encodeURIComponent(profile.displayName)}` : '/account/' },
        pic,
        el('span', {}, el('b', {}, named ? profile.displayName : 'Pick your username', member && named ? memberBadge() : null),
          el('small', {}, member ? 'Your profile · Member' : named ? 'Your profile' : 'Account')),
        el('span', { 'aria-hidden': 'true' }, '›'));
      rimAvatar(pic, member);
      foot.replaceChildren(link);
    } else {
      foot.replaceChildren(
        el('a', { class: 'button button-jade', href: joinUrl('signup') }, 'Sign up'),
        el('a', { class: 'button button-outline', href: joinUrl('login') }, 'Log in'));
    }
  }
  document.addEventListener('account:change', (event) => {
    const { state, profile: next, account: client } = event.detail ?? {};
    signedIn = Boolean(state?.signedIn && !state.isGuest);
    account = client ?? account;
    document.documentElement.classList.toggle('signed-in', signedIn);
    document.documentElement.classList.toggle('cm-in', signedIn);
    // The front page reads this to send returning players straight to Home.
    try { if (signedIn) localStorage.setItem('cm:home', '1'); else localStorage.removeItem('cm:home'); } catch { /* storage blocked */ }
    // On the front page, a confirmed sign-in the instant check missed still goes to Home.
    if (signedIn && !state.cached) globalThis.cmToHome?.();
    profile = signedIn ? next ?? null : null;
    renderFoot();
    rail?.render();
    countMail();
  });
  // Your membership came in (or changed): the gold rim and the badge follow.
  document.addEventListener('account:member', () => { renderFoot(); rail?.render(); });
  document.addEventListener('account:profile', (event) => {
    if (event.detail?.profile) { profile = event.detail.profile; renderFoot(); rail?.render(); }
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
    rail?.tonight(now);
    if (line) line.classList.toggle('is-live', now.live);
  }
  tick();
  setInterval(() => { if (!document.hidden) tick(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  rail = buildRail();
}

function buildRail() {
  const wide = matchMedia('(min-width:900px)');
  const nav = el('ul', { class: 'rail-rows' });
  const tonightText = el('b');
  const tonightDetail = el('small');
  const tonight = el('a', { class: 'rail-tonight', href: '/tournaments/' },
    el('i', { 'aria-hidden': 'true' }), el('span', {}, tonightText, tonightDetail));
  // The membership's free trial, in gold, for anyone who is not a member yet.
  const trial = el('a', { class: 'rail-trial', href: `/welcome/?offer&next=${encodeURIComponent(location.pathname + location.search)}`, title: 'Free trial: AI coach and every tournament, first week free' },
    el('img', { src: '/assets/profile/gold-tile-fa.87501ca0.webp', alt: '', width: '32', height: '32' }),
    el('span', { class: 'rail-label' }, 'Free trial'));
  const foot = el('div', { class: 'rail-foot' });
  const aside = el('aside', { class: 'site-rail', 'aria-label': 'Site' },
    el('a', { class: 'rail-brand', href: '/lobby/', 'aria-label': 'Cloud Mahjong: Play' },
      el('img', { src: '/assets/branding/c2/logo-160.d35c7ce938.png', alt: '', width: '160', height: '160' }),
      el('span', {}, 'Cloud Mahjong')),
    el('nav', { 'aria-label': 'Main' }, nav),
    trial,
    foot);
  document.body.prepend(aside);
  const apply = () => document.documentElement.classList.toggle('has-rail', wide.matches);
  apply();
  wide.addEventListener('change', apply);

  const row = (href, label, name, extra) => el('li', {},
    el('a', { href, 'aria-current': here.startsWith(href) ? 'page' : null, title: label },
      icon(name), el('span', { class: 'rail-label' }, label), extra ?? null));

  // Drawing the rail again recreates its pictures, which blink while they decode: only redraw
  // when something it shows has changed (sign-in reports the same player several times).
  let drawn = null;
  function render() {
    const member = signedIn && isSelfMember(profile?.id);
    const key = JSON.stringify([signedIn, profile?.displayName, profile?.avatar, unread, Boolean(globalThis.dailyMahjongAccount), member]);
    if (key === drawn) return;
    drawn = key;
    // Signed-out visitors and the front page never see it: Sign up is the only ask there.
    trial.hidden = !signedIn || member || location.pathname === '/' || location.pathname.startsWith('/welcome/');
    const pages = [
      ['/lobby/', 'Play', 'play'],
      ['/tournaments/', 'Tournaments', 'tournaments'],
      ['/learn/', 'Learn', 'learn'],
    ];
    nav.replaceChildren(...pages.map(([href, label, name]) => row(href, label, name)));
    addPlayMenu(nav.querySelector('a[href="/lobby/"]'));
    const account = globalThis.dailyMahjongAccount;
    if (signedIn) {
      const named = profile && !isGuestName(profile.displayName);
      const count = unread ? el('b', { class: 'rail-count' }, unread > 99 ? '99+' : String(unread)) : null;
      const tool = (href, label, name, extra) => el('a', { class: 'rail-tool', href, title: label, 'aria-label': label,
        'aria-current': here.startsWith(href) ? 'page' : null }, icon(name), extra ?? null);
      const pic = avatarImg(profile?.avatar, { size: 34, user: profile?.id });
      const me = el('a', { class: member ? 'rail-me is-member' : 'rail-me', href: named ? `/profile/?u=${encodeURIComponent(profile.displayName)}` : '/account/',
        title: member ? 'Your profile · Cloud Mahjong member' : 'Your profile' },
        pic,
        el('span', { class: 'rail-label' }, named ? profile.displayName : 'Pick your username', member && named ? memberBadge() : null));
      rimAvatar(pic, member);
      foot.replaceChildren(
        me,
        el('div', { class: 'rail-tools' },
          tool('/friends/', 'Friends', 'friends'),
          tool('/inbox/', unread ? `Messages and alerts, ${unread} unread` : 'Messages and alerts', 'bell', count),
          tool('/settings/', 'Settings', 'settings')));
    } else {
      foot.replaceChildren(
        el('div', { class: 'rail-lang' }, languageSwitch({ menu: true })),
        el('a', { class: 'button button-jade rail-signup', href: joinUrl('signup') }, 'Sign up'),
        el('a', { class: 'button button-outline rail-login', href: joinUrl('login') }, 'Log in'),
        // Middle widths have no room for two buttons: one icon that opens the same page.
        el('a', { class: 'rail-tool rail-signin', href: joinUrl('login'), title: 'Log in or sign up', 'aria-label': 'Log in or sign up' }, icon('person')));
    }
  }
  // Play opens a small menu beside the rail, like chess.com's: on hover with a mouse, on focus
  // with the keyboard, and on the first tap on a touch screen (the second tap goes to the page).
  function addPlayMenu(link) {
    if (!link) return;
    const li = link.parentElement;
    li.classList.add('rail-has-fly');
    const item = (href, label, art, line) => el('li', {},
      el('a', { href }, artIcon(art, 36), el('span', {}, el('b', {}, label), el('small', {}, line))));
    // The game last picked on the Play page (Hong Kong unless they chose American there).
    let am = false;
    try { am = localStorage.getItem('cm:game') === 'american'; } catch { /* private mode */ }
    const fly = el('div', { class: 'rail-fly', id: 'rail-play-menu' },
      el('ul', {},
        item(am ? '/american/play/?new' : '/play/?quick', 'Play online', 'online', am ? 'A table with people, ready in seconds' : 'Matched by rating, ready in seconds'),
        item(am ? '/american/play/' : '/play/', 'Play bots', 'bots', 'Practice any time, easy to master'),
        item(am ? '/tournaments/?game=american' : '/tournaments/', 'Tournaments', 'tournaments', am ? 'The American arena, free entry' : 'Nightly 7, free every night'),
        item(am ? '/lobby/?game=hong-kong' : '/lobby/?game=american', am ? 'Hong Kong Mahjong' : 'American Mahjong', 'tiles',
          am ? 'Switch to the Hong Kong game' : 'Switch to the American game')));
    li.append(fly);
    link.setAttribute('aria-controls', 'rail-play-menu');
    link.setAttribute('aria-haspopup', 'true');
    let touched = false;
    link.addEventListener('pointerdown', (event) => { touched = event.pointerType === 'touch'; });
    link.addEventListener('click', (event) => {
      if (touched && !li.classList.contains('is-open')) { event.preventDefault(); li.classList.add('is-open'); }
    });
    document.addEventListener('pointerdown', (event) => { if (!li.contains(event.target)) li.classList.remove('is-open'); });
    li.addEventListener('keydown', (event) => { if (event.key === 'Escape') { li.classList.remove('is-open'); link.focus(); link.blur(); } });
  }

  function setTonight(now) {
    tonightText.textContent = 'Nightly 7';
    tonightDetail.textContent = now.live ? `Live · ${now.detail.toLowerCase()}` : now.detail;
    tonight.classList.toggle('is-live', now.live);
    tonight.title = `${now.text} · ${now.detail}`;
  }
  render();
  try { setTonight(eventLine(new Date())); } catch { /* no time zones: the row keeps its label */ }
  return { render, tonight: setTonight };
}

