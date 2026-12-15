// Member badges: a small gold check beside the username of anyone with a Cloud Mahjong membership
// (in chat, at tables, on leaderboards, friends and profiles), and a gold rim with a slow glint
// around your own account picture.
//
// Other players' status comes from public.member_names(), which tells only whether a username is a
// member right now (never plan, dates or billing). Answers are cached for a few minutes and asks are
// batched, so a page full of names costs one request. House players and guests are never members.
//
// Your own status comes from my_membership() through account-ui.js, kept in localStorage
// (cm:member) so the rim draws at once on the next page.
import { resolveConfig } from './account/config.js';

const TTL_MS = 5 * 60 * 1000;
const SELF_KEY = 'cm:member';
const cache = new Map();          // lower-case name -> { on, at }
let queue = new Map();            // lower-case name -> [resolve]
let flushTimer = null;

/** The membership states that show the badge: trialing, active, or a past-due card in its grace. */
export function showsBadge(m, now = Date.now()) {
  if (!m) return false;
  if (m.status === 'trialing' || m.status === 'active') return true;
  return m.status === 'past_due' && !!m.periodEnd && new Date(m.periodEnd).getTime() > now - 3 * 86400e3;
}

// ---- Your own status --------------------------------------------------------------------------

/** { id, on, status } from the last check, or null. */
export function selfMember() {
  try { return JSON.parse(localStorage.getItem(SELF_KEY) ?? 'null'); } catch { return null; }
}

/** account-ui.js calls this after reading my_membership(). Tells the page through `account:member`. */
export function setSelfMember(id, m) {
  const next = id ? { id, on: showsBadge(m), status: m?.status ?? 'none' } : null;
  try { if (next) localStorage.setItem(SELF_KEY, JSON.stringify(next)); else localStorage.removeItem(SELF_KEY); } catch { /* storage blocked */ }
  if (id && m?.displayName) cache.set(m.displayName.toLowerCase(), { on: next.on, at: Date.now() });
  document.dispatchEvent(new CustomEvent('account:member', { detail: next }));
}

/** Whether the signed-in player (user id) shows the rim, from the last check. */
export function isSelfMember(userId) {
  const s = selfMember();
  return !!(s && userId && s.id === userId && s.on);
}

// ---- Other players ----------------------------------------------------------------------------

