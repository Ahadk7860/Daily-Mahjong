// Team dashboard (dashboard.cloudmahjong.com, also /dashboard/). Sign in with the shared password,
// then eight sections behind an icon side bar: Overview, Players (and a page per player),
// Sessions (and a step-by-step view of each visit), Clicks, Funnel and channels, Play, Ads and
// Ask (chat with the data). Every number comes from the dashboard_* Supabase functions in
// supabase/migrations/*analytics*.sql; the password is checked there and never stored here.
// The session token lives in this tab only.
const cfg = globalThis.MAHJONG8_CONFIG || {};
const URL_ = cfg.supabaseUrl || 'https://jmrtabokpufywnqryojw.supabase.co';
const KEY = cfg.supabaseAnonKey || 'sb_publishable_lYGCnU7awNXT1zk8YaFncA_H5m2YBaj';
const TZ = 'Asia/Hong_Kong';

const STAGES = [
  'Landing page visit', 'Clicks Play or Sign up', 'Starts sign-up', 'Account created',
  'Username made', 'Finished sign-up', 'Joins a room or tournament', 'First game started',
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
const state = {
  range: '7d', source: 'all', device: 'all', from: '', to: '', section: 'overview', arg: null,
  cache: new Map(), refreshed: 0,
  people: { search: '', channel: 'all', kind: 'all', device: 'all', active: '' },
  clicksPath: '', ask: [],
};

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
    el('img', { class: 'login-logo', src: LOGO, alt: '', width: '64', height: '64' }),
    el('h1', {}, 'Cloud Mahjong Dashboard'),
    el('p', { class: 'quiet small' }, 'Team only. Enter the dashboard password.'),
    pass, go, error);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    go.disabled = true; error.textContent = '';
    try {
      const res = await rpc('dashboard_login', { p_password: pass.value });
      if (res?.token) { sessionStorage.setItem('cm:dash-token', res.token); route(); return; }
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
function lineChart(points, key = 'visitors', noun = 'visitors') {
  const W = 700, H = 180, pad = 28;
  const wrap = el('div', { class: 'chart' });
  if (!points.length) { wrap.append(el('p', { class: 'quiet' }, 'Nothing yet in this period.')); return wrap; }
  const max = Math.max(...points.map((p) => p[key] || 0), 1);
  const x = (i) => pad + (points.length === 1 ? (W - 2 * pad) / 2 : (i / (points.length - 1)) * (W - 2 * pad));
  const y = (v) => H - pad - (v / max) * (H - 2 * pad);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${noun} per day`);
  const add = (tag, attrs) => { const n = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); svg.append(n); return n; };
  add('line', { x1: pad, x2: W - pad, y1: H - pad, y2: H - pad, stroke: '#263532' });
  add('text', { x: pad, y: 14, fill: '#9fb3ad', 'font-size': 12 }).textContent = `${fmt(max)} max`;
  add('path', { d: points.map((p, i) => `${i ? 'L' : 'M'}${x(i)} ${y(p[key] || 0)}`).join(''), fill: 'none', stroke: '#3fae86', 'stroke-width': 2 });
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
    dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(points[i][key] || 0)); dot.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.textContent = `${label(i)}: ${fmt(points[i][key])} ${noun}`;
    tip.style.left = `${(x(i) / W) * box.width + 8}px`; tip.style.top = `${(y(points[i][key] || 0) / H) * box.height - 36}px`;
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

// ---------- v2 shell: icon side bar, sections, shared filters ----------

// Line icons, one style (24 px grid, 1.5 px stroke), drawn here so no icon library loads.
const ICONS = {
  overview: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  players: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M15.5 4.8a3.5 3.5 0 0 1 0 6.4M18 14.8c2 .7 3.2 2.4 3.5 5.2"/>',
  sessions: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  clicks: '<path d="M5 3.5 18.5 10l-6 1.6-2.4 6z"/><path d="m12.6 11.6 5 5"/>',
  funnel: '<path d="M3.5 4.5h17l-6.5 8v6l-4 2v-8z"/>',
  play: '<rect x="4" y="3.5" width="9" height="13" rx="1.5"/><rect x="11" y="7.5" width="9" height="13" rx="1.5"/>',
  invites: '<path d="M4 6.5h16v11H4z"/><path d="m4 7 8 6 8-6"/><path d="M17 2.5v4M15 4.5h4"/>',
  ads: '<path d="M3.5 10v4h3l7 4.5v-13l-7 4.5z"/><path d="M17 9a4 4 0 0 1 0 6M19.5 6.5a7.5 7.5 0 0 1 0 11"/>',
  ask: '<path d="M4 5.5A2 2 0 0 1 6 3.5h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10l-4.5 4v-4H6a2 2 0 0 1-2-2z"/><path d="M8.5 9.5h7M8.5 12.5h4.5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
  logout: '<path d="M14 4.5h4a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-4"/><path d="M10 8l-4 4 4 4M6 12h10"/>',
  collapse: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M9 4v16M15.5 9.5 13 12l2.5 2.5"/>',
  expand: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M9 4v16M13 9.5l2.5 2.5-2.5 2.5"/>',
};
// The side bar shows labels unless the person collapsed it (remembered on this device).
// The site's own icon (same file the site header uses).
const LOGO = '/assets/branding/c2/logo-160.d35c7ce938.png';
const NAV_KEY = 'cm:dash:nav';
const navOpen = () => { try { return localStorage.getItem(NAV_KEY) !== 'closed'; } catch { return true; } };
function toggleNav() {
  const open = !navOpen();
  try { localStorage.setItem(NAV_KEY, open ? 'open' : 'closed'); } catch { /* private mode: this page only */ }
  document.querySelector('.layout')?.classList.toggle('nav-open', open);
  document.querySelector('.rail')?.replaceWith(rail());
}
const SECTIONS = [
  ['overview', 'Overview'], ['players', 'Players'], ['sessions', 'Sessions'], ['clicks', 'Clicks'],
  ['funnel', 'Funnel and channels'], ['play', 'Play'], ['invites', 'Invites'], ['ads', 'Ads'], ['ask', 'Ask'],
];
const PHONE_BAR = ['overview', 'players', 'sessions', 'clicks', 'ask'];
const DEVICES = [['all', 'All devices'], ['phone', 'Phone'], ['tablet', 'Tablet'], ['desktop', 'Computer']];

function icon(name) {
  const span = el('span', { class: 'ico', 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return span;
}

const dur = (s) => {
  if (s == null) return '–';
  s = Math.round(s);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  if (m < 60) return r && m < 10 ? `${m} min ${r} s` : `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
};
const ago = (iso) => {
  if (!iso) return '–';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};
const who = (r) => r.username || (r.kind === 'guest' ? 'Guest (no username)' : r.kind === 'visitor' ? 'Visitor' : 'No username yet');
const KIND_NAMES = { account: 'Account', guest: 'Guest', visitor: 'Visitor' };
const deviceName = (d) => (DEVICES.find(([v]) => v === d)?.[1] ?? (d || '–'));

function go(hash) { if (location.hash !== hash) location.hash = hash; else route(); }
function personLink(r, text) {
  return el('a', { href: `#player/${encodeURIComponent(r.person)}`, class: 'plink' }, text ?? who(r));
}

function downloadCsv(name, rows, cols) {
  const q = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const text = [cols.join(','), ...rows.map((r) => cols.map((c) => q(r[c])).join(','))].join('\n');
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: `cloud-mahjong-${name}-${hkToday()}.csv` });
  document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(a.href);
}
const csvButton = (name, rows, cols) => el('button', { class: 'button button-quiet', type: 'button', onclick: () => downloadCsv(name, rows, cols) }, 'Download CSV');

