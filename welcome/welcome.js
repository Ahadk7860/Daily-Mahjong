// The new-player welcome at /welcome/: name, mahjong experience, coach, goal, then the membership
// offer (first week free) through Stripe Checkout, and a "you're in" screen on the way back.
// Answers are kept on the account (profiles_private.settings.onboarding), so a player who leaves
// half way picks up where they stopped.

import { initAccount, validateDisplayName, PLANS, TRIAL_DAYS, price, yearlySaving } from '/lib/account/index.js';
import * as coachSound from './coach-sound.js';
import { STEPS, EXPERIENCE, HEARD, COACHES, GOALS, suggestNames, nextPath, startStep, coachById, offerLine, longDate } from './welcome-model.js';

const root = document.querySelector('#wel');
const backBtn = document.querySelector('#wel-back');
const progress = document.querySelector('#wel-progress');
// Sound on/off sits in the header's empty right slot, shown on the coach screen (the one with sounds).
const soundBtn = coachSound.muteButton((on) => { if (on) coachSound.play('pick', 'mei'); });
document.querySelector('.wel-top-end')?.append(soundBtn);
const params = new URLSearchParams(location.search);
const next = nextPath(params);

let account = null;
let profile = null;
let saved = {};
let membership = { isMember: false, trialAvailable: true, status: 'none' };
let step = 'name';
let plan = 'yearly';
let busy = false;

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errorBox = (text) => el('p', { class: 'wel-error', role: 'alert' }, text);

async function save(patch) {
  saved = { ...saved, ...patch };
  try { await account.profiles.saveSettings({ onboarding: saved }); } catch (err) { console.warn('[welcome] could not save', err); }
}

function go(to) {
  step = to;
  render();
  window.scrollTo({ top: 0 });
}

function screen(...children) {
  root.replaceChildren(el('section', { class: 'wel-step' }, ...children));
  const i = STEPS.indexOf(step);
  progress.replaceChildren(...STEPS.slice(0, 5).map((_, n) => el('li', { class: n < i ? 'done' : n === i ? 'now' : '' })));
  progress.style.display = step === 'done' ? 'none' : '';
  backBtn.style.visibility = i <= 0 || step === 'done' ? 'hidden' : 'visible';
  soundBtn.style.visibility = step === 'coach' ? 'visible' : 'hidden';
  document.body.classList.toggle('wel-neon', step === 'offer');
}