async function flush() {
  flushTimer = null;
  const batch = queue;
  queue = new Map();
  const names = [...batch.keys()];
  const cfg = resolveConfig();
  for (let i = 0; i < names.length; i += 200) {
    const chunk = names.slice(i, i + 200);
    let found = null;
    try {
      if (!cfg?.supabaseUrl) throw new Error('no config');
      const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/member_names`, {
        method: 'POST',
        headers: { apikey: cfg.supabaseAnonKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ p_names: chunk }),
      });
      if (!res.ok) throw new Error(`member_names ${res.status}`);
      found = new Set((await res.json()).map((r) => String(typeof r === 'string' ? r : r?.member_names ?? '').toLowerCase()));
    } catch (error) {
      console.warn('[member-badge]', error?.message ?? error);   // no badges this time; asks again later
    }
    const at = Date.now();
    for (const n of chunk) {
      const on = !!found?.has(n);
      if (found) cache.set(n, { on, at });
      for (const done of batch.get(n)) done(on);
    }
  }
}

/** Resolves to whether this username shows the badge. */
export function isMember(name) {
  const key = String(name ?? '').trim().toLowerCase();
  if (!key) return Promise.resolve(false);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return Promise.resolve(hit.on);
  return new Promise((resolve) => {
    if (!queue.has(key)) queue.set(key, []);
    queue.get(key).push(resolve);
    flushTimer ??= setTimeout(flush, 30);
  });
}

// ---- The badge and the rim --------------------------------------------------------------------

const SEAL = 'M12 1.6l2.4 1.8 3-.2 1 2.8 2.6 1.6-.7 2.9 1.2 2.7-2.1 2.1-.2 3-2.9.7-1.8 2.4-2.8-1-2.8 1-1.8-2.4-2.9-.7-.2-3L.9 13.2 2.1 10.5 1.4 7.6 4 6l1-2.8 3 .2z';
const TITLE = 'Cloud Mahjong member';

let gradientN = 0;
/** The gold check. Its accessible name is "Member". */
export function memberBadge({ title = TITLE } = {}) {
  const id = `mbg${++gradientN}`;
  const span = document.createElement('span');
  span.className = 'member-badge';
  span.setAttribute('role', 'img');
  span.setAttribute('aria-label', 'Member');
  span.title = title;
  span.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7e2a0"/><stop offset=".5" stop-color="#d9aa45"/><stop offset="1" stop-color="#9c7020"/></linearGradient></defs><path d="${SEAL}" fill="url(#${id})"/><path d="M7.4 12.3l3 3 6.2-6.4" fill="none" stroke="#2a1b00" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return span;
}

/** Puts a badge right after `node` when `name` is a member (once). */
export async function badgeAfter(node, name) {
  if (!node || node.nextElementSibling?.classList.contains('member-badge')) return;
  if (await isMember(name)) {
    if (!node.isConnected || node.nextElementSibling?.classList.contains('member-badge')) return;
    node.after(memberBadge());
  }
}

/**
 * Badges every `[data-member-name]` inside `root` not done yet: the badge goes at the end of that
 * element. Call it after drawing a list of names.
 */
export function markMembers(root = document) {
  for (const node of root.querySelectorAll('[data-member-name]:not([data-member-done])')) {
    node.setAttribute('data-member-done', '');
    isMember(node.dataset.memberName).then((on) => {
      if (on && node.isConnected && !node.querySelector(':scope > .member-badge')) node.append(memberBadge());
    });
  }
}

/** Wraps an avatar <img> in the gold rim (or takes the rim off). Returns the outer element. */
export function rimAvatar(img, on) {
  if (!img) return img;
  const wrap = img.parentElement?.classList.contains('member-rim') ? img.parentElement : null;
  if (on && !wrap) {
    const rim = document.createElement('span');
    rim.className = 'member-rim';
    rim.title = TITLE;
    img.replaceWith(rim);
    rim.append(img);
    return rim;
  }
  if (!on && wrap) { wrap.replaceWith(img); return img; }
  return wrap ?? img;
}

// The styles live here so every page that shows names gets them, the table included.
const CSS = `
.member-badge{display:inline-block;width:1.05em;height:1.05em;margin-left:.28em;vertical-align:-.16em;flex:none;line-height:0;cursor:help}
.member-badge svg{width:100%;height:100%;display:block;filter:drop-shadow(0 1px 1px #0008)}
@property --cm-glint{syntax:'<angle>';inherits:false;initial-value:0deg}
.member-rim{position:relative;display:inline-grid;flex:none;padding:2px;border-radius:26%;line-height:0;
  background:linear-gradient(145deg,#f3d27a,#b8892f 45%,#f7e2a0 70%,#9c7020);box-shadow:0 0 0 1px #00000055,0 0 10px #f3d27a33}
.member-rim>img{display:block}
.member-rim:after{content:'';position:absolute;inset:0;border-radius:inherit;padding:2px;pointer-events:none;
  background:conic-gradient(from var(--cm-glint),transparent 0deg 300deg,#fff6d000 318deg,#fffbeacc 336deg,#ffffff 340deg,#fffbeacc 344deg,#fff6d000 360deg);
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;
  mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);
  animation:cm-glint 7s cubic-bezier(.45,.05,.55,.95) infinite}
@keyframes cm-glint{0%{--cm-glint:0deg;opacity:0}8%{opacity:1}72%{opacity:1}80%{--cm-glint:360deg;opacity:0}100%{--cm-glint:360deg;opacity:0}}
@media(prefers-reduced-motion:reduce){.member-rim:after{animation:none;opacity:0}}
.member-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 10px 3px 6px;border-radius:999px;font-size:13px;font-weight:700;
  color:#fbe7b0;background:#3a2a0a99;border:1px solid #d9aa4566;vertical-align:middle}
.member-chip .member-badge{margin:0;font-size:16px}
.member-chip[hidden]{display:none}
.acct-identity .member-chip{margin:4px 0 2px}
`;
if (typeof document !== 'undefined' && !document.getElementById('member-badge-css')) {
  const style = document.createElement('style');
  style.id = 'member-badge-css';
  style.textContent = CSS;
  document.head.append(style);
}