function table(headers, rows, opts = {}) {
  if (!rows.length) return el('p', { class: 'quiet small' }, opts.empty || 'Nothing yet in this period.');
  return el('div', { class: 'scroll' }, el('table', { class: opts.class || null },
    el('thead', {}, el('tr', {}, headers.map((h) => el('th', { class: h.n ? 'n' : h.wide ? 'wide' : null }, h.label)))),
    el('tbody', {}, rows.map((r) => el('tr', { class: opts.rowClass?.(r) || null },
      headers.map((h) => el('td', { class: h.n ? 'n' : h.wide ? 'wide' : null }, h.get(r))))))));
}

function stat(label, value, hint) {
  return el('div', { class: 'stat' }, el('div', { class: 'quiet small' }, label), el('div', { class: 'num' }, value),
    hint ? el('div', { class: 'quiet small' }, hint) : null);
}
const panel = (title, ...kids) => el('section', { class: 'panel' }, title ? el('h2', {}, title) : null, ...kids);

// ---------- data ----------
async function call(fn, args, { cache = true } = {}) {
  const key = fn + JSON.stringify(args);
  if (cache && state.cache.has(key)) return state.cache.get(key);
  const p = rpc(fn, { p_token: token(), ...args });
  if (cache) state.cache.set(key, p);
  try { return await p; } catch (e) { state.cache.delete(key); throw e; }
}
async function refresh() {
  if (Date.now() - state.refreshed < 60000) return;
  state.refreshed = Date.now();
  await call('dashboard_refresh', {}, { cache: false }).catch((e) => { if (e.expired) throw e; });
  state.cache.clear();
}
function rangeArgs() { const [from, to] = rangeBounds(); return { p_from: from, p_to: to }; }

// ---------- layout ----------
function rail() {
  const nav = el('nav', { class: 'rail', 'aria-label': 'Dashboard sections' });
  const top = el('div', { class: 'rail-top' }, el('a', { class: 'rail-logo', href: '#overview', 'aria-label': 'Cloud Mahjong dashboard' }, el('img', { src: LOGO, alt: '', width: '32', height: '32' }), el('span', { class: 'rail-label' }, 'Cloud Mahjong')));
  for (const [key, label] of SECTIONS) {
    const current = state.section === key || (key === 'players' && state.section === 'player') || (key === 'sessions' && state.section === 'session');
    top.append(el('a', { href: `#${key}`, class: `rail-item${PHONE_BAR.includes(key) ? ' phone' : ''}`, 'aria-current': current ? 'page' : null, 'aria-label': label, 'data-label': label }, icon(key), el('span', { class: 'rail-label' }, label)));
  }
  const open = navOpen();
  const bottom = el('div', { class: 'rail-bottom' },
    el('a', { href: '#settings', class: 'rail-item', 'aria-current': state.section === 'settings' ? 'page' : null, 'aria-label': 'Security and data health', 'data-label': 'Security and data health' }, icon('settings'), el('span', { class: 'rail-label' }, 'Security and health')),
    el('button', { type: 'button', class: 'rail-item', onclick: logout, 'aria-label': 'Log out', 'data-label': 'Log out' }, icon('logout'), el('span', { class: 'rail-label' }, 'Log out')),
    el('button', { type: 'button', class: 'rail-item rail-toggle', onclick: toggleNav, 'aria-expanded': String(open),
      'aria-label': open ? 'Collapse side bar' : 'Expand side bar', 'data-label': open ? 'Collapse' : 'Expand', 'data-track': 'Side bar toggle' },
      icon(open ? 'collapse' : 'expand'), el('span', { class: 'rail-label' }, 'Collapse')));
  const more = el('details', { class: 'rail-more' }, el('summary', { 'aria-label': 'More sections' }, el('span', { class: 'ico' }, '•••')),
    el('div', { class: 'more-menu' }, SECTIONS.filter(([k]) => !PHONE_BAR.includes(k)).concat([['settings', 'Security and data health']])
      .map(([k, label]) => el('a', { href: `#${k}` }, icon(k), label))));
  nav.append(top, bottom, more);
  return nav;
}

