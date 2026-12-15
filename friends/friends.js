// The Friends page: add by username, answer requests, invite a friend to a table, remove, block.

import { el, setStatus, hasSavedSession } from '/account/dom.js';
import { isGuestName, nameProblem } from '/account/form-model.js';
import { avatarImg } from '/account/avatar.js';
import { friendMessage, requestOutcome, usernameFrom, friendLink } from '/friends/model.js';
import { readCache, writeCache, friendsProfile } from '/account/page-cache.js';
import { HOUSE_NAMES } from '/lib/tournaments/house-names.js';
import { markMembers } from '/lib/member-badge.js';

const root = document.querySelector('#friends-root');
const wanted = usernameFrom(new URLSearchParams(location.search).get('add') ?? '');   // from a /u/name link

let account = null;
let profile = null;
let shown = null;
let data = { friends: [], requests: [], blocked: [] };
let status = null;          // the page's one status line

const tile = (p) => avatarImg(p.avatar, { size: 56, lazy: true, user: p.id });
const state = (title, text, ...actions) => root.replaceChildren(el('section', { class: 'acct-card acct-state' },
  el('h2', {}, title), el('p', {}, text), actions.length ? el('div', { class: 'acct-state-actions' }, actions) : null));

function showSignedOut() {
  shown = 'out';
  const open = (kind) => () => globalThis.dailyMahjongAccount?.open(kind);
  state('Log in to add friends.',
    wanted ? `Sign up or log in, and your request to ${wanted} will be ready to send.` : 'Friends are kept with your account. It is free and takes a few seconds.',
    el('button', { class: 'button button-jade', type: 'button', onclick: open('signup') }, 'Sign up'),
    el('button', { class: 'button button-outline', type: 'button', onclick: open('login') }, 'Log in'));
}

// The page may be drawn from the last visit's copy while sign-in is still loading.
async function signedIn() {
  account ??= await globalThis.dailyMahjongAccount?.ensure();
  if (!account) throw new Error('Sign-in did not load.');
  return account;
}

// Runs one action: the button shows it is working, the list is refreshed, the result is said once.
function act(button, work, done) {
  return async () => {
    const label = button.textContent;
    button.disabled = true;
    try {
      await signedIn();
      const result = await work();
      await load();
      render();
      setStatus(status, 'ok', typeof done === 'function' ? done(result) : done);
    } catch (error) {
      console.error('[friends]', error);
      button.disabled = false; button.textContent = label;
      setStatus(status, 'error', friendMessage(error));
    }
  };
}
const button = (text, cls, work, done) => {
  const b = el('button', { class: `button ${cls}`, type: 'button' }, text);
  b.addEventListener('click', act(b, work, done));
  return b;
};

const svg = (d) => { const n = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); n.setAttribute('viewBox', '0 0 24 24'); n.setAttribute('aria-hidden', 'true'); n.innerHTML = d; return n; };
const searchIcon = () => svg('<circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>');
const copyIcon = () => svg('<rect x="8" y="8" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 5.5V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>');

function addCard() {
  const input = el('input', { type: 'text', name: 'username', value: wanted, maxlength: '80', autocomplete: 'off',
    autocapitalize: 'off', spellcheck: 'false', placeholder: 'Their username', 'aria-label': 'Username to add', enterkeyhint: 'send' });
  const send = el('button', { class: 'button button-jade', type: 'submit' }, 'Send request');
  const form = el('form', { class: 'add-friend', novalidate: true },
    el('span', { class: 'add-friend-field' }, searchIcon(), input), send);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = usernameFrom(input.value);
    const problem = HOUSE_NAMES.some((n) => n.toLowerCase() === name.toLowerCase()) ? null : nameProblem(name);
    if (problem) { setStatus(status, 'error', name ? `That is not a username. ${problem}` : 'Type a username first.'); input.focus(); return; }
    send.disabled = true; send.textContent = 'Sending…';
    try {
      const result = await (await signedIn()).friends.request(name);
      input.value = '';
      await load(); render();
      setStatus(status, 'ok', requestOutcome(result, name));
    } catch (error) {
      console.error('[friends]', error);
      setStatus(status, 'error', friendMessage(error));
      send.disabled = false; send.textContent = 'Send request';
    }
  });

  const named = !isGuestName(profile.displayName);
  const link = friendLink(profile.displayName, location.origin);
  const copyLabel = el('span', {}, 'Copy link');
  const copy = el('button', { class: 'friend-link-copy', type: 'button' }, copyIcon(), copyLabel);
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link);
      copy.classList.add('is-done'); copyLabel.textContent = 'Copied';
      setTimeout(() => { copy.classList.remove('is-done'); copyLabel.textContent = 'Copy link'; }, 2000);
    } catch { setStatus(status, 'info', `Copy this link by hand: ${link}`); }
  });
  const shown = link.replace(/^https?:\/\//, '');
  return el('section', { class: 'acct-card add-friend-card', 'aria-labelledby': 'card-add' },
    el('h2', { id: 'card-add' }, 'Add a friend'),
    el('p', { class: 'acct-card-note' }, 'Type their exact username, or paste their friend link.'),
    form,
    el('div', { class: 'friend-link-or', role: 'presentation' }, el('span', {}, 'or share your link')),
    named
      ? el('div', { class: 'friend-link' },
          el('span', { class: 'friend-link-who' }, avatarImg(profile.avatar, { size: 40, user: profile.id }),
            el('span', {}, el('b', {}, profile.displayName), el('small', {}, shown))),
          copy)
      : el('p', { class: 'friend-link friend-link-unnamed' }, 'Pick a username so friends can find you. ', el('a', { class: 'text-link', href: '/account/' }, 'Set it now')));
}

