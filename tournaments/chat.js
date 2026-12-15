// "Tonight's tournament chat": the panel at the bottom right of /tournaments/ (a button that opens a
// sheet on phones). Anyone can read today's room; signed-in players can post. The room is the
// Los Angeles date, so it starts fresh at midnight Pacific. New lines arrive over Supabase Realtime
// (Broadcast, sent by the database) when sign-in has loaded, and by polling otherwise. Names only, never pictures, each with the time sent.
//
// 15 Dec fix: a page the browser brings back (the Back button, a tab it had put to sleep, the
// laptop waking) used to show the chat as it was when the page was left, with Realtime cut off, and
// waited for the next poll (up to 30 s) to catch up, so a message you had just sent looked gone.
// Now the chat asks for what it missed the moment the page is shown again, and never reads an old
// copy of the list from the browser's cache.
import { resolveConfig } from '/lib/account/config.js';
import { markMembers } from '/lib/member-badge.js';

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

export function mountTournamentChat({ getAccount, mount, win = globalThis, fetchImpl = (...a) => globalThis.fetch(...a) }) {
  const cfg = resolveConfig();
  if (!cfg?.supabaseUrl || !mount) return null;
  const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  let room = laDate();
  let lastId = 0;
  const open = true;   // a section of the page now, always shown (14 Dec: no more popup)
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
  const panel = el('div', { class: 'tchat-panel', id: 'tchat-panel' },
    el('div', { class: 'tchat-scroll' }, empty, list),
    status, form, signIn);
  mount.append(panel);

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
        el('a', { class: 'tchat-name', href: `/profile/?u=${encodeURIComponent(r.name)}`, style: `color:${nameColour(r.name)}`, 'data-member-name': r.name }, r.name),
        el('time', { datetime: r.created_at, title: at.toLocaleString() }, time.format(at)),
        el('p', {}, r.body)));
    }
    markMembers(list);   // a gold check beside members' names
    while (list.children.length > 150) list.firstElementChild.remove();
    empty.hidden = list.children.length > 0;
    if (open && atBottom) scrollDown();
  }

  async function fetchRows() {
    const q = lastId ? `&id=gt.${lastId}&order=id.asc&limit=100` : '&order=id.desc&limit=80';
    const res = await fetchImpl(`${cfg.supabaseUrl}/rest/v1/tournament_chat?select=id,name,body,created_at&room=eq.${room}${q}`,
      { headers: { apikey: cfg.supabaseAnonKey, accept: 'application/json' }, cache: 'no-store' });
    if (!res.ok) throw new Error(`chat ${res.status}`);
    return res.json();
  }

  async function load() {
    const today = laDate();
    if (today !== room) { room = today; lastId = 0; seen.clear(); list.replaceChildren(); listen(); }   // a new day: a new room
    try { add(await fetchRows()); } catch (error) { console.warn('[chat]', error); }
  }

  let stopped = false;
  function schedule() {
    clearTimeout(timer);
    if (stopped) return;
    timer = setTimeout(async () => { await load(); schedule(); }, channel && open ? POLL_CLOSED_MS : open ? POLL_OPEN_MS : POLL_CLOSED_MS);
  }

  // Realtime: new rows for today's room arrive at once while the page is open.
  function listen() {
    const sb = getAccount()?.supabase ?? globalThis.dailyMahjongAccount?.last?.()?.supabase;
    if (!sb?.channel) return;
    if (channel) sb.removeChannel(channel);
    // A private Broadcast channel: the database sends each new line once (a trigger on the table),
    // browsers may only listen. It replaced postgres_changes, which the database had to check
    // line by line against every listener.
    const mine = sb.channel(`tchat:${room}`, { config: { private: true } });
    channel = mine;
    mine.on('broadcast', { event: 'msg' }, (m) => {
        const r = m?.payload;
        if (r && Number.isSafeInteger(r.id) && typeof r.name === 'string' && typeof r.body === 'string' && typeof r.created_at === 'string') {
          add([{ id: r.id, name: r.name, body: r.body, created_at: r.created_at }]);
        }
      })
      .subscribe((state) => {
        // A dropped connection falls back to the quick poll until the page is shown again.
        // Only this channel: an old one closing after it was replaced must not drop the new one.
        if (channel === mine && (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT' || state === 'CLOSED')) { channel = null; sb.removeChannel?.(mine); }
      });
  }

  // Back on screen (Back/Forward cache, a woken tab, the network returning): catch up at once and
  // reopen Realtime, which the browser closes while the page is away.
  let catchingUp = false;
  async function catchUp() {
    if (catchingUp) return;
    catchingUp = true;
    try {
      if (getAccount()) listen();
      await load();
    } finally { catchingUp = false; schedule(); }
  }
  win.addEventListener?.('pageshow', (e) => { if (e?.persisted) catchUp(); });
  win.addEventListener?.('online', () => catchUp());
  win.document?.addEventListener?.('visibilitychange', () => { if (!win.document.hidden) catchUp(); });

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
  return { refresh: refreshSignedIn, stop: () => { stopped = true; clearTimeout(timer); } };
}
