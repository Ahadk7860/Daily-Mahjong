// Edit profile: how other players see you. Picture, username, showcase cards, who sees your figures and
// games, and your rating. Everything saves the moment it is picked, except the username: it can change only
// once every 30 days, so it waits for Save. Sign-in, prize details and logging out are under Settings.

import { el, field, setStatus, guardUnsaved, hasSavedSession } from './dom.js';
import { setAvatar, pictureOf, PHOTO_RE } from './avatar.js';
import { cropToSquare } from './crop.js';
import { selfMember, memberBadge, rimAvatar } from '/lib/member-badge.js';
import { wireForm, actions, saveButton, statusLine } from './account-cards.js';
import { SHOWCASE, SHOWCASE_MAX, VISIBILITY, cleanShowcase } from '/profile/model.js';
import { CLOUDS, TILE_AVATARS, AVATARS, DEFAULT_AVATAR, isGuestName, nameChangeWindow, checkProfile, accountMessage } from './form-model.js';

const root = document.querySelector('#account-root');

let account = null;
let profile = null;
let ratingsReady = false;   // false until the ratings database change is live: the Rating card stays hidden
let ratingStarted = false;  // true once the player has a rated match: the start level can no longer change
let shown = null;                 // which view is on the page: 'in:<user id>' | 'out' | 'error'
const unsaved = new Set();        // one check per form
guardUnsaved(() => [...unsaved].some((check) => check()));

// ---- Views ------------------------------------------------------------------------------

function showState(title, text, ...actionNodes) {
  unsaved.clear();
  root.replaceChildren(el('section', { class: 'acct-card acct-state' },
    el('h2', {}, title), el('p', {}, text),
    actionNodes.length ? el('div', { class: 'acct-state-actions' }, actionNodes) : null));
}

function showSignedOut() {
  shown = 'out';
  const open = (kind) => () => globalThis.dailyMahjongAccount?.open(kind);
  showState('Log in to edit your profile.',
    'Your username, picture and showcase are kept with your account. Practice games need no account.',
    el('button', { class: 'button button-jade', type: 'button', onclick: open('login') }, 'Log in'),
    el('button', { class: 'button button-outline', type: 'button', onclick: open('signup') }, 'Sign up'),
    el('a', { class: 'button button-quiet', href: '/settings/' }, 'Settings'));
}

function showError() {
  shown = 'error';
  showState('Your profile did not load.',
    'This is usually a connection problem. Nothing has been changed.',
    el('button', { class: 'button button-jade', type: 'button', onclick: () => { shown = null; start(); } }, 'Try again'));
}

const card = (id, title, note, ...body) => el('section', { class: 'acct-card', id, 'aria-labelledby': `${id}-title` },
  el('h2', { id: `${id}-title` }, title), note ? el('p', { class: 'acct-card-note' }, note) : null, body);

// Saves a change at once and says so on the card's own status line. One save at a time per card;
// a failed save puts the old choice back.
function autosave(status) {
  let chain = Promise.resolve();
  return (work, done, undo) => {
    chain = chain.then(async () => {
      setStatus(status, 'info', 'Saving…');
      try { await work(); setStatus(status, 'ok', done); }
      catch (error) { console.error('[account]', error); undo?.(); setStatus(status, 'error', accountMessage(error)); }
    });
    return chain;
  };
}

const announce = () => document.dispatchEvent(new CustomEvent('account:profile', { detail: { profile } }));

function pictureCard(identity) {
  const status = statusLine();
  const save = autosave(status);
  const isPhoto = PHOTO_RE.test(profile.avatar ?? '');
  let current = isPhoto || AVATARS.some((a) => a.id === profile.avatar) ? profile.avatar : DEFAULT_AVATAR;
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
  const box = el('div', { class: 'avatar-box' }, row, file,
    el('details', { class: 'avatar-more', open: usesTile },
      el('summary', {}, 'More pictures'),
      el('div', { class: 'pick avatar-pick' }, TILE_AVATARS.map(option))));
  box.addEventListener('change', (event) => {
    const input = event.target;
    if (input.name !== 'avatar' || input.value === current) return;
    const before = current;
    current = input.value;
    save(async () => {
      profile = { ...profile, ...(await account.profiles.updateProfile({ avatar: current })) };
      identity.update(); announce();
    }, 'Saved. This is how you appear at the table.', () => {
      current = before;
      for (const r of box.querySelectorAll('input[name=avatar]')) r.checked = r.value === before;
    });
  });
  // A photo is cropped to a square here, saved at once, and becomes the picture.
  file.addEventListener('change', async () => {
    const picked = file.files?.[0];
    file.value = '';
    if (!picked) return;
    let blob;
    try { blob = await cropToSquare(picked); } catch (error) { setStatus(status, 'error', error?.message || 'That picture could not be read.'); return; }
    if (!blob) return;
    upload.disabled = true;
    await save(async () => {
      profile = { ...profile, ...(await account.profiles.uploadPhoto(blob)) };
      current = profile.avatar;
      identity.update(); announce();
      const mine = option({ id: profile.avatar, label: 'Your photo' });
      row.querySelector('label[title="Your photo"]')?.remove();
      upload.after(mine);
      mine.querySelector('input').checked = true;
    }, 'Photo saved. This is how you appear at the table.');
    upload.disabled = false;
  });
  return card('picture', 'Picture', 'Tap one to use it. It saves at once.', box, status);
}

