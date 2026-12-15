// The rules behind the Account and Settings pages, kept apart from the page so they can be
// tested without a browser. Nothing here touches the network or the document.

import { cleanTable } from '../play/account-settings.js';

// ---- Settings ---------------------------------------------------------------------------

// What the table uses when a player has chosen nothing (the same values as play/main.js).
export const SETTING_DEFAULTS = Object.freeze({
  tiles: 'neon', amTiles: 'ivory', layout: 'render', faan: 3, skill: 1, view: '2d', large: false, muted: false,
});

// Every choice the page offers. The table ignores a value that is not listed here.
export const SETTING_CHOICES = Object.freeze({
  tiles: [
    { value: 'neon', label: 'Neon', note: 'Teal backs, neon edges' },
    { value: 'after-dark', label: 'After Dark', note: 'Red lacquer backs' },
  ],
  amTiles: [
    { value: 'ivory', label: 'Ivory', note: 'Warm cream faces' },
    { value: 'white', label: 'White', note: 'Bright white faces' },
  ],
  view: [
    { value: '2d', label: 'Standard', note: 'Fast on every device' },
    { value: '3d', label: '3D table', note: 'Best on a computer' },
  ],
  layout: [
    { value: 'render', label: 'Render', note: 'Roomy, wide discards' },
    { value: 'classic', label: 'Classic', note: 'Tighter, like a real table' },
  ],
  faan: [
    { value: 3, label: '3 faan', note: 'Classic Hong Kong' },
    { value: 1, label: '1 faan', note: 'Easier' },
    { value: 0, label: 'No minimum', note: 'Any complete hand' },
  ],
  skill: [
    { value: 0, label: 'Beginner', note: 'Learning the game' },
    { value: 1, label: 'Medium', note: 'Plays for the minimum' },
    { value: 2, label: 'Master', note: 'Chases big hands' },
  ],
});

const allowed = (key, value) => SETTING_CHOICES[key].some((c) => c.value === value);

/** A full, valid set of settings from anything: unknown keys dropped, bad values replaced. */
export function normalizeSettings(value) {
  const v = value && typeof value === 'object' ? value : {};
  const table = cleanTable(v);
  const out = { ...SETTING_DEFAULTS };
  for (const key of Object.keys(SETTING_CHOICES)) if (allowed(key, table[key])) out[key] = table[key];
  if (typeof table.large === 'boolean') out.large = table.large;
  if (typeof v.muted === 'boolean') out.muted = v.muted;
  return out;
}

/** The names of the settings that differ between two sets. */
export function changedSettings(a, b) {
  const x = normalizeSettings(a), y = normalizeSettings(b);
  return Object.keys(SETTING_DEFAULTS).filter((k) => x[k] !== y[k]);
}

/** Splits page settings into what this browser stores: the table's object and the sound flag. */
export function toStored(settings) {
  const { muted, ...table } = normalizeSettings(settings);
  return { table, muted };
}

/** The same settings in the shape the account keeps (see play/account-settings.js). */
export function toAccountSettings(settings, at = Date.now()) {
  const { table, muted } = toStored(settings);
  return { table, table_at: at, muted };
}

/**
 * Which copy the page should show when both this browser and the account have one.
 * The newer one wins; a browser with nothing of its own takes the account's.
 */
export function pickSettings({ local, localAt = 0, remote }) {
  const hasRemote = remote?.table && Object.keys(cleanTable(remote.table)).length > 0;
  if (!hasRemote) return { settings: normalizeSettings(local), from: 'device' };
  const remoteSettings = normalizeSettings({ ...remote.table, muted: remote.muted });
  if (!local || (Number(remote.table_at) || 0) > (Number(localAt) || 0)) {
    return { settings: remoteSettings, from: 'account' };
  }
  return { settings: normalizeSettings(local), from: 'device' };
}

// ---- Account ----------------------------------------------------------------------------

