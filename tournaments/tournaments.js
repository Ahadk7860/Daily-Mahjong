// The tournaments list (/tournaments/): tonight's Nightly 7 pinned on top, then every event in a
// date-first list with Upcoming / Live / Finished, chat and the leaderboard in a tabbed panel, a leaderboard and your own results.
//
// Reading needs no sign-in: the schedule and player counts come straight from Supabase's REST API
// with the public key (row-level security lets anyone read published events). Joining goes through
// lib/account, which account-ui.js loads (globalThis.dailyMahjongAccount). If the database has no
// row for a night yet, the night still shows, from the fixed schedule, with joining not open yet.

import { resolveConfig } from '/lib/account/config.js';
import { readCache, writeCache } from '/account/page-cache.js';
import { houseWeek } from '/lib/tournaments/weekly-board.js';
import { mountTournamentChat } from './chat.js';
import { showInvite, dayWord } from './invite.js';
import { markSeason } from '/lib/holiday.js';
import { GAME_KEY, pickGame } from '/lobby/game-model.js';
import { markMembers } from '/lib/member-badge.js';

markSeason();

const ZONE = 'America/Los_Angeles';
const HOUR = 3600e3;
const NIGHTS = 7;                 // how many nights ahead the list shows
const DEFAULT_ARENA = { minutes: 60, join_minutes: 40 };

// ---- Which game: Hong Kong (the Nightly 7) or American (the American Arena) ----
//
// One page for both. Each game has its own nightly event, its own rows in the database (American
// rows carry format.variant = 'american'), its own table page, rules sheet and weekly leaderboard.
const GAMES = {
  'hong-kong': { id: 'hong-kong', label: 'Hong Kong', event: 'Nightly 7', hour: 19, clock: '7 PM', salt: 'nightly7', play: '/play/', rules: '/tournaments/rules/',
    own: (row) => !row?.format?.variant, nightly: (name) => /nightly/i.test(name), art: ['/tiles/dragons-red.webp', '/tiles/winds-east.webp'] },
  american: { id: 'american', label: 'American', event: 'American Arena', hour: 19, clock: '7 PM', salt: 'american-arena', play: '/american/play/', rules: '/american/rules/#tournaments',
    own: (row) => row?.format?.variant === 'american', nightly: (name) => /american arena/i.test(name), art: ['/american/tiles/joker.webp', '/american/tiles/flower-1.webp'] },
};
const storedGame = () => { try { return localStorage.getItem(GAME_KEY); } catch { return null; } };
let game = GAMES[pickGame(location.search, storedGame())];
const isAm = () => game.id === 'american';
// Links back to this page keep the game.
const here = (query = '') => `/tournaments/${isAm() ? `?game=american${query ? `&${query}` : ''}` : query ? `?${query}` : ''}`;

const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const code = (id) => 'EV' + id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();
const pad = (n) => String(n).padStart(2, '0');

// ---- Time: 7 PM in Los Angeles, whatever the visitor's own zone and daylight saving ----

function laParts(date) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: ZONE, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(date)) parts[p.type] = Number(p.value);
  return parts;
}
// The nightly hour (19:00 for the Nightly 7) in Los Angeles on the given Los Angeles calendar day (day may overflow; Date.UTC normalises it).
export function laSeven(y, m, d, hour = 19) {
  const guess = Date.UTC(y, m - 1, d, hour + 8);        // PST guess
  const got = laParts(new Date(guess));
  const off = Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute) - Date.UTC(y, m - 1, d, hour);
  return new Date(guess - off);
}
// The next `count` nightly starts whose hour has not finished yet.
export function nightlyStarts(now = Date.now(), count = NIGHTS, hour = game.hour) {
  const p = laParts(new Date(now));
  const out = [];
  for (let i = -1; out.length < count && i < count + 2; i++) {
    const s = laSeven(p.year, p.month, p.day + i, hour);
    if (s.getTime() + HOUR > now) out.push(s);
  }
  return out;
}

const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const fmtPacific = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', minute: '2-digit' });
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

// ---- Data ----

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

let events = [];          // every row the page shows, see toEvent()
let allRows = [];         // the database rows for both games, as last loaded
let allCounts = {};       // player counts by event id, as last loaded
let entries = new Map();  // tournament id -> my entry, once signed in
let account = null;       // lib/account, once signed in with a full account
let tab = 'upcoming';
let search = '';
const openResults = new Set();
const results = new Map(); // tournament id -> rows from tournament_results

function arenaOf(row) {
  const f = row?.format ?? {};
  return f.kind === 'arena' ? { ...DEFAULT_ARENA, ...f } : null;
}

