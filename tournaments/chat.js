// "Tonight's tournament chat": the panel at the bottom right of /tournaments/ (a button that opens a
// sheet on phones). Anyone can read today's room; signed-in players can post. The room is the
// Los Angeles date, so it starts fresh at midnight Pacific. New lines arrive over Supabase Realtime
// when sign-in has loaded, and by polling otherwise. Names only, never pictures, each with the time sent.
import { resolveConfig } from '/lib/account/config.js';

const POLL_OPEN_MS = 8000;
const POLL_CLOSED_MS = 30000;
const ERRORS = {
  sign_in: 'Sign in to chat.',
  empty: 'Type a message first.',
  too_long: 'Keep it under 200 characters.',
  links_or_words: 'Links and some words are not allowed here.',
  slow_down: 'Slow down a little.',
};

export function laDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// A steady colour per name, from a small palette that reads on the dark green.
const COLOURS = ['#83e4aa', '#f3c77b', '#9fd3ff', '#f2a7c3', '#c9b6ff', '#ffb38a', '#a8e0d1', '#e8e29a'];
export function nameColour(name) {
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return COLOURS[h % COLOURS.length];
}

const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n && typeof v !== 'string') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return n;
};

export function mountTournamentChat({ getAccount }) {
  const cfg = resolveConfig();
  if (!cfg?.supabaseUrl) return null;
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  let room = laDate();
  let lastId = 0;
  let open = matchMedia('(min-width: 900px)').matches && localStorage.getItem('cm:tour-chat') !== 'closed';
  let unread = 0;
  let timer = null;
  let channel = null;
  let sending = false;
  const seen = new Set();

  const list = el('ol', { class: 'tchat-list', 'aria-live': 'polite', 'aria-label': 'Messages' });
  const empty = el('p', { class: 'tchat-empty' }, 'No messages yet tonight. Say hi.');
  const input = el('input', { class: 'tchat-input', type: 'text', maxlength: '200', placeholder: 'Say something…', 'aria-label': 'Message', autocomplete: 'off' });
  const send = el('button', { class: 'tchat-send', type: 'submit' }, 'Send');
  const status = el('p', { class: 'tchat-status', role: 'status' });
  const form = el('form', { class: 'tchat-form' }, input, send);
  const signIn = el('button', { class: 'tchat-signin text-link', type: 'button', onclick: () => { const api = globalThis.dailyMahjongAccount; api?.open('signup'); api?.ensure(); } }, 'Sign in to chat');
  const badge = el('span', { class: 'tchat-badge', hidden: true });
  const toggle = el('button', { class: 'tchat-toggle', type: 'button', 'aria-expanded': String(open), 'aria-controls': 'tchat-panel', onclick: () => setOpen(!open) },
    el('span', {}, 'Tonight’s tournament chat'), badge);
  const close = el('button', { class: 'tchat-close', type: 'button', 'aria-label': 'Close chat', onclick: () => setOpen(false) }, '×');
  const panel = el('section', { class: 'tchat-panel', id: 'tchat-panel', 'aria-label': 'Tonight’s tournament chat', hidden: !open },
    el('header', { class: 'tchat-head' }, el('h2', {}, 'Tonight’s tournament chat'), close),
    el('div', { class: 'tchat-scroll' }, empty, list),
    status, form, signIn);
  const root = el('div', { class: 'tchat' }, panel, toggle);
  document.body.append(root);

  function setOpen(next) {
    open = next;
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    localStorage.setItem('cm:tour-chat', open ? 'open' : 'closed');
    if (open) { unread = 0; badge.hidden = true; scrollDown(); load(); }
    schedule();
    globalThis.cmTrack?.('tournament_chat_toggled', { open });
  }

  function scrollDown() { const s = panel.querySelector('.tchat-scroll'); s.scrollTop = s.scrollHeight; }

  function add(rows) {
    const fresh = rows.filter((r) => !seen.has(r.id));
    if (!fresh.length) return;
    const atBottom = (() => { const s = panel.querySelector('.tchat-scroll'); return s.scrollHeight - s.scrollTop - s.clientHeight < 40; })();
    for (const r of fresh.sort((a, b) => a.id - b.id)) {
      seen.add(r.id);
      lastId = Math.max(lastId, r.id);
      const at = new Date(r.created_at);
      list.append(el('li', { class: 'tchat-line' },
        el('a', { class: 'tchat-name', href: `/profile/?u=${encodeURIComponent(r.name)}`, style: `color:${nameColour(r.name)}` }, r.name),
        el('time', { datetime: r.created_at, title: at.toLocaleString() }, time.format(at)),
        el('p', {}, r.body)));
    }
    while (list.children.length > 150) list.firstElementChild.remove();
    empty.hidden = list.children.length > 0;
    if (open && atBottom) scrollDown();
    if (!open) { unread += fresh.length; badge.textContent = unread > 9 ? '9+' : String(unread); badge.hidden = false; }
  }

  async function fetchRows() {
    const q = lastId ? `&id=gt.${lastId}&order=id.asc&limit=100` : '&order=id.desc&limit=80';
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/tournament_chat?select=id,name,body,created_at&room=eq.${room}${q}`,
      { headers: { apikey: cfg.supabaseAnonKey, accept: 'application/json' } });
    if (!res.ok) throw new Error(`chat ${res.status}`);
    return res.json();
  }

  async function load() {
    const today = laDate();
    if (today !== room) { room = today; lastId = 0; seen.clear(); list.replaceChildren(); listen(); }   // a new day: a new room
    try { add(await fetchRows()); } catch (error) { console.warn('[chat]', error); }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => { await load(); schedule(); }, channel && open ? POLL_CLOSED_MS : open ? POLL_OPEN_MS : POLL_CLOSED_MS);
  }

  // Realtime: new rows for today's room arrive at once while the page is open.
  function listen() {
    const sb = getAccount()?.supabase ?? globalThis.dailyMahjongAccount?.last?.()?.supabase;
    if (!sb?.channel) return;
    if (channel) sb.removeChannel(channel);
    channel = sb.channel(`tchat:${room}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tournament_chat', filter: `room=eq.${room}` },
        (p) => { const r = p.new; if (r) add([{ id: r.id, name: r.name, body: r.body, created_at: r.created_at }]); })
      .subscribe();
  }

  function refreshSignedIn() {
    const signedIn = !!getAccount();
    form.hidden = !signedIn;
    signIn.hidden = signedIn;
    if (signedIn && !channel) listen();
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = input.value.trim();
    const account = getAccount();
    if (!body || sending) return;
    if (!account) { status.textContent = ERRORS.sign_in; return; }
    sending = true;
    send.disabled = true;
    status.textContent = '';
    try {
      const { data, error } = await account.supabase.rpc('post_tournament_chat', { p_body: body });
      if (error) throw error;
      input.value = '';
      add(Array.isArray(data) ? data : [data]);
      scrollDown();
      globalThis.cmTrack?.('tournament_chat_sent');
    } catch (error) {
      const code = Object.keys(ERRORS).find((k) => String(error?.message ?? '').includes(k));
      status.textContent = ERRORS[code] ?? 'That did not send. Try again in a moment.';
    } finally {
      sending = false;
      send.disabled = false;
      input.focus();
    }
  });

  refreshSignedIn();
  load().then(scrollDown);
  schedule();
  return { refresh: refreshSignedIn };
}
