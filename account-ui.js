// Log in / Sign up on the marketing pages, wired to lib/account (Supabase + Turnstile).
//
// Loaded as a module next to marketing.js. It takes over the [data-account] buttons and the
// #account-dialog: Google, email link, and, once signed in, the player's name and sign-out.
// Visitors who only browse are not signed in as guests here; the practice table does that.
//
// lib/account (and supabase-js from its CDN) is not needed to show the page, so it loads only
// when it has work to do: at once when a sign-in link just brought the player back or this
// browser holds a full (non-guest) session whose name belongs in the header, otherwise the
// first time the visitor reaches for Log in / Sign up.

const dialog = document.querySelector('#account-dialog');
// Loaded when first needed, so the front page does not fetch it for visitors.
const pageCache = () => import('/account/page-cache.js');
const nav = document.querySelector('.account-nav');
const triggers = [...document.querySelectorAll('[data-account]')];
// Read before lib/account tidies the URL: a Google or email link just brought the player back.
const returning = /[?&#](code|error|error_code|error_description|access_token)=/.test(location.search + location.hash);

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c != null));
  return node;
};

// Sign in with Apple: switched on once the Apple provider is set up in Supabase (same switch as join/join.js).
const APPLE_READY = false;

const MESSAGES = {
  captcha_failed: 'We could not check that you are human. Refresh the page and try again.',
  captcha_timeout: 'The human check took too long. Try again.',
  captcha_unavailable: 'The human check could not load. Check your connection and try again.',
  invalid_email: 'Enter a valid email address.',
  name_taken: 'That name is taken. Try another.',
  name_not_allowed: 'That name is not allowed. Try another.',
  name_invalid: 'Use 1 to 16 letters, numbers or dashes.',
  rate_limited: 'Too many tries. Wait a minute and try again.',
  over_email_send_rate_limit: 'Too many emails sent just now. Wait a few minutes and try again.',
  over_request_rate_limit: 'Too many tries. Wait a minute and try again.',
  otp_expired: 'That sign-in link was already used or has expired. Enter your email and we will send a new one.',
  access_denied: 'That sign-in link was already used or has expired. Enter your email and we will send a new one.',
  link_not_finished: 'That sign-in link could not be finished here. Enter your email and we will send a new one.',
  network: 'Could not reach the sign-in service. Check your connection and try again.',
};
const say = (error) => MESSAGES[error?.code] ?? error?.message ?? 'Something went wrong. Try again.';

let account = null;
let profile = null;
let mode = 'login';
let notice = null;   // { kind: 'ok' | 'error', text }
let emailDraft = '';  // what the visitor has typed, kept while the sheet redraws

// True when this browser may hold something lib/account must act on right away: a full account's
// saved session (supabase-js keeps it under sb-<project>-auth-token), a sign-in that is half way
// through its redirect, or a guest merge waiting to finish. A guest session alone changes nothing
// on these pages, so it does not count.
function hasSavedAccount() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key === 'mahjong8:pending-guest-merge') return true;
      if (!/^sb-.+-auth-token/.test(key)) continue;
      if (!key.endsWith('-auth-token')) return true;          // e.g. the PKCE code verifier
      let saved;
      try { saved = JSON.parse(localStorage.getItem(key)); } catch { return true; }
      if (saved && saved.user?.is_anonymous !== true) return true;
    }
  } catch { /* storage blocked: nothing saved */ }
  return false;
}

// The last signed-in player this browser saw, so a returning player's name is in the header at
// once instead of after sign-in loads (a second or more on a slow line). Only what the header and
// menu show is kept. It is checked against the saved session's user, and replaced or cleared as
// soon as sign-in has loaded.
const LAST = 'cm:last-profile';
function savedUserId() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!/^sb-.+-auth-token$/.test(key)) continue;
      const saved = JSON.parse(localStorage.getItem(key));
      if (saved?.user && saved.user.is_anonymous !== true) return saved.user.id ?? null;
    }
  } catch { /* storage blocked or unreadable */ }
  return null;
}
function readLast() {
  try {
    const last = JSON.parse(localStorage.getItem(LAST));
    const id = savedUserId();
    return last && id && last.id === id ? last : null;
  } catch { return null; }
}
function keepLast(state, next) {
  try {
    if (state?.signedIn && !state.isGuest && next) {
      localStorage.setItem(LAST, JSON.stringify({ id: state.user?.id, displayName: next.displayName,
        avatar: next.avatar ?? null }));
    } else if (state) {
      localStorage.removeItem(LAST);
      if (Object.keys(localStorage).some((k) => k.startsWith('cm:cache:'))) pageCache().then((m) => m.clearPageCache()).catch(() => {});
    }
  } catch { /* storage blocked */ }
}

