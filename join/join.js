// The sign-up page (/join/). Every way to play needs an account, so play links send visitors here
// with ?next=<where they were going> (lib/require-account.js), and they go back there once in.
//
// Two steps, each with one reminder that starts unticked:
//   1. Sign in (Google first, or an email link), with "Add the Nightly 7 to my calendar". That
//      choice waits in this browser (and in the email link's user metadata) until the account exists.
//   2. Once signed in: "Text me before the Nightly 7", with a phone number and the consent wording
//      below. Then lib/notify/signup.js saves both choices and asks for the welcome email.

import '/lib/require-account.js';
import { initAccount } from '/lib/account/index.js';
import { normalizePhone, savePending, readPending, saveNext, takeNext, metadataFor, finishSignup, signupPending } from '/lib/notify/signup.js';
import { calendarButtons } from '/lib/calendar-ui.js';

const gate = globalThis.cloudMahjongGate;
const card = document.querySelector('#join');
const params = new URLSearchParams(location.search);
const lang = document.documentElement.dataset.lang || 'en';

// The exact words stored with a yes to texts (US carriers and TCPA want the consent on record).
export const SMS_CONSENT = 'By ticking this box, you agree to get recurring automated reminder texts from Cloud Mahjong at this number, about 1 a day before the Nightly 7. Consent is not a condition of playing. Msg & data rates may apply. Reply STOP to cancel, HELP for help.';

let mode = params.get('mode') === 'login' ? 'login' : 'signup';
if (params.has('next')) saveNext(gate.safeNext(params.get('next')));
let next = params.has('next') ? gate.safeNext(params.get('next')) : null;
const returning = /[?&#](code|error|error_code|error_description|access_token)=/.test(location.search + location.hash);

const MESSAGES = {
  captcha_failed: 'We could not check that you are human. Refresh the page and try again.',
  captcha_timeout: 'The human check took too long. Try again.',
  captcha_unavailable: 'The human check could not load. Check your connection and try again.',
  invalid_email: 'Enter a valid email address.',
  rate_limited: 'Too many tries. Wait a minute and try again.',
  over_email_send_rate_limit: 'Too many emails sent just now. Wait a few minutes and try again.',
  over_request_rate_limit: 'Too many tries. Wait a minute and try again.',
  otp_expired: 'That sign-in link was already used or has expired. Enter your email and we will send a new one.',
  access_denied: 'That sign-in link was already used or has expired. Enter your email and we will send a new one.',
  link_not_finished: 'That sign-in link could not be finished here. Enter your email and we will send a new one.',
  network: 'Could not reach the sign-in service. Check your connection and try again.',
};
const say = (error) => MESSAGES[error?.code] ?? error?.message ?? 'Something went wrong. Try again.';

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
  if (u.pathname.startsWith('/play') || u.pathname.startsWith('/table')) return 'your practice game';
  return null;
}

let account = null;
let notice = null;
const draft = { email: '', sms: false, phone: '', calendar: false };
const pending = readPending();
if (pending) Object.assign(draft, { calendar: !!pending.calendar });

function shell(eyebrow, title, lead, ...body) {
  card.replaceChildren(...[
    el('span', { class: 'brand-seal', lang: 'zh-HK' }, '東'),
    el('p', { class: 'eyebrow' }, eyebrow),
    el('h1', { class: 'join-title' }, title),
    lead ? el('p', { class: 'join-lead' }, lead) : null,
    ...body,
    notice ? el('p', { class: `account-notice account-notice-${notice.kind}`, role: 'status' }, notice.text) : null,
  ].filter(Boolean));
}

function busy(button, label, work, redrawWith = () => renderForm()) {
  return async (event) => {
    event?.preventDefault();
    const original = button.textContent;
    button.disabled = true;
    button.textContent = label;
    notice = null;
    let redraw = true;
    try { redraw = (await work()) !== false; } catch (error) { notice = { kind: 'error', text: say(error), field: error?.code }; }
    finally { button.disabled = false; button.textContent = original; if (redraw) redrawWith(); }
  };
}

function check(name, title, hint, checked) {
  const input = el('input', { type: 'checkbox', name, checked: checked || null });
  // Unticked unless the player ticks it (or ticked it before leaving for Google / their email).
  input.checked = !!checked;
  input.addEventListener('change', () => { draft[name] = input.checked; (name === 'sms' ? renderTexts : renderForm)(); });
  return el('label', { class: 'join-check' }, input, el('span', {}, el('b', {}, title), el('small', {}, hint)));
}

// Step 1's choice (the calendar), saved before leaving for Google or the email.
const step1 = () => ({ calendar: draft.calendar, lang });

// Step 2's choice. Throws a readable error when the number is missing.
function textChoice() {
  if (!draft.sms) return { sms: false, phone: null, consent: null };
  const phone = normalizePhone(draft.phone);
  if (!phone) {
    const e = new Error('Enter a mobile number for text reminders, or untick the box.');
    e.code = 'phone';
    throw e;
  }
  return { sms: true, phone, consent: SMS_CONSENT };
}

async function ready() {
  if (account) return account;
  account = await initAccount({ turnstileContainer: '#join-turnstile' });
  return account;
}