function toEvent(row, start) {
  const startAt = row ? new Date(row.start_at) : start;
  const arena = row ? arenaOf(row) : { ...DEFAULT_ARENA };
  const minutes = arena?.minutes ?? 60;
  return {
    id: row?.id ?? null,
    name: row?.name ?? game.event,
    american: isAm(),
    status: row?.status ?? 'scheduled',
    startAt,
    endAt: new Date(startAt.getTime() + minutes * 60e3),
    joinUntil: arena ? new Date(startAt.getTime() + arena.join_minutes * 60e3) : startAt,
    regOpens: row ? new Date(row.reg_opens_at) : null,
    arena: !!arena,
    hands: row?.format?.match_hands ?? 4,
    minFaan: row?.format?.min_faan ?? 3,
    minMatches: row?.format?.min_matches ?? 3,
    minutes,
    kind: row?.kind ?? (isAm() ? 'american' : 'nightly'),
    house: 0,
    entryCents: row?.entry_cents ?? 0,
    players: null,
    maxPlayers: row?.max_players ?? null,
  };
}

// Phase of an event right now: upcoming, live or finished.
function phase(ev, now = Date.now()) {
  if (ev.status === 'completed' || ev.status === 'cancelled') return 'finished';
  if (ev.status === 'running' || ev.status === 'final_table') return 'live';
  if (ev.startAt.getTime() <= now && ev.endAt.getTime() > now) return 'live';     // due; the server is starting it
  if (ev.endAt.getTime() <= now) return 'finished';
  return 'upcoming';
}

// Builds the list from the database rows (fixed nightly starts, matched to their rows where
// there are any), with player counts from `counts` (id -> number) where known.
function buildEvents(all, counts = {}) {
  const rows = all.filter(game.own);
  const used = new Set();
  const list = [];
  for (const start of nightlyStarts()) {
    const row = rows.find((r) => !used.has(r.id) && game.nightly(r.name) && Math.abs(new Date(r.start_at) - start) < 2 * HOUR);
    if (row) used.add(row.id);
    list.push(toEvent(row, start));
  }
  for (const r of rows) if (!used.has(r.id)) list.push(toEvent(r));
  for (const e of list) if (e.id && typeof counts[e.id] === 'number') e.players = counts[e.id];
  for (const e of list) if (e.id && typeof counts[`${e.id}:house`] === 'number') e.house = counts[`${e.id}:house`];
  return list.sort((a, b) => a.startAt - b.startAt);
}

async function load() {
  // The last visit's schedule and counts draw at once (public data); the live ones follow.
  const saved = readCache('tournaments', { shared: true, maxAge: 2 * 24 * HOUR });
  if (saved?.rows && !events.length) { allRows = saved.rows; allCounts = saved.counts ?? {}; events = buildEvents(saved.rows, saved.counts); render(); }
  const since = new Date(Date.now() - 10 * 24 * HOUR).toISOString();
  let rows = saved?.rows ?? [];
  let fresh = false;
  try {
    rows = await rest(`tournaments?select=id,name,status,start_at,reg_opens_at,format,entry_cents,max_players&status=neq.draft&start_at=gte.${encodeURIComponent(since)}&order=start_at.asc&limit=80`);
    fresh = true;
  } catch (err) {
    console.warn('[tournaments] schedule unavailable', err);
    note('Live player counts are unavailable right now. The schedule below is still right.', true);
  }
  allRows = rows; allCounts = saved?.counts ?? {};
  const playing = game;
  events = buildEvents(rows, saved?.counts);
  render();
  // Player counts for what is coming up or on now; results for the last few that finished.
  const now = Date.now();
  const counts = {};
  const open = events.filter((e) => e.id && phase(e, now) !== 'finished').slice(0, 12);
  const take = (e, f) => {
    e.players = f?.players ?? f?.registered ?? 0;
    e.house = f?.house ?? 0;
    counts[e.id] = e.players;
    counts[`${e.id}:house`] = e.house;
  };
  // players = real entries plus house players (our bots), where the database has them. One call for
  // every event; a database without tournament_fields yet is asked event by event, as before.
  let fields = null;
  if (open.length && batch.fields !== false) {
    try { fields = await rest('rpc/tournament_fields', { p_ids: open.map((e) => e.id) }); batch.fields = true; }
    catch (err) { if (batch.fields !== true && /^404 /.test(err.message)) batch.fields = false; }
  }
  if (fields) {
    const by = new Map(fields.map((f) => [f.tournament_id, f]));
    for (const e of open) if (by.has(e.id)) take(e, by.get(e.id));
  } else if (batch.fields === false) {
    await Promise.all(open.map(async (e) => {
      try { take(e, (await rest('rpc/tournament_field', { p_tournament_id: e.id }))[0]); } catch { /* stays as it was */ }
    }));
  }
  if (playing !== game) return;                      // the game was switched while this loaded; that switch loads again
  allCounts = { ...allCounts, ...counts };
  if (fresh) writeCache('tournaments', { rows, counts: allCounts }, { shared: true });
  render();
  loadBoard();
  autoJoin();
}

