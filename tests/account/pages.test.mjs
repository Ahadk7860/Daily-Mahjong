// Run: node --test tests/account/
import test from 'node:test';
import assert from 'node:assert/strict';
import { SETTING_DEFAULTS, normalizeSettings, changedSettings, toStored, toAccountSettings, pickSettings,
         checkProfile, checkEmail, checkPrizeDetails, differs, accountMessage, avatarTile, isGuestName,
         AVATARS } from '../../account/form-model.js';
import { currentEvent, countdown, localStart, eventLine } from '../../site-nav-model.js';
import { cleanTable } from '../../play/account-settings.js';
import { createAuth } from '../../lib/account/auth.js';
import { fakeSupabase, memoryStorage, fakeLocation } from './fake-supabase.mjs';

test('settings: anything unknown or damaged becomes a full valid set', () => {
  assert.deepEqual(normalizeSettings(null), SETTING_DEFAULTS);
  assert.deepEqual(normalizeSettings('nonsense'), SETTING_DEFAULTS);
  const s = normalizeSettings({ tiles: 'after-dark', faan: 7, skill: 0, view: 'vr', large: 'yes', muted: true, extra: 1, layout: 'nope' });
  assert.deepEqual(s, { ...SETTING_DEFAULTS, tiles: 'after-dark', skill: 0, muted: true });
});

test('settings: changes are found by name, and none when the same', () => {
  assert.deepEqual(changedSettings(SETTING_DEFAULTS, { ...SETTING_DEFAULTS }), []);
  assert.deepEqual(changedSettings(SETTING_DEFAULTS, { ...SETTING_DEFAULTS, faan: 1, muted: true }), ['faan', 'muted']);
});

test('settings: what is stored is exactly what the table accepts', () => {
  const { table, muted } = toStored({ ...SETTING_DEFAULTS, view: '3d', muted: true });
  assert.equal(muted, true);
  assert.equal('muted' in table, false);
  assert.deepEqual(cleanTable(table), table);
  assert.deepEqual(toAccountSettings({ ...SETTING_DEFAULTS, view: '3d' }, 42), { table, table_at: 42, muted: false });
});

test('settings: the newer copy wins between this device and the account', () => {
  const remote = { table: { tiles: 'after-dark' }, table_at: 200, muted: true };
  assert.equal(pickSettings({ local: null, remote }).from, 'account');
  assert.equal(pickSettings({ local: SETTING_DEFAULTS, localAt: 100, remote }).settings.tiles, 'after-dark');
  assert.equal(pickSettings({ local: SETTING_DEFAULTS, localAt: 300, remote }).from, 'device');
  assert.equal(pickSettings({ local: SETTING_DEFAULTS, localAt: 100, remote: {} }).from, 'device');
  assert.equal(pickSettings({ local: null, remote: { table: { tiles: '<script>' } } }).from, 'device');
});

test('profile: the name rule and the picture list', () => {
  assert.deepEqual(checkProfile({ displayName: '  Lucky-8 ', avatar: 'winds-east' }),
    { values: { displayName: 'Lucky-8', avatar: 'winds-east' }, errors: {} });
  for (const bad of ['Lucky_8', '-Lucky', 'Lucky-', 'Lu--cky', 'Lücky', 'a.b']) assert.ok(checkProfile({ displayName: bad }).errors.displayName, bad);
  for (const short of ['a', 'Z', '7', 'ab']) assert.deepEqual(checkProfile({ displayName: short }).errors, {}, `${short}: one character is enough`);
  assert.ok(checkProfile({ displayName: '' }).errors.displayName);
  assert.ok(checkProfile({ displayName: '-' }).errors.displayName);
  assert.ok(checkProfile({ displayName: 'has space' }).errors.displayName);
  assert.ok(checkProfile({ displayName: 'x'.repeat(17) }).errors.displayName);
  assert.ok(checkProfile({ displayName: 'Fine', avatar: 'not-a-picture' }).errors.avatar);
  assert.equal(checkProfile({ displayName: 'Fine' }).values.avatar, AVATARS[0].id);
  assert.equal(avatarTile('lantern'), 'dragons-red');
  assert.equal(avatarTile('gone'), 'dragons-red');
  assert.equal(isGuestName('GuestA1B2C3'), true);
  assert.equal(isGuestName('Mei'), false);
});

test('email: must be an address and must be different', () => {
  assert.ok(checkEmail('nope').error);
  assert.ok(checkEmail('Me@Example.com', 'me@example.com').error);
  assert.deepEqual(checkEmail(' new@example.com ', 'me@example.com'), { value: 'new@example.com', error: null });
});