function requestsCard() {
  const incoming = data.requests.filter((r) => r.incoming);
  const outgoing = data.requests.filter((r) => !r.incoming);
  if (!incoming.length && !outgoing.length) return null;
  return el('section', { class: 'acct-card', 'aria-labelledby': 'card-requests' },
    el('h2', { id: 'card-requests' }, 'Requests', incoming.length ? el('span', { class: 'count-pill' }, String(incoming.length)) : null),
    el('ul', { class: 'people' },
      incoming.map((r) => el('li', {}, tile(r), el('a', { class: 'person-link', href: `/profile/?u=${encodeURIComponent(r.displayName)}` }, el('b', { 'data-member-name': r.displayName }, r.displayName), el('small', {}, 'Wants to be friends')),
        el('span', { class: 'people-actions' },
          button('Accept', 'button-jade', () => account.friends.answer(r.requestId, true), `You and ${r.displayName} are now friends.`),
          button('Decline', 'button-quiet', () => account.friends.answer(r.requestId, false), 'Request declined. They are not told.')))),
      outgoing.map((r) => el('li', {}, tile(r), el('a', { class: 'person-link', href: `/profile/?u=${encodeURIComponent(r.displayName)}` }, el('b', { 'data-member-name': r.displayName }, r.displayName), el('small', {}, 'Request sent. Waiting for an answer.')),
        el('span', { class: 'people-actions' },
          button('Cancel', 'button-quiet', () => account.friends.cancel(r.requestId), 'Request cancelled.'))))));
}

function friendsCard() {
  const list = data.friends;
  return el('section', { class: 'acct-card', 'aria-labelledby': 'card-friends' },
    el('h2', { id: 'card-friends' }, 'Your friends', list.length ? el('span', { class: 'count-pill' }, String(list.length)) : null),
    list.length
      ? el('ul', { class: 'people' }, list.map((f) => {
          const more = el('details', {},
            el('summary', { 'aria-label': `More for ${f.displayName}` }, '⋯'),
            el('div', { class: 'people-more' },
              confirmButton(`Remove ${f.displayName}`, `Remove ${f.displayName} from your friends?`,
                () => account.friends.remove(f.id), `${f.displayName} was removed from your friends.`),
              confirmButton(`Block ${f.displayName}`, `Block ${f.displayName}? They will not be able to send you requests or invites, and are not told.`,
                () => account.friends.block(f.id), `${f.displayName} is blocked.`, 'danger')));
          return el('li', {}, tile(f), el('a', { class: 'person-link', href: `/profile/?u=${encodeURIComponent(f.displayName)}` }, el('b', { 'data-member-name': f.displayName }, f.displayName),
            el('small', {}, `Friends since ${new Date(f.since).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`)),
            el('span', { class: 'people-actions' },
              el('a', { class: 'button button-outline', href: `/play/?new&invite=${encodeURIComponent(f.id)}` }, 'Invite to a table'), more));
        }))
      : el('p', { class: 'empty-note' }, 'No friends yet. Add someone by username above, or send them your friend link.'));
}
function confirmButton(text, question, work, done, cls = '') {
  const b = el('button', { type: 'button', class: cls }, text);
  const run = act(b, work, done);
  b.addEventListener('click', () => { if (globalThis.confirm(question)) run(); });
  return b;
}