// ---- 1. Name ----
function renderName() {
  const current = profile.displayName ?? '';
  const placeholder = /^Guest[0-9A-Z]{6}$/.test(current);   // the name every account starts with
  const input = el('input', { class: 'wel-input', id: 'wel-name', value: placeholder ? '' : current, maxlength: 16, autocomplete: 'nickname',
    autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': 'wel-name-hint', 'aria-label': 'Username' });
  const mark = el('span', { class: 'wel-field-mark', 'aria-hidden': 'true' });
  const hint = el('p', { class: 'wel-hint', id: 'wel-name-hint', role: 'status' });
  const goBtn = el('button', { class: 'wel-go', type: 'submit' }, 'Continue');
  const chips = el('div', { class: 'wel-chips' });
  let checking = 0;
  let ok = false;

  async function check() {
    const name = input.value.trim();
    const mine = ++checking;
    ok = false;
    try { validateDisplayName(name); } catch {
      hint.className = 'wel-hint is-bad'; hint.textContent = 'Use 1 to 16 letters, numbers or dashes.'; mark.textContent = ''; return;
    }
    if (name === current) { ok = true; hint.className = 'wel-hint is-ok'; hint.textContent = 'Nice! That username is yours.'; mark.textContent = '✅'; return; }
    hint.className = 'wel-hint'; hint.textContent = 'Checking…';
    const answer = await account.friends.usernameAvailable(name).catch(() => 'ok');
    if (mine !== checking) return;
    ok = answer === 'ok';
    hint.className = `wel-hint ${ok ? 'is-ok' : 'is-bad'}`;
    hint.textContent = ok ? 'Nice! That username is available.' : answer === 'taken' ? 'That name is taken. Try another.' : 'That name is not allowed. Try another.';
    mark.textContent = ok ? '✅' : '';
  }
  let timer = 0;
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(check, 300); });

  const form = el('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    if (busy) return;
    await check();
    if (!ok) { input.focus(); return; }
    busy = true; goBtn.disabled = true;
    const name = input.value.trim();
    try {
      if (name !== current) profile = { ...profile, ...await account.profiles.updateProfile({ displayName: name }) };
      await save({ named: true });
      go('experience');
    } catch (err) {
      hint.className = 'wel-hint is-bad';
      hint.textContent = err?.code === 'name_taken' ? 'That name is taken. Try another.' : err?.message ?? 'Could not save that name. Try again.';
    } finally { busy = false; goBtn.disabled = false; }
  } },
  el('div', { class: 'wel-field' }, input, mark), hint,
  el('p', { class: 'wel-try' }, 'Not sure? Try one of these:'), chips,
  goBtn);

  const email = account.auth.state()?.user?.email;
  screen(email ? el('p', { class: 'wel-email' }, email) : null,
    el('h1', { class: 'wel-h' }, 'Choose a username'),
    el('p', { class: 'wel-sub' }, 'You can change this later'), form);
  if (input.value) check();
  // Suggestions: only the ones nobody holds.
  Promise.all(suggestNames(Math.random, 7).map(async (n) => ((await account.friends.usernameAvailable(n).catch(() => 'no')) === 'ok' ? n : null)))
    .then((names) => {
      const free = names.filter(Boolean).slice(0, 5);
      chips.replaceChildren(...free.map((n) => el('button', { class: 'wel-chip', type: 'button', onclick: () => { input.value = n; check(); } }, n)));
      if (!input.value && free[0]) { input.value = free[0]; check(); }
    });
}

// ---- 2. Experience ----
function choices(items, chosen, onPick, { cls = '', img } = {}) {
  return el('div', { class: `wel-options ${cls}`, role: 'group' }, items.map((it) => el('button', {
    class: 'wel-option', type: 'button', 'aria-pressed': String(it.id === chosen), onclick: () => onPick(it.id),
  }, img ? el('img', { src: img(it), alt: '', width: 34, height: 46 }) : null, it.label)));
}

function renderExperience() {
  let chosen = saved.experience ?? profile.experience ?? null;
  let heard = saved.heard ?? null;
  const goBtn = el('button', { class: 'wel-go', type: 'button', disabled: !chosen, onclick: async () => {
    if (!chosen || busy) return;
    busy = true;
    // Sets where the rating starts; refused (and harmless) once rated games have been played.
    await account.profiles.setRatingPrefs({ experience: chosen }).catch(() => {});
    await save({ experience: chosen, heard });
    busy = false;
    go('coach');
  } }, 'Continue');
  const draw = () => {
    screen(el('h1', { class: 'wel-h' }, 'What is your mahjong experience?'),
      choices(EXPERIENCE, chosen, (id) => { chosen = id; goBtn.disabled = false; draw(); }, { img: (it) => `/tiles/${it.tile}.webp` }),
      el('h2', { class: 'wel-heard-h' }, 'How did you hear about Cloud Mahjong?'),
      el('p', { class: 'wel-sub' }, 'Optional'),
      el('div', { class: 'wel-chips', role: 'group', 'aria-label': 'How did you hear about Cloud Mahjong?' }, HEARD.map((h) => el('button', {
        class: 'wel-chip', type: 'button', 'aria-pressed': String(h.id === heard),
        onclick: () => { heard = heard === h.id ? null : h.id; draw(); },
      }, h.label))),
      goBtn);
  };
  draw();
}

