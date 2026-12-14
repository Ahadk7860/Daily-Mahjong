// The Mailbox page: friend requests, table invites, special events and results.

import { el, setStatus, hasSavedSession } from '/account/dom.js';
import { avatarImg } from '/account/avatar.js';
import { mailView, ago, friendMessage } from '/friends/model.js';
import { readCache, writeCache } from '/account/page-cache.js';

const root = document.querySelector('#inbox-root');
let account = null;
let shown = null;
let letters = [];
let status = null;

const state = (title, text, ...actions) => root.replaceChildren(el('section', { class: 'acct-card acct-state' },
  el('h2', {}, title), el('p', {}, text), actions.length ? el('div', { class: 'acct-state-actions' }, actions) : null));

function letter(m) {
  const view = mailView(m);
  const picture = m.from
    ? avatarImg(m.from.avatar, { size: 56, lazy: true, user: m.from.id })
    : el('span', { class: 'mail-house', lang: 'zh-HK', 'aria-hidden': 'true' }, '東');
  const actions = view.actions.map((a) => {
    const cls = `button ${a.primary ? 'button-jade' : 'button-quiet'}`;
    if (a.href) return el('a', { class: cls, href: a.href }, a.text);
    const b = el('button', { class: cls, type: 'button' }, a.text);
    b.addEventListener('click', async () => {
      const accept = a.kind === 'accept';
      b.disabled = true;
      try {
        // Drawn from the last visit's copy: sign-in may still be loading.
        account ??= await globalThis.dailyMahjongAccount?.ensure();
        if (!account) throw new Error('Sign-in did not load.');
        await account.friends.answer(m.data.request_id, accept);
        await load(); render();
        setStatus(status, 'ok', accept ? `You and ${m.from?.displayName ?? 'they'} are now friends.` : 'Request declined. They are not told.');
        document.dispatchEvent(new CustomEvent('mail:changed'));
      } catch (error) {
        console.error('[inbox]', error);
        b.disabled = false;
        setStatus(status, 'error', friendMessage(error));
      }
    });
    return b;
  });
  return el('li', { class: view.unread ? 'is-unread' : null }, picture, el('div', {},
    el('p', { class: 'mail-tag' }, view.tag, view.unread ? ' · New' : '', el('span', {}, ago(m.createdAt))),
    el('h3', {}, view.title),
    view.body ? el('p', { class: 'mail-body' }, view.body) : null,
    view.note ? el('p', { class: 'mail-note' }, view.note) : null,
    actions.length ? el('div', { class: 'mail-actions' }, actions) : null));
}

function render() {
  status = el('p', { class: 'acct-status', role: 'status' });
  if (!letters.length) {
    root.replaceChildren(status, el('section', { class: 'acct-card acct-state' },
      el('h2', {}, 'Nothing here yet.'),
      el('p', {}, 'Friend requests, table invites and special events will arrive here.'),
      el('div', { class: 'acct-state-actions' }, el('a', { class: 'button button-outline', href: '/friends/' }, 'Add a friend'))));
    return;
  }
  const open = letters.filter((m) => mailView(m).actions.some((a) => a.kind)).length;
  const counts = Object.fromEntries(FILTERS.map(([id]) => [id, letters.filter((m) => inFilter(m, id)).length]));
  if (!counts[filter]) filter = 'all';
  const shownLetters = letters.filter((m) => inFilter(m, filter));
  const chips = el('div', { class: 'mail-chips', role: 'group', 'aria-label': 'Show' },
    FILTERS.filter(([id]) => id === 'all' || counts[id]).map(([id, text]) => {
      const b = el('button', { type: 'button', 'aria-pressed': String(id === filter) }, text, el('b', {}, String(counts[id])));
      b.addEventListener('click', () => { filter = id; render(); });
      return b;
    }));
  root.replaceChildren(
    el('div', { class: 'mail-head' },
      el('p', { class: 'empty-note' }, open ? `${open} waiting for your answer.` : 'You are all caught up.'),
      el('a', { class: 'text-link', href: '/friends/' }, 'Friends')),
    chips, status, el('ol', { class: 'mail' }, shownLetters.map(letter)));
}

// Filter chips: All, Requests, Invites, From the house (events, results, notes).
const FILTERS = [['all', 'All'], ['requests', 'Requests'], ['invites', 'Invites'], ['house', 'From the house']];
let filter = 'all';
function inFilter(m, id) {
  if (id === 'all') return true;
  const tag = mailView(m).tag;
  if (id === 'requests') return tag === 'Friends';
  if (id === 'invites') return tag === 'Invite';
  return tag !== 'Friends' && tag !== 'Invite';
}

// Returns true when the letters differ from what is on screen.
async function load() {
  letters = await account.friends.mail();
  return writeCache('mail', letters, { user: shown });
}

// A prerendered page (speculation rules) must not mark letters read before it is opened.
const whenShown = () => (document.prerendering
  ? new Promise((resolve) => document.addEventListener('prerenderingchange', resolve, { once: true }))
  : Promise.resolve());

async function show(next) {
  const s = next?.auth.state();
  if (!s?.signedIn || s.isGuest) {
    if (shown === 'out') return;
    shown = 'out';
    const open = (kind) => () => globalThis.dailyMahjongAccount?.open(kind);
    return state('Log in to open your mailbox.', 'Your mail is kept with your account.',
      el('button', { class: 'button button-jade', type: 'button', onclick: open('login') }, 'Log in'),
      el('button', { class: 'button button-outline', type: 'button', onclick: open('signup') }, 'Sign up'));
  }
  if (shown === s.user.id) return;
  const drawn = shown === 'cache';
  shown = s.user.id; account = next;
  let changed;
  try { changed = await load(); } catch (error) {
    console.error('[inbox]', error);
    shown = null;
    if (drawn) return;          // keep the last visit's letters on screen
    return state('Your mailbox did not open.', 'This is usually a connection problem.',
      el('button', { class: 'button button-jade', type: 'button', onclick: () => show(next) }, 'Try again'));
  }
  if (!drawn || changed) render();
  // New letters stay marked as new for this visit; the count in the header clears.
  await whenShown();
  if (letters.some((m) => !m.readAt)) {
    writeCache('mail', letters.map((m) => ({ ...m, readAt: m.readAt ?? new Date().toISOString() })), { user: shown });
    account.friends.markRead().then(() => document.dispatchEvent(new CustomEvent('mail:changed'))).catch(() => {});
  }
}

document.addEventListener('account:change', (event) => { if (event.detail?.account) show(event.detail.account); });
(async () => {
  const api = globalThis.dailyMahjongAccount;
  if (!api || !hasSavedSession()) return show(null);
  // A returning player sees the last visit's letters at once; the real list follows.
  const saved = readCache('mail');
  if (saved) { letters = saved; shown = 'cache'; render(); }
  const loaded = await api.ensure();
  if (!loaded) return state('Sign-in did not load.', 'Check your connection and try again.',
    el('button', { class: 'button button-jade', type: 'button', onclick: () => location.reload() }, 'Try again'));
  show(loaded);
})();