// /tournaments/?join (from a "Join tonight" link elsewhere) joins the featured event once the page knows who you are.
let wantJoin = new URLSearchParams(location.search).has('join');
async function autoJoin() {
  if (!wantJoin) return;
  wantJoin = false;
  history.replaceState(null, '', here() + location.hash);
  const api = globalThis.dailyMahjongAccount;
  if (!account && api) { try { await api.ensure(); } catch { /* the sheet reports it */ } }
  if (account) await loadMine();
  const ev = featured();
  if (ev?.id && action(ev).kind === 'join') confirmJoin(ev);
}

async function getResults(id) {
  if (!results.has(id)) results.set(id, await rest('rpc/tournament_results', { p_tournament_id: id }).catch(() => []));
  return results.get(id);
}

// Results for several finished events in one call (event by event where the database has no
// tournament_results_many yet). Events already loaded are not asked for again.
const batch = { fields: null, results: null };   // null = not tried, true = there, false = not in this database
async function getResultsFor(ids) {
  const need = ids.filter((id) => !results.has(id));
  if (need.length > 1 && batch.results !== false) {
    try {
      const rows = await rest('rpc/tournament_results_many', { p_ids: need });
      batch.results = true;
      for (const id of need) results.set(id, []);
      for (const r of rows) results.get(r.tournament_id)?.push(r);
    } catch (err) { if (batch.results !== true && /^404 /.test(err.message)) batch.results = false; }
  }
  return Promise.all(ids.map((id) => (results.has(id) ? results.get(id) : batch.results === false || need.length <= 1 ? getResults(id) : [])));
}

// ---- Weekly leaderboard ----
//
// Points from this week's Nightly 7s, Monday to Sunday, Los Angeles time; it starts again every
// Monday. Until Monday's event has finished, last week's final standings show instead. House
// players' points come from lib/tournaments/weekly-board.js; real players' from tournament_results.

const laKey = (d) => { const p = laParts(d); return `${p.year}-${pad(p.month)}-${pad(p.day)}`; };
function boardWeek(now = Date.now()) {
  const p = laParts(new Date(now));
  const back = (new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() + 6) % 7;   // days since Monday
  const nights = [];
  for (let i = back; i >= 0; i--) {
    const s = laSeven(p.year, p.month, p.day - i, game.hour);
    if (s.getTime() + HOUR <= now) nights.push(s);
  }
  return { monday: laSeven(p.year, p.month, p.day - back, game.hour), nights };
}

const fmtWeek = new Intl.DateTimeFormat(undefined, { timeZone: ZONE, month: 'short', day: 'numeric' });
let boardReal = [];   // real players' weekly totals, once loaded
function shownWeek() {
  let week = boardWeek();
  const last = !week.nights.length;
  if (last) week = boardWeek(week.monday.getTime() - 22 * HOUR);   // Sunday 9 PM of last week
  return { ...week, last };
}

function renderBoard() {
  const { monday, nights, last } = shownWeek();
  const top = [...houseWeek(nights.map(laKey), game.salt), ...boardReal]
    .sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name)).slice(0, 10);
  const week = fmtWeek.format(monday);
  $('#board-title').textContent = last ? 'Last week\u2019s leaderboard' : 'Weekly leaderboard';
  $('#board-note').textContent = last
    ? `Final standings, week of ${week}. This week\u2019s starts after Monday\u2019s ${game.event}.`
    : `Points from this week\u2019s ${game.event}s (week of ${week}). Resets every Monday.`;
  $('#board').innerHTML = top.map((t, i) => `<li><span>${i + 1}. ${t.real ? `<span data-member-name="${esc(t.name)}">${esc(t.name)}</span>` : esc(t.name)}${t.wins ? ` <span class="tour-dim">· ${t.wins} win${t.wins > 1 ? 's' : ''}</span>` : ''}</span><span>${t.points} pts</span></li>`).join('');
  markMembers($('#board'));   // a gold check beside members' names
}

async function loadBoard() {
  const { nights } = shownWeek();
  const done = events.filter((e) => e.id && game.nightly(e.name) && nights.some((n) => Math.abs(e.startAt - n) < 2 * HOUR));
  if (!done.length) { boardReal = []; renderBoard(); return; }
  const all = await getResultsFor(done.map((e) => e.id));
  const totals = new Map();
  for (const rowsOf of all) for (const r of rowsOf) {
    const t = totals.get(r.user_id) ?? { name: r.display_name, points: 0, wins: 0, real: true };
    t.points += r.points ?? 0;
    if (r.place === 1) t.wins++;
    totals.set(r.user_id, t);
  }
  boardReal = [...totals.values()];
  renderBoard();
}