// ---- 3. Coach ----
function renderCoach() {
  let chosen = saved.coach ?? COACHES[0].id;
  const draw = () => {
    const c = coachById(chosen);
    screen(el('h1', { class: 'wel-h' }, 'Choose your coach'),
      el('div', { class: 'wel-coach-say' }, el('img', { src: c.img, alt: '', width: 96, height: 96 }), el('p', { class: 'wel-bubble' }, c.line)),
      el('div', { class: 'wel-coaches', role: 'group', 'aria-label': 'Coaches' }, COACHES.map((k) => el('button', {
        class: 'wel-coach', type: 'button', 'aria-pressed': String(k.id === chosen), 'data-coach': k.id,
        onclick: () => { chosen = k.id; coachSound.play('pick', k.id); draw(); },
        onpointerenter: (e) => { if (e.pointerType === 'mouse' && k.id !== chosen) coachSound.play('hover'); },
      }, el('img', { src: k.img, alt: '', width: 140, height: 140, loading: 'lazy' }), k.name))),
      el('button', { class: 'wel-go', type: 'button', onclick: async () => { coachSound.play('confirm'); await save({ coach: chosen }); go('goal'); } }, 'Continue'));
  };
  draw();
}

// ---- 4. Goal ----
function renderGoal() {
  let chosen = saved.goal ?? null;
  const goBtn = el('button', { class: 'wel-go', type: 'button', disabled: !chosen, onclick: async () => {
    if (!chosen) return;
    await save({ goal: chosen, goalSkipped: false });
    go(membership.isMember ? 'done' : 'offer');
  } }, 'Continue');
  const draw = () => screen(el('h1', { class: 'wel-h' }, 'What’s your goal?'),
    choices(GOALS, chosen, (id) => { chosen = id; goBtn.disabled = false; draw(); }, { cls: 'wel-goals', img: (it) => it.icon }),
    goBtn,
    el('button', { class: 'wel-skip', type: 'button', onclick: async () => { await save({ goalSkipped: true }); go(membership.isMember ? 'done' : 'offer'); } }, 'Skip'));
  draw();
}

// ---- 5. The offer ----
function renderOffer() {
  const coach = coachById(saved.coach);
  const trial = membership.trialAvailable;
  const fmt = { plans: PLANS, trialDays: TRIAL_DAYS, price };
  const out = el('div');
  const draw = () => {
    const p = PLANS[plan];
    screen(el('h1', { class: 'wel-h' }, 'Unlock your potential'),
      el('ul', { class: 'wel-perks' },
        el('li', {}, `AI coach: ${coach.name} reviews your hands`),
        el('li', {}, 'Every Cloud Mahjong tournament'),
        el('li', {}, 'Cancel anytime')),
      el('div', { class: 'wel-art', 'aria-hidden': 'true' }, ['winds-east', 'dragons-red', 'dragons-green', 'dragons-white', 'flowers-plum']
        .map((t, i) => el('img', { src: `/tiles/${t}.webp`, alt: '', width: 68, height: 90, style: `--i:${i}` }))),
      el('div', { class: 'wel-plans', role: 'group', 'aria-label': 'Billing' }, ['yearly', 'monthly'].map((k) => el('button', {
        class: 'wel-plan', type: 'button', 'aria-pressed': String(k === plan), onclick: () => { plan = k; draw(); },
      }, PLANS[k].label, k === 'yearly' ? el('small', {}, `SAVE ${yearlySaving()}%`) : null))),
      el('p', { class: 'wel-terms' }, offerLine(plan, trial, fmt)),
      el('button', { class: 'wel-go wel-pay', type: 'button', id: 'wel-pay', onclick: startCheckout }, trial ? 'Try for $0.00' : `Join for ${price(p.cents)}`),
      el('button', { class: 'wel-skip', type: 'button', onclick: async () => { await save({ doneAt: new Date().toISOString() }); location.assign(next); } }, 'No, thank you'),
      el('p', { class: 'wel-fine' }, trial
        ? `Checkout is by Stripe. Nothing is charged today; ${price(p.cents)} is charged when your free week ends unless you cancel before then. It then renews every ${p.per} at that price until you cancel in Settings. `
        : `Checkout is by Stripe. Renews every ${p.per} at ${price(p.cents)} until you cancel in Settings. `,
      el('a', { href: '/subscription-terms/', target: '_blank', rel: 'noopener' }, 'Subscription Terms'), ' · ',
      el('a', { href: '/refunds/', target: '_blank', rel: 'noopener' }, 'Refund Policy')),
      out);
  };
  async function startCheckout() {
    if (busy) return;
    busy = true;
    const btn = document.querySelector('#wel-pay');
    btn.disabled = true; btn.textContent = 'Opening checkout…';
    try {
      await save({ doneAt: new Date().toISOString(), plan });
      const back = `/welcome/?next=${encodeURIComponent(next)}`;
      const res = await account.membership.checkout({ plan, returnTo: back, cancelTo: `${back}&step=offer` });
      location.assign(res.url);
    } catch (err) {
      busy = false;
      draw();
      out.replaceChildren(errorBox(err?.message ?? 'Checkout could not open. Try again in a moment.'));
    }
  }
  draw();
}