// Preset pictures. The id is what the database stores; each one is a tile from /tiles/.
// Square pictures: the Cloud Mahjong tile on jade (the default for anyone without a choice) and
// the same tile recoloured from the real logo. The tile faces below are kept for players who
// picked one before; they show centred in the same square.
export const CLOUDS = Object.freeze([
  { id: 'cloud-jade', label: 'Jade cloud', src: '/assets/avatars/cloud-jade.da73a586.webp' },
  { id: 'cloud-red', label: 'Red cloud', src: '/assets/avatars/cloud-red.c860b8c5.webp' },
  { id: 'cloud-gold', label: 'Gold cloud', src: '/assets/avatars/cloud-gold.1706a801.webp' },
  { id: 'cloud-blue', label: 'Blue cloud', src: '/assets/avatars/cloud-blue.1d0ab1a8.webp' },
  { id: 'cloud-violet', label: 'Violet cloud', src: '/assets/avatars/cloud-violet.83bc2b55.webp' },
  { id: 'cloud-pink', label: 'Pink cloud', src: '/assets/avatars/cloud-pink.eab219a4.webp' },
]);
export const DEFAULT_AVATAR = 'cloud-jade';
export const TILE_AVATARS = Object.freeze([
  { id: 'lantern', label: 'Red dragon', tile: 'dragons-red' },
  { id: 'dragons-green', label: 'Green dragon', tile: 'dragons-green' },
  { id: 'dragons-white', label: 'White dragon', tile: 'dragons-white' },
  { id: 'winds-east', label: 'East wind', tile: 'winds-east' },
  { id: 'winds-south', label: 'South wind', tile: 'winds-south' },
  { id: 'winds-west', label: 'West wind', tile: 'winds-west' },
  { id: 'winds-north', label: 'North wind', tile: 'winds-north' },
  { id: 'flowers-plum', label: 'Plum blossom', tile: 'flowers-plum' },
  { id: 'flowers-orchid', label: 'Orchid', tile: 'flowers-orchid' },
  { id: 'seasons-spring', label: 'Spring', tile: 'seasons-spring' },
  { id: 'dots-1', label: 'One dot', tile: 'dots-1' },
  { id: 'bamboo-1', label: 'One bamboo', tile: 'bamboo-1' },
]);
export const AVATARS = Object.freeze([...CLOUDS, ...TILE_AVATARS]);
/** The tile face for a tile picture (old callers); clouds have none. */
export const avatarTile = (id) => (TILE_AVATARS.find((a) => a.id === id) ?? TILE_AVATARS[0]).tile;
/** Where a picture's image is, and whether it is a tile face (shown smaller inside the square). */
export function avatarArt(id) {
  const a = AVATARS.find((x) => x.id === id) ?? CLOUDS[0];
  return a.src ? { src: a.src, tile: false, label: a.label } : { src: `/tiles/${a.tile}.webp`, tile: true, label: a.label };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_RE = /^(?=.{1,16}$)[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/;
const VENMO_RE = /^[A-Za-z0-9_-]{5,30}$/;
const trimmed = (v) => String(v ?? '').trim();
const orNull = (v) => (trimmed(v) === '' ? null : trimmed(v));

/** Why a username is not acceptable, in the player's words; null when it is fine. */
export function nameProblem(name) {
  const n = String(name ?? '');
  if (n.length < 1) return 'Type a username.';
  if (n.length > 16) return 'Too long. Use 16 characters or fewer.';
  if (/[^A-Za-z0-9-]/.test(n)) return 'Use only letters, numbers and dashes.';
  if (/^-|-$/.test(n)) return 'A username cannot start or end with a dash.';
  if (/--/.test(n)) return 'Use one dash at a time.';
  return null;
}

export const isGuestName = (name) => !name || /^Guest[a-z0-9]{6}$/i.test(name);

/**
 * Checks the profile form. Returns { values, errors }: `values` is ready to save, `errors` maps
 * a field name to a sentence for the player. Empty optional fields become null.
 * @param {{displayName?: string, avatar?: string}} form
 */
export function checkProfile(form) {
  const errors = {};
  const displayName = trimmed(form.displayName);
  if (!NAME_RE.test(displayName)) errors.displayName = nameProblem(displayName);
  const avatar = trimmed(form.avatar) || AVATARS[0].id;
  if (!AVATARS.some((a) => a.id === avatar) && !/^photo-[0-9a-f]{8}$/.test(avatar)) errors.avatar = 'Pick one of the pictures.';
  return { values: { displayName, avatar }, errors };
}

/** @param {string} email @param {string} [current] */
export function checkEmail(email, current = '') {
  const value = trimmed(email);
  if (!EMAIL_RE.test(value) || value.length > 254) return { value, error: 'Enter a valid email address.' };
  if (value.toLowerCase() === trimmed(current).toLowerCase()) return { value, error: 'That is already your email address.' };
  return { value, error: null };
}

/**
 * Checks the prize details form (all optional).
 * @param {{venmoHandle?: string, zelleContact?: string, country?: string, state?: string,
 *          birthDate?: string}} form
 * @param {{birthDateLocked?: boolean, today?: Date}} [opts]
 */
export function checkPrizeDetails(form, { birthDateLocked = false, today = new Date() } = {}) {
  const errors = {};
  const values = {};

  const venmo = orNull(form.venmoHandle)?.replace(/^@/, '') ?? null;
  if (venmo && !VENMO_RE.test(venmo)) errors.venmoHandle = 'Venmo names are 5 to 30 letters, numbers, dashes or underscores.';
  values.venmoHandle = venmo;

  const zelle = orNull(form.zelleContact);
  if (zelle) {
    const phone = zelle.replace(/[\s().-]/g, '');
    const ok = EMAIL_RE.test(zelle) || /^\+?\d{10,15}$/.test(phone);
    if (!ok || zelle.length > 254) errors.zelleContact = 'Enter the email address or phone number you use for Zelle.';
  }
  values.zelleContact = zelle;

  const country = orNull(form.country)?.toUpperCase() ?? null;
  if (country && !/^[A-Z]{2}$/.test(country)) errors.country = 'Pick a country from the list.';
  values.country = country;

  const state = orNull(form.state)?.toUpperCase() ?? null;
  if (state && !/^[A-Z0-9]{1,3}$/.test(state)) errors.state = 'Use the short code, such as CA or NY.';
  values.state = country ? state : null;

  if (!birthDateLocked) {
    const birth = orNull(form.birthDate);
    if (birth) {
      const iso = today.toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(birth) || Number.isNaN(Date.parse(birth)) || birth < '1900-01-01' || birth > iso) {
        errors.birthDate = 'Enter your real date of birth.';
      }
    }
    values.birthDate = birth;
  }
  return { values, errors };
}

/** True when two flat form objects hold different values (null, undefined and '' are equal). */
export function differs(a, b) {
  const norm = (v) => (v === null || v === undefined ? '' : String(v));
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const k of keys) if (norm(a?.[k]) !== norm(b?.[k])) return true;
  return false;
}