// ---- Signed-in player ----

async function loadMine() {
  if (!account) { entries = new Map(); $('#mine').hidden = true; render(); return; }
  try {
    const mine = await account.tournaments.myEntries();
    entries = new Map(mine.filter((e) => ['registered', 'paid', 'checked_in'].includes(e.status) || e.place).map((e) => [e.tournament_id, e]));
    const finished = mine.filter((e) => e.place);
    $('#mine').hidden = !mine.length;
    $('#mine-list').innerHTML = mine.slice(0, 8).map((e) => {
      const t = e.tournaments ?? {};
      const when = t.start_at ? fmtDay.format(new Date(t.start_at)) : '';
      const what = e.place ? `${ordinal(e.place)} · ${e.points ?? 0} pts` : e.status === 'withdrawn' ? 'Left' : 'Joined';
      return `<li><span>${esc(t.name ?? 'Tournament')} <span class="tour-dim">${esc(when)}</span></span><span>${esc(what)}</span></li>`;
    }).join('') || '<li class="tour-empty-line">No tournaments yet.</li>';
    if (finished.length) $('#mine-title').textContent = 'Your tournaments';
  } catch (err) { console.warn('[tournaments] entries unavailable', err); }
  render();
  const pending = sessionStorage.getItem('tournament:join');
  if (pending) { sessionStorage.removeItem('tournament:join'); const ev = events.find((e) => e.id === pending); if (ev) join(ev); }
}
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] ?? ['th', 'st', 'nd', 'rd'][n % 100] ?? 'th');

document.addEventListener('account:change', (e) => {
  const { account: a, state } = e.detail ?? {};
  const next = state?.signedIn && !state.isGuest ? a : null;
  if (next === account) return;
  account = next;
  loadMine();
  chat?.refresh();
});

// Chat and the leaderboard share one panel with two tabs.
const paneTabs = [...document.querySelectorAll('.tour-tabs [role=tab]')];
function showPane(tabEl) {
  for (const t of paneTabs) {
    const on = t === tabEl;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
  }
}
for (const t of paneTabs) {
  t.addEventListener('click', () => showPane(t));
  t.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next = paneTabs[(paneTabs.indexOf(t) + (e.key === 'ArrowRight' ? 1 : -1) + paneTabs.length) % paneTabs.length];
    showPane(next); next.focus();
  });
}
showPane(paneTabs[0]);

// Hong Kong / American: the switch changes the whole page in place and is remembered on this device.
function paintGame() {
  document.documentElement.dataset.game = game.id;
  for (const r of document.querySelectorAll('[data-game-links] input')) r.checked = r.value === game.id;
  document.querySelectorAll('.tour-featured-art img:not(.season-hat)').forEach((img, i) => { if (game.art[i]) img.src = game.art[i]; });
  for (const a of document.querySelectorAll('[data-rules-link]')) a.href = game.rules;
  $('#tz').textContent = `Times are in your time zone (${Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, ' ')}). The ${game.event} starts at ${game.clock.replace(' PM', ':00 PM')} Pacific.`;
}
function setGame(id) {
  if (!GAMES[id] || id === game.id) return;
  game = GAMES[id];
  try { localStorage.setItem(GAME_KEY, id); } catch { /* private mode */ }
  history.replaceState(null, '', here() + location.hash);
  openResults.clear(); boardReal = []; showAll = false; note('');
  paintGame();
  events = buildEvents(allRows, allCounts);
  render(); renderBoard();
  globalThis.cmTrack?.('tournaments_game_switched', { game: id });
  load();
}
for (const r of document.querySelectorAll('[data-game-links] input')) r.addEventListener('change', () => { if (r.checked) setGame(r.value); });

// Tonight's tournament chat: the first tab of the side panel.
const chat = mountTournamentChat({ getAccount: () => account, mount: document.querySelector('#tchat') });

// ---- Joining ----

let busy = false;
function note(text, error = false) {
  const n = $('#notice');
  n.textContent = text;
  n.classList.toggle('is-error', error);
  n.hidden = !text;
}

const ERRORS = {
  not_open: 'Joining is not open for this event right now.',
  guest_not_allowed: 'Tournaments need an account. Sign up free in a few seconds.',
  not_found: 'That event is no longer on the schedule.',
  forbidden: 'You must be 18 or older to enter tournaments.',
};