function renderForm() {
  const signup = mode === 'signup';
  const where = destination(next);

  const google = el('button', { class: 'button button-jade account-wide', type: 'button' }, 'Continue with Google');
  google.addEventListener('click', busy(google, 'Opening Google…', async () => {
    if (signup) savePending(step1());
    await (await ready()).auth.signInWithGoogle();
    return false;
  }));

  const email = el('input', { type: 'email', name: 'email', required: '', autocomplete: 'email',
    placeholder: 'you@example.com', class: 'account-input', 'aria-label': 'Email address' });
  email.value = draft.email;
  email.addEventListener('input', () => { draft.email = email.value; });
  const send = el('button', { class: 'button button-outline account-wide', type: 'submit' }, 'Email me a link');
  const form = el('form', { class: 'account-form' }, email, send);
  form.addEventListener('submit', busy(send, 'Sending…', async () => {
    const prefs = signup ? step1() : null;
    if (prefs) savePending(prefs);
    await (await ready()).auth.sendEmailLink(email.value, prefs ? { data: metadataFor(prefs, next) } : {});
    notice = { kind: 'ok', text: `Check ${email.value.trim()} for a sign-in link. It works once, on any device, and expires in an hour.` };
  }));

  shell(signup ? 'WELCOME TO THE HOUSE' : 'WELCOME BACK',
    signup ? 'Take a seat.' : 'Welcome back.',
    signup
      ? 'Make a free account to play practice games, open rooms with friends and enter the Nightly 7. No password needed.'
      : 'Log in with Google, or we will email you a link.',
    where ? el('p', { class: 'join-back' }, `You will go straight back to ${where} once you are in.`) : null,
    signup ? el('div', { class: 'join-opts join-opts-inline' },
      check('calendar', 'Add the Nightly 7 to my calendar', 'We email you a calendar invite that repeats every night at 7 PM Pacific.', draft.calendar)) : null,
    google,
    el('p', { class: 'account-or' }, 'or'),
    form,
    el('div', { id: 'join-turnstile', class: 'account-turnstile' }),
    el('p', { class: 'account-switch' },
      signup ? 'Already have an account? ' : 'New here? ',
      el('button', { class: 'text-link', type: 'button', onclick: () => { notice = null; mode = signup ? 'login' : 'signup'; renderForm(); } },
        signup ? 'Log in' : 'Sign up')),
  );
}

// Step 2, once signed in: text reminders (unticked until the player ticks it).
function renderTexts() {
  const phoneBox = draft.sms ? el('div', { class: 'join-phone' },
    (() => {
      const input = el('input', { type: 'tel', name: 'phone', autocomplete: 'tel', inputmode: 'tel',
        placeholder: '(415) 555-0123', 'aria-label': 'Mobile number', value: draft.phone });
      input.value = draft.phone;
      input.addEventListener('input', () => { draft.phone = input.value; input.removeAttribute('aria-invalid'); });
      if (notice?.field === 'phone') input.setAttribute('aria-invalid', 'true');
      return input;
    })(),
    el('p', { class: 'join-fine' }, SMS_CONSENT, ' ', el('a', { href: '/terms/' }, 'Terms'), ' · ', el('a', { href: '/privacy/' }, 'Privacy'))) : null;

  const save = el('button', { class: 'button button-jade account-wide', type: 'button' }, 'Continue');
  save.addEventListener('click', busy(save, 'Saving…', async () => {
    await complete(textChoice());
    return false;
  }, renderTexts));

  shell('ONE MORE THING', 'Want a text before the Nightly 7?',
    'We can text you a little before 7 PM Pacific each night. It is optional, and you can stop any time.',
    el('div', { class: 'join-opts join-opts-inline' },
      check('sms', 'Text me before the Nightly 7', 'One short text a day, a little before 7 PM Pacific.', draft.sms),
      phoneBox),
    save,
  );
}

function go() {
  const to = next ?? takeNext() ?? '/home/';
  takeNext();
  location.replace(to);
}

// Signed in with a full account: save the choices, ask for the welcome email, then carry on.
let finishing = false;
async function signedIn() {
  if (finishing) return;
  finishing = true;
  const user = account.auth.state().user;
  if (!next) {
    next = takeNext();
    const meta = user?.user_metadata?.signup_next;
    if (!next && meta && Date.now() - Date.parse(user.created_at) < 864e5) next = gate.safeNext(meta);
  }
  // Already set up in this browser (an existing player who opened this page): carry on.
  if (!signupPending(account)) return go();
  notice = null;
  renderTexts();
}

// Save both choices, ask for the welcome email, then show what is on or carry on.
async function complete(texts) {
  shell('WELCOME TO THE HOUSE', 'You are in.', 'Setting up your seat…');
  let prefs = null;
  try { prefs = await finishSignup(account, { lang, extra: texts }); } catch (error) { console.warn('[join]', error); }
  if (!prefs?.calendar && !prefs?.sms) return go();
  const where = destination(next);
  shell('WELCOME TO THE HOUSE', 'You are in.', null,
    el('ul', { class: 'join-done-list' },
      prefs.calendar ? el('li', {}, '📅 Your calendar invite is in the welcome email. Or add it now:') : null,
      prefs.sms ? el('li', {}, '💬 Text reminders are on. Reply STOP to any text to turn them off.') : null),
    prefs.calendar ? calendarButtons() : null,
    el('button', { class: 'button button-jade account-wide', type: 'button', onclick: go },
      where ? `Continue to ${where}` : 'Continue'));
}

(async function boot() {
  if (returning) shell('WELCOME TO THE HOUSE', 'One moment.', 'Finishing your sign-in…');
  else renderForm();
  try {
    await ready();
    const state = await account.auth.ready({ guest: false });
    if (state.error) notice = { kind: 'error', text: say(state.error) };
    if (state.signedIn && !state.isGuest) return signedIn();
    account.auth.onChange(() => {
      const s = account.auth.state();
      if (s.signedIn && !s.isGuest) signedIn();
    });
    renderForm();
  } catch (error) {
    console.error('[join]', error);
    notice = { kind: 'error', text: 'Sign-in is unavailable right now. Check your connection and refresh the page.' };
    renderForm();
  }
})();
