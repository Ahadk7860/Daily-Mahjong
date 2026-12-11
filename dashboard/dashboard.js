// Team dashboard (dashboard.cloudmahjong.com, also /dashboard/). One page: sign in with the
// shared password, then the funnel, play time, Meta ads and landing page numbers for a date range.
// Every number comes from Supabase functions in supabase/migrations/*_analytics_dashboard.sql;
// the password is checked there and never stored here. The session token lives in this tab only.
const cfg = globalThis.MAHJONG8_CONFIG || {};
const URL_ = cfg.supabaseUrl || 'https://jmrtabokpufywnqryojw.supabase.co';
const KEY = cfg.supabaseAnonKey || 'sb_publishable_lYGCnU7awNXT1zk8YaFncA_H5m2YBaj';
const TZ = 'Asia/Hong_Kong';

const STAGES = [
  'Landing page visit', 'Clicks Play or Sign up', 'Starts sign-up', 'Account created',
  'Username made', 'Reminders set', 'Joins a room or tournament', 'First game started',
  'First game or tournament played',
];
// Channels, as the database names them (app.channel_keys in the analytics migrations).
const SOURCES = [['all', 'All sources'], ['meta_ads', 'Meta ads'], ['google_ads', 'Google ads'], ['instagram', 'Instagram'],
  ['facebook', 'Facebook'], ['tiktok', 'TikTok'], ['youtube', 'YouTube'], ['x', 'X'], ['reddit', 'Reddit'],
  ['linkedin', 'LinkedIn'], ['whatsapp', 'WhatsApp'], ['discord', 'Discord'], ['email', 'Email'], ['qr', 'QR / print'],
  ['google_search', 'Google search'], ['other_search', 'Other search engines'], ['direct', 'Direct'],
  ['referral', 'Other websites'], ['other', 'Other tagged links']];
const RANGES = [['today', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['custom', 'Custom']];
const KIND = { solo: 'Solo vs bots (per sitting)', room: 'Rooms with friends', tournament: 'Tournament tables' };

const app = document.getElementById('app');
const dialog = document.getElementById('players');
const state = { range: '7d', source: 'all', from: '', to: '', data: null, users: null, userSearch: '', userChannel: 'all' };

// ---------- helpers ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k instanceof Node ? k : String(k));
  return n;
}
const fmt = (n) => (n == null ? '–' : Number(n).toLocaleString('en-US'));
const money = (cents) => (cents == null ? '–' : '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const per = (cents, n) => (n ? money(Math.round(cents / n)) : '–');
const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '–');
const when = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function rpc(fn, args) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: KEY, Authorization: `Bearer ${KEY}` },
    body: JSON.stringify(args),
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) {
    const err = new Error(body?.message || `Request failed (${r.status})`);
    err.expired = body?.code === '28000';
    throw err;
  }
  return body;
}

// Midnight in Hong Kong for a YYYY-MM-DD day, as an ISO instant.
const hkMidnight = (day) => new Date(`${day}T00:00:00+08:00`).toISOString();
const hkToday = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

function rangeBounds() {
  const today = hkToday();
  if (state.range === 'custom' && state.from && state.to) return [hkMidnight(state.from), hkMidnight(addDays(state.to, 1))];
  const days = state.range === 'today' ? 1 : state.range === '30d' ? 30 : 7;
  return [hkMidnight(addDays(today, 1 - days)), hkMidnight(addDays(today, 1))];
}

// ---------- sign-in ----------
const token = () => sessionStorage.getItem('cm:dash-token');

function showLogin(message = '') {
  const pass = el('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Password', 'aria-label': 'Password', required: true });
  const error = el('p', { class: 'error', role: 'alert' }, message);
  const go = el('button', { class: 'button', type: 'submit' }, 'Log in');
  const form = el('form', { class: 'login' },
    el('h1', {}, 'Cloud Mahjong Dashboard'),
    el('p', { class: 'quiet small' }, 'Team only. Enter the dashboard password.'),
    pass, go, error);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    go.disabled = true; error.textContent = '';
    try {
      const res = await rpc('dashboard_login', { p_password: pass.value });
      if (res?.token) { sessionStorage.setItem('cm:dash-token', res.token); load(); return; }
      error.textContent = res?.error === 'locked'
        ? 'Too many wrong tries. Wait 15 minutes and try again.'
        : 'That password is not right.';
    } catch (err) { error.textContent = err.message; }
    go.disabled = false; pass.select();
  });
  app.replaceChildren(form);
  pass.focus();
}