// Sentences for errors the database or sign-in service reports.
export const ACCOUNT_MESSAGES = Object.freeze({
  name_taken: 'That name is taken. Try another.',
  name_not_allowed: 'That name is not allowed. Try another.',
  name_invalid: 'Use 1 to 16 letters, numbers or dashes.',
  name_change_limit: 'You can change your username once every 30 days.',
  avatar_invalid: 'Pick one of the pictures.',
  showcase_invalid: 'Pick up to three things to show.',
  visibility_invalid: 'Pick who can see it.',
  venmo_taken: 'That Venmo name is already on another account.',
  venmo_invalid: 'Venmo names are 5 to 30 letters, numbers, dashes or underscores.',
  zelle_invalid: 'Enter the email address or phone number you use for Zelle.',
  birth_date_invalid: 'Enter your real date of birth.',
  birth_date_locked: 'Your date of birth is already saved. Contact us to correct it.',
  country_invalid: 'Pick a country from the list.',
  state_invalid: 'Use the short code, such as CA or NY.',
  email_exists: 'That email address already has an account.',
  invalid_email: 'Enter a valid email address.',
  rate_limited: 'Too many tries. Wait a minute and try again.',
  over_email_send_rate_limit: 'Too many emails sent. Wait a minute and try again.',
  signed_out: 'You have been signed out. Log in again to save.',
});
export const accountMessage = (error) => ACCOUNT_MESSAGES[error?.code]
  ?? (/fetch|network/i.test(error?.message ?? '') ? 'You seem to be offline. Nothing was saved. Try again.' : null)
  ?? 'That did not save. Try again.';

const DAY = 24 * 3600 * 1000;
/**
 * Whether a player can change their username now, and if not, when. A first name (or a name never
 * changed) can always be set; after a change the next one waits 30 days (the database enforces it).
 * @returns {{ canChange: boolean, days: number, date: Date|null }}
 */
export function nameChangeWindow(nameChangedAt, now = new Date()) {
  const last = nameChangedAt ? new Date(nameChangedAt).getTime() : NaN;
  if (!Number.isFinite(last)) return { canChange: true, days: 0, date: null };
  const next = last + 30 * DAY;
  if (next <= now.getTime()) return { canChange: true, days: 0, date: null };
  return { canChange: false, days: Math.max(1, Math.ceil((next - now.getTime()) / DAY)), date: new Date(next) };
}
