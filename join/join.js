// The sign-up page (/join/). Every way to play needs an account, so play links send visitors here
// with ?next=<where they were going> (lib/require-account.js), and they go back there once in.
//
// Steps:
//   1. Sign in: Google, or an email address that gets a 6-digit code (Apple when switched on).
//   2. The code: six boxes (paste works), a mahjong tile flipping while they wait. The email also
//      holds a link that does the same, for anyone who taps that instead.
//   3. Name: a username suggested from their Google name or email, with a live taken/free check,
//      and how much they play (where their rating starts; it corrects itself as they play).
//   4. How did you hear about us (optional), then "Join your first tournament for free".
// Each step is logged (signup_method, code_sent, code_failed, signup_step, signup_completed) so
// the dashboard can show where people stop.

import '/lib/require-account.js';
import { initAccount, validateDisplayName } from '/lib/account/index.js';
import { saveNext, takeNext, saveMethod, readMethod, suggestUsername, withNumber, finishSignup, HEARD_FROM, LEVELS } from '/lib/notify/signup.js';

const gate = globalThis.cloudMahjongGate;
const card = document.querySelector('#join');
const params = new URLSearchParams(location.search);
const lang = document.documentElement.dataset.lang || 'en';
const track = (name, props) => globalThis.cmTrack?.(name, props);
const cfg = globalThis.MAHJONG8_CONFIG || {};
const APPLE_READY = false;
const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