async function logout() {
  const t = token();
  sessionStorage.removeItem('cm:dash-token');
  if (t) rpc('dashboard_logout', { p_token: t }).catch(() => {});
  showLogin();
}

// ---------- data ----------
async function load() {
  if (!token()) return showLogin();
  if (!state.data) app.replaceChildren(el('p', { class: 'quiet' }, 'Loading…'));
  const [from, to] = rangeBounds();
  try {
    const args = { p_token: token(), p_from: from, p_to: to, p_source: state.source };
    const [data, tabs] = await Promise.all([rpc('dashboard_data', args), rpc('dashboard_tabs', args).catch((e) => {
      if (e.expired) throw e;
      return null;               // an older database without dashboard_tabs: the rest still shows
    })]);
    state.data = data; state.tabs = tabs;
    render();
  } catch (err) {
    if (err.expired) { sessionStorage.removeItem('cm:dash-token'); return showLogin('Your session ended. Log in again.'); }
    app.replaceChildren(el('p', { class: 'error' }, `Could not load the numbers: ${err.message}`));
  }
}

// ---------- page ----------
function seg(options, current, onPick) {
  return el('div', { class: 'seg', role: 'group' }, options.map(([v, label]) =>
    el('button', { type: 'button', 'aria-pressed': String(v === current), onclick: () => onPick(v) }, label)));
}

function sourcePicker(current, onPick, label = 'Source') {
  const sel = el('select', { 'aria-label': label, onchange: () => onPick(sel.value) },
    SOURCES.map(([v, name]) => el('option', { value: v, selected: v === current }, name)));
  return sel;
}

function header() {
  const filters = el('div', { class: 'filters' },
    seg(RANGES, state.range, (v) => { state.range = v; if (v !== 'custom') load(); else render(); }),
    sourcePicker(state.source, (v) => { state.source = v; load(); }));
  if (state.range === 'custom') {
    const today = hkToday();
    const from = el('input', { type: 'date', value: state.from || addDays(today, -13), max: today, 'aria-label': 'From' });
    const to = el('input', { type: 'date', value: state.to || today, max: today, 'aria-label': 'To' });
    const apply = el('button', { class: 'button', type: 'button', onclick: () => { state.from = from.value; state.to = to.value; load(); } }, 'Apply');
    filters.append(from, to, apply);
  }
  return el('header', { class: 'top' },
    el('h1', {}, 'Cloud Mahjong Dashboard'),
    filters,
    el('button', { class: 'button button-quiet', type: 'button', onclick: logout }, 'Log out'));
}

function cards(d) {
  const items = [['visitors', 'Visitors'], ['new_players', 'New players'], ['usernames', 'Usernames made'], ['first_games', 'First games played']];
  return el('div', { class: 'grid cards' }, items.map(([k, label]) => {
    const now = d.cards[k] ?? 0, before = d.previous[k] ?? 0;
    const change = before ? Math.round(((now - before) / before) * 100) : null;
    return el('div', { class: 'panel card' },
      el('div', { class: 'quiet small' }, label),
      el('div', { class: 'num' }, fmt(now)),
      el('div', { class: `delta ${change > 0 ? 'up' : change < 0 ? 'down' : 'quiet'}` },
        change == null ? `${fmt(before)} the period before` : `${change > 0 ? '+' : ''}${change}% vs the period before`));
  }));
}

function funnel(d) {
  const rows = d.funnel || [];
  const top = rows[0]?.count || 0;
  return el('section', { class: 'panel' },
    el('h2', {}, 'Funnel: landing page to first game'),
    el('p', { class: 'quiet small' }, 'Visitors first seen in this period and how far they got. Click a step to see who is in it.'),
    el('div', { class: 'funnel' }, rows.map((r, i) => {
      const prev = i ? rows[i - 1].count : null;
      const width = top ? Math.max((r.count / top) * 100, 0.5) : 0.5;
      return el('button', { class: 'stage', type: 'button', onclick: () => players(r.stage),
        title: `${STAGES[i]}: ${fmt(r.count)} (${pct(r.count, top)} of visitors)` },
        el('span', { class: 'name' }, `${i + 1}. ${STAGES[i]}`),
        el('span', { class: 'track' }, el('span', { class: 'bar', style: `display:block;width:${width}%` })),
        el('span', { class: 'num' }, `${fmt(r.count)} · ${pct(r.count, top)}`,
          prev != null && prev > r.count ? el('div', { class: 'drop' }, `−${pct(prev - r.count, prev)} from step ${i}`) : null));
    })));
}

