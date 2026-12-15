// The account cards that live under Settings > Account: how you sign in, prize details and logging out.
// Each form saves on its own, checks what was typed before sending it, and keeps its Save button off
// until something has changed. Edit profile (account.js) uses wireForm too.

import { el, field, setStatus } from './dom.js';
import { checkEmail, checkPrizeDetails, differs, accountMessage } from './form-model.js';
import { showsBadge, memberBadge } from '/lib/member-badge.js';

const CONTACT = 'team@cloudmahjong.com';

// ISO country codes offered for prize details; names come from the browser in English.
const COUNTRIES = ('US CA HK GB AU NZ SG MY TW CN MO JP KR PH TH VN ID IN IE FR DE NL BE ES PT IT CH AT SE NO DK FI '
  + 'PL CZ GR IL AE ZA MX BR AR CL CO PE').split(' ');
const US_STATES = ('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ '
  + 'NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY').split(' ');
const CA_PROVINCES = 'AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' ');
const regionNames = (() => {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; }
})();
const countryName = (code) => { try { return regionNames?.of(code) ?? code; } catch { return code; } };

/**
 * Wires one form: Save stays off until `read()` differs from the saved values, a failed check
 * shows under its field, and a failed save leaves what was typed in place.
 * @param {object} o
 * @param {HTMLFormElement} o.form
 * @param {HTMLButtonElement} o.button
 * @param {HTMLElement} o.status
 * @param {() => object} o.read             current values of the form
 * @param {(values: object) => {values: object, errors: object}} o.check
 * @param {Record<string, (text?: string) => void>} o.setErrors
 * @param {(values: object) => Promise<object|void>} o.save  resolves to the new saved values
 * @param {object} o.saved                  values as last saved
 * @param {string} [o.done]                 status text after saving
 * @param {Set<() => boolean>} o.unsaved   where the page keeps its unsaved-change checks
 */
export function wireForm({ form, button, status, read, check, setErrors, save, saved, done = 'Saved.', unsaved }) {
  let baseline = saved;
  let saving = false;
  const isDirty = () => differs(read(), baseline);
  const sync = () => { button.disabled = saving || !isDirty(); };
  unsaved.add(isDirty);
  form.addEventListener('input', () => { setStatus(status); sync(); });
  form.addEventListener('change', sync);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving || !isDirty()) return;
    const { values, errors } = check(read());
    for (const [name, set] of Object.entries(setErrors)) set(errors[name]);
    const first = Object.keys(setErrors).find((name) => errors[name]);
    if (first) {
      setStatus(status, 'error', 'Check the highlighted field.');
      form.querySelector('[aria-invalid=true]')?.focus();
      return;
    }
    saving = true; sync();
    const label = button.textContent;
    button.textContent = 'Saving…';
    setStatus(status);
    try {
      baseline = (await save(values)) ?? read();
      setStatus(status, 'ok', done);
    } catch (error) {
      console.error('[account]', error);
      const fieldName = FIELD_OF[error?.code];
      if (fieldName && setErrors[fieldName]) setErrors[fieldName](accountMessage(error));
      setStatus(status, 'error', accountMessage(error));
    } finally {
      saving = false; button.textContent = label; sync();
    }
  });
  sync();
}
// Which field a server-side error belongs under.
const FIELD_OF = {
  name_taken: 'displayName', name_not_allowed: 'displayName', name_invalid: 'displayName',
  avatar_invalid: 'avatar', venmo_taken: 'venmoHandle', venmo_invalid: 'venmoHandle',
  zelle_invalid: 'zelleContact', birth_date_invalid: 'birthDate', birth_date_locked: 'birthDate',
  country_invalid: 'country', state_invalid: 'state', email_exists: 'email', invalid_email: 'email',
};

export const actions = (button, status) => el('div', { class: 'acct-actions' }, button, status);
export const saveButton = (text = 'Save changes') => el('button', { class: 'button button-jade', type: 'submit', disabled: true }, text);
export const statusLine = () => el('p', { class: 'acct-status', role: 'status' });

