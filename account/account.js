// The Account page: username and picture, sign-in, prize details, logging out.
//
// Sign-in itself belongs to account-ui.js (the header buttons and the sheet). This page waits
// for it, then shows either a prompt to log in or the player's details as forms. Each form
// saves on its own, checks what was typed before sending it, and keeps its Save button off
// until something has changed.

import { el, field, setStatus, guardUnsaved, hasSavedSession } from './dom.js';
import { setAvatar, pictureOf, PHOTO_RE } from './avatar.js';
import { cropToSquare } from './crop.js';
import { SHOWCASE, VISIBILITY, cleanShowcase } from '/profile/model.js';
import { CLOUDS, TILE_AVATARS, AVATARS, DEFAULT_AVATAR, avatarArt, isGuestName, nameChangeWindow, checkProfile, checkEmail, checkPrizeDetails,
         differs, accountMessage } from './form-model.js';

const root = document.querySelector('#account-root');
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

let account = null;
let profile = null;
let ratingsReady = false;   // false until the ratings database change is live: the Rating card stays hidden
let ratingStarted = false;  // true once the player has a rated match: the start level can no longer change
let shown = null;                 // which view is on the page: 'in:<user id>' | 'out' | 'error'
const unsaved = new Set();        // one check per form
guardUnsaved(() => [...unsaved].some((check) => check()));

// ---- Views ------------------------------------------------------------------------------

function showState(title, text, ...actions) {
  unsaved.clear();
  root.replaceChildren(el('section', { class: 'acct-card acct-state' },
    el('h2', {}, title), el('p', {}, text),
    actions.length ? el('div', { class: 'acct-state-actions' }, actions) : null));
}

function showSignedOut() {
  shown = 'out';
  const open = (kind) => () => globalThis.dailyMahjongAccount?.open(kind);
  showState('Log in to see your account.',
    'Your username, picture and prize details are kept with your account. Practice games need no account.',
    el('button', { class: 'button button-jade', type: 'button', onclick: open('login') }, 'Log in'),
    el('button', { class: 'button button-outline', type: 'button', onclick: open('signup') }, 'Sign up'),
    el('a', { class: 'button button-quiet', href: '/settings/' }, 'Table settings'));
}

function showError() {
  shown = 'error';
  showState('Your account did not load.',
    'This is usually a connection problem. Nothing has been changed.',
    el('button', { class: 'button button-jade', type: 'button', onclick: () => { shown = null; start(); } }, 'Try again'));
}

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
 */