// Once the page has settled, fetch what the other tabs show (Mailbox, Friends, your profile,
// the schedule) so their first click draws at once. A pointer resting on one of those links refreshes it again.
let warmTimer = 0;
function warmSoon() {
  const state = account?.auth.state();
  if (!state?.signedIn || state.isGuest || warmTimer) return;
  const idle = globalThis.requestIdleCallback ?? ((fn) => setTimeout(fn, 1));
  warmTimer = setTimeout(() => idle(() => pageCache().then((m) => m.warmPageCache(account)).catch(() => {}), { timeout: 3000 }), 1500);
}
const WARM_LINKS = [['/inbox/', 'mail'], ['/friends/', 'friends'], ['/u/', 'stats'], ['/profile/', 'stats'], ['/tournaments/', 'tournaments']];
for (const type of ['pointerover', 'focusin', 'touchstart']) {
  document.addEventListener(type, (event) => {
    const link = event.target.closest?.('a[href]');
    if (!link || !account) return;
    const path = new URL(link.href, location.href).pathname;
    const name = WARM_LINKS.find(([prefix]) => path.startsWith(prefix))?.[1];
    if (name) pageCache().then((m) => m.warmPageCache(account, [name], { fresh: 15000 })).catch(() => {});
  }, { passive: true });
}

let accountPromise = null;
// Loads lib/account once. Resolves to the account, or null when sign-in cannot load (the next
// call tries again).
function ensureAccount() {
  accountPromise ??= (async () => {
    try {
      const { initAccount } = await import('/lib/account/index.js');
      const ready = await initAccount({ turnstileContainer: '#account-turnstile' });
      const state = await ready.auth.ready({ guest: false });
      account = ready;
      if (state.error) notice = { kind: 'error', text: say(state.error) };
      // supabase-js reports the same session more than once as it settles (and on each token
      // refresh); fetch the profile again only when who is signed in actually changed.
      let seen = signature(account.auth.state());
      account.auth.onChange((next) => {
        const now = signature(next);
        if (now === seen) return;
        seen = now;
        refresh();
      });
      // The page can start its own reads now; the profile for the header comes in alongside
      // (one request, shared with the page's own getMyProfile). Waiting for it first put a whole
      // round trip to the database in front of every page's data.
      refresh().then(() => {
        // A brand-new account that signed in from this sheet (Google) still needs a name: the
        // sign-up page asks for it, then comes back here.
        const now = account.auth.state();
        if (returning && now.signedIn && !now.isGuest && !location.pathname.startsWith('/join/')
            && (!profile?.displayName || /^Guest[a-z0-9]{6}$/i.test(profile.displayName))
            && Date.now() - Date.parse(now.user?.created_at ?? 0) < 864e5) {
          location.replace(joinHref('signup'));
          return;
        }
        if (returning || state.error) open('login');
        else if (dialog.open && state.signedIn && !state.isGuest) open('account');
        warmSoon();
      });
      return account;
    } catch (error) {
      console.error('[account]', error);
      accountPromise = null;
      notice = { kind: 'error', text: 'Sign-in is unavailable right now. Try again in a minute.' };
      if (dialog.open) render();
      return null;
    }
  })();
  return accountPromise;
}

const signature = (state) => (state?.signedIn ? `${state.isGuest ? 'guest' : 'user'}:${state.user?.id}` : 'out');

async function refresh() {
  const state = account?.auth.state();
  profile = null;
  if (state?.signedIn && !state.isGuest) {
    try { profile = await account.profiles.getMyProfile(); } catch (error) { console.error('[account]', error); }
  }
  if (profile || !state?.signedIn || state.isGuest) keepLast(state, profile);
  renderNav(state);
  if (dialog.open) render();
  // Other scripts on the page (the tournaments list) follow sign-in through this event.
  document.dispatchEvent(new CustomEvent('account:change', { detail: { account, state, profile } }));
}

function renderNav(state, shown = profile) {
  if (!nav) return;
  if (state?.signedIn && !state.isGuest) {
    const name = shown?.displayName ?? 'Your account';
    nav.replaceChildren(
      el('button', { class: 'button button-outline', onclick: () => open('account') }, name),
    );
  } else {
    nav.replaceChildren(
      el('button', { class: 'button button-outline', onclick: () => openFrom('login') }, 'Log in'),
      el('button', { class: 'button button-jade', onclick: () => openFrom('signup') }, 'Sign up'),
    );
  }
}