function filterBar({ source = true, device = false, range = true } = {}) {
  const bar = el('div', { class: 'filters' });
  if (range) bar.append(seg(RANGES, state.range, (v) => { state.range = v; if (v !== 'custom') route(); else route(true); }));
  if (range && state.range === 'custom') {
    const today = hkToday();
    const from = el('input', { type: 'date', value: state.from || addDays(today, -13), max: today, 'aria-label': 'From' });
    const to = el('input', { type: 'date', value: state.to || today, max: today, 'aria-label': 'To' });
    bar.append(from, to, el('button', { class: 'button', type: 'button', onclick: () => { state.from = from.value; state.to = to.value; route(); } }, 'Apply'));
  }
  if (source) bar.append(sourcePicker(state.source, (v) => { state.source = v; route(); }));
  if (device) {
    const sel = el('select', { 'aria-label': 'Device', onchange: () => { state.device = sel.value; route(); } },
      DEVICES.map(([v, n]) => el('option', { value: v, selected: v === state.device }, n)));
    bar.append(sel);
  }
  return bar;
}

function page(title, sub, filters, ...body) {
  return el('div', { class: 'page' },
    el('header', { class: 'top' }, el('div', {}, el('h1', {}, title), sub ? el('p', { class: 'quiet small sub' }, sub) : null), filters),
    ...body);
}

function shell(content) {
  app.replaceChildren(el('div', { class: `layout${navOpen() ? ' nav-open' : ''}` }, rail(), el('div', { class: 'content', id: 'content' }, content)));
}

// ---------- routing ----------
const VIEWS = {};
let routing = 0;
async function route(keepCache) {
  if (!token()) return showLogin();
  const [section, ...rest] = (location.hash.slice(1) || 'overview').split('/');
  state.section = VIEWS[section] ? section : 'overview';
  state.arg = rest.length ? decodeURIComponent(rest.join('/')) : null;
  const n = ++routing;
  const content = document.getElementById('content');
  if (content) { content.setAttribute('aria-busy', 'true'); document.querySelector('.rail')?.replaceWith(rail()); }
  else shell(el('p', { class: 'quiet' }, 'Loading…'));
  try {
    await refresh();
    const view = await VIEWS[state.section](state.arg);
    if (n !== routing) return;
    shell(view);
    document.title = `${SECTIONS.find(([k]) => k === state.section)?.[1] || 'Dashboard'} · Cloud Mahjong Dashboard`;
  } catch (err) {
    if (n !== routing) return;
    if (err.expired) { sessionStorage.removeItem('cm:dash-token'); return showLogin('Your session ended. Log in again.'); }
    shell(el('p', { class: 'error' }, `Could not load this section: ${err.message}`));
  }
}
addEventListener('hashchange', () => route());

// ---------- Overview ----------
VIEWS.overview = async () => {
  const args = { ...rangeArgs(), p_source: state.source };
  const [d, s, h] = await Promise.all([
    call('dashboard_data', args),
    call('dashboard_sessions', { ...args, p_device: 'all' }),
    call('dashboard_health', rangeArgs()).catch(() => null),
  ]);
  const sum = s.summary || {};
  const alerts = [];
  if (h) {
    const used = h.storage.db_bytes / h.storage.limit_bytes;
    if (used > 0.7) alerts.push(`Database is ${Math.round(used * 100)}% full (Free plan limit 500 MB). Time to plan Supabase Pro.`);
    if (h.errors_now > 0 && h.errors_now > (h.errors_before || 0) * 1.5)
      alerts.push(`${fmt(h.errors_now)} JavaScript errors in this period, up from ${fmt(h.errors_before)}. See Security and data health.`);
    const slow = (h.perf || []).filter((p) => p.views >= 5 && p.median_ms > 4000);
    if (slow.length) alerts.push(`Slow pages (median load over 4 s): ${slow.map((p) => p.path).join(', ')}`);
  }
  return page('Overview', 'Hong Kong time. Compared with the period before.', filterBar(),
    alerts.length ? el('section', { class: 'alerts' }, alerts.map((a) => el('p', { class: 'notice warn' }, a))) : null,
    cards(d),
    el('section', { class: 'panel' },
      el('h2', {}, 'Visits'),
      el('div', { class: 'stat-row' },
        stat('Visits', fmt(sum.sessions)), stat('People', fmt(sum.people)),
        stat('Typical visit', dur(sum.median_active), 'median time in use, bounces left out'),
        stat('Bounce rate', sum.bounce_rate != null ? `${sum.bounce_rate}%` : '–'),
        stat('Visits with a game', fmt(sum.with_game))),
      el('div', { class: 'grid two', style: 'margin-top:16px' },
        el('div', {}, el('h3', {}, 'Visitors per day'), lineChart(d.landing?.daily || [])),
        el('div', {}, el('h3', {}, 'Visits per day'), lineChart(s.daily || [], 'sessions', 'visits')))),
    funnel(d));
};

// ---------- Players ----------
const PEOPLE_COLS = ['username', 'kind', 'email', 'first_seen', 'last_seen', 'sessions', 'active_minutes', 'median_session_minutes',
  'pages', 'clicks', 'games', 'channel', 'link', 'device', 'region', 'country', 'rating', 'person'];