async function join(ev) {
  if (busy || !ev.id) return;
  const api = globalThis.dailyMahjongAccount;
  if (!account) {
    sessionStorage.setItem('tournament:join', ev.id);       // carry on after sign-in, even across an email link
    if (api) { api.open('signup'); api.ensure(); } else note('Sign-in is still loading. Try again in a moment.', true);
    return;
  }
  busy = true;
  try {
    await account.tournaments.register(ev.id);
    note(`You're in the ${ev.name}, ${dayLabel(ev.startAt).toLowerCase()} at ${fmtTime.format(ev.startAt)}. Come back a few minutes before it starts.`);
    const ref = invitedBy();
    globalThis.cmTrack?.('tournament_joined', { event_kind: ev.kind, players_shown: ev.players, house: ev.house, from: 'tournaments', ...(ref ? { ref } : {}) });
    if (ev.players !== null) ev.players++;
    await loadMine();
    invite(ev, 'join');
  } catch (err) {
    if (err?.code === 'membership_required') {
      // Tournaments come with the membership: to the offer (first week free), then back here to join.
      location.assign(`/welcome/?offer&next=${encodeURIComponent(here('join'))}`);
      return;
    }
    if (err?.code === 'missing_details' && /birth/i.test(err.message)) askBirthDate(ev);
    else note(ERRORS[err?.code] ?? err?.message ?? 'Could not join. Try again.', true);
  } finally { busy = false; render(); }
}

// ---- Bring your table: the share panel after a join, and from "Invite friends" ----

async function invite(ev, from) {
  let username = null;
  try { username = (await account?.profiles.getMyProfile())?.displayName ?? null; } catch { /* link without a name still works */ }
  showInvite({ start: ev.startAt, username, name: ev.name, eventKind: ev.kind, from, game: game.id });
}
$('#featured-invite').addEventListener('click', () => { const ev = featured(); if (ev) invite(ev, 'featured'); });

// The username in an invite link this browser arrived on (analytics.js keeps it, see there).
function invitedBy() {
  try { return JSON.parse(localStorage.getItem('cm:invite') || 'null')?.ref ?? null; } catch { return null; }
}
// A friend's link (/tournaments/?ref=name): say who sent it, once, above the Join button.
{
  const ref = new URLSearchParams(location.search).get('ref');
  if (ref && /^[A-Za-z0-9-]{1,16}$/.test(ref)) {
    const next = nightlyStarts(Date.now(), 1)[0];
    const when = next ? `${dayWord(next)} at ${game.clock} Pacific` : `at ${game.clock} Pacific`;
    const n = $('#invited');
    n.querySelector('b').textContent = ref;
    n.querySelector('span').textContent = `The ${game.event} is a free online ${isAm() ? 'American Mahjong' : 'mahjong'} tournament, ${when}. Join below and play together.`;
    n.hidden = false;
  }
}

async function leave(ev) {
  if (busy || !account) return;
  busy = true;
  try {
    await account.tournaments.withdraw(ev.id);
    note(`You left the ${ev.name}. You can join again any time before it starts.`);
    globalThis.cmTrack?.('tournament_left', { event_kind: ev.kind });
    if (ev.players) ev.players--;
    await loadMine();
  } catch (err) { note(err?.message ?? 'Could not leave. Try again.', true); }
  finally { busy = false; render(); }
}

function askBirthDate(ev) {
  const dlg = $('#birth-dialog');
  const form = $('#birth-form');
  const input = form.elements.birth;
  input.max = new Date().toISOString().slice(0, 10);
  $('#birth-error').hidden = true;
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await account.profiles.updatePrivate({ birthDate: input.value });
      dlg.close();
      join(ev);
    } catch (err) {
      $('#birth-error').textContent = err?.message ?? 'Could not save that. Try again.';
      $('#birth-error').hidden = false;
    }
  };
  dlg.showModal();
}
$('#birth-dialog [data-close]').addEventListener('click', () => $('#birth-dialog').close());

// ---- Rules sheet: shown before a join (until a player has joined a few events), and from "How it works" ----

const SEEN_KEY = 'cm:tour-joins';
const joinsSeen = () => { try { return Number(localStorage.getItem(SEEN_KEY)) || 0; } catch { return 0; } };
const markJoin = () => { try { localStorage.setItem(SEEN_KEY, String(joinsSeen() + 1)); } catch { /* private mode */ } };

