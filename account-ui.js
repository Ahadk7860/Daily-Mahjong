// Log in / Sign up on the marketing pages, wired to lib/account (Supabase + Turnstile).
//
// Loaded as a module next to marketing.js. It takes over the [data-account] buttons and the
// #account-dialog: Google, email link, and, once signed in, the player's name and sign-out.
// Visitors who only browse are not signed in as guests here; the practice table does that.

import { initAccount } from '/lib/account/index.js';

const dialog = document.querySelector('#account-dialog');
const nav = document.querySelector('.account-nav');
const triggers = [...document.querySelectorAll('[data-account]')];
// Read before lib/account tidies the URL: a Google or email link just brought the player back.
const returning = /[?&](code|error_description)=|[#&]access_token=/.test(location.search + location.hash);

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
  name_invalid: 'Use 3 to 16 letters, numbers or underscores.',
  rate_limited: 'Too many tries. Wait a minute and try again.',
};
const say = (error) => MESSAGES[error?.code] ?? error?.message ?? 'Something went wrong. Try again.';

let account = null;
let profile = null;
let mode = 'login';
let notice = null;   // { kind: 'ok' | 'error', text }

const accountReady = (async () => {
  try {
    account = await initAccount({ turnstileContainer: '#account-turnstile' });
    const state = await account.auth.ready({ guest: false });
    if (state.error) notice = { kind: 'error', text: say(state.error) };
    account.auth.onChange(() => refresh());
    await refresh();
    if (returning || state.error) open('login');
    return account;
  } catch (error) {
    console.error('[account]', error);
    notice = { kind: 'error', text: 'Sign-in is unavailable right now. You can still play as a guest.' };
    return null;
  }
})();

async function refresh() {
  const state = account?.auth.state();
  profile = null;
  if (state?.signedIn && !state.isGuest) {
    try { profile = await account.profiles.getMyProfile(); } catch (error) { console.error('[account]', error); }
  }
  renderNav(state);
  if (dialog.open) render();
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
      el('button', { class: 'button button-outline', onclick: () => open('login') }, 'Log in'),
      el('button', { class: 'button button-jade', onclick: () => open('signup') }, 'Sign up'),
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
  ];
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
    await accountReady;
    if (!account) throw new Error('Sign-in is unavailable right now.');
    await account.auth.signInWithGoogle();
  }));

  const email = el('input', { type: 'email', name: 'email', required: '', autocomplete: 'email',
    placeholder: 'you@example.com', class: 'account-input', 'aria-label': 'Email address' });
  const send = el('button', { class: 'button button-outline account-wide', type: 'submit' }, 'Email me a link');
  const form = el('form', { class: 'account-form' }, email, send);
  form.addEventListener('submit', busy(send, 'Sending…', async () => {
    await accountReady;
    if (!account) throw new Error('Sign-in is unavailable right now.');
    await account.auth.sendEmailLink(email.value);
    notice = { kind: 'ok', text: `Check ${email.value.trim()} for a sign-in link. It works once and expires in an hour.` };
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
      el('button', { class: 'text-link', type: 'button', onclick: () => { notice = null; open(signup ? 'login' : 'signup'); } },
        signup ? 'Log in' : 'Sign up')),
    el('a', { class: 'text-link dialog-dismiss', href: '/table/' }, 'Or play a practice game as a guest ↗'),
  ));
}

function renderAccount() {
  const name = profile?.displayName ?? '';
  const needsName = !name || /^Guest[a-z0-9]{6}$/i.test(name);
  const input = el('input', { name: 'display-name', value: needsName ? '' : name, required: '',
    pattern: '[A-Za-z0-9_]{3,16}', maxlength: '16', class: 'account-input',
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
    el('a', { class: 'button button-outline account-wide', href: '/table/' }, 'Go to the table ↗'),
    out,
  ));
}

// The Log in / Sign up buttons and the banner link.
for (const button of triggers) {
  button.addEventListener('click', (event) => {
    event.preventDefault();
    notice = null;
    const state = account?.auth.state();
    open(state?.signedIn && !state.isGuest ? 'account' : button.dataset.account);
  });
}
renderNav(null);