function wireForm({ form, button, status, read, check, setErrors, save, saved, done = 'Saved.' }) {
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

const actions = (button, status) => el('div', { class: 'acct-actions' }, button, status);
const saveButton = (text = 'Save changes') => el('button', { class: 'button button-jade', type: 'submit', disabled: true }, text);
const statusLine = () => el('p', { class: 'acct-status', role: 'status' });

function profileCard(identity) {
  const guestName = isGuestName(profile.displayName);
  const when = nameChangeWindow(guestName ? null : profile.nameChangedAt);
  const name = field({
    label: 'Username',
    hint: el('ul', { class: 'field-rules' },
      el('li', {}, 'Shown at the table and on the standings'),
      el('li', {}, '1 to 16 letters, numbers or dashes'),
      el('li', {}, 'One change every 30 days')),
    input: el('input', { type: 'text', name: 'displayName', value: guestName ? '' : profile.displayName,
      maxlength: '16', autocomplete: 'nickname', autocapitalize: 'off', spellcheck: 'false',
      placeholder: 'Pick a username', readonly: !when.canChange }),
  });
  // Say up front whether the name can change now, instead of only after a refused save.
  const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  name.input.before(el('p', { class: when.canChange ? 'name-window is-open' : 'name-window is-locked' },
    when.canChange
      ? (guestName ? 'Pick your username. You can change it later, once every 30 days.' : 'You can change your username now.')
      : `You can change your username again in ${when.days} ${when.days === 1 ? 'day' : 'days'} (${day.format(when.date)}).`));
  const isPhoto = PHOTO_RE.test(profile.avatar ?? '');
  const current = isPhoto || AVATARS.some((a) => a.id === profile.avatar) ? profile.avatar : DEFAULT_AVATAR;
  const avatarError = el('span', { class: 'field-error', role: 'alert' });
  // One compact row: Upload, your photo if you have one, and the six clouds. The older tile
  // pictures sit under "More pictures", open only when the player already uses one.
  const option = (a) => {
    const art = pictureOf(a.id, profile.id);
    return el('label', { title: a.label },
      el('input', { type: 'radio', name: 'avatar', value: a.id, checked: a.id === current, 'aria-label': a.label }),
      el('span', {}, el('img', { src: art.src, alt: '', width: '56', height: '56', loading: 'lazy',
        class: art.tile ? 'avatar avatar-tile' : 'avatar' })));
  };
  const file = el('input', { type: 'file', accept: 'image/*', class: 'visually-hidden', tabindex: '-1' });
  const upload = el('button', { class: 'avatar-upload', type: 'button', title: 'Upload a photo' },
    el('span', { 'aria-hidden': 'true' }, '+'), el('small', {}, 'Photo'));
  upload.addEventListener('click', () => file.click());
  const row = el('div', { class: 'pick avatar-pick' }, upload,
    isPhoto ? option({ id: profile.avatar, label: 'Your photo' }) : null, CLOUDS.map(option));
  const usesTile = TILE_AVATARS.some((a) => a.id === current);
  const pictures = el('fieldset', { class: 'field' },
    el('legend', {}, 'Picture'),
    row, file,
    el('details', { class: 'avatar-more', open: usesTile },
      el('summary', {}, 'More pictures'),
      el('div', { class: 'pick avatar-pick' }, TILE_AVATARS.map(option))),
    avatarError);
  // A photo is cropped to a square here, saved at once, and becomes the picture.
  file.addEventListener('change', async () => {
    const picked = file.files?.[0];
    file.value = '';
    if (!picked) return;
    avatarError.textContent = '';
    try {
      const blob = await cropToSquare(picked);
      if (!blob) return;
      upload.disabled = true;
      setStatus(status, 'info', 'Saving your photo…');
      const next = await account.profiles.uploadPhoto(blob);
      profile = { ...profile, ...next };
      identity.update();
      document.dispatchEvent(new CustomEvent('account:profile', { detail: { profile } }));
      const mine = option({ id: profile.avatar, label: 'Your photo' });
      row.querySelector('label[title="Your photo"]')?.remove();
      upload.after(mine);
      mine.querySelector('input').checked = true;
      setStatus(status, 'ok', 'Photo saved. This is how you appear at the table.');
    } catch (error) {
      console.error('[account] photo', error);
      avatarError.textContent = error?.message && !/^[a-z_]+$/.test(error.message) ? error.message : 'Your photo did not save. Try again.';
      setStatus(status, 'error', '');
    } finally {
      upload.disabled = false;
    }
  });
  const button = saveButton();
  const status = statusLine();
  const form = el('form', { novalidate: true }, pictures, name.node, actions(button, status));
  const read = () => ({ displayName: name.input.value.trim(), avatar: new FormData(form).get('avatar') });
  wireForm({
    form, button, status, read, check: checkProfile,
    setErrors: { displayName: name.setError, avatar: (t) => { avatarError.textContent = t ?? ''; } },
    saved: { displayName: guestName ? '' : profile.displayName, avatar: current },
    done: 'Saved. This is how you appear at the table.',
    save: async (values) => {
      const next = await account.profiles.updateProfile(values);
      profile = { ...profile, ...next };
      identity.update();
      // The header button and any other script on the page follow the new name.
      document.dispatchEvent(new CustomEvent('account:profile', { detail: { profile } }));
      return { displayName: profile.displayName, avatar: profile.avatar };
    },
  });
  return el('section', { class: 'acct-card', 'aria-labelledby': 'card-profile' },
    el('h2', { id: 'card-profile' }, 'Profile'),
    el('p', { class: 'acct-card-note' }, guestName
      ? 'You have not picked a username yet. Pick one before tonight’s tournament.'
      : 'Your username and picture, as other players see them.'),
    form);
}

// What other players see on your profile: up to three showcase cards, and who sees your figures
// and your games. The database checks the same choices before it shows anything.
function showcaseCard() {
  const picked = cleanShowcase(profile.showcase ?? undefined);
  const slot = (i) => field({ label: `Card ${i + 1}`, input: el('select', { name: `showcase${i}` },
    el('option', { value: '' }, 'Nothing'),
    SHOWCASE.map((o) => el('option', { value: o.id, selected: picked[i] === o.id }, o.label))) });
  const slots = [0, 1, 2].map(slot);
  const who = (name, label, current, hint) => field({ label, hint, input: el('select', { name },
    VISIBILITY.map((v) => el('option', { value: v.id, selected: v.id === current }, v.label))) });
  const statsWho = who('statsVisibility', 'Who can see your figures', profile.statsVisibility ?? 'everyone',
    'Your showcase, wins and best hands.');
  const gamesWho = who('gamesVisibility', 'Who can see your games', profile.gamesVisibility ?? 'friends',
    'Your recent games and who you played.');
  const button = saveButton();
  const status = statusLine();
  const form = el('form', { novalidate: true },
    el('div', { class: 'field-row showcase-slots' }, slots.map((x) => x.node)),
    el('div', { class: 'field-row' }, statsWho.node, gamesWho.node),
    actions(button, status));
  const read = () => ({
    showcase: cleanShowcase(slots.map((x) => x.input.value).filter(Boolean)),
    statsVisibility: statsWho.input.value, gamesVisibility: gamesWho.input.value,
  });
  wireForm({
    form, button, status, read,
    check: (values) => ({ values, errors: {} }),
    setErrors: {},
    saved: { showcase: picked, statsVisibility: profile.statsVisibility ?? 'everyone', gamesVisibility: profile.gamesVisibility ?? 'friends' },
    save: async (values) => {
      const next = await account.profiles.updateProfile(values);
      profile = { ...profile, ...next, private: profile.private };
      return read();
    },
    done: 'Saved. Your profile shows it now.',
  });
  return el('section', { class: 'acct-card', id: 'showcase', 'aria-labelledby': 'card-showcase' },
    el('h2', { id: 'card-showcase' }, 'Profile showcase'),
    el('p', { class: 'acct-card-note' }, 'Pick up to three things to show at the top of your profile, in order.'),
    form);
}

// Rating: whether other players see it (saved at once), and, before the first rated match, how much
// mahjong you have played, which sets where it starts. Matches in the Nightly 7 are rated.
const EXPERIENCE = [
  { id: 'new', label: 'New to mahjong', note: 'Starts at 800' },
  { id: 'casual', label: 'I play now and then', note: 'Starts at 1,000' },
  { id: 'experienced', label: 'I play often', note: 'Starts at 1,200' },
  { id: 'expert', label: 'I play seriously', note: 'Starts at 1,500' },
];
function ratingCard(started) {
  const status = statusLine();
  const show = el('input', { type: 'checkbox', name: 'showRating', role: 'switch', checked: profile.showRating !== false });
  const save = async (prefs, done) => {
    try {
      await account.profiles.setRatingPrefs(prefs);
      profile = { ...profile, ...(prefs.show !== undefined ? { showRating: prefs.show } : {}), ...(prefs.experience ? { experience: prefs.experience } : {}) };
      setStatus(status, 'ok', done);
    } catch (error) {
      console.error('[account]', error);
      setStatus(status, 'error', 'That did not save. Try again in a moment.');
      return false;
    }
    return true;
  };
  show.addEventListener('change', async () => {
    show.disabled = true;
    if (!await save({ show: show.checked }, show.checked ? 'Your rating shows on your profile and at tables.' : 'Your rating is hidden from other players.')) show.checked = !show.checked;
    show.disabled = false;
  });
  const level = started ? null : el('fieldset', { class: 'field rating-start' },
    el('legend', {}, 'How much mahjong have you played?'),
    el('div', { class: 'pick choice-pick' }, EXPERIENCE.map((x) => el('label', {},
      el('input', { type: 'radio', name: 'experience', value: x.id, checked: (profile.experience ?? 'casual') === x.id,
        onchange: (e) => save({ experience: e.target.value }, 'Saved. Your first rated match starts from there.') }),
      el('span', {}, x.label, el('small', {}, x.note))))),
    el('span', { class: 'field-hint' }, 'Only until your first rated match. After that your results decide.'));
  return el('section', { class: 'acct-card', id: 'rating', 'aria-labelledby': 'card-rating' },
    el('h2', { id: 'card-rating' }, 'Rating'),
    el('p', { class: 'acct-card-note' }, 'Your rating moves with every Nightly 7 match. It settles after about five matches.'),
    el('label', { class: 'switch' }, el('span', {}, el('b', {}, 'Show my rating'), el('small', {}, 'On your profile, at tables and in tournament standings. You always see your own.')), show),
    level, status);
}

function signInCard(user) {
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
    form, button, status,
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

function prizeCard() {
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
    form, button, status, read,
    check: (values) => checkPrizeDetails(values, { birthDateLocked: locked }),
    setErrors: { venmoHandle: venmo.setError, zelleContact: zelle.setError, country: country.setError,
      state: state.setError, birthDate: birth.setError },
    saved: { venmoHandle: p.venmoHandle ?? '', zelleContact: p.zelleContact ?? '', country: p.country ?? '',
      state: p.state ?? '', ...(locked ? {} : { birthDate: '' }) },
    save: async (values) => {
      profile.private = { ...profile.private, ...(await account.profiles.updatePrivate(values)) };
      if (!locked && profile.private.birthDate) {
        // The date is fixed from now on: draw the card again so the field shows as saved.
        setTimeout(render);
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

function sessionCard() {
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

function render() {
  const state = account.auth.state();
  const user = state.user;
  unsaved.clear();
  const picture = el('img', { alt: '', width: '64', height: '64', class: 'avatar' });
  const nameNode = el('b');
  const publicLink = el('a', { class: 'text-link acct-public', href: '/profile/' }, '← Back to your profile');
  const identity = {
    update() {
      setAvatar(picture, profile.avatar, profile.id);
      const guest = isGuestName(profile.displayName);
      nameNode.textContent = guest ? 'New player' : profile.displayName;
      publicLink.hidden = guest;
      publicLink.href = `/profile/?u=${encodeURIComponent(profile.displayName ?? '')}`;
    },
  };
  identity.update();
  const since = profile.createdAt ? new Date(profile.createdAt) : null;
  const joined = since && !Number.isNaN(since.getTime())
    ? `Playing since ${since.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}` : null;
  root.replaceChildren(
    el('div', { class: 'acct-identity' }, picture,
      el('div', {}, nameNode, el('small', {}, [user.email, joined].filter(Boolean).join(' · ')), publicLink)),
    profileCard(identity), showcaseCard(), ratingsReady ? ratingCard(ratingStarted) : null, signInCard(user), prizeCard(), sessionCard());
  if (location.hash === '#card-showcase' || location.hash === '#showcase' || location.hash === '#rating') {
    document.getElementById(location.hash === '#rating' ? 'rating' : 'showcase')?.scrollIntoView({ block: 'start' });
  }
}

// ---- Loading and following sign-in --------------------------------------------------------

async function show(next) {
  const state = next?.auth.state();
  if (!state?.signedIn || state.isGuest) { account = next; if (shown !== 'out') showSignedOut(); return; }
  const key = `in:${state.user.id}`;
  if (shown === key) return;         // the same player: keep what they are typing
  account = next;
  shown = key;
  try {
    const [p, rated] = await Promise.all([account.profiles.getMyProfile(),
      account.stats.getProfileRating ? account.stats.getProfileRating(state.user.id).catch(() => null) : null]);
    profile = p;
    ratingsReady = Array.isArray(rated);
    ratingStarted = ratingsReady && rated.some((r) => r.matches > 0);
  }
  catch (error) { console.error('[account]', error); if (shown === key) showError(); return; }
  if (shown === key) render();
}

async function start() {
  const api = globalThis.dailyMahjongAccount;
  if (!api) return showError();
  if (!hasSavedSession()) { showSignedOut(); return; }
  const loaded = await api.ensure();
  if (!loaded) return showError();
  await show(loaded);
}

document.addEventListener('account:change', (event) => {
  if (event.detail?.account) show(event.detail.account);
});
start();