function open(next) {
  if (next === 'signup' && (mode !== 'signup' || !dialog.open)) globalThis.cmTrack?.('signup_started');
  mode = next;
  render();
  if (!dialog.open) dialog.showModal();
}

function shell(eyebrow, title, ...body) {
  return [
    el('button', { class: 'dialog-close', 'aria-label': 'Close', onclick: () => dialog.close() }, '×'),
    el('span', { class: 'brand-seal', lang: 'zh-HK' }, '東'),
    el('p', { class: 'eyebrow' }, eyebrow),
    el('h2', { id: 'account-title' }, title),
    ...body,
    notice ? el('p', { class: `account-notice account-notice-${notice.kind}`, role: 'status' }, notice.text) : null,
  ].filter(Boolean);
}

function busy(button, label, work) {
  return async (event) => {
    event?.preventDefault();
    const original = button.textContent;
    button.disabled = true;
    button.textContent = label;
    notice = null;
    try { await work(); } catch (error) { notice = { kind: 'error', text: say(error) }; }
    finally { button.disabled = false; button.textContent = original; render(); }
  };
}

function render() {
  const state = account?.auth.state();
  if (state?.signedIn && !state.isGuest) return renderAccount();
  renderSignIn();
}

function renderSignIn() {
  const signup = mode === 'signup';
  const google = el('button', { class: 'button button-jade account-wide', type: 'button' }, 'Continue with Google');
  google.addEventListener('click', busy(google, 'Opening Google…', async () => {
    await ensureAccount();
    if (!account) throw new Error('Sign-in is unavailable right now.');
    await account.auth.signInWithGoogle();
  }));

  const email = el('input', { type: 'email', name: 'email', required: '', autocomplete: 'email',
    placeholder: 'you@example.com', class: 'account-input', 'aria-label': 'Email address' });
  // The sheet redraws when sign-in finishes loading; keep what was typed, and the cursor.
  const typing = dialog.querySelector('input[name="email"]') === document.activeElement;
  email.value = emailDraft;
  email.addEventListener('input', () => { emailDraft = email.value; });
  const send = el('button', { class: 'button button-jade account-wide', type: 'submit' }, 'Continue with Email');
  const form = el('form', { class: 'account-form' }, email, send);
  // The code is typed on the sign-up page, which also asks a new player for their name: hand the
  // address over and go there; it sends the code at once and comes back here after.
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
      notice = { kind: 'error', text: MESSAGES.invalid_email };
      render();
      return;
    }
    try { sessionStorage.setItem('cm:join-email', email.value.trim()); } catch { /* storage blocked */ }
    location.assign(joinHref(mode, { send: true }));
  });

  const apple = APPLE_READY ? el('button', { class: 'button account-wide join-provider', type: 'button' }, 'Continue with Apple') : null;
  apple?.addEventListener('click', busy(apple, 'Opening Apple…', async () => {
    await ensureAccount();
    if (!account) throw new Error('Sign-in is unavailable right now.');
    const { error } = await account.supabase.auth.signInWithOAuth({ provider: 'apple', options: { redirectTo: location.origin + location.pathname } });
    if (error) throw error;
  }));
  google.className = 'button account-wide join-provider';

  // Same order as the sign-up page: email first, then Google and Apple.
  dialog.replaceChildren(...shell(
    signup ? 'WELCOME TO THE HOUSE' : 'WELCOME BACK',
    signup ? 'Create your account' : 'Log in to Cloud Mahjong',
    el('p', {}, signup
      ? 'You need a free account to play. It takes a minute, and there is no password.'
      : 'Log in with Google, or we will email you a 6-digit code.'),
    form,
    el('p', { class: 'account-or' }, 'OR'),
    google, apple,
    el('div', { id: 'account-turnstile', class: 'account-turnstile' }),
    el('p', { class: 'account-switch' },
      signup ? 'Already have an account? ' : 'New here? ',
      el('button', { class: 'text-link', type: 'button', onclick: () => {
        notice = null;
        if (signup) open('login'); else location.assign(joinHref('signup'));
      } }, signup ? 'Log in' : 'Sign up')),
  ));
  if (typing) email.focus();
}