let mode = params.get('mode') === 'login' ? 'login' : 'signup';
if (params.has('next')) saveNext(gate.safeNext(params.get('next')));
let next = params.has('next') ? gate.safeNext(params.get('next')) : null;
const returning = /[?&#](code|error|error_code|error_description|access_token)=/.test(location.search + location.hash);

const MESSAGES = {
  captcha_failed: 'We could not check that you are human. Refresh the page and try again.',
  captcha_timeout: 'The human check took too long. Try again.',
  captcha_unavailable: 'The human check could not load. Check your connection and try again.',
  invalid_email: 'Enter a valid email address.',
  invalid_code: 'Enter the 6-digit code from the email.',
  rate_limited: 'Too many tries. Wait a minute and try again.',
  over_email_send_rate_limit: 'Too many emails sent just now. Wait a few minutes and try again.',
  over_request_rate_limit: 'Too many tries. Wait a minute and try again.',
  otp_expired: 'That code is wrong or has expired. Check the newest email, or send a new code.',
  access_denied: 'That sign-in link was already used or has expired. Send yourself a new code.',
  link_not_finished: 'That sign-in link could not be finished here. Send yourself a new code.',
  name_taken: 'That name is taken. Try another.',
  name_not_allowed: 'That name is not allowed. Try another.',
  name_invalid: 'Use 1 to 16 letters, numbers or dashes.',
  network: 'Could not reach the sign-in service. Check your connection and try again.',
};
const say = (error) => MESSAGES[error?.code] ?? (/expired|invalid/i.test(error?.message ?? '') && error?.status === 403
  ? MESSAGES.otp_expired : error?.message) ?? 'Something went wrong. Try again.';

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

// What the visitor was reaching for, in words.
export function destination(path) {
  if (!path) return null;
  let u;
  try { u = new URL(path, 'https://x.invalid'); } catch { return null; }
  if (u.pathname.startsWith('/tournaments')) return 'tonight’s tournament';
  if (u.pathname === '/new' || u.searchParams.has('new')) return 'your private room';
  if (u.pathname.startsWith('/r/') || u.searchParams.has('room')) return 'the table you were invited to';
  if (u.pathname.startsWith('/american')) return 'your American Mahjong game';
  if (u.pathname.startsWith('/play') || u.pathname.startsWith('/table')) return 'your game';
  return null;
}

let account = null;
let notice = null;
let profile = null;
const draft = { email: '', name: '', level: 'casual', heard: null, detail: '' };

// The little progress line under the seal: sign in, name, about you.
const STEP_NAMES = ['Sign in', 'Your name', 'About you'];
function progress(at) {
  return el('ol', { class: 'join-steps', 'aria-label': `Step ${at + 1} of 3` },
    STEP_NAMES.map((n, i) => el('li', { class: i < at ? 'done' : i === at ? 'now' : null }, el('span', {}, n))));
}

function shell({ eyebrow, title, lead, step = null, wide = false }, ...body) {
  card.classList.toggle('join-card-wide', wide);
  const inner = el('div', { class: 'join-step' },
    step == null ? el('img', { class: 'join-logo', src: '/assets/branding/c2/logo-160.d35c7ce938.png', alt: '', width: 56, height: 56 }) : progress(step),
    el('p', { class: 'eyebrow' }, eyebrow),
    el('h1', { class: 'join-title' }, title),
    lead ? el('p', { class: 'join-lead' }, lead) : null,
    ...body,
    notice ? el('p', { class: `account-notice account-notice-${notice.kind}`, role: 'status' }, notice.text) : null);
  card.replaceChildren(inner);
}

function busy(button, label, work, redrawWith) {
  return async (event) => {
    event?.preventDefault();
    const original = button.textContent;
    button.disabled = true;
    button.textContent = label;
    notice = null;
    let redraw = true;
    try { redraw = (await work()) !== false; } catch (error) { notice = { kind: 'error', text: say(error) }; }
    finally { button.disabled = false; button.textContent = original; if (redraw) (redrawWith ?? renderStart)(); }
  };
}

async function ready() {
  if (account) return account;
  account = await initAccount({ turnstileContainer: '#join-turnstile' });
  return account;
}

// ---------- 1. Sign in ----------
function googleMark() {
  const span = el('span', { class: 'join-g', 'aria-hidden': 'true' });
  span.innerHTML = '<svg viewBox="0 0 48 48" width="18" height="18"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
  return span;
}

// Sign in with Apple: on once the Apple provider is set up in Supabase (Apple Developer Services
// ID + key). MAHJONG8_CONFIG.appleSignIn can still turn it off.
const APPLE = cfg.appleSignIn ?? APPLE_READY;

let emailOpen = false;
function appleMark() {
  const span = el('span', { class: 'join-apple', 'aria-hidden': 'true' });
  span.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M16.37 12.73c-.02-2.3 1.88-3.41 1.97-3.46-1.07-1.57-2.74-1.78-3.33-1.8-1.42-.14-2.77.83-3.49.83-.72 0-1.83-.81-3.01-.79-1.55.02-2.98.9-3.77 2.28-1.61 2.79-.41 6.92 1.16 9.18.77 1.11 1.68 2.35 2.87 2.31 1.15-.05 1.59-.74 2.98-.74s1.78.74 3 .72c1.24-.02 2.02-1.13 2.78-2.24.88-1.28 1.24-2.53 1.26-2.59-.03-.01-2.41-.93-2.42-3.7zM14.08 5.98c.63-.77 1.06-1.83.94-2.89-.91.04-2.02.61-2.67 1.37-.58.67-1.09 1.76-.96 2.8 1.02.08 2.06-.52 2.69-1.28z"/></svg>';
  return span;
}

function renderStart() {
  const signup = mode === 'signup';
  const where = destination(next);

  const google = el('button', { class: 'button account-wide join-provider', type: 'button' }, googleMark(), 'Continue with Google');
  google.addEventListener('click', busy(google, 'Opening Google…', async () => {
    track('signup_method', { method: 'google', mode });
    saveMethod('google');
    await (await ready()).auth.signInWithGoogle();
    return false;
  }));

  const apple = APPLE ? el('button', { class: 'button account-wide join-provider', type: 'button' }, appleMark(), 'Continue with Apple') : null;
  apple?.addEventListener('click', busy(apple, 'Opening Apple…', async () => {
    track('signup_method', { method: 'apple', mode });
    saveMethod('apple');
    const a = await ready();
    const { error } = await a.supabase.auth.signInWithOAuth({ provider: 'apple', options: { redirectTo: `${location.origin}/join/` } });
    if (error) throw error;
    return false;
  }));

  // Continue with Email opens the address box in place (chess.com style), then the code screen.
  const email = el('input', { type: 'email', name: 'email', required: '', autocomplete: 'email', inputmode: 'email',
    placeholder: 'you@example.com', class: 'account-input', 'aria-label': 'Email address' });
  email.value = draft.email;
  email.addEventListener('input', () => { draft.email = email.value; });
  const send = el('button', { class: 'button button-jade account-wide join-email-cta', type: 'submit' }, 'Email me a code');
  const form = el('form', { class: 'account-form' }, email, send);
  form.addEventListener('submit', busy(send, 'Sending…', () => sendCode(email.value)));
  const openEmail = el('button', { class: 'button button-jade account-wide join-email-cta', type: 'button',
    onclick: () => { emailOpen = true; notice = null; renderStart(); } }, 'Continue with Email');

  shell({
    eyebrow: signup ? 'WELCOME TO THE HOUSE' : 'WELCOME BACK',
    title: signup ? 'Create your Cloud Mahjong account' : 'Log in to Cloud Mahjong',
    lead: signup
      ? 'Free, and no password, ever. Play, open rooms with friends and enter the Nightly 7.'
      : 'Pick how you signed up. By email, we send you a 6-digit code.',
  },
  where ? el('p', { class: 'join-back' }, `You will go straight back to ${where} once you are in.`) : null,
  el('div', { class: emailOpen ? 'join-email-open' : null }, emailOpen ? form : openEmail),
  el('p', { class: 'account-or' }, 'OR'),
  google, apple,
  el('div', { id: 'join-turnstile', class: 'account-turnstile' }),
  el('p', { class: 'account-switch' },
    signup ? 'Already have an account? ' : 'New here? ',
    el('button', { class: 'text-link', type: 'button', onclick: () => { notice = null; mode = signup ? 'login' : 'signup'; renderStart(); } },
      signup ? 'Log in' : 'Sign up')),
  signup ? el('p', { class: 'join-fine' }, 'By signing up you agree to our ', el('a', { href: '/terms/' }, 'Terms'),
    ' and ', el('a', { href: '/privacy/' }, 'Privacy policy'), '.') : null);
  if (emailOpen) email.focus();
}

// Emails the code, then shows the code screen. Returns false so busy() does not redraw.
async function sendCode(address) {
  track('signup_method', { method: 'email', mode });
  saveMethod('email');
  const result = await (await ready()).auth.sendEmailLink(address, { data: { lang } });
  // A guest's email that already has an account: sign in to that account instead.
  if (result?.status === 'conflict') await account.auth.continueWithExistingAccount({ email: address });
  draft.email = String(address).trim();
  track('code_sent', { mode });
  renderCode();
  return false;
}

// ---------- 2. The code ----------
// A tile that flips to its face and back while the email is on its way.
const FACES = ['dragons-red', 'winds-east', 'dots-1', 'bamboo-1', 'characters-8', 'dragons-green'];
function flipTile(state = 'waiting') {
  const face = FACES[Math.floor(Math.random() * FACES.length)];
  return el('div', { class: `join-tile-stage is-${state}`, 'aria-hidden': 'true' },
    el('div', { class: 'join-tile' },
      el('div', { class: 'join-tile-face join-tile-front' }, el('img', { src: `/tiles/${face}.webp`, alt: '', width: 72, height: 96 })),
      el('div', { class: 'join-tile-face join-tile-back' }, el('img', { src: '/tiles/tile-back.webp', alt: '', width: 72, height: 96 }))),
    el('div', { class: 'join-tile-shadow' }));
}

const RESEND_SECONDS = 30;
let resendTimer = null;
let verifying = false;   // the code screen plays its own "you are in" before moving on

function renderCode() {
  clearInterval(resendTimer);
  let sentAt = Date.now();
  const stage = flipTile('waiting');
  const boxes = Array.from({ length: 6 }, (_, i) => el('input', {
    class: 'join-digit', inputmode: 'numeric', autocomplete: i === 0 ? 'one-time-code' : 'off', maxlength: i === 0 ? 6 : 1,
    pattern: '[0-9]*', 'aria-label': `Digit ${i + 1} of 6`,
  }));
  const code = () => boxes.map((b) => b.value).join('');
  const verify = el('button', { class: 'button button-jade account-wide', type: 'submit', disabled: true }, 'Verify');
  const status = el('p', { class: 'join-wait', role: 'status' }, 'Waiting for your code…');

  const fill = (digits, from = 0) => {
    const d = String(digits).replace(/\D/g, '').slice(0, 6 - from);
    [...d].forEach((ch, k) => { boxes[from + k].value = ch; });
    const nextEmpty = boxes.findIndex((b) => !b.value);
    (boxes[nextEmpty === -1 ? 5 : nextEmpty]).focus();
    verify.disabled = code().length !== 6;
    if (code().length === 6) form.requestSubmit();
  };
  boxes.forEach((box, i) => {
    box.addEventListener('input', () => {
      const v = box.value.replace(/\D/g, '');
      box.value = '';
      if (v) fill(v, i); else verify.disabled = true;
      stage.classList.toggle('is-typing', code().length > 0);
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !box.value && i > 0) { boxes[i - 1].value = ''; boxes[i - 1].focus(); e.preventDefault(); }
      if (e.key === 'ArrowLeft' && i > 0) boxes[i - 1].focus();
      if (e.key === 'ArrowRight' && i < 5) boxes[i + 1].focus();
    });
    box.addEventListener('paste', (e) => {
      const text = e.clipboardData?.getData('text') ?? '';
      if (/\d/.test(text)) { e.preventDefault(); boxes.forEach((b) => { b.value = ''; }); fill(text, 0); }
    });
  });

  const form = el('form', { class: 'join-code-form' }, el('div', { class: 'join-digits' }, boxes), verify);
  let checking = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (checking || code().length !== 6) return;
    checking = true;
    verifying = true;
    verify.disabled = true;
    verify.textContent = 'Checking…';
    stage.className = 'join-tile-stage is-checking';
    status.textContent = 'Checking your code…';
    try {
      await (await ready()).auth.verifyEmailCode(draft.email, code());
      stage.className = 'join-tile-stage is-done';
      status.textContent = 'You are in.';
      clearInterval(resendTimer);
      setTimeout(() => { verifying = false; signedIn(); }, reduceMotion ? 0 : 650);
    } catch (error) {
      track('code_failed', { code: error?.code ?? 'unknown' });
      stage.className = 'join-tile-stage is-wrong';
      status.textContent = say(error);
      status.classList.add('is-error');
      boxes.forEach((b) => { b.value = ''; });
      boxes[0].focus();
      verify.textContent = 'Verify';
      setTimeout(() => { stage.className = 'join-tile-stage is-waiting'; }, 600);
      verifying = false;
    } finally { checking = false; }
  });

  const resend = el('button', { class: 'text-link', type: 'button', disabled: true }, '');
  const tick = () => {
    const left = Math.max(0, RESEND_SECONDS - Math.round((Date.now() - sentAt) / 1000));
    resend.disabled = left > 0;
    resend.textContent = left > 0 ? `Send a new code in ${left}s` : 'Send a new code';
  };
  resend.addEventListener('click', async () => {
    resend.disabled = true;
    resend.textContent = 'Sending…';
    try {
      await (await ready()).auth.sendEmailLink(draft.email, { data: { lang } });
      track('code_resent');
      sentAt = Date.now();
      status.classList.remove('is-error');
      status.textContent = 'New code sent. Use the newest email.';
    } catch (error) { status.classList.add('is-error'); status.textContent = say(error); }
    tick();
  });
  tick();
  resendTimer = setInterval(tick, 1000);

  notice = null;
  shell({ eyebrow: 'CHECK YOUR EMAIL', title: 'Enter your code.', step: 0,
    lead: null },
  el('p', { class: 'join-lead' }, 'We sent a 6-digit code to ', el('b', {}, draft.email),
    '. It comes from Cloud Mahjong and works for an hour.'),
  stage, form, status,
  el('p', { class: 'join-fine' }, 'Not there? Check spam or promotions. You can also tap the link in the email instead.'),
  el('p', { class: 'account-switch join-code-links' }, resend, ' · ',
    el('button', { class: 'text-link', type: 'button', onclick: () => { clearInterval(resendTimer); emailOpen = true; renderStart(); } }, 'Use a different email')),
  el('div', { id: 'join-turnstile', class: 'account-turnstile' }));
  boxes[0].focus();
}