VIEWS.players = async () => {
  const f = state.people;
  const data = await call('dashboard_people', { p_search: f.search || null, p_channel: f.channel, p_kind: f.kind,
    p_device: f.device, p_active_days: f.active ? Number(f.active) : null });
  const search = el('input', { type: 'search', placeholder: 'Search username or email', value: f.search, 'aria-label': 'Search players' });
  let timer = 0;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { f.search = search.value; route(); }, 350); });
  const pick = (label, value, options, set) => {
    const sel = el('select', { 'aria-label': label, onchange: () => { set(sel.value); route(); } },
      options.map(([v, n]) => el('option', { value: v, selected: v === value }, n)));
    return sel;
  };
  const rows = data.rows || [];
  const c = data.counts || {};
  return page('Players', 'Everyone who has used the site: accounts, guests who played without signing up, and visitors. Click a name for their visits.',
    el('div', { class: 'filters' },
      search,
      pick('Kind', f.kind, [['all', 'Everyone'], ['account', 'Accounts'], ['guest', 'Guests'], ['visitor', 'Visitors']], (v) => { f.kind = v; }),
      pick('Channel', f.channel, SOURCES.map(([v, n]) => [v, v === 'all' ? 'All channels' : n]), (v) => { f.channel = v; }),
      pick('Device', f.device, DEVICES, (v) => { f.device = v; }),
      pick('Active', f.active, [['', 'Any time'], ['1', 'Active today'], ['7', 'Last 7 days'], ['30', 'Last 30 days']], (v) => { f.active = v; }),
      csvButton('players', rows, PEOPLE_COLS)),
    el('div', { class: 'stat-row panel' }, stat('Accounts', fmt(c.accounts)), stat('Guests', fmt(c.guests)), stat('Visitors', fmt(c.visitors)),
      stat('Shown', fmt(rows.length))),
    panel(null, table([
      { label: 'Player', get: (r) => el('span', {}, personLink(r), el('span', { class: `tag ${r.kind}` }, KIND_NAMES[r.kind])) },
      { label: 'Email', wide: true, get: (r) => r.email || '–' },
      { label: 'Last seen', get: (r) => ago(r.last_seen) },
      { label: 'Visits', n: true, get: (r) => fmt(r.sessions) },
      { label: 'Time in use', n: true, get: (r) => dur((r.active_minutes || 0) * 60) },
      { label: 'Typical visit', n: true, get: (r) => (r.median_session_minutes != null ? dur(r.median_session_minutes * 60) : '–') },
      { label: 'Games', n: true, get: (r) => fmt(r.games) },
      { label: 'Channel', wide: true, get: (r) => sourceName(r.channel || 'unknown') },
      { label: 'Device', wide: true, get: (r) => deviceName(r.device) },
      { label: 'Region', wide: true, get: (r) => place(r) },
      { label: 'Rating', n: true, wide: true, get: (r) => r.rating ?? '–' },
    ], rows, { empty: 'No players match.' }),
    rows.length === 1000 ? el('p', { class: 'quiet small' }, 'Showing the 1,000 most recently active. Search or filter to find others.') : null));
};

VIEWS.player = async (person) => {
  const d = await call('dashboard_person', { p_person: person });
  const p = d.player;
  if (!p) return page('Player not found', null, null, el('p', {}, el('a', { href: '#players' }, 'Back to Players')));
  const sessions = d.sessions || [], games = d.games || [];
  const facts = [
    ['Kind', KIND_NAMES[p.kind]], ['Email', p.email || '–'], ['Signed up', p.signed_up ? when(p.signed_up) : '–'],
    ['First seen', when(p.first_seen)], ['Last seen', `${when(p.last_seen)} (${ago(p.last_seen)})`],
    ['Came from', sourceName(p.first_channel || 'unknown') + (p.first_source ? ` · ${[p.first_source, p.first_campaign].filter(Boolean).join(' / ')}` : '')],
    ['Region', place(p)], ['Device', deviceName(p.device)], ['Rating', p.rating ?? 'Not rated yet'],
  ];
  return page(who(p), 'Hong Kong time.', el('div', { class: 'filters' },
      el('a', { class: 'button button-quiet', href: '#players' }, 'All players'),
      el('a', { class: 'button', href: '#ask', onclick: () => { state.askPrefill = `Tell me about the player ${p.username || p.person}: how they found us, how they use the site, and anything unusual.`; } }, 'Ask about this player')),
    el('div', { class: 'stat-row panel' },
      stat('Visits', fmt(p.sessions)), stat('Time in use', dur((p.active_minutes || 0) * 60)),
      stat('Typical visit', p.median_session_minutes != null ? dur(p.median_session_minutes * 60) : '–'),
      stat('Games finished', fmt(p.games_finished)), stat('Pages', fmt(p.pages)), stat('Clicks', fmt(p.clicks))),
    el('section', { class: 'panel' }, el('dl', { class: 'facts' }, facts.map(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]))),
    panel('Visits', table([
      { label: 'Started', get: (r) => el('a', { href: `#session/${r.session_id}` }, when(r.started_at)) },
      { label: 'In use', n: true, get: (r) => dur(r.active_seconds) },
      { label: 'Pages', n: true, get: (r) => fmt(r.pages) },
      { label: 'Clicks', n: true, get: (r) => fmt(r.clicks) },
      { label: 'Games', n: true, get: (r) => fmt(r.games_finished) },
      { label: 'Came in on', wide: true, get: (r) => r.entry_page || '–' },
      { label: 'Left from', get: (r) => r.exit_page || '–' },
      { label: 'Channel', wide: true, get: (r) => sourceName(r.channel || 'unknown') },
    ], sessions, { empty: 'No visits recorded yet. Visits are tracked from 14 Dec 2026.' })),
    panel('Games', table([
      { label: 'Finished', get: (r) => when(r.at) },
      { label: 'Kind', get: (r) => KIND[r.kind] || r.kind },
      { label: 'Length', n: true, get: (r) => (r.minutes != null ? `${r.minutes} min` : '–') },
      { label: 'Points', n: true, get: (r) => (r.points != null ? fmt(r.points) : '–') },
    ], games, { empty: 'No finished games yet.' })));
};

