// When tonight's tournament is, worked out without a server. Kept apart from site-nav.js so it
// can be tested without a browser.

export const EVENT_ZONE = 'America/Los_Angeles';
export const EVENT_HOUR = 19;                 // 7 PM Pacific
export const EVENT_MINUTES = 60;

const HOUR = 3600000;

// How far the event's zone is from UTC at `at`, in milliseconds (negative in the Americas).
function zoneOffset(at, zone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(at).map((p) => [p.type, Number(p.value)]));
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return { offset: wall - Math.floor(at.getTime() / 1000) * 1000, parts };
}

/**
 * The event that matters now: the one in progress, or the next to start.
 * @param {Date} [now]
 * @returns {{start: Date, end: Date, live: boolean, msToStart: number}}
 */
export function currentEvent(now = new Date()) {
  const { offset, parts } = zoneOffset(now, EVENT_ZONE);
  let startWall = Date.UTC(parts.year, parts.month - 1, parts.day, EVENT_HOUR);
  let start = startWall - offset;
  if (now.getTime() >= start + EVENT_MINUTES * 60000) {      // tonight's is over: tomorrow's
    startWall += 24 * HOUR;
    // The offset can differ tomorrow (daylight saving): take it at the new start.
    start = startWall - zoneOffset(new Date(startWall - offset), EVENT_ZONE).offset;
  }
  const end = start + EVENT_MINUTES * 60000;
  const live = now.getTime() >= start && now.getTime() < end;
  return { start: new Date(start), end: new Date(end), live, msToStart: Math.max(0, start - now.getTime()) };
}

/** "3 h 12 min", "12 min", "under a minute". */
export function countdown(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'under a minute';
  const h = Math.floor(minutes / 60), m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** The start in the visitor's own time, e.g. "11:00 AM". Null when their zone is the event's. */
export function localStart(start, { zone, locale } = {}) {
  const fmt = (timeZone) => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone }).format(start);
  const own = fmt(zone);
  return own === fmt(EVENT_ZONE) ? null : own;
}

/** One line for the status strip and the menu card. */
export function eventLine(now = new Date(), opts = {}) {
  const event = currentEvent(now);
  if (event.live) return { ...event, text: 'Nightly 7 is live now', detail: `Ends in ${countdown(event.end - now)}` };
  const own = localStart(event.start, opts);
  return { ...event, text: `Nightly 7 at 7 PM Pacific${own ? ` (${own} your time)` : ''}`,
    detail: `Starts in ${countdown(event.msToStart)}` };
}