test('prize details: optional, cleaned, and checked', () => {
  const today = new Date('2026-12-06T00:00:00Z');
  const empty = checkPrizeDetails({}, { today });
  assert.deepEqual(empty, { values: { venmoHandle: null, zelleContact: null, country: null, state: null, birthDate: null }, errors: {} });
  const ok = checkPrizeDetails({ venmoHandle: '@mei-wong', zelleContact: '(415) 555-0100', country: 'us', state: 'ca', birthDate: '1990-05-01' }, { today });
  assert.deepEqual(ok.errors, {});
  assert.deepEqual(ok.values, { venmoHandle: 'mei-wong', zelleContact: '(415) 555-0100', country: 'US', state: 'CA', birthDate: '1990-05-01' });
  const bad = checkPrizeDetails({ venmoHandle: 'a b', zelleContact: 'x', country: 'USA', birthDate: '2030-01-01' }, { today });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['birthDate', 'country', 'venmoHandle', 'zelleContact']);
  // No country: the state is dropped. A saved birth date is never sent again.
  assert.equal(checkPrizeDetails({ state: 'CA' }, { today }).values.state, null);
  assert.equal('birthDate' in checkPrizeDetails({ birthDate: '1990-05-01' }, { birthDateLocked: true, today }).values, false);
});

test('forms: unsaved changes are noticed, empty and missing are the same', () => {
  assert.equal(differs({ a: '', b: 'x' }, { a: null, b: 'x' }), false);
  assert.equal(differs({ a: 'y' }, { a: 'x' }), true);
  assert.equal(differs({ a: 'x', b: 'new' }, { a: 'x' }), true);
});

test('errors: every failure has a plain sentence', () => {
  assert.match(accountMessage({ code: 'name_taken' }), /taken/);
  assert.match(accountMessage({ message: 'Failed to fetch' }), /offline/);
  assert.match(accountMessage({ code: 'something_new' }), /did not save/);
});

const FULL = { access_token: 'f', user: { id: 'user-1', is_anonymous: false, email: 'me@example.com' } };
const page = () => ({ location: fakeLocation('https://mahjong8.test/account/'),
  history: { state: null, replaceState() {} }, storage: memoryStorage() });

test('changing email sends a confirmation link back to this page', async () => {
  const sb = fakeSupabase({ session: FULL });
  const auth = createAuth(sb, page());
  await auth.ready({ guest: false });
  assert.deepEqual(await auth.changeEmail(' new@example.com '), { status: 'sent' });
  const call = sb.calls.find((c) => c.name === 'auth.updateUser');
  assert.deepEqual(call.args, [{ email: 'new@example.com' }, { emailRedirectTo: 'https://mahjong8.test/account/' }]);
  await assert.rejects(auth.changeEmail('nope'), { code: 'invalid_email' });
});

test('changing email needs a full account', async () => {
  const auth = createAuth(fakeSupabase(), page());
  await auth.ready({ guest: false });
  await assert.rejects(auth.changeEmail('new@example.com'), { code: 'signed_out' });
});

test('tonight: 7 PM Pacific in winter and summer, and tomorrow once it is over', () => {
  // Winter: Pacific is UTC-8, so 7 PM is 03:00 UTC the next day.
  let e = currentEvent(new Date('2026-12-06T20:00:00Z'));
  assert.equal(e.start.toISOString(), '2026-12-07T03:00:00.000Z');
  assert.equal(e.live, false);
  assert.equal(e.msToStart, 7 * 3600000);
  // Summer: UTC-7.
  assert.equal(currentEvent(new Date('2026-07-01T20:00:00Z')).start.toISOString(), '2026-07-02T02:00:00.000Z');
  // During the hour it is live; after it, the next night.
  e = currentEvent(new Date('2026-12-07T03:30:00Z'));
  assert.equal(e.live, true);
  assert.equal(e.start.toISOString(), '2026-12-07T03:00:00.000Z');
  assert.equal(currentEvent(new Date('2026-12-07T04:00:00Z')).start.toISOString(), '2026-12-08T03:00:00.000Z');
  // The night the clocks change (8 Mar 2026): the next start uses the new offset.
  assert.equal(currentEvent(new Date('2026-03-08T04:30:00Z')).start.toISOString(), '2026-03-09T02:00:00.000Z');
});

test('tonight: the words for the status line', () => {
  assert.equal(countdown(30000), 'under a minute');
  assert.equal(countdown(12 * 60000), '12 min');
  assert.equal(countdown(2 * 3600000), '2 h');
  assert.equal(countdown(3 * 3600000 + 12 * 60000), '3 h 12 min');
  const start = new Date('2026-12-07T03:00:00Z');
  assert.equal(localStart(start, { zone: 'America/Los_Angeles', locale: 'en-US' }), null);
  assert.equal(localStart(start, { zone: 'Asia/Hong_Kong', locale: 'en-US' }), '11:00 AM');
  const line = eventLine(new Date('2026-12-06T20:00:00Z'), { zone: 'Asia/Hong_Kong', locale: 'en-US' });
  assert.equal(line.text, 'Nightly 7 at 7 PM Pacific (11:00 AM your time)');
  assert.equal(line.detail, 'Starts in 7 h');
  assert.equal(eventLine(new Date('2026-12-07T03:30:00Z')).text, 'Nightly 7 is live now');
});

