// The Settings page: tiles, table view, practice games and sound; with an account, also how you sign in,
// prize details and logging out (the Account group, built by /account/account-cards.js).
//
// These are the settings the table reads from this browser (localStorage 'mahjong3d' and
// 'mahjong-muted'), so the page works with no account. With an account the same settings are
// saved there too and follow the player to other devices (see play/account-settings.js).
// Nothing is saved until Save changes is pressed.

import { el, setStatus, guardUnsaved, hasSavedSession } from '/account/dom.js';
import { languageSwitch } from '/i18n.js';
import { signInCard, prizeCard, sessionCard, membershipCard } from '/account/account-cards.js';
import { SETTING_DEFAULTS, SETTING_CHOICES, normalizeSettings, changedSettings, toStored,
         toAccountSettings, pickSettings } from '/account/form-model.js';

const KEY = 'mahjong3d';
const AT = 'mahjong3d-at';
const MUTED = 'mahjong-muted';

const form = document.querySelector('#settings-form');
const bar = document.querySelector('#save-bar');
const saveButton = document.querySelector('#settings-save');
const discardButton = document.querySelector('#settings-discard');
const resetButton = document.querySelector('#settings-reset');
const status = document.querySelector('#settings-status');
const where = document.querySelector('#settings-where');

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
function readDevice() {
  let table = null;
  try { table = JSON.parse(read(KEY) ?? 'null'); } catch { /* a damaged copy counts as none */ }
  const muted = read(MUTED);
  if (!table && muted === null) return { settings: null, raw: {}, at: 0 };
  return { settings: normalizeSettings({ ...(table ?? {}), muted: muted === 'true' }), raw: table ?? {}, at: Number(read(AT)) || 0 };
}
/** Writes to this browser. Throws when storage is blocked or full. */
function writeDevice(settings, at) {
  const { table, muted } = toStored(settings);
  // Keep anything else the table has stored under the same key.
  localStorage.setItem(KEY, JSON.stringify({ ...readDevice().raw, ...table }));
  localStorage.setItem(AT, String(at));
  localStorage.setItem(MUTED, String(muted));
}

let saved = normalizeSettings(readDevice().settings);   // what is stored now
let profiles = null;                                    // set once an account is known
let saving = false;

// ---- The form ---------------------------------------------------------------------------

// Pictures of each look, cut from screenshots of the real table (seed 7, same deal), so a
// player sees what Neon or After Dark, or the 3D table, looks like before picking it.
const PREVIEWS = {
  tiles: { neon: '/assets/settings/tiles-neon.8d5753bb.webp', 'after-dark': '/assets/settings/tiles-after-dark.e1790eae.webp' },
  amTiles: { ivory: '/assets/settings/am-tiles-ivory.db6ca7a9.webp', white: '/assets/settings/am-tiles-white.994145d7.webp' },
  view: { '2d': '/assets/settings/view-2d.7f7cb858.webp', '3d': '/assets/settings/view-3d.22b9c28f.webp' },
  layout: { render: '/assets/settings/view-3d.22b9c28f.webp', classic: '/assets/settings/layout-classic.e201e3ab.webp' },
};
const preview = (name, value) => PREVIEWS[name]?.[value]
  ? el('img', { class: 'choice-art', src: PREVIEWS[name][value], alt: '', width: '640', height: name === 'tiles' || name === 'amTiles' ? '295' : '438', loading: 'lazy', decoding: 'async' })
  : null;

const choice = (name, legend, hint) => el('fieldset', { class: 'field' },
  el('legend', {}, legend),
  el('div', { class: PREVIEWS[name] ? 'pick choice-pick has-art' : 'pick choice-pick' }, SETTING_CHOICES[name].map((c) => el('label', {},
    el('input', { type: 'radio', name, value: String(c.value) }),
    PREVIEWS[name]
      ? el('span', {}, preview(name, c.value), el('span', { class: 'choice-text' }, c.label, el('small', {}, c.note)))
      : el('span', {}, c.label, el('small', {}, c.note))))),
  hint ? el('span', { class: 'field-hint' }, hint) : null);
const toggle = (name, title, note) => el('label', { class: 'switch' },
  el('span', {}, el('b', {}, title), el('small', {}, note)),
  el('input', { type: 'checkbox', name, role: 'switch' }));