function playtime(d) {
  const p = d.playtime;
  return el('section', { class: 'panel' },
    el('h2', {}, 'Playing time'),
    el('div', { class: 'stat-row' },
      el('div', {}, el('div', { class: 'quiet small' }, 'Average per game'), el('div', { class: 'num' }, p.all?.avg != null ? `${p.all.avg} min` : '–')),
      el('div', {}, el('div', { class: 'quiet small' }, 'Median per game'), el('div', { class: 'num' }, p.all?.median != null ? `${p.all.median} min` : '–')),
      el('div', {}, el('div', { class: 'quiet small' }, 'Games finished'), el('div', { class: 'num' }, fmt(p.all?.games))),
      el('div', {}, el('div', { class: 'quiet small' }, 'Average per tournament'), el('div', { class: 'num' }, p.tournament?.avg != null ? `${p.tournament.avg} min` : '–'))),
    (p.by_kind || []).length ? el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, 'Kind'), el('th', { class: 'n' }, 'Games'), el('th', { class: 'n' }, 'Average'), el('th', { class: 'n' }, 'Median'))),
      el('tbody', {}, p.by_kind.map((k) => el('tr', {},
        el('td', {}, KIND[k.kind] || k.kind), el('td', { class: 'n' }, fmt(k.games)),
        el('td', { class: 'n' }, `${k.avg} min`), el('td', { class: 'n' }, `${k.median} min`))))) : null);
}

function ads(d) {
  const a = d.ads;
  const body = !a.connected
    ? el('p', { class: 'notice' }, 'Meta ads are not connected yet. Once the Meta sync runs, spend and cost per player show here.')
    : el('table', { class: 'ads' },
      el('thead', {}, el('tr', {},
        el('th', {}, 'Campaign'), el('th', { class: 'n' }, 'Spend'),
        el('th', { class: 'n wide' }, 'Impressions'), el('th', { class: 'n wide' }, 'Clicks'), el('th', { class: 'n wide' }, 'CTR'), el('th', { class: 'n wide' }, 'CPC'),
        el('th', { class: 'n wide' }, 'Sign-ups'), el('th', { class: 'n wide' }, 'Usernames'), el('th', { class: 'n' }, 'First games'),
        el('th', { class: 'n wide' }, 'Per sign-up'), el('th', { class: 'n' }, 'Per first game'))),
      el('tbody', {}, a.campaigns.length ? a.campaigns.map((c) => el('tr', {},
        el('td', {}, c.campaign || c.campaign_id), el('td', { class: 'n' }, money(c.spend_cents)),
        el('td', { class: 'n wide' }, fmt(c.impressions)), el('td', { class: 'n wide' }, fmt(c.clicks)),
        el('td', { class: 'n wide' }, pct(c.clicks, c.impressions)), el('td', { class: 'n wide' }, per(c.spend_cents, c.clicks)),
        el('td', { class: 'n wide' }, fmt(c.signups)), el('td', { class: 'n wide' }, fmt(c.usernames)), el('td', { class: 'n' }, fmt(c.first_games)),
        el('td', { class: 'n wide' }, per(c.spend_cents, c.signups)), el('td', { class: 'n' }, per(c.spend_cents, c.first_games))))
        : el('tr', {}, el('td', { colspan: 11, class: 'quiet' }, 'No ad spend in this period.'))));
  return el('section', { class: 'panel' },
    el('h2', {}, 'Meta ads'),
    a.last_sync ? el('p', { class: 'quiet small' }, `Last synced ${when(a.last_sync)} HKT. Players count toward the ad they first arrived from.`) : null,
    body);
}