// ---- Signed-in Home ----
import { tonight, nightsInARow, recentResults, calendarFile, ordinal, eventCode } from '../../lib/tonight-model.js';

const entry = (startIso, extra = {}) => ({ tournament_id: 'abcd1234-0000-0000-0000-000000000000', status: 'registered',
  tournaments: { name: 'Nightly 7', start_at: startIso }, ...extra });
const TONIGHT = '2026-12-07T03:00:00Z';      // 7 PM Pacific on 6 Dec

test('home: the Tonight card moves through its five states', () => {
  const zone = { zone: 'America/Los_Angeles', locale: 'en-US' };
  let t = tonight({ now: new Date('2026-12-06T20:00:00Z'), entries: [], ...zone });
  assert.equal(t.state, 'open');
  assert.deepEqual(t.action, { text: 'Join tonight', href: '/tournaments/?join=tonight' });
  assert.equal(t.when, '7:00 PM Pacific');

  t = tonight({ now: new Date('2026-12-06T20:00:00Z'), entries: [entry(TONIGHT)], ...zone });
  assert.equal(t.state, 'in');
  assert.equal(t.action, null);

  t = tonight({ now: new Date('2026-12-07T02:52:00Z'), entries: [entry(TONIGHT)], ...zone });
  assert.equal(t.state, 'soon');
  assert.deepEqual(t.action, { text: 'Take your seat', href: '/play/?room=EVABCD1234' });

  t = tonight({ now: new Date('2026-12-07T03:20:00Z'), entries: [entry(TONIGHT)], ...zone });
  assert.equal(t.state, 'live');
  assert.equal(t.action.text, 'Take your seat');
  t = tonight({ now: new Date('2026-12-07T03:20:00Z'), entries: [], ...zone });
  assert.equal(t.action.text, 'Join now');

  // After the hour: tomorrow's event, with last night's result on the card.
  t = tonight({ now: new Date('2026-12-07T04:30:00Z'), entries: [entry(TONIGHT, { place: 2, points: 14 })], ...zone });
  assert.equal(t.state, 'open');
  assert.equal(t.start.toISOString(), '2026-12-08T03:00:00.000Z');
  assert.deepEqual(t.last, { place: 2, points: 14, id: 'abcd1234-0000-0000-0000-000000000000' });
  // A withdrawn entry does not count as joined; the local time shows for other zones.
  t = tonight({ now: new Date('2026-12-06T20:00:00Z'), entries: [entry(TONIGHT, { status: 'withdrawn' })], zone: 'Asia/Hong_Kong', locale: 'en-US' });
  assert.equal(t.state, 'open');
  assert.equal(t.when, '7:00 PM Pacific · 11:00 AM your time');
});

test('home: nights in a row count back from tonight or last night', () => {
  const now = new Date('2026-12-06T20:00:00Z');
  assert.equal(nightsInARow([], now), 0);
  assert.equal(nightsInARow([entry('2026-12-06T03:00:00Z'), entry('2026-12-05T03:00:00Z'), entry('2026-12-03T03:00:00Z')], now), 2);
  assert.equal(nightsInARow([entry(TONIGHT), entry('2026-12-06T03:00:00Z'), entry('2026-12-05T03:00:00Z')], now), 3);
  assert.equal(nightsInARow([entry('2026-12-04T03:00:00Z')], now), 0);
  assert.equal(nightsInARow([entry('2026-12-06T03:00:00Z', { status: 'withdrawn' })], now), 0);
});

test('home: results, places and the calendar file', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 103, 111].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '103rd', '111th']);
  const list = recentResults([entry('2026-12-05T03:00:00Z', { place: 3, points: 9 }), entry(TONIGHT), entry('2026-12-06T03:00:00Z', { place: 1, points: 20 })]);
  assert.deepEqual(list.map((r) => [r.place, r.points]), [[1, 20], [3, 9]]);
  assert.equal(eventCode('abcd1234-0000'), 'EVABCD1234');
  const ics = calendarFile({ start: new Date(TONIGHT), end: new Date('2026-12-07T04:00:00Z') });
  assert.match(ics, /DTSTART:20261207T030000Z\r\nDTEND:20261207T040000Z/);
  assert.match(ics, /^BEGIN:VCALENDAR[\s\S]*END:VCALENDAR$/);
});