export function signInCard({ account, user, unsaved }) {
  const identities = user.identities?.length ? user.identities
    : (user.app_metadata?.providers ?? []).map((provider) => ({ provider }));
  const PROVIDERS = { google: 'Google', email: 'Email link' };
  const methods = el('ul', { class: 'acct-methods' }, identities.map((i) => el('li', {},
    PROVIDERS[i.provider] ?? i.provider,
    el('span', {}, i.identity_data?.email ?? (i.provider === 'email' ? user.email : 'Connected')))));

  const pending = user.new_email;
  const email = field({
    label: 'Email address',
    hint: pending
      ? `Waiting for you to open the link we sent to ${pending}. Until then your address stays ${user.email}.`
      : 'We send a link to the new address. Your address changes when you open it.',
    input: el('input', { type: 'email', name: 'email', value: user.email ?? '', autocomplete: 'email',
      inputmode: 'email', autocapitalize: 'off', spellcheck: 'false', placeholder: 'you@example.com' }),
  });
  const button = saveButton('Change email');
  const status = statusLine();
  const form = el('form', { novalidate: true }, email.node, actions(button, status));
  wireForm({
    form, button, status, unsaved,
    read: () => ({ email: email.input.value.trim() }),
    check: ({ email: typed }) => {
      const { value, error } = checkEmail(typed, user.email);
      return { values: { email: value }, errors: error ? { email: error } : {} };
    },
    setErrors: { email: email.setError },
    saved: { email: user.email ?? '' },
    save: async ({ email: next }) => {
      await account.auth.changeEmail(next);
      setTimeout(() => setStatus(status, 'ok', `Check ${next} for a link. It works once and expires in an hour.`));
      email.input.value = user.email ?? '';
      return { email: user.email ?? '' };
    },
  });
  return el('section', { class: 'acct-card', 'aria-labelledby': 'card-signin' },
    el('h2', { id: 'card-signin' }, 'Sign-in'),
    el('p', { class: 'acct-card-note' }, 'There is no password. You sign in with Google or a link sent to your email.'),
    identities.length ? methods : null,
    form);
}

export function prizeCard({ account, profile, unsaved, redraw }) {
  const p = profile.private ?? {};
  const locked = Boolean(p.birthDate);
  const venmoInput = el('input', { type: 'text', name: 'venmoHandle', value: p.venmoHandle ?? '', maxlength: '31',
    autocapitalize: 'off', spellcheck: 'false', autocomplete: 'off', placeholder: 'your-venmo-name' });
  const venmo = field({ label: 'Venmo', input: venmoInput,
    wrap: el('div', { class: 'field-prefix' }, el('span', { 'aria-hidden': 'true' }, '@'), venmoInput) });
  const zelle = field({ label: 'Zelle', hint: 'The email address or phone number you use for Zelle.',
    input: el('input', { type: 'text', name: 'zelleContact', value: p.zelleContact ?? '', maxlength: '254',
      autocapitalize: 'off', spellcheck: 'false', autocomplete: 'off', placeholder: 'Email or phone number' }) });

  const codes = p.country && !COUNTRIES.includes(p.country) ? [...COUNTRIES, p.country] : COUNTRIES;
  const country = field({ label: 'Country', input: el('select', { name: 'country', autocomplete: 'country' },
    el('option', { value: '' }, 'Not set'),
    codes.map((c) => el('option', { value: c, selected: c === p.country }, countryName(c)))) });
  const stateSelect = el('select', { name: 'state', autocomplete: 'address-level1' });
  const state = field({ label: 'State or province', input: stateSelect });
  const fillStates = (keep) => {
    const list = country.input.value === 'US' ? US_STATES : country.input.value === 'CA' ? CA_PROVINCES : null;
    state.node.hidden = !list;
    stateSelect.replaceChildren(el('option', { value: '' }, 'Not set'),
      ...(list ?? []).map((s) => el('option', { value: s, selected: s === keep }, s)));
  };
  fillStates(p.state);
  country.input.addEventListener('change', () => fillStates(null));

  const today = new Date().toISOString().slice(0, 10);
  const birth = field({
    label: 'Date of birth',
    hint: locked ? `Saved. To correct it, email ${CONTACT}.`
      : 'Needed for prize events with an age limit. Once saved, only we can change it, so check it first.',
    input: el('input', { type: 'date', name: 'birthDate', value: p.birthDate ?? '', min: '1900-01-01', max: today,
      autocomplete: 'bday', readonly: locked }),
  });

  const button = saveButton();
  const status = statusLine();
  const form = el('form', { novalidate: true },
    venmo.node, zelle.node, el('div', { class: 'field-row' }, country.node, state.node), birth.node,
    actions(button, status));
  const read = () => ({
    venmoHandle: venmo.input.value.trim().replace(/^@/, ''), zelleContact: zelle.input.value.trim(),
    country: country.input.value, state: state.node.hidden ? '' : stateSelect.value,
    ...(locked ? {} : { birthDate: birth.input.value }),
  });
  wireForm({
    form, button, status, read, unsaved,
    check: (values) => checkPrizeDetails(values, { birthDateLocked: locked }),
    setErrors: { venmoHandle: venmo.setError, zelleContact: zelle.setError, country: country.setError,
      state: state.setError, birthDate: birth.setError },
    saved: { venmoHandle: p.venmoHandle ?? '', zelleContact: p.zelleContact ?? '', country: p.country ?? '',
      state: p.state ?? '', ...(locked ? {} : { birthDate: '' }) },
    save: async (values) => {
      profile.private = { ...profile.private, ...(await account.profiles.updatePrivate(values)) };
      if (!locked && profile.private.birthDate) {
        // The date is fixed from now on: draw the card again so the field shows as saved.
        setTimeout(redraw);
      }
      return read();
    },
  });
  return el('section', { class: 'acct-card', 'aria-labelledby': 'card-prize' },
    el('h2', { id: 'card-prize' }, 'Prize details'),
    el('p', { class: 'acct-card-note' },
      'All optional. We use these only to pay out a prize you have won. Only you and tournament staff can see them.'),
    form);
}