function renderAccount() {
  const name = profile?.displayName ?? '';
  const needsName = !name || /^Guest[a-z0-9]{6}$/i.test(name);
  const input = el('input', { name: 'display-name', value: needsName ? '' : name, required: '',
    pattern: '[A-Za-z0-9]+(-[A-Za-z0-9]+)*', minlength: '1', maxlength: '16', class: 'account-input',
    placeholder: 'Pick a username', 'aria-label': 'Username', autocomplete: 'nickname' });
  const save = el('button', { class: 'button button-jade account-wide', type: 'submit' }, 'Save name');
  const form = el('form', { class: 'account-form' }, input, save);
  form.addEventListener('submit', busy(save, 'Saving…', async () => {
    profile = { ...profile, ...(await account.profiles.updateProfile({ displayName: input.value.trim() })) };
    renderNav(account.auth.state());
    notice = { kind: 'ok', text: `You are ${profile.displayName} at the table.` };
  }));

  const out = el('button', { class: 'text-link dialog-dismiss', type: 'button' }, 'Log out');
  out.addEventListener('click', busy(out, 'Logging out…', async () => {
    await account.auth.signOut();
    notice = null;
    dialog.close();
  }));

  const emailAddress = account.auth.state().user?.email;
  dialog.replaceChildren(...shell(
    'YOUR ACCOUNT',
    needsName ? 'Pick your name.' : `Hello, ${name}.`,
    el('p', {}, needsName
      ? 'This is the name other players see at the table and on the standings.'
      : `Signed in${emailAddress ? ` as ${emailAddress}` : ''}. Change your username below.`),
    form,
    el('a', { class: 'button button-outline account-wide', href: '/play/' }, 'Go to the table ↗'),
    el('p', { class: 'account-links' },
      el('a', { class: 'text-link', href: '/account/' }, 'Edit profile'),
      el('a', { class: 'text-link', href: '/settings/' }, 'Settings')),
    out,
  ));
}

// The Log in / Sign up buttons and the banner link. Reaching for one starts loading sign-in, so
// it is usually ready by the time the sheet is open.
const warm = () => { ensureAccount(); };
function openFrom(kind) {
  notice = null;
  const state = account?.auth.state();
  if (state?.signedIn && !state.isGuest) { open('account'); return; }
  // Signing up happens on its own page (code, name, level), then comes back here.
  if (kind === 'signup' && !location.pathname.startsWith('/join/')) {
    globalThis.cmTrack?.('signup_started', { from: 'header' });
    location.assign(joinHref('signup'));
    return;
  }
  ensureAccount();
  open(kind);
}
// The sign-up page, set to come back to this page.
function joinHref(kind, { send = false } = {}) {
  const here = location.pathname + location.search + location.hash;
  const q = new URLSearchParams();
  if (kind === 'login') q.set('mode', 'login');
  if (send) q.set('send', '1');
  if (!here.startsWith('/join/')) q.set('next', here);
  return `/join/?${q}`;
}
for (const button of triggers) {
  button.addEventListener('click', (event) => { event.preventDefault(); openFrom(button.dataset.account); });
}
for (const target of [...triggers, nav].filter(Boolean)) {
  for (const type of ['pointerenter', 'focusin', 'touchstart']) {
    target.addEventListener(type, warm, { once: true, passive: true });
  }
}
// For other scripts on the page: load sign-in, or open the Log in / Sign up sheet.
globalThis.dailyMahjongAccount = { ensure: ensureAccount, open: openFrom };
// The Account page saved a new name or picture: show it in the header too.
document.addEventListener('account:profile', (event) => {
  if (!event.detail?.profile || !account) return;
  profile = { ...profile, ...event.detail.profile };
  keepLast(account.auth.state(), profile);
  renderNav(account.auth.state());
});

// First paint: a returning player sees their own name straight away (from the last visit), and
// the menu follows through the same event, marked `cached` and without a client. Pages that
// need real data wait for the event that carries `account`.
const last = !returning && readLast();
if (last) {
  const state = { signedIn: true, isGuest: false, cached: true, user: { id: last.id } };
  renderNav(state, last);
  // The menu and the page scripts load after this one: tell them once they are listening, unless
  // sign-in has already finished by then.
  const tell = () => {
    if (account) return;
    document.dispatchEvent(new CustomEvent('account:change', { detail: { account: null, state, profile: last } }));
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tell, { once: true });
  else queueMicrotask(tell);
} else {
  renderNav(null);
}
// For pages that can draw from the last visit while sign-in loads (Home).
globalThis.dailyMahjongAccount.last = () => readLast();
if (returning || hasSavedAccount()) ensureAccount();
