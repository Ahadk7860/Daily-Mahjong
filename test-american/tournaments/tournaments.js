// The American tournaments list (/test-american/tournaments/). It reads the same tournaments
// table as the main site, keeping only events whose format says variant "american", and seats
// players at the American table page. Reading needs no sign-in; joining uses lib/account.
import { resolveConfig } from '/lib/account/config.js';

const ZONE = 'America/Los_Angeles';
const HOUR = 3600e3;
const START_HOUR = 18;            // 6 PM Pacific, an hour before the Hong Kong Nightly 7
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const code = (id) => 'EV' + id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();
const pad = (n) => String(n).padStart(2, '0');
const seatLink = (id) => `/test-american/play/?room=${code(id)}`;

function laParts(date) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: ZONE, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(date)) parts[p.type] = Number(p.value);
  return parts;
}
function laAt(y, m, d, hour) {
  const guess = Date.UTC(y, m - 1, d, hour + 8);
  const got = laParts(new Date(guess));
  const off = Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute) - Date.UTC(y, m - 1, d, hour);
  return new Date(guess - off);
}
export function nightlyStarts(now = Date.now(), count = 7) {
  const p = laParts(new Date(now));
  const out = [];
  for (let i = -1; out.length < count && i < count + 2; i++) {
    const s = laAt(p.year, p.month, p.day + i, START_HOUR);
    if (s.getTime() + HOUR > now) out.push(s);
  }
  return out;
}
const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const sameDay = (a, b) => a.toDateString() === b.toDateString();
function dayLabel(d, now = new Date()) {
  if (sameDay(d, now)) return d.getHours() >= 17 ? 'Tonight' : 'Today';
  if (sameDay(d, new Date(now.getTime() + 24 * HOUR))) return 'Tomorrow';
  return fmtDay.format(d);
}
function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  return h >= 48 ? `${Math.floor(h / 24)} days` : `${h}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

const cfg = resolveConfig();
async function rest(path, body) {
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { apikey: cfg.supabaseAnonKey, 'content-type': 'application/json', accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return res.json();
}

let events = [];
let entries = new Map();
let account = null;
let busy = false;

function toEvent(row, start) {
  const startAt = row ? new Date(row.start_at) : start;
  const f = row?.format ?? {};
  return {
    id: row?.id ?? null, name: row?.name ?? 'American Arena', status: row?.status ?? 'scheduled', startAt,
    endAt: new Date(startAt.getTime() + (f.minutes ?? 60) * 60e3),
    joinUntil: new Date(startAt.getTime() + (f.join_minutes ?? 40) * 60e3),
    regOpens: row ? new Date(row.reg_opens_at) : null, players: null,
  };
}
function phase(ev, now = Date.now()) {
  if (ev.status === 'completed' || ev.status === 'cancelled') return 'finished';
  if (ev.status === 'running' || ev.status === 'final_table') return 'live';
  if (ev.startAt.getTime() <= now && ev.endAt.getTime() > now) return 'live';
  return ev.endAt.getTime() <= now ? 'finished' : 'upcoming';
}
function buildEvents(rows) {
  const used = new Set(), list = [];
  for (const start of nightlyStarts()) {
    const row = rows.find((r) => !used.has(r.id) && Math.abs(new Date(r.start_at) - start) < HOUR / 2);
    if (row) used.add(row.id);
    list.push(toEvent(row, start));
  }
  for (const r of rows) if (!used.has(r.id)) list.push(toEvent(r));
  return list.filter((e) => phase(e) !== 'finished').sort((a, b) => a.startAt - b.startAt);
}

function note(text, error = false) {
  const n = $('notice');
  n.textContent = text;
  n.classList.toggle('err', error);
  n.hidden = !text;
}

function action(ev, now = Date.now()) {
  const ph = phase(ev, now);
  const mine = ev.id && entries.get(ev.id);
  const joined = mine && ['registered', 'paid', 'checked_in'].includes(mine.status);
  if (!ev.id) return { label: 'Opens soon', kind: 'none' };
  if (ph === 'live') {
    if (joined) return { label: 'Take your seat', kind: 'link', href: seatLink(ev.id) };
    if (now < ev.joinUntil.getTime()) return { label: 'Join now', kind: 'join' };
    return { label: 'Watch', kind: 'link', href: seatLink(ev.id) };
  }
  if (ev.regOpens && ev.regOpens.getTime() > now) return { label: `Opens ${dayLabel(ev.regOpens)}`, kind: 'none' };
  if (joined && ev.startAt.getTime() - now < 5 * 60e3) return { label: 'Take your seat', kind: 'link', href: seatLink(ev.id) };
  if (joined) return { label: "You're in ✓ (leave)", kind: 'leave' };
  return { label: 'Join', kind: 'join' };
}
const actHtml = (ev, a, cls = 'btn') => a.kind === 'link' ? `<a class="${cls} primary" href="${esc(a.href)}">${esc(a.label)}</a>`
  : `<button type="button" class="${cls}${a.kind === 'join' ? ' primary' : ''}" data-id="${esc(ev.id ?? '')}" data-kind="${a.kind}"${a.kind === 'none' ? ' disabled' : ''}>${esc(a.label)}</button>`;

function render() {
  const now = Date.now();
  const next = events[0];
  if (next) {
    const live = phase(next, now) === 'live';
    $('f-label').textContent = live ? 'Live now' : 'Next event';
    $('f-name').textContent = next.name;
    $('f-clock-label').textContent = live ? 'Ends in' : 'Starts in';
    $('f-clock').textContent = clock((live ? next.endAt : next.startAt) - now);
    $('f-count').textContent = next.players ?? '–';
    $('f-when').textContent = `${dayLabel(next.startAt)} at ${fmtTime.format(next.startAt)} your time (6 PM Pacific)`;
    const key = JSON.stringify(action(next, now));
    const box = $('f-act').parentElement;
    if (box.dataset.key !== key) { box.dataset.key = key; box.innerHTML = actHtml(next, action(next, now)).replace('class="', 'id="f-act" class="'); }
  }
  const html = events.map((ev) => {
    const live = phase(ev, now) === 'live';
    const when = live ? `<span class="badge live">Live</span> ${Math.max(0, Math.ceil((ev.endAt - now) / 60e3))} min left` : `${esc(dayLabel(ev.startAt))} · ${esc(fmtTime.format(ev.startAt))}`;
    return `<tr><td>${esc(ev.name)}<br><small>American · Arena · 1 hr · Free</small></td><td>${when}</td><td>${ev.players ?? '–'}</td><td>${actHtml(ev, action(ev, now))}</td></tr>`;
  }).join('') || '<tr><td colspan="4">Nothing coming up. Check back soon.</td></tr>';
  if ($('rows').dataset.html !== html) { $('rows').dataset.html = html; $('rows').innerHTML = html; }
}

async function load() {
  let rows = [];
  try {
    const since = new Date(Date.now() - 2 * HOUR).toISOString();
    rows = await rest(`tournaments?select=id,name,status,start_at,reg_opens_at,format&status=neq.draft&format->>variant=eq.american&start_at=gte.${encodeURIComponent(since)}&order=start_at.asc&limit=40`);
  } catch (err) {
    console.warn('[american tournaments] schedule unavailable', err);
  }
  events = buildEvents(rows);
  if (!rows.length) note('American events are not open for joining yet. The schedule below shows when they will run.');
  render();
  await Promise.all(events.filter((e) => e.id).slice(0, 8).map(async (e) => {
    try { const [f] = await rest('rpc/tournament_field', { p_tournament_id: e.id }); e.players = f?.registered ?? 0; } catch { /* stays unknown */ }
  }));
  render();
}

function hasAccount() {
  try { for (let i = 0; i < localStorage.length; i++) if (/^sb-.+-auth-token$/.test(localStorage.key(i))) return true; } catch { /* no storage */ }
  return false;
}
async function signIn() {
  if (!hasAccount()) return;
  try {
    const a = await (await import('/lib/account/index.js')).initAccount();
    await a.auth.ready();
    const s = a.auth.state();
    if (!s?.signedIn || s.isGuest) return;
    account = a;
    const mine = await a.tournaments.myEntries();
    entries = new Map(mine.map((e) => [e.tournament_id, e]));
    render();
  } catch (err) { console.warn('[american tournaments] sign-in unavailable', err); }
}

const ERRORS = {
  not_open: 'Joining is not open for this event right now.',
  guest_not_allowed: 'Tournaments need an account. Sign up free in a few seconds.',
  forbidden: 'You must be 18 or older to enter tournaments.',
};
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-kind]');
  if (!b || busy) return;
  const ev = events.find((x) => x.id === b.dataset.id);
  if (!ev) return;
  if (!account) {
    $('notice').innerHTML = 'Tournaments need a free Cloud Mahjong account. <a href="/">Log in or sign up on the main site</a>, then come back to this page.';
    $('notice').hidden = false;
    return;
  }
  busy = true;
  try {
    if (b.dataset.kind === 'join') {
      await account.tournaments.register(ev.id);
      note(`You're in the ${ev.name}, ${dayLabel(ev.startAt).toLowerCase()} at ${fmtTime.format(ev.startAt)}. Come back a few minutes before it starts.`);
      if (ev.players !== null) ev.players++;
    } else if (b.dataset.kind === 'leave') {
      await account.tournaments.withdraw(ev.id);
      note(`You left the ${ev.name}.`);
      if (ev.players) ev.players--;
    }
    entries = new Map((await account.tournaments.myEntries()).map((x) => [x.tournament_id, x]));
  } catch (err) {
    note(err?.code === 'missing_details' ? 'Add your date of birth on your Account page first, then join again.' : ERRORS[err?.code] ?? err?.message ?? 'Could not do that. Try again.', true);
  } finally { busy = false; render(); }
});

load();
signIn();
setInterval(render, 1000);