const card = (id, title, note, ...body) => el('section', { class: 'acct-card', 'aria-labelledby': id },
  el('h2', { id }, title), el('p', { class: 'acct-card-note' }, note), body);

form.replaceChildren(
  card('set-table', 'Table', 'How the table looks on this device.',
    choice('tiles', 'Tile set', 'Used at Hong Kong tables.'),
    choice('amTiles', 'American tiles', 'Used at American Mahjong tables.'),
    choice('view', 'Table view', 'The 3D table needs a recent phone or computer. You can switch back at the table at any time.'),
    choice('layout', 'Layout'),
    toggle('large', 'Larger tiles', 'Bigger tiles in your own hand on the standard table.')),
  card('set-practice', 'Practice games', 'Used when you play against bots. Tournaments and rooms use their own rules.',
    choice('faan', 'Smallest winning hand'),
    choice('skill', 'Bots')),
  card('set-sound', 'Sound', 'Tile clicks, calls and the win chime.',
    toggle('sound', 'Table sounds', 'Turn off to play silently.')),
  // Not part of the form: the language changes the moment it is picked and is kept on this device.
  card('set-language', 'Language', 'Changes at once, on every page. Kept on this device.', languageSwitch({ full: true, keep: true })));

const NUMERIC = new Set(['faan', 'skill']);
function fill(settings) {
  for (const name of Object.keys(SETTING_CHOICES)) {
    for (const input of form.querySelectorAll(`input[name="${name}"]`)) input.checked = input.value === String(settings[name]);
  }
  form.elements.large.checked = settings.large;
  form.elements.sound.checked = !settings.muted;
}
function current() {
  const data = new FormData(form);
  const out = {};
  for (const name of Object.keys(SETTING_CHOICES)) {
    const value = data.get(name);
    out[name] = NUMERIC.has(name) ? Number(value) : value;
  }
  out.large = form.elements.large.checked;
  out.muted = !form.elements.sound.checked;
  return normalizeSettings(out);
}
const isDirty = () => changedSettings(current(), saved).length > 0;
function sync() {
  const dirty = isDirty();
  bar.hidden = !dirty;
  saveButton.disabled = saving;
  discardButton.disabled = saving;
  resetButton.disabled = saving || changedSettings(current(), SETTING_DEFAULTS).length === 0;
  document.body.style.paddingBottom = dirty ? `${bar.offsetHeight}px` : '';
}

form.addEventListener('change', () => { setStatus(status); sync(); });
guardUnsaved(isDirty);

discardButton.addEventListener('click', () => { fill(saved); setStatus(status, 'info', 'Changes discarded.'); sync(); });
resetButton.addEventListener('click', () => {
  fill(SETTING_DEFAULTS);
  setStatus(status, 'info', isDirty() ? 'Defaults filled in. Press Save changes to keep them.' : 'These are already the defaults.');
  sync();
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saving || !isDirty()) return;
  const next = current();
  const at = Date.now();
  saving = true; sync();
  saveButton.textContent = 'Saving…';
  let message;
  try {
    writeDevice(next, at);
    saved = next;
    message = ['ok', 'Saved on this device.'];
    if (profiles) {
      try {
        await profiles.saveSettings(toAccountSettings(next, at));
        message = ['ok', 'Saved to your account. Your other devices pick it up the next time they open the table.'];
      } catch (error) {
        console.error('[settings]', error);
        message = ['error', 'Saved on this device, but not to your account. Check your connection, then press Save to account.'];
        offerRetry();
      }
    }
  } catch (error) {
    console.error('[settings]', error);
    message = ['error', 'This browser would not store the settings. Private browsing can block this. Nothing was changed.'];
  } finally {
    saving = false;
    saveButton.textContent = 'Save changes';
    sync();
    setStatus(status, ...message);
  }
});

// After the account copy failed: one button that sends what this device now has.
let retry = null;
function offerRetry() {
  retry?.remove();
  retry = el('button', { class: 'button button-outline', type: 'button' }, 'Save to account');
  retry.addEventListener('click', async () => {
    retry.disabled = true;
    try {
      await profiles.saveSettings(toAccountSettings(saved, Number(read(AT)) || Date.now()));
      retry.remove(); retry = null;
      setStatus(status, 'ok', 'Saved to your account.');
    } catch (error) {
      console.error('[settings]', error);
      retry.disabled = false;
      setStatus(status, 'error', 'Still not saved to your account. Check your connection and try again.');
    }
  });
  status.before(retry);
}