// ---------- Sessions ----------
VIEWS.sessions = async () => {
  const s = await call('dashboard_sessions', { ...rangeArgs(), p_source: state.source, p_device: state.device });
  const sum = s.summary || {};
  const rows = s.rows || [];
  const groupTable = (rowsIn, key, name) => table([
    { label: name, get: (r) => (key === 'channel' ? sourceName(r.channel) : deviceName(r.device)) },
    { label: 'Visits', n: true, get: (r) => fmt(r.sessions) },
    { label: 'Typical visit', n: true, get: (r) => dur(r.median_active) },
    { label: 'Bounce', n: true, get: (r) => `${r.bounce_rate}%` },
  ], rowsIn);
  return page('Sessions', 'A visit ends after 30 minutes without activity. Time counts only while the page is on screen and in use.',
    filterBar({ device: true }),
    el('div', { class: 'stat-row panel' },
      stat('Visits', fmt(sum.sessions)), stat('People', fmt(sum.people)), stat('Visits per person', sum.per_person ?? '–'),
      stat('Typical visit', dur(sum.median_active), 'median, bounces left out'), stat('Average visit', dur(sum.avg_active)),
      stat('Bounce rate', sum.bounce_rate != null ? `${sum.bounce_rate}%` : '–'),
      stat('Pages per visit', sum.pages_per ?? '–'), stat('Clicks per visit', sum.clicks_per ?? '–')),
    el('div', { class: 'grid two' },
      panel('Visits per day', lineChart(s.daily || [], 'sessions', 'visits')),
      panel('Where visits end', table([
        { label: 'Last page', get: (r) => r.path },
        { label: 'Visits', n: true, get: (r) => fmt(r.sessions) },
        { label: 'Usual last click', wide: true, get: (r) => r.last_click || '–' },
      ], s.exits || [])),
      panel('By channel', groupTable(s.by_channel || [], 'channel', 'Channel')),
      panel('By device', groupTable(s.by_device || [], 'device', 'Device'))),
    panel('Every visit', el('div', { class: 'filters', style: 'margin-bottom:8px' }, csvButton('sessions', rows,
      ['started_at', 'username', 'kind', 'active_seconds', 'wall_seconds', 'pages', 'clicks', 'games', 'entry_page', 'exit_page', 'last_click', 'channel', 'device', 'region', 'bounced', 'signed_up', 'session_id', 'person'])),
    table([
      { label: 'Started', get: (r) => el('a', { href: `#session/${r.session_id}` }, when(r.started_at)) },
      { label: 'Who', get: (r) => personLink(r) },
      { label: 'In use', n: true, get: (r) => (r.bounced ? el('span', { class: 'quiet' }, 'bounced') : dur(r.active_seconds)) },
      { label: 'Pages', n: true, get: (r) => fmt(r.pages) },
      { label: 'Clicks', n: true, get: (r) => fmt(r.clicks) },
      { label: 'Games', n: true, get: (r) => fmt(r.games) },
      { label: 'Came in on', wide: true, get: (r) => r.entry_page || '–' },
      { label: 'Left from', get: (r) => r.exit_page || '–' },
      { label: 'Channel', wide: true, get: (r) => sourceName(r.channel || 'unknown') },
      { label: 'Device', wide: true, get: (r) => deviceName(r.device) },
    ], rows, { empty: 'No visits in this period yet.' }),
    rows.length === 300 ? el('p', { class: 'quiet small' }, 'Showing the newest 300 visits. Narrow the dates to see others.') : null));
};

const EVENT_NAMES = {
  page_view: 'Opened', click: 'Clicked', page_time: 'Page on screen', play_choice: 'Sat down to play',
  game_started: 'Game started', game_finished: 'Game finished', game_left: 'Left a game', signup_started: 'Started sign-up',
  reminders_set: 'Set a reminder', signup_method: 'Picked a sign-in', code_sent: 'Code emailed', code_resent: 'Asked for a new code',
  code_failed: 'Typed a wrong or old code', signup_step: 'Sign-up step', signup_completed: 'Finished sign-up', room_joined: 'Joined a room', tournament_joined: 'Joined a tournament',
  perf: 'Page loaded', js_error: 'Error on the page', nav_click: null, cta_click: null, heartbeat: null, hand_finished: 'Hand finished',
};
function eventText(e) {
  const p = e.props || {};
  switch (e.name) {
    case 'page_view': return [e.path, p.src ? ` (from ${p.src}${p.cmp ? ' / ' + p.cmp : ''})` : p.ref ? ` (from ${p.ref.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]})` : ''].join('');
    case 'click': return `${p.name}${p.to ? ` → ${p.to}` : ''}${p.place && p.place !== 'page' ? ` · ${p.place}` : ''}`;
    case 'page_time': return dur(Number(p.seconds));
    case 'play_choice': return [MODE_NAMES[p.mode] || p.mode, p.skill != null ? LEVEL_NAMES[p.skill] : null, p.view?.toUpperCase()].filter(Boolean).join(' · ');
    case 'game_finished': case 'game_left': return p.seconds ? dur(Number(p.seconds)) : '';
    case 'perf': return `${(Number(p.ms) / 1000).toFixed(1)} s`;
    case 'js_error': return p.message || '';
    default: return '';
  }
}
VIEWS.session = async (id) => {
  const d = await call('dashboard_session', { p_session: id });
  const s = d.session;
  if (!s) return page('Visit not found', null, null, el('a', { href: '#sessions' }, 'Back to Sessions'));
  const events = (d.events || []).filter((e) => EVENT_NAMES[e.name] !== null);
  const beats = (d.events || []).filter((e) => e.name === 'heartbeat').length;
  const start = new Date(s.started_at).getTime();
  let prev = start;
  const steps = events.map((e) => {
    const t = new Date(e.at).getTime();
    const gap = Math.round((t - prev) / 1000); prev = t;
    return el('li', { class: `step ${e.name}` },
      el('span', { class: 'when quiet small' }, `+${dur(Math.round((t - start) / 1000))}`),
      el('span', { class: 'what' }, el('b', {}, EVENT_NAMES[e.name] || e.name), ' ', eventText(e)),
      gap >= 20 ? el('span', { class: 'gap quiet small' }, `${dur(gap)} later`) : null);
  });
  return page(`Visit on ${when(s.started_at)}`, 'Every page and click in order. Time in brackets is since the visit began.',
    el('div', { class: 'filters' }, el('a', { class: 'button button-quiet', href: '#sessions' }, 'All visits'),
      el('a', { class: 'button button-quiet', href: `#player/${encodeURIComponent(s.person)}` }, `${s.username || 'This person'}'s page`)),
    el('div', { class: 'stat-row panel' },
      stat('Who', s.username || (s.user_id ? 'No username yet' : 'Visitor')), stat('In use', dur(s.active_seconds)),
      stat('Start to end', dur(s.wall_seconds)), stat('Pages', fmt(s.pages)), stat('Clicks', fmt(s.clicks)),
      stat('Channel', sourceName(s.channel || 'unknown')), stat('Device', deviceName(s.device))),
    panel('Step by step', el('ol', { class: 'timeline' }, steps),
      el('p', { class: 'quiet small' }, `${beats} activity ticks (one per 30 s of use) are not listed.`)));
};