// ---------- 3. Name and level ----------
let checkSeq = 0;
function renderName() {
  track('signup_step', { step: 'name' });
  const input = el('input', { name: 'username', required: '', class: 'account-input', maxlength: 16, autocomplete: 'nickname',
    autocapitalize: 'off', spellcheck: 'false', placeholder: 'Pick a username', 'aria-label': 'Username', 'aria-describedby': 'join-name-hint' });
  input.value = draft.name;
  const hint = el('p', { class: 'join-name-hint', id: 'join-name-hint', 'aria-live': 'polite' }, '1 to 16 letters, numbers or dashes.');
  const setHint = (kind, text) => { hint.className = `join-name-hint is-${kind}`; hint.textContent = text; };
  let available = null;
  let timer = null;
  const check = () => {
    clearTimeout(timer);
    const name = input.value.trim();
    draft.name = name;
    available = null;
    try { validateDisplayName(name); } catch { return setHint('bad', name ? 'Use 1 to 16 letters, numbers or single dashes.' : '1 to 16 letters, numbers or dashes.'); }
    if (name === profile?.displayName) { available = true; return setHint('ok', 'That is you.'); }
    setHint('wait', 'Checking…');
    const seq = ++checkSeq;
    timer = setTimeout(async () => {
      try {
        const r = await account.friends.usernameAvailable(name);
        if (seq !== checkSeq) return;
        available = r === 'ok';
        if (r === 'ok') setHint('ok', `${name} is free.`);
        else if (r === 'taken') setHint('bad', `${name} is taken. How about ${withNumber(name)}?`);
        else if (r === 'not_allowed') setHint('bad', 'That name is not allowed. Try another.');
        else setHint('bad', 'Use 1 to 16 letters, numbers or single dashes.');
      } catch { if (seq === checkSeq) setHint('wait', ''); }
    }, 300);
  };
  input.addEventListener('input', check);

  const levels = el('div', { class: 'join-levels', role: 'radiogroup', 'aria-label': 'How much do you play?' },
    LEVELS.map(([id, label]) => el('label', { class: 'join-level' },
      el('input', { type: 'radio', name: 'level', value: id, checked: draft.level === id ? true : null,
        onchange: () => { draft.level = id; } }),
      el('span', {}, el('b', {}, label)))));

  const save = el('button', { class: 'button button-jade account-wide', type: 'submit' }, 'Continue');
  const form = el('form', { class: 'account-form join-name-form' },
    el('label', { class: 'join-label', for: 'join-username' }, 'Your username'), input, hint,
    el('fieldset', { class: 'join-fieldset' }, el('legend', { class: 'join-label' }, 'How much do you play?'), levels,
      el('p', { class: 'join-fine' }, 'This only sets where your rating starts. It moves fast over your first games, so a wrong guess fixes itself.')),
    save);
  input.id = 'join-username';
  form.addEventListener('submit', busy(save, 'Saving…', async () => {
    const name = input.value.trim();
    validateDisplayName(name);
    if (name !== profile?.displayName) {
      profile = { ...profile, ...(await account.profiles.updateProfile({ displayName: name })) };
      document.dispatchEvent(new CustomEvent('account:profile', { detail: { profile } }));
    }
    try { await account.profiles.setRatingPrefs({ experience: draft.level }); } catch (e) { console.warn('[join] level not saved', e); }
    renderAbout();
    return false;
  }, renderName));

  shell({ eyebrow: 'YOU ARE IN', title: 'What should we call you?', step: 1,
    lead: 'This is the name other players see at the table and on the standings.' }, form);
  if (draft.name) check();
  input.focus();
  input.select();
}