export function sessionCard({ account, unsaved }) {
  const status = statusLine();
  const run = (button, label, work) => async () => {
    if ([...unsaved].some((check) => check()) && !globalThis.confirm('You have unsaved changes. Log out anyway?')) return;
    const original = button.textContent;
    button.disabled = true; button.textContent = label;
    try { unsaved.clear(); await work(); }
    catch (error) { console.error('[account]', error); setStatus(status, 'error', 'That did not work. Check your connection and try again.'); }
    finally { button.disabled = false; button.textContent = original; }
  };
  const out = el('button', { class: 'button button-quiet', type: 'button' }, 'Log out');
  out.addEventListener('click', run(out, 'Logging out…', () => account.auth.signOut()));
  const all = el('button', { class: 'button button-danger', type: 'button' }, 'Log out everywhere');
  all.addEventListener('click', run(all, 'Logging out…', () => account.auth.signOut({ everywhere: true })));
  return el('section', { class: 'acct-card acct-card-danger', 'aria-labelledby': 'card-session' },
    el('h2', { id: 'card-session' }, 'Log out'),
    el('p', { class: 'acct-card-note' },
      '“Log out everywhere” also signs you out on every other phone and computer. Use it if you lost a device.'),
    el('div', { class: 'acct-actions' }, out, all, status),
    el('p', { class: 'field-hint' }, 'To close your account and delete your data, email ',
      el('a', { class: 'text-link', href: `mailto:${CONTACT}?subject=Close%20my%20account` }, CONTACT), '.'));
}

// Membership (AI coach + tournaments): status, and Stripe's own page to change card, switch plan or
// cancel. Players without one are offered the free week.
export function membershipCard({ account }) {
  const status = statusLine();
  const body = el('div', {}, el('p', { class: 'acct-card-note' }, 'Loading…'));
  const day = (iso) => (iso ? new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(iso)) : '');
  const PLAN = { monthly: 'Monthly', yearly: 'Yearly' };
  const title = el('h2', { id: 'card-membership' }, 'Membership');
  account.membership.get().then((m) => {
    if (showsBadge(m)) title.append(' ', el('span', { class: 'member-chip' }, memberBadge(), m.status === 'trialing' ? 'Free week' : 'Active'));
    const lines = [];
    if (m.status === 'trialing') lines.push(`Free week${m.plan ? ` (${PLAN[m.plan]} plan)` : ''}. ${m.cancelAtPeriodEnd ? 'Ends' : 'Your first charge is on'} ${day(m.trialEnd ?? m.periodEnd)}.`);
    else if (m.isMember) lines.push(`${PLAN[m.plan] ?? 'Active'} membership. ${m.cancelAtPeriodEnd ? 'Ends' : 'Renews'} on ${day(m.periodEnd)}.`);
    else if (m.status === 'past_due') lines.push('Your last payment did not go through. Update your card to keep your membership.');
    else lines.push(m.trialAvailable ? 'AI coach and every tournament. Your first week is free.' : 'AI coach and every tournament.');
    if (showsBadge(m)) lines.push(' Your gold check shows beside your name in chat, at tables and on the leaderboard.');
    const manage = el('button', { class: 'button button-outline', type: 'button' }, 'Manage billing');
    manage.addEventListener('click', async () => {
      manage.disabled = true; manage.textContent = 'Opening…';
      try { location.assign((await account.membership.portal({ returnTo: '/settings/#account' })).url); }
      catch (error) { setStatus(status, 'error', error?.message ?? 'Billing did not open. Try again.'); manage.disabled = false; manage.textContent = 'Manage billing'; }
    });
    const join = el('a', { class: 'button button-jade', href: '/welcome/?offer&next=%2Fsettings%2F' }, m.trialAvailable ? 'Start your free week' : 'Become a member');
    body.replaceChildren(el('p', { class: 'acct-card-note' }, ...lines),
      el('div', { class: 'acct-actions' }, m.isMember || m.status === 'past_due' ? null : join, m.hasBilling ? manage : null, status));
  }).catch(() => body.replaceChildren(el('p', { class: 'acct-card-note' }, 'Membership details did not load. Refresh to try again.')));
  return el('section', { class: 'acct-card', 'aria-labelledby': 'card-membership' }, title, body);
}