function rulesHtml(ev) {
  const li = (items) => `<ul>${items.map((t) => `<li>${t}</li>`).join('')}</ul>`;
  const joinFor = Math.round((ev.joinUntil - ev.startAt) / 60e3);
  const rulesLine = ev.american ? 'American Mahjong with the Charleston, played from the <a href="/american/card/">Cloud Mahjong Card</a> (our own card).' : `Hong Kong rules, ${ev.minFaan} faan to win.`;
  const how = ev.arena ? [
    `${ev.minutes} minutes. Join any time until ${esc(fmtTime.format(ev.joinUntil))} (${joinFor} minutes in).`,
    `Matches are ${ev.hands} hands. When yours ends, you're seated at a new table.`,
    rulesLine,
  ] : [`Rounds at fixed tables, then a final table.`, rulesLine];
  const points = [
    ...(ev.american ? ['Inside a match, a Mahjong scores the value printed on the card, plus 10 if self-picked and 20 with no jokers. Throwing the winning tile costs 10 to 25 points. A wall game gives everyone 10.'] : []),
    'Each match: 1st = 4 points, 2nd = 2, 3rd = 1, 4th = 0.',
    'Win two matches in a row and every further 1st is worth 8.',
    `Play at least ${ev.minMatches} matches to rank above players with fewer.`,
    'Ties: total score, then fewest points lost, then biggest hand.',
  ];
  const prizes = ev.entryCents
    ? [`Entry $${(ev.entryCents / 100).toFixed(0)}. Prizes by place are shown on the event before it starts.`]
    : ['Free to enter. Final places go on your profile and the leaderboard.'];
  const who = [
    'Other players. A table starts as soon as it\'s ready.',
  ];
  return `<h3>How it works</h3>${li(how)}<h3>How points work</h3>${li(points)}<h3>Prizes</h3>${li(prizes)}<h3>Who you'll play</h3>${li(who)}`;
}

let rulesFor = null;
function showRules(ev, joining) {
  rulesFor = joining ? ev : null;
  $('#rules-title').textContent = ev.name;
  $('#rules-when').textContent = `${dayLabel(ev.startAt).toUpperCase()} · ${fmtTime.format(ev.startAt)} YOUR TIME`;
  $('#rules-body').innerHTML = rulesHtml(ev);
  const btn = $('#rules-join');
  btn.hidden = !joining;
  btn.textContent = `Join the ${ev.name}`;
  globalThis.cmTrack?.('tournament_rules_viewed', { event_kind: ev.kind, from: joining ? 'join' : 'link' });
  $('#rules-dialog').showModal();
}
function confirmJoin(ev) {
  if (joinsSeen() >= 3) { join(ev); return; }
  showRules(ev, true);
}
$('#rules-join').addEventListener('click', () => {
  const ev = rulesFor;
  $('#rules-dialog').close();
  if (ev) { markJoin(); join(ev); }
});
$('#rules-dialog [data-close]').addEventListener('click', () => $('#rules-dialog').close());
$('#featured-how').addEventListener('click', () => { const ev = featured(); if (ev) showRules(ev, false); });

// What the button for an event says and does.
function action(ev, now = Date.now()) {
  const ph = phase(ev, now);
  const mine = ev.id && entries.get(ev.id);
  const joined = mine && ['registered', 'paid', 'checked_in'].includes(mine.status);
  const seat = ev.id ? `${ev.american ? GAMES.american.play : GAMES['hong-kong'].play}?room=${code(ev.id)}` : null;
  if (ph === 'finished') return ev.id && ev.status === 'completed' ? { label: openResults.has(ev.id) ? 'Hide results' : 'Results', kind: 'results' } : { label: ev.status === 'cancelled' ? 'Cancelled' : 'Finished', kind: 'none' };
  if (ph === 'live') {
    if (joined) return { label: 'Take your seat', kind: 'link', href: seat, primary: true };
    if (ev.arena && now < ev.joinUntil.getTime() && ev.id) return { label: 'Join now', kind: 'join', primary: true };
    return ev.id ? { label: 'Watch', kind: 'link', href: seat } : { label: 'Starting…', kind: 'none' };
  }
  if (!ev.id) return { label: 'Opens soon', kind: 'none', why: 'Joining opens a few days before.' };
  if (ev.regOpens && ev.regOpens.getTime() > now) return { label: `Opens ${dayLabel(ev.regOpens)}`, kind: 'none' };
  if (joined && ev.startAt.getTime() - now < 5 * 60e3) return { label: 'Take your seat', kind: 'link', href: seat, primary: true };
  if (joined) return { label: "You're in ✓", kind: 'leave', joined: true };
  return { label: 'Join', kind: 'join', primary: true };
}

// ---- Rendering ----

function featured(now = Date.now()) {
  return events.find((e) => game.nightly(e.name) && phase(e, now) === 'live') ?? events.find((e) => game.nightly(e.name) && phase(e, now) === 'upcoming');
}

const fmtMonthDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const fmtWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const SHOW_FIRST = 4;             // rows shown before "Show more"
let showAll = false;