// Visitors per day: one jade line, hover for the day's number.
function lineChart(points) {
  const W = 700, H = 180, pad = 28;
  const wrap = el('div', { class: 'chart' });
  if (!points.length) { wrap.append(el('p', { class: 'quiet' }, 'No visits yet in this period.')); return wrap; }
  const max = Math.max(...points.map((p) => p.visitors), 1);
  const x = (i) => pad + (points.length === 1 ? (W - 2 * pad) / 2 : (i / (points.length - 1)) * (W - 2 * pad));
  const y = (v) => H - pad - (v / max) * (H - 2 * pad);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Visitors per day');
  const add = (tag, attrs) => { const n = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); svg.append(n); return n; };
  add('line', { x1: pad, x2: W - pad, y1: H - pad, y2: H - pad, stroke: '#263532' });
  add('text', { x: pad, y: 14, fill: '#9fb3ad', 'font-size': 12 }).textContent = `${fmt(max)} max`;
  add('path', { d: points.map((p, i) => `${i ? 'L' : 'M'}${x(i)} ${y(p.visitors)}`).join(''), fill: 'none', stroke: '#3fae86', 'stroke-width': 2 });
  const label = (i) => new Date(`${points[i].day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  add('text', { x: x(0), y: H - 8, fill: '#9fb3ad', 'font-size': 12 }).textContent = label(0);
  if (points.length > 1) add('text', { x: x(points.length - 1), y: H - 8, fill: '#9fb3ad', 'font-size': 12, 'text-anchor': 'end' }).textContent = label(points.length - 1);
  const dot = add('circle', { r: 4, fill: '#3fae86', stroke: '#16211f', 'stroke-width': 2, visibility: 'hidden' });
  const tip = el('div', { class: 'tip', hidden: true });
  svg.addEventListener('pointermove', (e) => {
    const box = svg.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    let i = Math.round(((px - pad) / (W - 2 * pad)) * (points.length - 1));
    i = Math.max(0, Math.min(points.length - 1, i));
    dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(points[i].visitors)); dot.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.textContent = `${label(i)}: ${fmt(points[i].visitors)} visitors`;
    tip.style.left = `${(x(i) / W) * box.width + 8}px`; tip.style.top = `${(y(points[i].visitors) / H) * box.height - 36}px`;
  });
  svg.addEventListener('pointerleave', () => { tip.hidden = true; dot.setAttribute('visibility', 'hidden'); });
  wrap.append(svg, tip);
  return wrap;
}

function list(rows, key, value) {
  if (!rows.length) return el('p', { class: 'quiet small' }, 'Nothing yet.');
  return el('ul', { class: 'list' }, rows.map((r) => el('li', {}, el('span', {}, r[key] ?? '–'), el('span', { class: 'quiet' }, fmt(r[value])))));
}

const TAB_NAMES = {
  landing: 'Front page', home: 'Home', play_menu: 'Play (menu)', table: 'Game table', tournaments: 'Tournaments',
  learn: 'Learn', friends: 'Friends', mailbox: 'Mailbox', profile: 'Profile', settings: 'Settings', account: 'Account',
  other: 'Other pages', play_bots: 'Play bots', play_online: 'Play online', play_room: 'A room link',
};
const PLACE_NAMES = {
  side_rail: 'side bar', menu: 'phone menu', play_popup: 'Play pop-up', header: 'top bar', status_bar: 'tonight bar',
  footer: 'footer', play_page: 'Play page', home: 'Home page', page: 'page body',
};
const MODE_NAMES = {
  bots: 'Bots (practice)', online: 'Online table', friends: 'Table for friends', join: "Joined a friend's room",
  tournament: 'Tournament table', unknown: 'Unknown',
};
const LEVEL_NAMES = { 0: 'Beginner', 1: 'Medium', 2: 'Master' };
const secs = (n) => (n == null ? '–' : n >= 90 ? `${Math.round(n / 60)} min` : `${n} s`);

// One row of a ranked table: name, a bar as long as its share of the largest, then the numbers.
function barRow(name, value, max, cells) {
  const w = max ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return el('tr', {},
    el('td', {}, name),
    el('td', { class: 'barcell' }, el('div', { class: 'hbar', style: `width:${w}%` })),
    ...cells.map((c) => el('td', { class: 'n' }, c)));
}

function tabsSection(t) {
  if (!t) return el('section', { class: 'panel' }, el('h2', {}, 'Tabs and play choices'),
    el('p', { class: 'quiet small' }, 'Not available yet: the database update for this section has not been applied.'));
  const tabs = t.tabs || [], choices = t.choices || [], entries = t.entries || [];
  const maxTab = Math.max(0, ...tabs.map((r) => r.visitors));
  const picks = choices.reduce((a, r) => a + r.picks, 0);
  const maxPick = Math.max(0, ...choices.map((r) => r.picks));
  const g = t.games || {};
  return el('section', { class: 'grid two' },
    el('div', { class: 'panel' },
      el('h2', {}, 'Which tabs people use'),
      el('p', { class: 'quiet small' }, `Out of ${fmt(t.active)} visitors in this period. Time is how long the page stayed on screen.`),
      tabs.length ? el('table', {},
        el('thead', {}, el('tr', {}, el('th', {}, 'Tab'), el('th', {}, ''), el('th', { class: 'n' }, 'Visitors'),
          el('th', { class: 'n' }, 'Share'), el('th', { class: 'n wide' }, 'Views'), el('th', { class: 'n' }, 'Avg time'))),
        el('tbody', {}, tabs.map((r) => barRow(TAB_NAMES[r.tab] || r.tab, r.visitors, maxTab,
          [fmt(r.visitors), rate(r.visitors, t.active), el('span', { class: 'wide' }, fmt(r.views)), secs(r.avg_seconds)]))))
        : el('p', { class: 'quiet small' }, 'No page views yet in this period.')),
    el('div', { class: 'panel' },
      el('h2', {}, 'When they sit down to play'),
      el('p', { class: 'quiet small' }, 'Each time someone starts a table, what kind it was.'),
      choices.length ? el('table', {},
        el('thead', {}, el('tr', {}, el('th', {}, 'Picked'), el('th', {}, ''), el('th', { class: 'n' }, 'Times'),
          el('th', { class: 'n' }, 'Share'), el('th', { class: 'n' }, 'People'))),
        el('tbody', {}, choices.map((r) => barRow(MODE_NAMES[r.mode] || r.mode, r.picks, maxPick,
          [fmt(r.picks), rate(r.picks, picks), fmt(r.people)]))))
        : el('p', { class: 'quiet small' }, 'No tables started yet in this period.'),
      el('div', { class: 'grid three', style: 'margin-top:16px' },
        el('div', {}, el('h3', {}, 'Bot level picked'),
          list((t.bot_levels || []).map((r) => ({ name: LEVEL_NAMES[r.level] || r.level, n: r.picks })), 'name', 'n')),
        el('div', {}, el('h3', {}, '2D or 3D'),
          list((t.views || []).map((r) => ({ name: r.view.toUpperCase(), n: r.picks })), 'name', 'n')),
        el('div', {}, el('h3', {}, 'Games finished'),
          list([{ name: 'With bots', n: g.bots }, { name: 'Rooms', n: g.rooms }, { name: 'Tournament', n: g.tournament }], 'name', 'n')))),
    el('div', { class: 'panel span2' },
      el('h2', {}, 'How people get to each tab'),
      el('p', { class: 'quiet small' }, 'Clicks on site links, by where the link was. Play bots, Play online and room links are counted apart.'),
      entries.length ? el('table', {},
        el('thead', {}, el('tr', {}, el('th', {}, 'Went to'), el('th', {}, 'From'), el('th', { class: 'n' }, 'Clicks'), el('th', { class: 'n' }, 'People'))),
        el('tbody', {}, entries.map((r) => el('tr', {},
          el('td', {}, TAB_NAMES[r.tab] || r.tab), el('td', {}, PLACE_NAMES[r.place] || r.place),
          el('td', { class: 'n' }, fmt(r.clicks)), el('td', { class: 'n' }, fmt(r.people))))))
        : el('p', { class: 'quiet small' }, 'No link clicks yet in this period.')));
}

function landing(d) {
  const l = d.landing;
  return el('section', { class: 'grid two' },
    el('div', { class: 'panel' },
      el('h2', {}, 'Visitors per day'),
      lineChart(l.daily || []),
      el('p', { class: 'quiet small' }, `Average time on the landing page: ${l.landing_seconds != null ? `${l.landing_seconds} s` : '–'}`)),
    el('div', { class: 'panel' }, el('h2', {}, 'Where visitors came from'), list(l.sources || [], 'source', 'visitors')),
    el('div', { class: 'panel' }, el('h2', {}, 'Top pages'), list(l.pages || [], 'path', 'views')),
    el('div', { class: 'panel' },
      el('h2', {}, 'Button clicks'), list(l.clicks || [], 'label', 'clicks'),
      el('h2', { style: 'margin-top:16px' }, 'Devices'), list(l.devices || [], 'device', 'visitors')));
}

const rate = (a, b) => (b ? pct(a, b) : '–');

function channels(d) {
  const rows = d.channels || [];
  return el('section', { class: 'panel' },
    el('h2', {}, 'Where players come from'),
    el('p', { class: 'quiet small' }, 'Visitors first seen in this period, by channel, and how many went on to sign up and play. Tagged links (cloudmahjong.com/ig, /fb, /tt ...) and ads count first; untagged visits are sorted by the site they came from.'),
    rows.length ? el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, 'Channel'), el('th', { class: 'n' }, 'Visitors'), el('th', { class: 'n' }, 'Sign-ups'),
        el('th', { class: 'n wide' }, 'Usernames'), el('th', { class: 'n' }, 'First games'), el('th', { class: 'n' }, 'Visit to sign-up'))),
      el('tbody', {}, rows.map((r) => el('tr', {},
        el('td', {}, sourceName(r.channel)), el('td', { class: 'n' }, fmt(r.visitors)), el('td', { class: 'n' }, fmt(r.signups)),
        el('td', { class: 'n wide' }, fmt(r.usernames)), el('td', { class: 'n' }, fmt(r.first_games)), el('td', { class: 'n' }, rate(r.signups, r.visitors))))))
      : el('p', { class: 'quiet small' }, 'No visitors yet in this period.'),
    (d.links || []).length ? el('div', {},
      el('h2', { style: 'margin-top:20px' }, 'Tracked links'),
      el('table', {},
        el('thead', {}, el('tr', {}, el('th', {}, 'Link (source / campaign)'), el('th', { class: 'n' }, 'Visitors'), el('th', { class: 'n' }, 'Sign-ups'), el('th', { class: 'n' }, 'First games'))),
        el('tbody', {}, d.links.map((r) => el('tr', {},
          el('td', {}, `${r.source}${r.campaign ? ` / ${r.campaign}` : ''}`), el('td', { class: 'n' }, fmt(r.visitors)),
          el('td', { class: 'n' }, fmt(r.signups)), el('td', { class: 'n' }, fmt(r.first_games)))))))
      : null);
}

// Device time zone ("Asia/Hong_Kong") read as a place ("Hong Kong · Asia"); a country the player set wins.
function place(u) {
  if (u.country) return u.country;
  if (!u.region) return '–';
  const parts = u.region.split('/');
  return parts.length > 1 ? `${parts.at(-1).replace(/_/g, ' ')} · ${parts[0]}` : u.region;
}

function csv(rows) {
  const cols = ['username', 'email', 'signed_up', 'region', 'country', 'device', 'channel', 'link', 'stage', 'games', 'first_visit', 'last_seen', 'staff'];
  const q = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [cols.join(','), ...rows.map((r) => cols.map((c) => q(r[c])).join(','))].join('\n');
}

async function loadUsers() {
  try {
    state.users = await rpc('dashboard_users', { p_token: token(), p_search: state.userSearch || null, p_channel: state.userChannel });
  } catch (err) {
    if (err.expired) { sessionStorage.removeItem('cm:dash-token'); return showLogin('Your session ended. Log in again.'); }
    state.users = { error: err.message };
  }
  const old = document.getElementById('users');
  if (old) old.replaceWith(users());
}

function users() {
  const u = state.users;
  const box = el('section', { class: 'panel', id: 'users' }, el('h2', {}, 'All players'));
  if (!u) { box.append(el('p', { class: 'quiet' }, 'Loading…')); return box; }
  if (u.error) { box.append(el('p', { class: 'error' }, u.error)); return box; }
  const search = el('input', { type: 'search', placeholder: 'Search username or email', value: state.userSearch, 'aria-label': 'Search players' });
  let timer = 0;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { state.userSearch = search.value; loadUsers(); }, 300); });
  const download = el('button', { class: 'button button-quiet', type: 'button', onclick: () => {
    const a = el('a', { href: URL.createObjectURL(new Blob([csv(u.users)], { type: 'text/csv' })), download: `cloud-mahjong-players-${hkToday()}.csv` });
    a.click(); URL.revokeObjectURL(a.href);
  } }, 'Download CSV');
  box.append(
    el('div', { class: 'stat-row' },
      el('div', {}, el('div', { class: 'quiet small' }, 'Accounts'), el('div', { class: 'num' }, fmt(u.total))),
      el('div', {}, el('div', { class: 'quiet small' }, 'Guests (no account yet)'), el('div', { class: 'num' }, fmt(u.guests)))),
    el('div', { class: 'grid two', style: 'margin:16px 0' },
      el('div', {}, el('h2', {}, 'Players by region'), list(u.regions.map((r) => ({ name: place({ region: r.region }), n: r.players })), 'name', 'n')),
      el('div', {}, el('h2', {}, 'Players by channel'), list(u.channels.map((r) => ({ name: sourceName(r.channel), n: r.players })), 'name', 'n'))),
    el('div', { class: 'filters', style: 'margin-bottom:12px' }, search,
      sourcePicker(state.userChannel, (v) => { state.userChannel = v; loadUsers(); }, 'Channel'), download),
    u.users.length ? el('div', { class: 'scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, 'Username'), el('th', {}, 'Email'), el('th', {}, 'Signed up (HKT)'), el('th', {}, 'Region'),
        el('th', {}, 'Channel'), el('th', { class: 'wide' }, 'Link'), el('th', {}, 'Furthest step'), el('th', { class: 'n' }, 'Games'), el('th', { class: 'wide' }, 'Last seen'))),
      el('tbody', {}, u.users.map((r) => el('tr', {},
        el('td', {}, r.username || 'No username yet', r.staff ? el('span', { class: 'quiet small' }, ' (staff)') : null),
        el('td', {}, r.email || '–'), el('td', {}, when(r.signed_up)), el('td', {}, place(r)),
        el('td', {}, sourceName(r.channel)), el('td', { class: 'wide' }, r.link || '–'),
        el('td', {}, `${r.stage}. ${STAGES[r.stage - 1]}`), el('td', { class: 'n' }, fmt(r.games)),
        el('td', { class: 'wide' }, r.last_seen ? when(r.last_seen) : '–'))))))
      : el('p', { class: 'quiet small' }, 'No players match.'),
    u.users.length === 1000 ? el('p', { class: 'quiet small' }, 'Showing the newest 1,000. Search to find others.') : '');
  return box;
}

const sourceName = (s) => (SOURCES.find(([v]) => v === s)?.[1] ?? (s === 'unknown' ? 'Unknown' : s));

async function players(stage) {
  const [from, to] = rangeBounds();
  dialog.replaceChildren(el('p', { class: 'quiet' }, 'Loading…'));
  if (!dialog.open) dialog.showModal();
  try {
    const rows = await rpc('dashboard_stage_players', { p_token: token(), p_from: from, p_to: to, p_source: state.source, p_stage: stage });
    dialog.replaceChildren(
      el('header', { class: 'top' }, el('h2', {}, `Reached step ${stage}: ${STAGES[stage - 1]}`),
        el('button', { class: 'button button-quiet', type: 'button', onclick: () => dialog.close() }, 'Close')),
      rows.length ? el('table', {},
        el('thead', {}, el('tr', {}, el('th', {}, 'Player'), el('th', {}, 'First visit (HKT)'), el('th', {}, 'Source'), el('th', {}, 'Furthest step'))),
        el('tbody', {}, rows.map((r) => el('tr', {},
          el('td', {}, r.username || (r.account ? 'No username yet' : 'Visitor without an account')),
          el('td', {}, when(r.first_seen)), el('td', {}, sourceName(r.source) + (r.campaign ? ` · ${r.campaign}` : '')),
          el('td', {}, `${r.stage}. ${STAGES[r.stage - 1]}`)))))
        : el('p', { class: 'quiet' }, 'Nobody yet.'),
      rows.length === 200 ? el('p', { class: 'quiet small' }, 'Showing the first 200.') : null);
  } catch (err) {
    dialog.replaceChildren(el('p', { class: 'error' }, err.message), el('button', { class: 'button button-quiet', onclick: () => dialog.close() }, 'Close'));
  }
}
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

function render() {
  const d = state.data;
  if (!d) return;
  app.replaceChildren(header(), cards(d), funnel(d), channels(d), tabsSection(state.tabs), playtime(d), ads(d), landing(d), users());
  if (!state.users) loadUsers();
}

load();