// ---- 6. Done ----
async function renderDone() {
  const coach = coachById(saved.coach);
  const back = params.get('checkout') === 'done';
  const body = el('p', { class: 'wel-bubble' }, 'One moment…');
  screen(el('div', { class: 'wel-done' },
    el('h1', { class: 'wel-h' }, 'You’re in.'),
    el('div', { class: 'wel-coach-say' }, el('img', { src: coach.img, alt: '', width: 96, height: 96 }), body),
    el('a', { class: 'wel-go', href: next, style: 'text-decoration:none;display:grid;place-items:center' }, 'Start playing')));
  // Stripe's webhook can take a few seconds: read the subscription straight from Stripe.
  for (let i = 0; back && !membership.isMember && i < 4; i++) {
    membership = await account.membership.sync().catch(() => membership);
    if (!membership.isMember) await sleep(2000);
  }
  if (membership.isMember && membership.status === 'trialing' && membership.trialEnd) {
    body.textContent = `I’m ${coach.name}, your coach. Your free week runs until ${longDate(membership.trialEnd)}. Let’s play.`;
  } else if (membership.isMember) {
    body.textContent = `I’m ${coach.name}, your coach. Welcome to the club. Let’s play.`;
  } else if (back) {
    body.textContent = 'Your payment is still being confirmed. It usually takes a minute; your membership turns on by itself.';
  } else {
    body.textContent = `I’m ${coach.name}. Whenever you’re ready, I’m here.`;
  }
  if (params.has('checkout')) history.replaceState(null, '', `/welcome/?step=done&next=${encodeURIComponent(next)}`);
}

function render() {
  ({ name: renderName, experience: renderExperience, coach: renderCoach, goal: renderGoal, offer: renderOffer, done: renderDone })[step]();
}

backBtn.addEventListener('click', () => {
  const i = STEPS.indexOf(step);
  if (i > 0) go(STEPS[i - 1]);
});

async function boot() {
  try {
    account = await initAccount({ turnstileContainer: document.body });
    const state = await account.auth.ready({ guest: false });
    if (!state.signedIn || state.isGuest) {
      screen(el('h1', { class: 'wel-h' }, 'Sign in first'),
        el('p', { class: 'wel-sub' }, 'Make a free account, then come back here to start your free week.'),
        el('a', { class: 'wel-go', href: '/lobby/', style: 'text-decoration:none;display:grid;place-items:center' }, 'Sign up or log in'));
      backBtn.style.visibility = 'hidden';
      return;
    }
    profile = await account.profiles.getMyProfile();
    saved = profile.private?.settings?.onboarding ?? {};
    membership = await account.membership.get().catch(() => membership);
    if (saved.plan) plan = saved.plan;
    if (params.get('plan') === 'monthly' || params.get('plan') === 'yearly') plan = params.get('plan');
    step = startStep(params, saved, membership);
    if (params.get('step') === 'done') step = 'done';
    render();
  } catch (err) {
    console.error('[welcome]', err);
    root.replaceChildren(el('section', { class: 'wel-step' }, el('h1', { class: 'wel-h' }, 'Something went wrong'),
      errorBox('We could not load your account. Check your connection and refresh the page.')));
  }
}
boot();