// ---------- 4. How did you hear about us ----------
function renderAbout() {
  track('signup_step', { step: 'about' });
  const detail = el('input', { class: 'account-input join-detail', maxlength: 80, placeholder: 'Who or where? (optional)',
    'aria-label': 'Who or where (optional)' });
  detail.value = draft.detail;
  detail.addEventListener('input', () => { draft.detail = detail.value; });
  const wantsDetail = (k) => ['friend', 'club', 'other'].includes(k);
  const chips = el('div', { class: 'join-chips', role: 'radiogroup', 'aria-label': 'How did you hear about us?' },
    HEARD_FROM.map(([key, label]) => el('button', {
      class: 'join-chip', type: 'button', role: 'radio', 'aria-checked': String(draft.heard === key),
      onclick: (e) => {
        draft.heard = draft.heard === key ? null : key;
        for (const c of chips.children) c.setAttribute('aria-checked', String(c === e.currentTarget && draft.heard === key));
        detail.hidden = !wantsDetail(draft.heard);
      } }, label)));
  detail.hidden = !wantsDetail(draft.heard);

  const done = el('button', { class: 'button button-jade account-wide', type: 'button' }, 'Finish');
  done.addEventListener('click', busy(done, 'Finishing…', async () => { await complete(); return false; }, renderAbout));
  const skip = el('button', { class: 'text-link', type: 'button' }, 'Skip');
  skip.addEventListener('click', busy(skip, 'Finishing…', async () => { draft.heard = null; await complete(); return false; }, renderAbout));

  shell({ eyebrow: 'LAST QUESTION', title: 'How did you hear about us?', step: 2,
    lead: 'Optional. It helps a small team know what works.' },
  chips, detail, done, el('p', { class: 'account-switch' }, skip));
}

