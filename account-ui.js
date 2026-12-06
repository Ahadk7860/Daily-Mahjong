// Log in / Sign up on the marketing pages, wired to lib/account (Supabase + Turnstile).
//
// Loaded as a module next to marketing.js. It takes over the [data-account] buttons and the
// #account-dialog: Google, email link, and, once signed in, the player's name and sign-out.
// Visitors who only browse are not signed in. Sign up has its own page (/join/), and every way
// to play needs an account (lib/require-account.js).
//
// lib/account (and supabase-js from its CDN) is not needed to show the page, so it loads only
// when it has work to do: at once when a sign-in link just brought the player back or this
// browser holds a full (non-guest) session whose name belongs in the header, otherwise the
// first time the visitor reaches for Log in / Sign up.

const dialog = document.querySelector('#account-dialog');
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

const MESSAGES = {
  captcha_failed: 'We could not check that you are human. Refresh the page and try again.',
  captcha_timeout: 'The human check took too long. Try again.',
  captcha_unavailable: 'The human check could not load. Check your connection and try again.',
  invalid_email: 'Enter a valid email address.',
  name_taken: 'That name is taken. Try another.',
  name_not_allowed: 'That name is not allowed. Try another.',
  name_invalid: 'Use 3 to 16 letters, numbers or dashes.',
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
      account.auth.onChange(() => refresh());
      await refresh();
      if (returning || state.error) open('login');
      else if (dialog.open && state.signedIn && !state.isGuest) open('account');
      return account;
    } catch (error) {
      console.error('[account]', error);
      accountPromise = null;
      notice = { kind: 'error', text: 'Sign-in is unavailable right now. You can still play as a guest.' };
      if (dialog.open) render();
      return null;
    }
  })();
  return accountPromise;
}

async function refresh() {
  const state = account?.auth.state();
  profile = null;
  if (state?.signedIn && !state.isGuest) {
    try { profile = await account.profiles.getMyProfile(); } catch (error) { console.error('[account]', error); }
  }
  renderNav(state);
  if (dialog.open) render();
  // A new account made from the Log in sheet still gets its welcome email (once; see signup.js).
  if (state?.signedIn && !state.isGuest) {
    import('/lib/notify/signup.js')
      .then((m) => m.finishSignup(account, { lang: document.documentElement.dataset.lang || 'en' }))
      .catch((error) => console.warn('[account] welcome', error));
  }
  // Other scripts on the page (the tournaments list) follow sign-in through this event.
  document.dispatchEvent(new CustomEvent('account:change', { detail: { account, state, profile } }));
}

function renderNav(state) {
  if (!nav) return;
  if (state?.signedIn && !state.isGuest) {
    const name = profile?.displayName ?? 'Your account';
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
  const send = el('button', { class: 'button button-outline account-wide', type: 'submit' }, 'Email me a link');
  const form = el('form', { class: 'account-form' }, email, send);
  form.addEventListener('submit', busy(send, 'Sending…', async () => {
    await ensureAccount();
    if (!account) throw new Error('Sign-in is unavailable right now.');
    await account.auth.sendEmailLink(email.value);
    notice = { kind: 'ok', text: `Check ${email.value.trim()} for a sign-in link. It works once, on any device, and expires in an hour.` };
  }));

  dialog.replaceChildren(...shell(
    signup ? 'WELCOME TO THE HOUSE' : 'WELCOME BACK',
    signup ? 'Take a seat.' : 'Welcome back.',
    el('p', {}, signup
      ? 'Make an account to enter the 7PM tournament and keep your stats. No password needed.'
      : 'Log in with Google, or we will email you a link.'),
    google,
    el('p', { class: 'account-or' }, 'or'),
    form,
    el('div', { id: 'account-turnstile', class: 'account-turnstile' }),
    el('p', { class: 'account-switch' },
      signup ? 'Already have an account? ' : 'New here? ',
      el('button', { class: 'text-link', type: 'button', onclick: () => { notice = null; if (signup) open('login'); else toSignup(); } },
        signup ? 'Log in' : 'Sign up')),
  ));
  if (typing) email.focus();
}

function renderAccount() {
  const name = profile?.displayName ?? '';
  const needsName = !name || /^Guest[a-z0-9]{6}$/i.test(name);
  const input = el('input', { name: 'display-name', value: needsName ? '' : name, required: '',
    pattern: '[A-Za-z0-9]+(-[A-Za-z0-9]+)*', minlength: '3', maxlength: '16', class: 'account-input',
    placeholder: 'Pick a table name', 'aria-label': 'Table name', autocomplete: 'nickname' });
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
      : `Signed in${emailAddress ? ` as ${emailAddress}` : ''}. Change your table name below.`),
    form,
    el('a', { class: 'button button-outline account-wide', href: '/play/' }, 'Go to the table ↗'),
    el('p', { class: 'account-links' },
      el('a', { class: 'text-link', href: '/account/' }, 'Account'),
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
  const signedIn = state?.signedIn && !state.isGuest;
  // Signing up happens on its own page, which also offers the calendar and text reminders.
  if (kind === 'signup' && !signedIn) return toSignup();
  ensureAccount();
  open(signedIn ? 'account' : kind);
}
// To the sign-up page, coming back here afterwards.
function toSignup(next = location.pathname + location.search + location.hash) {
  location.href = `/join/?next=${encodeURIComponent(next)}`;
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
globalThis.dailyMahjongAccount = { ensure: ensureAccount, open: openFrom, signup: toSignup };
// The Account page saved a new name or picture: show it in the header too.
document.addEventListener('account:profile', (event) => {
  if (!event.detail?.profile || !account) return;
  profile = { ...profile, ...event.detail.profile };
  renderNav(account.auth.state());
});
renderNav(null);
if (returning || hasSavedAccount()) ensureAccount();