// ---------- Clicks ----------
const PLACE_LABEL = { ...PLACE_NAMES, dialog: 'pop-up', nav: 'navigation', table: 'table', form: 'form' };
VIEWS.clicks = async () => {
  const d = await call('dashboard_clicks', { ...rangeArgs(), p_source: state.source, p_path: state.clicksPath || null });
  const rows = d.rows || [];
  const max = Math.max(0, ...rows.map((r) => r.clicks));
  const pagePick = el('select', { 'aria-label': 'Page', onchange: () => { state.clicksPath = pagePick.value; route(); } },
    el('option', { value: '' }, 'All pages'),
    (d.pages || []).map((p) => el('option', { value: p.path, selected: p.path === state.clicksPath }, `${p.path} (${fmt(p.clicks)})`)));
  const f = filterBar(); f.append(pagePick, csvButton('clicks', rows, ['name', 'path', 'place', 'clicks', 'people', 'went_on']));
  return page('Clicks', 'Every button and link, by its label. "Went on" is the share of clicks followed by another page in the same visit.', f,
    el('div', { class: 'stat-row panel' }, stat('Clicks', fmt(d.total)), stat('People who clicked', fmt(d.people))),
    panel(null, rows.length ? el('div', { class: 'scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, 'Button or link'), el('th', { class: 'wide' }, 'Page'), el('th', { class: 'wide' }, 'Where'),
        el('th', {}, ''), el('th', { class: 'n' }, 'Clicks'), el('th', { class: 'n' }, 'People'), el('th', { class: 'n' }, 'Went on'))),
      el('tbody', {}, rows.map((r) => el('tr', {},
        el('td', {}, r.name), el('td', { class: 'wide' }, r.path), el('td', { class: 'wide' }, PLACE_LABEL[r.place] || r.place),
        el('td', { class: 'barcell' }, el('div', { class: 'hbar', style: `width:${max ? Math.max(2, Math.round((r.clicks / max) * 100)) : 0}%` })),
        el('td', { class: 'n' }, fmt(r.clicks)), el('td', { class: 'n' }, fmt(r.people)), el('td', { class: 'n' }, `${r.went_on}%`))))))
      : el('p', { class: 'quiet small' }, 'No clicks recorded in this period yet. Click tracking started on 14 Dec 2026.')));
};

// ---------- Funnel and channels, Play, Ads ----------
const HEARD_NAMES = { friend: 'A friend', club: 'A club or group', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok',
  youtube: 'YouTube', search: 'Search', reddit: 'Reddit', ad: 'An ad', other: 'Somewhere else', skipped: 'Skipped' };
const LEVEL_PICKS = { new: 'New to mahjong', casual: 'Plays sometimes', experienced: 'Plays often', expert: 'Expert', skipped: 'Not picked' };
function signupSteps(s) {
  if (!s) return panel('Sign-up steps', el('p', { class: 'quiet small' }, 'Sign-up steps show here once the sign-up update is live.'));
  const steps = s.steps || [];
  const top = steps[0]?.people || 0;
  const answers = (rows, names) => rows.length
    ? el('table', {}, el('tbody', {}, rows.map((r) => el('tr', {}, el('td', {}, names[r.answer] || r.answer),
      el('td', { class: 'n' }, fmt(r.people)), el('td', { class: 'n' }, pct(r.people, s.finished))))))
    : el('p', { class: 'quiet small' }, 'Nobody finished sign-up in this period yet.');
  return el('section', { class: 'panel' },
    el('h2', {}, 'Sign-up steps'),
    el('p', { class: 'quiet small' }, 'People who reached each step of sign-up in this period, and what new players told us.'),
    el('div', { class: 'funnel' }, steps.map((r) => el('div', { class: 'stage' },
      el('span', { class: 'name' }, r.label),
      el('span', { class: 'track' }, el('span', { class: 'bar', style: `display:block;width:${top ? Math.max((r.people / top) * 100, 0.5) : 0.5}%` })),
      el('span', { class: 'num' }, `${fmt(r.people)} · ${pct(r.people, top)}`)))),
    el('div', { class: 'grid two' },
      el('div', {}, el('h3', {}, 'How they heard about us'), answers(s.heard_from || [], HEARD_NAMES)),
      el('div', {}, el('h3', {}, 'How much they play'), answers(s.experience || [], LEVEL_PICKS))));
}
VIEWS.funnel = async () => {
  const args = { ...rangeArgs(), p_source: state.source };
  const [d, s] = await Promise.all([call('dashboard_data', args),
    call('dashboard_signup_steps', args).catch((e) => { if (e.expired) throw e; return null; })]);
  return page('Funnel and channels', 'Visitors first seen in this period, how far they got, and where they came from.', filterBar(),
    funnel(d), signupSteps(s), channels(d), landing(d));
};
VIEWS.play = async () => {
  const args = { ...rangeArgs(), p_source: state.source };
  const [d, t] = await Promise.all([call('dashboard_data', args), call('dashboard_tabs', args).catch((e) => { if (e.expired) throw e; return null; })]);
  return page('Play', 'Which tabs people use, what they pick when they sit down, and how long they play.', filterBar(),
    tabsSection(t), playtime(d));
};
// "Bring your table" links (/tournaments/?ref=username): who shared, who came, who signed up.
const CHANNEL_NAMES = { whatsapp: 'WhatsApp', sms: 'Messages (SMS)', messenger: 'Messenger', facebook: 'Facebook', copy: 'Copy link', native: 'Phone share sheet' };
VIEWS.invites = async () => {
  let d;
  try { d = await call('dashboard_invites', rangeArgs()); } catch (e) {
    if (e.expired) throw e;
    return page('Invites', null, filterBar({ source: false }),
      panel(null, el('p', { class: 'quiet small' }, 'Invite numbers switch on once the invites database update is applied.')));
  }
  const rows = d.rows || [];
  const pairs = d.pairs || [];
  return page('Invites', '"Bring your table" links players send after joining a tournament. A sign-up counts when a new account is made after opening the link.',
    filterBar({ source: false }),
    el('div', { class: 'stat-row panel' },
      stat('Panels shown', fmt(d.shown)), stat('Players inviting', fmt(d.inviters)), stat('Shares', fmt(d.shares)),
      stat('Link visitors', fmt(d.visits)), stat('Sign-ups', fmt(d.signups)), stat('Joined a tournament', fmt(d.joins), 'arrived on a link')),
    panel('Shared by', list((d.channels || []).map((c) => ({ name: CHANNEL_NAMES[c.channel] || c.channel, n: c.shares })), 'name', 'n'),
      el('p', { class: 'quiet small' }, 'WhatsApp, Messages and Messenger count the tap; the message may not have been sent.')),
    panel('By player', el('div', { class: 'filters' }, csvButton('invites', rows, ['username', 'shown', 'shares', 'visits', 'signups', 'joins'])),
      table([
        { label: 'Player', get: (r) => r.username },
        { label: 'Panels', n: true, get: (r) => fmt(r.shown) }, { label: 'Shares', n: true, get: (r) => fmt(r.shares) },
        { label: 'Visitors', n: true, get: (r) => fmt(r.visits) }, { label: 'Sign-ups', n: true, get: (r) => fmt(r.signups) },
        { label: 'Joined', n: true, get: (r) => fmt(r.joins) },
      ], rows, { empty: 'No invites yet in this period.' })),
    panel('Who invited whom', table([
      { label: 'When', get: (r) => when(r.at) }, { label: 'New player', get: (r) => r.invited }, { label: 'Invited by', get: (r) => r.inviter || '–' },
    ], pairs, { empty: 'No sign-ups from invite links yet.' })));
};