function rowHtml(ev, now) {
  const ph = phase(ev, now);
  const a = action(ev, now);
  const players = ev.players === null ? '–' : `${ev.players} player${ev.players === 1 ? '' : 's'}`;
  const sub = `${ev.american ? 'American' : 'Hong Kong'} · ${ev.arena ? 'Arena · 1 hr' : 'Rounds'} · ${ev.american ? 'Our own card' : `${ev.minFaan} faan min`} · ${ev.entryCents ? `$${(ev.entryCents / 100).toFixed(0)}` : 'Free'}`;
  const day = dayLabel(ev.startAt, new Date(now));
  const date = ph === 'live'
    ? `<b><span class="tour-live-dot" aria-hidden="true"></span>Live</b><small>${Math.max(0, Math.ceil((ev.endAt - now) / 60e3))} min left</small>`
    : /^(Today|Tonight|Tomorrow)$/.test(day)
      ? `<b>${esc(day)}</b><small>${esc(`${fmtDay.format(ev.startAt)} · ${fmtTime.format(ev.startAt)}`)}</small>`
      : `<b>${esc(fmtWeekday.format(ev.startAt))}</b><small>${esc(`${fmtMonthDay.format(ev.startAt)} · ${fmtTime.format(ev.startAt)}`)}</small>`;
  const btn = a.kind === 'link' ? `<a class="tour-act is-primary" href="${esc(a.href)}">${esc(a.label)}</a>`
    : a.kind === 'none' ? `<span class="tour-act is-quiet"${a.why ? ` title="${esc(a.why)}"` : ''}>${esc(a.label)}</span>`
    : `<button type="button" class="tour-act${a.joined ? ' is-in' : a.primary ? ' is-primary' : ''}" data-id="${esc(ev.id ?? '')}" data-start="${ev.startAt.getTime()}" data-kind="${a.kind}"${a.joined ? ' aria-label="You are in. Leave this event"' : ''}>${esc(a.label)}</button>`;
  let html = `<li class="tour-row${ph === 'live' ? ' is-live' : ''}"><div class="tour-d">${date}</div><div class="tour-n"><b class="tour-name">${esc(ev.name)}</b><small>${esc(sub)}</small></div><div class="tour-p">${players}</div><div class="tour-a">${btn}</div></li>`;
  if (ev.id && openResults.has(ev.id)) {
    const rows = results.get(ev.id);
    html += `<li class="tour-results"><ol class="tour-list">${rows ? rows.slice(0, 10).map((r) => `<li><span>${r.place}. <span data-member-name="${esc(r.display_name)}">${esc(r.display_name)}</span></span><span>${r.points ?? 0} pts${r.prize_cents ? ` · $${(r.prize_cents / 100).toFixed(2)}` : ''}</span></li>`).join('') || '<li class="tour-empty-line">No results recorded.</li>' : '<li class="tour-empty-line">Loading…</li>'}</ol></li>`;
  }
  return html;
}

function render() {
  const now = Date.now();
  const q = search.trim().toLowerCase();
  let shown = events.filter((e) => phase(e, now) === tab && (!q || e.name.toLowerCase().includes(q)));
  if (tab === 'finished') shown = shown.reverse();
  const empty = { upcoming: 'Nothing coming up. Check back soon.', live: `Nothing is on right now. The next ${game.event} starts at ${game.clock} Pacific.`, finished: 'No finished tournaments yet.' }[tab];
  const cut = showAll || q ? shown : shown.slice(0, SHOW_FIRST);
  if (events.length) $('#rows').innerHTML = cut.map((e) => rowHtml(e, now)).join('') || `<li class="tour-empty">${q ? 'No tournaments match that search.' : empty}</li>`;
  markMembers($('#rows'));
  const hidden = shown.length - cut.length;
  const more = $('#more');
  more.hidden = !hidden && !(showAll && shown.length > SHOW_FIRST);
  more.textContent = hidden ? `Show ${hidden} more ⌄` : 'Show fewer ⌃';
  renderFeatured(now);
}
$('#more').addEventListener('click', () => { showAll = !showAll; render(); });

