// The Nightly 7 card on the Play page and the streak/results on Profile, worked out from the clock and the player's entries.
// Kept apart from the page so it can be tested without a browser.

import { currentEvent, countdown, localStart, EVENT_ZONE } from '../site-nav-model.js';

const HOUR = 3600000;
const IN = new Set(['registered', 'paid', 'checked_in']);
const startOf = (entry) => new Date(entry?.tournaments?.start_at ?? NaN).getTime();
export const eventCode = (id) => 'EV' + String(id).replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();

/**
 * The Tonight card. Five states: 'open' (not joined yet), 'in' (joined, more than ten minutes
 * to go), 'soon' (joined, ten minutes or less), 'live', and after the hour the card moves to
 * the next night while `last` carries last night's result.
 * @param {{now?: Date, entries?: Array<object>, zone?: string, locale?: string}} [o]
 */
export function tonight({ now = new Date(), entries = [], zone, locale } = {}) {
  const event = currentEvent(now);
  const mine = entries.find((e) => IN.has(e.status) && Math.abs(startOf(e) - event.start.getTime()) < 2 * HOUR);
  const joined = Boolean(mine);
  const own = localStart(event.start, { zone, locale });
  const when = `7:00 PM Pacific${own ? ` · ${own} your time` : ''}`;
  const seat = mine ? `/play/?room=${eventCode(mine.tournament_id)}` : null;

  let state, label, title, detail, action;
  if (event.live) {
    state = 'live'; label = 'LIVE NOW'; title = 'Nightly 7 is on';
    detail = `Ends in ${countdown(event.end.getTime() - now.getTime())}. ${joined ? 'Your table is waiting.' : 'You can still join.'}`;
    action = joined ? { text: 'Take your seat', href: seat } : { text: 'Join now', href: '/tournaments/?join=tonight' };
  } else if (!joined) {
    state = 'open'; label = 'TONIGHT'; title = 'Nightly 7';
    detail = `Starts in ${countdown(event.msToStart)}. Free entry, one hour, house prizes.`;
    action = { text: 'Join tonight', href: '/tournaments/?join=tonight' };
  } else if (event.msToStart <= 10 * 60000) {
    state = 'soon'; label = 'STARTING SOON'; title = 'Nightly 7';
    detail = `Starts in ${countdown(event.msToStart)}. Take your seat now.`;
    action = { text: 'Take your seat', href: seat };
  } else {
    state = 'in'; label = 'TONIGHT'; title = 'You’re in the Nightly 7';
    detail = `Starts in ${countdown(event.msToStart)}. Come back a few minutes before.`;
    action = null;
  }

  // Last night's result, shown for half a day after it ends.
  const done = entries.filter((e) => e.place && now.getTime() - startOf(e) < 13 * HOUR && startOf(e) < now.getTime())
    .sort((a, b) => startOf(b) - startOf(a))[0];
  const last = done ? { place: done.place, points: done.points ?? 0, id: done.tournament_id } : null;
  return { state, label, title, detail, when, action, joined, start: event.start, end: event.end, last };
}

const pacificDay = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: EVENT_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const dayNumber = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / (24 * HOUR));

/** Nights in a row the player has entered, counting back from tonight or last night. */
export function nightsInARow(entries = [], now = new Date()) {
  const days = new Set(entries.filter((e) => e.status !== 'withdrawn' && Number.isFinite(startOf(e)))
    .map((e) => dayNumber(pacificDay(startOf(e)))));
  const today = dayNumber(pacificDay(now.getTime()));
  let day = days.has(today) ? today : today - 1;
  let count = 0;
  while (days.has(day)) { count++; day--; }
  return count;
}

export const ordinal = (n) => {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
};

/** The last few finished events, newest first. */
export function recentResults(entries = [], limit = 5) {
  return entries.filter((e) => e.place).sort((a, b) => startOf(b) - startOf(a)).slice(0, limit)
    .map((e) => ({ id: e.tournament_id, name: e.tournaments?.name ?? 'Tournament', start: new Date(startOf(e)),
      place: e.place, points: e.points ?? 0 }));
}

