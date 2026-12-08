// GENERATED from lib/calendar.js by scripts/build-notify.mjs. Do not edit; edit the source and run npm run build.
// The Nightly 7 in a calendar: a daily repeating event at 7 PM Pacific, for one hour.
//
// Two ways in, both host-neutral and needing no account with any calendar service:
//   - an .ics file (Apple Calendar, Outlook, and Google when imported). /calendar/nightly-7.ics is
//     this file, committed (scripts/build-calendar.mjs writes it; a test keeps it current).
//   - a Google Calendar link that opens Google's "new event" screen with the repeat already set.
// The welcome email attaches the same .ics (supabase/functions/_shared holds a copy of this file).
//
// Plain ES module, no DOM: the site, Node tests and the Deno email function all import it.

export const SITE = 'https://cloudmahjong.com';
export const TZ = 'America/Los_Angeles';
export const NIGHTLY = Object.freeze({
  uid: 'nightly-7@cloudmahjong.com',
  title: 'Nightly 7 · Cloud Mahjong',
  hour: 19,
  minutes: 60,
  url: `${SITE}/tournaments/`,
  details: 'Free Hong Kong Mahjong tournament, every night at 7 PM Pacific for one hour. Join from 7:00 to 7:40.',
  // The first night the repeating event starts from. Any past date works; earlier nights are
  // simply in the past.
  firstDay: '2026-12-07',
});

const pad = (n) => String(n).padStart(2, '0');
const compact = (ymd) => ymd.replaceAll('-', '');

// Today's date in Pacific time, as YYYY-MM-DD.
export function pacificDate(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

// The next night that has not finished yet (tonight until 8 PM Pacific, then tomorrow).
export function nextNight(now = new Date()) {
  const { day, hour } = pacificDate(now);
  if (hour < NIGHTLY.hour + NIGHTLY.minutes / 60) return day;
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const endTime = () => {
  const total = NIGHTLY.hour * 60 + NIGHTLY.minutes;
  return `${pad(Math.floor(total / 60))}${pad(total % 60)}00`;
};

// Google Calendar's event template link, starting on the next night and repeating every day.
export function googleCalendarUrl(now = new Date()) {
  const day = compact(nextNight(now));
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: NIGHTLY.title,
    dates: `${day}T${pad(NIGHTLY.hour)}0000/${day}T${endTime()}`,
    ctz: TZ,
    recur: 'RRULE:FREQ=DAILY',
    details: `${NIGHTLY.details}\n${NIGHTLY.url}`,
    location: NIGHTLY.url,
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}

// RFC 5545 text escaping and 75-octet line folding.
const esc = (s) => String(s).replace(/[\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
function fold(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let cur = '';
  for (const ch of line) {
    if (new TextEncoder().encode(cur + ch).length > (out.length ? 74 : 75)) { out.push(cur); cur = ''; }
    cur += ch;
  }
  out.push(cur);
  return out.join('\r\n ');
}

// The repeating event as an .ics file. `stamp` fixes DTSTAMP so the committed file is stable.
export function nightlyIcs({ stamp = `${compact(NIGHTLY.firstDay)}T000000Z` } = {}) {
  const day = compact(NIGHTLY.firstDay);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Cloud Mahjong//Nightly 7//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Cloud Mahjong',
    `X-WR-TIMEZONE:${TZ}`,
    'BEGIN:VTIMEZONE',
    `TZID:${TZ}`,
    'BEGIN:DAYLIGHT',
    'TZOFFSETFROM:-0800',
    'TZOFFSETTO:-0700',
    'TZNAME:PDT',
    'DTSTART:19700308T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
    'END:DAYLIGHT',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:-0700',
    'TZOFFSETTO:-0800',
    'TZNAME:PST',
    'DTSTART:19701101T020000',
    'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:${NIGHTLY.uid}`,
    `DTSTAMP:${stamp}`,
    `DTSTART;TZID=${TZ}:${day}T${pad(NIGHTLY.hour)}0000`,
    `DTEND;TZID=${TZ}:${day}T${endTime()}`,
    'RRULE:FREQ=DAILY',
    `SUMMARY:${esc(NIGHTLY.title)}`,
    `DESCRIPTION:${esc(`${NIGHTLY.details}\n${NIGHTLY.url}`)}`,
    `LOCATION:${esc(NIGHTLY.url)}`,
    `URL:${NIGHTLY.url}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${esc('Nightly 7 starts in 15 minutes')}`,
    'TRIGGER:-PT15M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

export const ICS_PATH = '/calendar/nightly-7.ics';