function nameCard(identity) {
  const guestName = isGuestName(profile.displayName);
  const when = nameChangeWindow(guestName ? null : profile.nameChangedAt);
  const name = field({
    label: 'Username',
    hint: el('ul', { class: 'field-rules' },
      el('li', {}, 'Shown at the table and on the standings'),
      el('li', {}, '1 to 16 letters, numbers or dashes'),
      el('li', {}, 'One change every 30 days, so it waits for Save')),
    input: el('input', { type: 'text', name: 'displayName', value: guestName ? '' : profile.displayName,
      maxlength: '16', autocomplete: 'nickname', autocapitalize: 'off', spellcheck: 'false',
      placeholder: 'Pick a username', readonly: !when.canChange }),
  });
  const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  name.input.before(el('p', { class: when.canChange ? 'name-window is-open' : 'name-window is-locked' },
    when.canChange
      ? (guestName ? 'Pick your username. You can change it later, once every 30 days.' : 'You can change your username now.')
      : `You can change your username again in ${when.days} ${when.days === 1 ? 'day' : 'days'} (${day.format(when.date)}).`));
  const button = saveButton('Save username');
  const status = statusLine();
  const form = el('form', { novalidate: true }, name.node, actions(when.canChange ? button : null, status));
  wireForm({
    form, button, status, unsaved,
    read: () => ({ displayName: name.input.value.trim() }),
    check: (values) => { const { values: v, errors } = checkProfile({ ...values, avatar: profile.avatar }); return { values: { displayName: v.displayName }, errors }; },
    setErrors: { displayName: name.setError },
    saved: { displayName: guestName ? '' : profile.displayName },
    done: 'Saved. This is your name at the table now.',
    save: async (values) => {
      profile = { ...profile, ...(await account.profiles.updateProfile(values)) };
      identity.update(); announce();
      return { displayName: profile.displayName };
    },
  });
  return card('username', 'Username', guestName ? 'You have not picked a username yet. Pick one before tonight’s tournament.' : null, form);
}

// Up to three cards at the top of your profile. Tap a card to add it (it takes the next number), tap again
// to take it off. Saves at once.
function showcaseCard() {
  const status = statusLine();
  const save = autosave(status);
  let picked = cleanShowcase(profile.showcase ?? undefined);
  const grid = el('div', { class: 'showcase-pick', role: 'group', 'aria-label': 'Showcase cards' });
  const draw = () => grid.replaceChildren(...SHOWCASE.map((o) => {
    const at = picked.indexOf(o.id);
    const full = at < 0 && picked.length >= SHOWCASE_MAX;
    return el('button', { type: 'button', class: at >= 0 ? 'is-on' : '', 'aria-pressed': String(at >= 0), disabled: full,
      onclick: () => {
        const before = picked;
        picked = at >= 0 ? picked.filter((x) => x !== o.id) : [...picked, o.id];
        draw();
        save(async () => { profile = { ...profile, ...(await account.profiles.updateProfile({ showcase: picked })), private: profile.private }; },
          picked.length ? 'Saved. Your profile shows it now.' : 'Saved. Your profile shows no showcase.',
          () => { picked = before; draw(); });
      } },
      el('b', { class: 'showcase-no', 'aria-hidden': 'true' }, at >= 0 ? String(at + 1) : ''), el('span', {}, o.label));
  }));
  draw();
  return card('showcase', 'Profile showcase', `Pick up to ${SHOWCASE_MAX}, in the order you tap them. Tap again to take one off.`, grid, status);
}