function renderFeatured(now) {
  const ev = featured(now);
  if (!ev) return;
  const ph = phase(ev, now);
  const card = $('.tour-featured');
  card.dataset.state = ph;
  $('#featured-name').textContent = ev.name;
  $('#featured-label').textContent = ph === 'live' ? 'LIVE NOW' : `FEATURED · ${dayLabel(ev.startAt, new Date(now)).toUpperCase()}`;
  $('#featured-clock-label').textContent = ph === 'live' ? 'Live,' : 'Starts in';
  $('#featured-clock').textContent = ph === 'live' ? `${Math.max(0, Math.ceil((ev.endAt - now) / 60e3))} min left` : clock(ev.startAt - now);
  $('#featured-count').textContent = ev.players === null ? '–' : ev.players;
  $('#featured-count-label').textContent = ev.players === 1 ? 'player' : 'players';
  $('#featured-when').textContent = `${fmtDay.format(ev.startAt)} · ${fmtTime.format(ev.startAt)} your time (${fmtPacific.format(ev.startAt)} Pacific)` +
    (ev.arena && ph === 'live' ? ` · join until ${fmtTime.format(ev.joinUntil)}` : '');
  const a = action(ev, now);
  const btn = $('#featured-join');
  btn.textContent = a.kind === 'join' && ph === 'upcoming' ? `Join ${/^To(night|day)$/.test(dayLabel(ev.startAt, new Date(now))) ? 'tonight' : dayLabel(ev.startAt, new Date(now)).toLowerCase()}` : a.label;
  btn.disabled = a.kind === 'none' || busy;
  btn.classList.toggle('is-in', !!a.joined);
  btn.dataset.kind = a.kind;
  btn.dataset.href = a.href ?? '';
  btn.dataset.id = ev.id ?? '';
  btn.title = a.why ?? '';
  $('#you-in').hidden = !a.joined;
  if (a.joined) $('#you-in-what').textContent = `${ev.name} · ${fmtDay.format(ev.startAt)}`;
  $('#featured-invite').hidden = !(a.joined || (a.kind === 'link' && entries.get(ev.id)));
}

// ---- Events ----

function findEvent(btn) {
  const id = btn.dataset.id;
  return id ? events.find((e) => e.id === id) : events.find((e) => e.startAt.getTime() === Number(btn.dataset.start));
}
async function onAction(btn) {
  const ev = findEvent(btn);
  if (!ev) return;
  const kind = btn.dataset.kind;
  if (kind === 'join') confirmJoin(ev);
  else if (kind === 'leave') leave(ev);
  else if (kind === 'link') location.href = btn.dataset.href;
  else if (kind === 'results') {
    if (openResults.has(ev.id)) openResults.delete(ev.id);
    else { openResults.add(ev.id); render(); await getResults(ev.id); }
    render();
  }
}
$('#rows').addEventListener('click', (e) => { const b = e.target.closest('button.tour-act'); if (b) onAction(b); });
$('#search').addEventListener('input', () => { showAll = false; });
$('#featured-join').addEventListener('click', (e) => onAction(e.currentTarget));
$('#featured-leave').addEventListener('click', () => { const ev = featured(); if (ev) leave(ev); });
$('#search').addEventListener('input', (e) => { search = e.target.value; render(); });

function setTab(next, push = true) {
  tab = ['upcoming', 'live', 'finished'].includes(next) ? next : 'upcoming';
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  $('#filter-label').textContent = { upcoming: 'Upcoming', live: 'Live', finished: 'Finished' }[tab];
  $('#filter-btn').classList.toggle('is-filtered', tab !== 'upcoming');
  showAll = false;
  showFilter(false);
  if (push) history.replaceState(null, '', tab === 'upcoming' ? location.pathname : `#${tab}`);
  render();
}
for (const b of document.querySelectorAll('[data-tab]')) b.addEventListener('click', () => { setTab(b.dataset.tab); $('#filter-btn').focus(); });
// The filter: a funnel button that opens Upcoming / Live / Finished.
function showFilter(open) {
  $('#filter-menu').hidden = !open;
  $('#filter-btn').setAttribute('aria-expanded', String(open));
  if (open) $('#filter-menu [aria-selected=true]')?.focus();
}
$('#filter-btn').addEventListener('click', () => showFilter($('#filter-menu').hidden));
document.addEventListener('click', (e) => { if (!e.target.closest('.tour-filter')) showFilter(false); });
$('#filter-menu').addEventListener('keydown', (e) => {
  const items = [...$('#filter-menu').querySelectorAll('[data-tab]')];
  const at = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { showFilter(false); $('#filter-btn').focus(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
});
for (const b of document.querySelectorAll('[data-tab-link]')) b.addEventListener('click', () => { setTab(b.dataset.tabLink); $('.tour-rows').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
addEventListener('hashchange', () => setTab(location.hash.slice(1), false));

paintGame();
setTab(location.hash.slice(1), false);
globalThis.cmTrack?.('tournaments_viewed', { tab, game: game.id, signed_in: !!globalThis.dailyMahjongAccount?.last?.() });
renderBoard();
load();
// The clock ticks every second; the schedule refreshes every minute so counts and states stay current.
setInterval(() => renderFeatured(Date.now()), 1000);
setInterval(render, 30e3);
// A tab nobody is looking at asks for nothing; it catches up the moment it is looked at again.
let loadedAt = Date.now();
const refresh = () => { loadedAt = Date.now(); load(); if (account) loadMine(); };
setInterval(() => { if (!document.hidden) refresh(); }, 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - loadedAt >= 60e3) refresh(); });