async function complete() {
  const method = readMethod();
  await finishSignup(account, { heardFrom: draft.heard, detail: draft.detail || null, lang, method });
  renderDone();
}

function renderDone() {
  const where = destination(next);
  const name = profile?.displayName;
  const go = el('a', { class: 'button button-jade account-wide', href: where ? next : '/tournaments/' },
    where ? `Continue to ${where}` : 'Join your first tournament for free');
  shell({ eyebrow: 'WELCOME TO THE HOUSE', title: name ? `Welcome, ${name}.` : 'Welcome to the house.' },
    el('div', { class: 'join-celebrate', 'aria-hidden': 'true' },
      ['winds-east', 'dragons-red', 'dots-5', 'bamboo-1', 'characters-8'].map((t, i) =>
        el('img', { src: `/tiles/${t}.webp`, alt: '', width: 48, height: 64, style: `--i:${i}` }))),
    el('p', { class: 'join-lead' }, 'The Nightly 7 is free every night at 7 PM Pacific. We sent a welcome email with the basics.'),
    go,
    where ? el('p', { class: 'account-switch' }, el('a', { class: 'text-link', href: '/tournaments/' }, 'Or see tonight’s tournament'))
      : next ? el('p', { class: 'account-switch' }, el('a', { class: 'text-link', href: next }, 'Or go back to where you were')) : null);
  go.focus();
}