/** A calendar file (.ics) for one event. */
export function calendarFile({ start, end, title = 'Cloud Mahjong: Nightly 7', url = 'https://cloudmahjong.com/tournaments/' }) {
  const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cloud Mahjong//Nightly 7//EN', 'BEGIN:VEVENT',
    `UID:nightly7-${stamp(start)}@cloudmahjong.com`, `DTSTAMP:${stamp(start)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${title}`, `DESCRIPTION:Take your seat a few minutes early. ${url}`, `URL:${url}`,
    'BEGIN:VALARM', 'TRIGGER:-PT10M', 'ACTION:DISPLAY', 'DESCRIPTION:Nightly 7 starts in 10 minutes', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}

const KIND = { solo: 'Bots', room: 'Online', tournament: 'Tournament', quick: 'Quick match' };
const BOT = ['', 'Easy bot', 'Medium bot', 'Hard bot', 'Expert bot', 'Master bot'];
const LEVEL_NAMED = new Set(['solo', 'room']);

/**
 * Rows for the game history table: your place (by final points, ties share the better place),
 * your points, your best hand, and the other players, newest first.
 */
export function gameHistory(games = []) {
  return games.filter((g) => g && Array.isArray(g.seats) && g.seats.length).map((g) => {
    const me = g.seats.find((s) => s.seat === g.mySeat);
    const myPoints = me?.points ?? 0;
    const place = 1 + g.seats.filter((s) => s.points > myPoints).length;
    return {
      id: g.id,
      kind: g.kind,
      kindLabel: KIND[g.kind] ?? 'Game',
      ended: g.endedAt ? new Date(g.endedAt) : null,
      place,
      points: myPoints,
      won: place === 1,
      // Your biggest winning hand: null when the hands were not read, 0 when you won none.
      bestFaan: Array.isArray(g.hands)
        ? g.hands.reduce((best, h) => (h && h.winner === g.mySeat ? Math.max(best, Number(h.faan) || 0) : best), 0)
        : (g.bestFaan ?? null),
      handsPlayed: Array.isArray(g.hands) ? g.hands.length : (g.handsPlayed ?? null),
      players: g.seats.map((s) => ({
        me: s.seat === g.mySeat,
        // Only "Play with bots" and a friends' room's added bots name a level; at quick match and tournament
        // tables a seat without an account is a house player, shown by name like anyone.
        name: s.userId || s.house ? (s.name ?? 'Player') : LEVEL_NAMED.has(g.kind) ? (BOT[s.botLevel ?? 0] || 'Bot') : (s.name ?? 'Player'),
        bot: !s.userId && !s.house && LEVEL_NAMED.has(g.kind),
        house: !!s.house,
        userId: s.userId ?? null,
        avatar: s.avatar,
        points: s.points,
      })),
    };
  });
}

/** The last seven Pacific nights, oldest first, each marked if the player entered that night. */
export function weekOfNights(entries = [], now = new Date()) {
  const days = new Set(entries.filter((e) => e.status !== 'withdrawn' && Number.isFinite(startOf(e)))
    .map((e) => dayNumber(pacificDay(startOf(e)))));
  const today = dayNumber(pacificDay(now.getTime()));
  const name = new Intl.DateTimeFormat('en-US', { weekday: 'narrow', timeZone: 'UTC' });
  return Array.from({ length: 7 }, (_, i) => {
    const day = today - 6 + i;
    return { day, letter: name.format(new Date(day * 24 * HOUR)), played: days.has(day), today: day === today };
  });
}

// A failed sign-in link keeps its error so the front page can say what went wrong.
const AUTH_ERRORS = ['error', 'error_code', 'error_description'];
export function landingUrl({ search, hash }) {
  const found = new URLSearchParams(search);
  const fromHash = new URLSearchParams(String(hash).replace(/^#/, ''));
  const out = new URLSearchParams('landing');
  for (const key of AUTH_ERRORS) { const v = found.get(key) ?? fromHash.get(key); if (v) out.set(key, v); }
  return `/?${out.toString().replace(/^landing=(&|$)/, 'landing$1')}`;
}