VIEWS.ads = async () => {
  const d = await call('dashboard_data', { ...rangeArgs(), p_source: 'all' });
  return page('Ads', 'Meta campaigns and what each one brought in.', filterBar({ source: false }), ads(d));
};

// ---------- Ask ----------
const ASK_EXAMPLES = [
  'How long is a typical visit this week, and how has it changed?',
  'Which buttons on the front page get clicked most, and which lead to a first game?',
  'Who are our most active players in the last 7 days?',
  'Where do people from Instagram drop off?',
];
function askChart(c) {
  const rows = c.rows || [];
  if (!rows.length) return null;
  if (c.kind === 'line' && c.x && c.y) {
    return el('div', { class: 'ask-chart' }, el('h3', {}, c.title), lineChart(rows.map((r) => ({ day: String(r[c.x]).slice(0, 10), v: Number(r[c.y]) })), 'v', c.y));
  }
  if (c.kind === 'bar' && c.x && c.y) {
    const max = Math.max(0, ...rows.map((r) => Number(r[c.y]) || 0));
    return el('div', { class: 'ask-chart' }, el('h3', {}, c.title), el('table', {}, el('tbody', {},
      rows.map((r) => barRow(String(r[c.x] ?? '–'), Number(r[c.y]) || 0, max, [fmt(r[c.y])])))));
  }
  const cols = Object.keys(rows[0]);
  return el('div', { class: 'ask-chart' }, el('h3', {}, c.title),
    table(cols.map((k) => ({ label: k, n: typeof rows[0][k] === 'number', get: (r) => (typeof r[k] === 'number' ? fmt(r[k]) : String(r[k] ?? '–')) })), rows));
}
function askTurn(t) {
  return el('div', { class: 'ask-turn' },
    el('p', { class: 'ask-q' }, t.q),
    t.pending ? el('p', { class: 'quiet' }, 'Looking at the data…')
      : t.error ? el('p', { class: 'error' }, t.error)
      : el('div', { class: 'ask-a' },
        ...String(t.a || '').split(/\n{2,}/).map((para) => el('p', {}, para)),
        ...(t.charts || []).map(askChart),
        (t.queries || []).length ? el('details', { class: 'ask-sql' }, el('summary', {}, `Show ${t.queries.length === 1 ? 'query' : `${t.queries.length} queries`}`),
          t.queries.map((q) => el('div', {}, el('p', { class: 'quiet small' }, q.purpose + (q.error ? ` (failed: ${q.error})` : q.rows != null ? ` · ${fmt(q.rows)} rows` : '')),
            el('pre', {}, q.sql)))) : null,
        t.cost != null ? el('p', { class: 'quiet small' }, `Cost about $${t.cost.toFixed(3)}`) : null));
}
async function ask(question, thread, box) {
  const turn = { q: question, pending: true };
  state.ask.push(turn);
  thread.append(askTurn(turn));
  box.disabled = true;
  try {
    const history = state.ask.filter((t) => !t.pending && !t.error && t !== turn).slice(-6).map((t) => ({ q: t.q, a: t.a }));
    const r = await fetch(`${URL_}/functions/v1/dashboard-ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: KEY, Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ token: token(), question, history }),
    });
    const body = await r.json().catch(() => ({}));
    if (r.status === 401) { sessionStorage.removeItem('cm:dash-token'); return showLogin('Your session ended. Log in again.'); }
    if (!r.ok) {
      turn.error = body.error === 'not_configured' || r.status === 404
        ? 'Ask is not switched on yet: it needs an Anthropic API key saved in Supabase.'
        : body.message || `Ask failed (${r.status}).`;
    } else Object.assign(turn, { a: body.answer, charts: body.charts, queries: body.queries, cost: body.cost_usd });
  } catch (e) {
    turn.error = `Ask failed: ${e.message}`;
  }
  turn.pending = false;
  thread.lastChild.replaceWith(askTurn(turn));
  box.disabled = false; box.focus();
}
VIEWS.ask = async () => {
  const thread = el('div', { class: 'ask-thread', 'aria-live': 'polite' }, state.ask.map(askTurn));
  const box = el('textarea', { rows: 2, placeholder: 'Ask anything about players, visits, clicks, games or ads…', 'aria-label': 'Your question' });
  if (state.askPrefill) { box.value = state.askPrefill; state.askPrefill = null; }
  const form = el('form', { class: 'ask-form' }, box, el('button', { class: 'button', type: 'submit' }, 'Ask'));
  const submit = () => { const q = box.value.trim(); if (!q || box.disabled) return; box.value = ''; ask(q, thread, box); };
  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } });
  return page('Ask', 'Chat with the data. Answers come from read-only queries you can check under Show query. Claude never sees emails.', null,
    el('section', { class: 'panel ask' },
      state.ask.length ? null : el('div', { class: 'ask-examples' }, el('p', { class: 'quiet small' }, 'Try:'),
        ASK_EXAMPLES.map((q) => el('button', { type: 'button', class: 'chip', onclick: () => { box.value = q; submit(); } }, q))),
      thread, form,
      state.ask.length ? el('button', { type: 'button', class: 'button button-quiet', onclick: () => { state.ask = []; route(); } }, 'Start over') : null));
};

// ---------- Security and data health ----------
function agentName(a) {
  if (!a) return 'Unknown browser';
  const os = /iPhone|iPad/.test(a) ? 'iPhone/iPad' : /Android/.test(a) ? 'Android' : /Mac OS X/.test(a) ? 'Mac' : /Windows/.test(a) ? 'Windows' : /Linux/.test(a) ? 'Linux' : 'Other';
  const br = /Edg\//.test(a) ? 'Edge' : /Chrome\//.test(a) ? 'Chrome' : /Firefox\//.test(a) ? 'Firefox' : /Safari\//.test(a) ? 'Safari' : 'Browser';
  return `${br} on ${os}`;
}
VIEWS.settings = async () => {
  const [sec, h] = await Promise.all([call('dashboard_security', {}, { cache: false }), call('dashboard_health', rangeArgs())]);
  const st = h.storage || {};
  const mb = (b) => `${(b / 1024 / 1024).toFixed(1)} MB`;
  const cur = el('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Current password', 'aria-label': 'Current password' });
  const nw = el('input', { type: 'password', autocomplete: 'new-password', placeholder: 'New password (10+ characters)', 'aria-label': 'New password', minlength: 10 });
  const msg = el('p', { class: 'small', role: 'status' });
  const pw = el('form', { class: 'pw' }, cur, nw, el('button', { class: 'button', type: 'submit' }, 'Change password'), msg);
  pw.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.textContent = '';
    try {
      const r = await rpc('dashboard_set_password', { p_token: token(), p_current: cur.value, p_new: nw.value });
      if (r?.token) { sessionStorage.setItem('cm:dash-token', r.token); cur.value = nw.value = ''; msg.textContent = 'Password changed. Every other open dashboard has been logged out.'; }
      else msg.textContent = r?.error === 'short' ? 'The new password needs at least 10 characters.' : 'The current password is not right.';
    } catch (err) { msg.textContent = err.message; }
  });
  return page('Security and data health', null, filterBar({ source: false }),
    el('div', { class: 'grid two' },
      panel('Change the dashboard password', el('p', { class: 'quiet small' }, 'Everyone else is logged out when it changes. The password is stored only as a scrambled hash.'), pw),
      panel('Who is logged in', table([
        { label: 'Since', get: (r) => when(r.created_at) },
        { label: 'Browser', get: (r) => agentName(r.agent) + (r.current ? ' (this one)' : '') },
      ], sec.sessions || [], { empty: 'No one.' }),
      el('button', { class: 'button button-quiet', type: 'button', style: 'margin-top:12px', onclick: async () => {
        await rpc('dashboard_logout_all', { p_token: token() }).catch(() => {});
        sessionStorage.removeItem('cm:dash-token'); showLogin('Everyone has been logged out, you included.');
      } }, 'Log out everywhere'))),
    panel('Recent logins', table([
      { label: 'When', get: (r) => when(r.at) },
      { label: 'Result', get: (r) => (r.ok ? 'Logged in' : el('span', { class: 'down' }, 'Wrong password')) },
      { label: 'Browser', get: (r) => agentName(r.agent) },
    ], sec.logins || [], { empty: 'No logins recorded yet.' })),
    el('div', { class: 'grid two' },
      panel('Storage', el('div', { class: 'stat-row' },
        stat('Database', `${mb(st.db_bytes || 0)} of 500 MB`, `${Math.round(((st.db_bytes || 0) / (st.limit_bytes || 1)) * 100)}% used`),
        stat('Raw events', mb(st.events_bytes || 0), 'kept 90 days'), stat('Visits', mb(st.sessions_bytes || 0), 'kept for good')),
        el('p', { class: 'quiet small' }, `Visits last rebuilt ${h.rollup?.last_run ? ago(h.rollup.last_run) : 'never'}.`)),
      panel('Ask spend this month', el('div', { class: 'stat-row' },
        stat('Spent', `$${Number(h.ask?.month_usd || 0).toFixed(2)}`, 'cap $40 a month'), stat('Questions', fmt(h.ask?.questions))))),
    panel('Page load time', table([
      { label: 'Page', get: (r) => r.path },
      { label: 'Loads', n: true, get: (r) => fmt(r.views) },
      { label: 'Median', n: true, get: (r) => `${(r.median_ms / 1000).toFixed(1)} s` },
      { label: 'Slowest quarter from', n: true, get: (r) => `${(r.p75_ms / 1000).toFixed(1)} s` },
    ], h.perf || [], { empty: 'No page loads measured yet.' })),
    panel('JavaScript errors', table([
      { label: 'Error', get: (r) => r.message },
      { label: 'Page', get: (r) => r.path },
      { label: 'Times', n: true, get: (r) => fmt(r.count) },
      { label: 'People', n: true, get: (r) => fmt(r.people) },
      { label: 'Last', wide: true, get: (r) => ago(r.last_at) },
    ], h.errors || [], { empty: 'No errors in this period.' })));
};

route();