// ---------- Signed in: who still needs the name and about steps ----------
function goNext() {
  const to = next ?? takeNext() ?? '/lobby/';
  takeNext();
  location.replace(to);
}

let finishing = false;
async function signedIn() {
  if (finishing) return;
  finishing = true;
  const user = account.auth.state().user;
  if (!next) next = takeNext();
  shell({ eyebrow: 'WELCOME', title: 'One moment.', lead: 'Getting your seat ready…' });
  let doneAt = null;
  try {
    profile = await account.profiles.getMyProfile();
    const { data } = await account.supabase.from('profiles_private').select('signup_completed_at').eq('user_id', user.id).maybeSingle();
    doneAt = data?.signup_completed_at ?? null;
  } catch (error) { console.warn('[join]', error); }
  const guestName = !profile?.displayName || /^Guest[a-z0-9]{6}$/i.test(profile.displayName);
  const old = Date.now() - Date.parse(user?.created_at ?? 0) > 864e5;
  // Finished before, or an account from before this page existed: carry on to where they were going.
  if (doneAt || (old && !guestName)) return goNext();
  draft.name = guestName
    ? (suggestUsername({ fullName: user?.user_metadata?.full_name ?? user?.user_metadata?.name, email: user?.email }) ?? '')
    : profile.displayName;
  if (profile?.experience) draft.level = profile.experience;
  renderName();
}

// The account sheet on other pages hands over the address it was given (?send=1).
function takeHandoff() {
  if (params.get('send') !== '1') return null;
  try {
    const e = sessionStorage.getItem('cm:join-email');
    sessionStorage.removeItem('cm:join-email');
    return e;
  } catch { return null; }
}

(async function boot() {
  const handoff = takeHandoff();
  if (handoff) { draft.email = handoff; emailOpen = true; }
  if (mode === 'signup' && !returning) track('signup_started', { from: 'join' });
  if (returning) shell({ eyebrow: 'WELCOME', title: 'One moment.', lead: 'Finishing your sign-in…' });
  else renderStart();
  try {
    await ready();
    const state = await account.auth.ready({ guest: false });
    if (state.error) notice = { kind: 'error', text: say(state.error) };
    if (state.signedIn && !state.isGuest) return signedIn();
    account.auth.onChange((s) => { if (s.signedIn && !s.isGuest && !verifying) signedIn(); });
    if (handoff && !state.error) {
      try { await sendCode(handoff); } catch (error) { notice = { kind: 'error', text: say(error) }; renderStart(); }
      return;
    }
    if (returning || state.error) renderStart();
  } catch (error) {
    console.error('[join]', error);
    notice = { kind: 'error', text: 'Sign-in is unavailable right now. Check your connection and refresh the page.' };
    renderStart();
  }
})();