// Who sees your figures and your games: one pill switch each, saved at once.
function privacyCard() {
  const status = statusLine();
  const save = autosave(status);
  const pill = (key, label, hint, fallback) => {
    let value = profile[key] ?? fallback;
    const group = el('div', { class: 'pill-switch', role: 'radiogroup', 'aria-label': label });
    const draw = () => group.replaceChildren(...VISIBILITY.map((v) => el('button', {
      type: 'button', role: 'radio', 'aria-checked': String(v.id === value), class: v.id === value ? 'is-on' : '',
      onclick: () => {
        if (v.id === value) return;
        const before = value;
        value = v.id; draw();
        save(async () => { profile = { ...profile, ...(await account.profiles.updateProfile({ [key]: value })), private: profile.private }; },
          `Saved. ${label}: ${v.label.toLowerCase()}.`, () => { value = before; draw(); });
      } }, v.label)));
    draw();
    return el('div', { class: 'pill-row' }, el('div', {}, el('b', {}, label), el('small', {}, hint)), group);
  };
  return card('privacy', 'Who sees what', null,
    pill('statsVisibility', 'Your figures', 'Your showcase, wins and best hands.', 'everyone'),
    pill('gamesVisibility', 'Your games', 'Your recent games and who you played.', 'friends'),
    status);
}

// Rating: whether other players see it (saved at once), and, before the first rated match, how much
// mahjong you have played, which sets where it starts. Matches in the Nightly 7 are rated.
const RATING_DISPLAY = [
  { id: 'auto', label: 'Automatic', note: 'The game you unlocked first, or play more' },
  { id: 'hk', label: 'Hong Kong', note: 'Your Hong Kong rating' },
  { id: 'american', label: 'American', note: 'Your American rating' },
  { id: 'both', label: 'Both', note: 'Hong Kong and American side by side' },
];
const EXPERIENCE = [
  { id: 'new', label: 'New to mahjong', note: 'Starts at 800' },
  { id: 'casual', label: 'I play now and then', note: 'Starts at 1,000' },
  { id: 'experienced', label: 'I play often', note: 'Starts at 1,200' },
  { id: 'expert', label: 'I play seriously', note: 'Starts at 1,500' },
];
// Profile header picker, laid out like the picture picker: each header is a small preview of the
// top of their public profile. Everyone has Plain; Gold tiles is for members (locked for others).
const BANNER_OPTIONS = [
  { id: 'plain', label: 'Plain' },
  { id: 'gold', label: 'Gold tiles', member: true },
];
let bannerAvatar = null;
function bannerCard() {
  const status = statusLine();
  const save = autosave(status);
  let member = false;
  let current = profile.banner === 'plain' ? 'plain' : 'gold';
  const inputs = new Map();
  const options = BANNER_OPTIONS.map((b) => {
    const input = el('input', { type: 'radio', name: 'banner', value: b.id, 'aria-label': b.label });
    inputs.set(b.id, input);
    const lock = b.member ? el('i', { class: 'banner-lock' }, memberBadge(), 'Members') : null;
    return el('label', { class: `banner-option banner-${b.id}`, title: b.label },
      input,
      el('span', { class: 'banner-preview', 'aria-hidden': 'true' },
        el('span', { class: 'banner-av' }), el('span', { class: 'banner-lines' }, el('i'), el('i')), lock),
      el('small', {}, b.label));
  });
  const pick = el('div', { class: 'pick banner-pick', role: 'radiogroup', 'aria-labelledby': 'card-banner' }, options);
  const offer = el('p', { class: 'acct-card-note banner-offer' }, 'Gold tiles is a member header. ',
    el('a', { class: 'text-link', href: '/welcome/?offer&next=%2Faccount%2F' }, 'Become a member'));
  const sync = () => {
    // What visitors actually see: a non-member always shows Plain.
    const shown = member ? current : 'plain';
    for (const [id, input] of inputs) {
      const locked = !member && !!BANNER_OPTIONS.find((b) => b.id === id).member;
      input.disabled = locked;
      input.checked = id === shown;
      input.closest('label').classList.toggle('is-locked', locked);
    }
    offer.hidden = member;
  };
  pick.addEventListener('change', (event) => {
    const input = event.target;
    if (input.name !== 'banner' || input.value === current) return;
    const before = current;
    current = input.value;
    save(async () => {
      profile = { ...profile, ...(await account.profiles.updateProfile({ banner: current })), private: profile.private };
    }, current === 'gold' ? 'Saved. Gold tiles show behind your profile header.' : 'Saved. Your profile header is plain.', () => {
      current = before; sync();
    });
  });
  const avatar = () => {
    const art = pictureOf(profile.avatar, profile.id);
    for (const slot of pick.querySelectorAll('.banner-av')) {
      slot.replaceChildren(el('img', { src: art.src, alt: '', width: '28', height: '28', class: art.tile ? 'avatar avatar-tile' : 'avatar' }));
    }
  };
  avatar();
  if (bannerAvatar) document.removeEventListener('account:profile', bannerAvatar);
  bannerAvatar = avatar;
  document.addEventListener('account:profile', avatar);
  sync();
  const node = el('section', { class: 'acct-card', id: 'profile-header', 'aria-labelledby': 'card-banner' },
    el('h2', { id: 'card-banner' }, 'Profile header'),
    el('p', { class: 'acct-card-note' }, 'The picture behind the top of your profile, for everyone who visits it.'),
    pick, offer, status);
  return { node, update(on) { member = on; sync(); } };
}