function privacyCard() {
  const select = el('select', { id: 'who-can-ask', 'aria-describedby': 'who-hint' },
    el('option', { value: 'everyone', selected: profile.private?.friendRequests !== 'nobody' }, 'Anyone who knows my username'),
    el('option', { value: 'nobody', selected: profile.private?.friendRequests === 'nobody' }, 'Nobody'));
  select.addEventListener('change', async () => {
    const before = profile.private.friendRequests ?? 'everyone';
    select.disabled = true;
    try {
      profile.private.friendRequests = await (await signedIn()).friends.setWhoCanAsk(select.value);
      writeCache('friends', { ...data, profile: friendsProfile(profile) });
      setStatus(status, 'ok', select.value === 'nobody' ? 'Saved. Nobody can send you friend requests now.' : 'Saved. Players who know your username can send you requests.');
    } catch (error) {
      console.error('[friends]', error);
      select.value = before;
      setStatus(status, 'error', friendMessage(error));
    } finally { select.disabled = false; }
  });
  return el('section', { class: 'acct-card', 'aria-labelledby': 'card-privacy' },
    el('h2', { id: 'card-privacy' }, 'Privacy'),
    el('div', { class: 'field' },
      el('label', { class: 'field-label', for: 'who-can-ask' }, 'Who can send me friend requests'), select,
      el('span', { class: 'field-hint', id: 'who-hint' }, 'Saved as soon as you choose. You can still send requests yourself.')),
    data.blocked.length ? el('div', {},
      el('p', { class: 'field-label' }, 'Blocked players'),
      el('ul', { class: 'people' }, data.blocked.map((b) => el('li', {}, tile(b), el('span', {}, el('b', {}, b.displayName)),
        el('span', { class: 'people-actions' },
          button('Unblock', 'button-quiet', () => account.friends.unblock(b.id), `${b.displayName} is unblocked.`)))))) : null);
}

function render() {
  status = el('p', { class: 'acct-status', role: 'status' });
  root.replaceChildren(addCard(), status, ...[requestsCard(), friendsCard(), privacyCard()].filter(Boolean));
  status.style.margin = '0 0 22px';
  markMembers(root);   // a gold check beside members' names
}

// Returns true when the lists differ from the copy saved last time.
async function load() {
  const [friends, requests, blocked] = await Promise.all([account.friends.list(), account.friends.requests(), account.friends.blocked()]);
  data = { friends, requests, blocked };
  return writeCache('friends', { ...data, profile: friendsProfile(profile) }, { user: account.auth.state().user?.id });
}

async function show(next) {
  const s = next?.auth.state();
  if (!s?.signedIn || s.isGuest) { if (shown !== 'out') showSignedOut(); return; }
  if (shown === s.user.id) return;
  const drawn = shown === 'cache';
  shown = s.user.id; account = next;
  let changed = true;
  try {
    profile = await account.profiles.getMyProfile();
    changed = await load();
  } catch (error) {
    console.error('[friends]', error);
    shown = null;
    if (drawn) return;          // keep the last visit's lists on screen
    state('Your friends did not load.', 'This is usually a connection problem. Nothing has been changed.',
      el('button', { class: 'button button-jade', type: 'button', onclick: () => show(next) }, 'Try again'));
    return;
  }
  // Redraw only when something changed, so a half-typed name in the box is not lost.
  if (!drawn || changed) render();
  if (wanted && !drawn) setStatus(status, 'info', `Press Send request to ask ${wanted} to be friends.`);
}

document.addEventListener('account:change', (event) => { if (event.detail?.account) show(event.detail.account); });
(async () => {
  const api = globalThis.dailyMahjongAccount;
  if (!api || !hasSavedSession()) return showSignedOut();
  // A returning player sees the last visit's lists at once; the real ones follow.
  const saved = readCache('friends');
  if (saved?.profile) {
    ({ profile, ...data } = saved);
    shown = 'cache';
    render();
    if (wanted) setStatus(status, 'info', `Press Send request to ask ${wanted} to be friends.`);
  }
  const loaded = await api.ensure();
  if (!loaded) return state('Sign-in did not load.', 'Check your connection and try again.',
    el('button', { class: 'button button-jade', type: 'button', onclick: () => location.reload() }, 'Try again'));
  show(loaded);
})();