// ---- Account: sign-in, prize details, log out ----------------------------------------------------

const accountBox = document.querySelector('#account');
const accountChecks = new Set();      // the account forms' unsaved-change checks
guardUnsaved(() => [...accountChecks].some((check) => check()));
let accountShown = null;

async function showAccount(account) {
  const state = account?.auth.state();
  if (!state?.signedIn || state.isGuest) { accountShown = null; accountChecks.clear(); accountBox.hidden = true; accountBox.replaceChildren(); return; }
  if (accountShown === state.user.id) return;
  accountShown = state.user.id;
  let profile;
  try { profile = await account.profiles.getMyProfile(); }
  catch (error) {
    console.error('[settings] account', error);
    accountShown = null;
    accountBox.hidden = false;
    accountBox.replaceChildren(el('h2', { class: 'settings-group-title' }, 'Account'),
      el('section', { class: 'acct-card acct-state' }, el('h2', {}, 'Your account details did not load.'),
        el('p', {}, 'This is usually a connection problem. Nothing has been changed.'),
        el('div', { class: 'acct-state-actions' }, el('button', { class: 'button button-jade', type: 'button', onclick: () => showAccount(account) }, 'Try again'))));
    return;
  }
  const draw = () => {
    accountChecks.clear();
    const ctx = { account, profile, unsaved: accountChecks, redraw: draw };
    accountBox.replaceChildren(el('h2', { class: 'settings-group-title' }, 'Account'),
      membershipCard(ctx), signInCard({ ...ctx, user: account.auth.state().user }), prizeCard(ctx), sessionCard(ctx));
  };
  draw();
  accountBox.hidden = false;
  if (location.hash === '#account') accountBox.scrollIntoView({ block: 'start' });
}

// ---- The account's copy -------------------------------------------------------------------

async function useAccount(account) {
  const state = account?.auth.state();
  if (!state?.signedIn || state.isGuest) {
    profiles = null;
    where.textContent = 'How your table looks and sounds, and how practice games play. Saved on this device. Log in to keep them on every device.';
    return;
  }
  if (profiles === account.profiles) return;
  profiles = account.profiles;
  where.textContent = 'How your table looks and sounds, and how practice games play. Saved to your account, so they follow you to every device.';
  try {
    const remote = await profiles.getSettings();
    const device = readDevice();
    const picked = pickSettings({ local: device.settings, localAt: device.at, remote });
    if (picked.from !== 'account' || changedSettings(picked.settings, saved).length === 0) return;
    // The account has a newer copy. Take it, unless the player is part-way through a change.
    const editing = isDirty();
    try { writeDevice(picked.settings, Number(remote.table_at) || Date.now()); } catch { /* shown, even if this browser cannot store it */ }
    saved = picked.settings;
    if (editing) { setStatus(status, 'info', 'Your account has newer settings from another device. Discard to see them, or Save changes to replace them.'); }
    else { fill(saved); setStatus(status, 'info', 'Loaded the settings saved to your account.'); }
    sync();
  } catch (error) {
    console.error('[settings]', error);
    setStatus(status, 'info', 'Your account’s settings did not load. Showing the ones on this device.');
  }
}

document.addEventListener('account:change', (event) => { if (event.detail?.account) { useAccount(event.detail.account); showAccount(event.detail.account); } });
fill(saved);
sync();
useAccount(null);
if (hasSavedSession()) globalThis.dailyMahjongAccount?.ensure().then((account) => { if (account) { useAccount(account); showAccount(account); } });

// ---- Left menu: mark the section in view ---------------------------------------------------------

{
  const links = [...document.querySelectorAll('.snav a[data-sec]')];
  const mark = (id) => links.forEach((a) => (a.dataset.sec === id ? a.setAttribute('aria-current', 'location') : a.removeAttribute('aria-current')));
  mark(location.hash.slice(1) || 'set-table');
  links.forEach((a) => a.addEventListener('click', () => mark(a.dataset.sec)));
  if ('IntersectionObserver' in globalThis) {
    const seen = new IntersectionObserver((entries) => {
      const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (top) mark(top.target.id);
    }, { rootMargin: '-90px 0px -60% 0px' });
    links.forEach((a) => { const s = document.getElementById(a.dataset.sec); if (s) seen.observe(s); });
  }
}