function ratingCard(started) {
  const status = statusLine();
  const show = el('input', { type: 'checkbox', name: 'showRating', role: 'switch', checked: profile.showRating !== false });
  const save = async (prefs, done) => {
    try {
      await account.profiles.setRatingPrefs(prefs);
      profile = { ...profile, ...(prefs.show !== undefined ? { showRating: prefs.show } : {}), ...(prefs.experience ? { experience: prefs.experience } : {}),
        ...(prefs.display ? { ratingDisplay: prefs.display } : {}) };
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
  // Hong Kong and American ratings are separate: which one the profile shows (lib/rating-display.js).
  const display = el('fieldset', { class: 'field rating-display' },
    el('legend', {}, 'Rating on your profile'),
    el('div', { class: 'pick choice-pick' }, RATING_DISPLAY.map((x) => el('label', {},
      el('input', { type: 'radio', name: 'ratingDisplay', value: x.id, checked: (profile.ratingDisplay ?? 'auto') === x.id,
        onchange: (e) => save({ display: e.target.value }, 'Saved. Your profile shows that rating now.') }),
      el('span', {}, x.label, el('small', {}, x.note))))));
  return el('section', { class: 'acct-card', id: 'rating', 'aria-labelledby': 'card-rating' },
    el('h2', { id: 'card-rating' }, 'Rating'),
    el('p', { class: 'acct-card-note' }, 'Hong Kong and American each have their own rating. It moves with every Nightly 7 match and quick match, and unlocks after about seven rated games.'),
    el('label', { class: 'switch' }, el('span', {}, el('b', {}, 'Show my rating'), el('small', {}, 'On your profile, at tables and in tournament standings. You always see your own.')), show),
    display, level, status);
}

let memberListener = () => {};
function render() {
  const user = account.auth.state().user;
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
  const banner = bannerCard();
  // Your membership: the gold rim on your picture and a "Member" chip by your name.
  const memberNode = el('span', { class: 'member-chip', hidden: true });
  const showMember = () => {
    const me = selfMember();
    const on = !!(me && me.id === user.id && me.on);
    rimAvatar(picture, on);
    banner.update(on);
    memberNode.hidden = !on;
    if (on) memberNode.replaceChildren(memberBadge(), me.status === 'trialing' ? 'Member · free week' : 'Member');
  };
  document.removeEventListener('account:member', memberListener);
  memberListener = showMember;
  document.addEventListener('account:member', memberListener);
  const since = profile.createdAt ? new Date(profile.createdAt) : null;
  const joined = since && !Number.isNaN(since.getTime())
    ? `Playing since ${since.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}` : null;
  root.replaceChildren(
    el('div', { class: 'acct-identity' }, picture,
      el('div', {}, nameNode, ' ', memberNode, el('small', {}, [user.email, joined].filter(Boolean).join(' · ')), publicLink)),
    pictureCard(identity), banner.node, nameCard(identity), showcaseCard(), privacyCard(), ratingsReady ? ratingCard(ratingStarted) : null,
    el('p', { class: 'acct-moved' }, 'Sign-in, prize details and logging out are in ', el('a', { class: 'text-link', href: '/settings/#account' }, 'Settings'), '.'));
  showMember();
  const jump = { '#card-showcase': 'showcase', '#showcase': 'showcase', '#rating': 'rating', '#privacy': 'privacy' }[location.hash];
  if (jump) document.getElementById(jump)?.scrollIntoView({ block: 'start' });
  // Old links to the cards that moved to Settings.
  if (['#card-signin', '#card-prize', '#card-session', '#prize'].includes(location.hash)) location.replace('/settings/#account');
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
