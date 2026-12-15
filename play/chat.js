// Table chat. A small button with an unread count, and a panel with what has been said, the quick
// phrases and (in rooms with friends) a box to type in. Tournament tables get the phrases only,
// so nobody can describe their tiles to a partner.
//
// Nothing is kept: the list lives in this page and is gone when it closes. Messages are always put
// on the page as plain text, never as markup.

import { isMember, memberBadge } from '../lib/member-badge.js';

export const PHRASES = Object.freeze({
  hello: 'Hello!', gl: 'Good luck', nice: 'Nice hand', thanks: 'Thanks', wow: 'Wow', oops: 'Oops', sorry: 'Sorry',
  think: 'Thinking…', hurry: 'Your turn', gg: 'Good game', sikwu: '食糊!', pung: '碰!', jimo: '自摸!', unlucky: 'Unlucky',
});
export const phraseText = (q) => PHRASES[q] ?? null;

/** What one message says, or null if it says nothing this page can show. */
export const messageText = (msg) => (typeof msg?.text === 'string' && msg.text ? msg.text : phraseText(msg?.q));

/** "East", "South"… for a seat, or "Watching". */
const WINDS = ['East', 'South', 'West', 'North'];
export const seatLabel = (seat) => WINDS[seat] ?? 'Watching';

const MAX_LINES = 100;
const MUTE_KEY = 'cm:chat-muted';

const CSS = `
.chat-root{position:fixed;z-index:5;left:10px;top:58px;font:15px/1.4 Arial,Helvetica,sans-serif;color:#f1ebd8}
.chat-fab{display:inline-flex;align-items:center;gap:8px;min-height:44px;min-width:44px;padding:8px 14px;border-radius:99px;border:1px solid #9fd5af55;background:#0b1c13f2;color:#f1ebd8;font:600 14px/1 Arial,Helvetica,sans-serif;cursor:pointer}
.chat-fab:hover{background:#12291c}
.chat-fab:focus-visible,.chat-panel button:focus-visible,.chat-panel input:focus-visible{outline:3px solid #4BE653;outline-offset:2px}
.chat-fab svg{width:18px;height:18px}
.chat-fab b{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 6px;border-radius:99px;background:#F3EEDC;color:#14291E;font-size:12px}
.chat-fab b:empty{display:none}
.chat-toast{position:absolute;left:0;top:52px;max-width:min(300px,80vw);background:#0b1c13;border:1px solid #9fd5af55;border-radius:12px 12px 12px 2px;padding:8px 12px;box-shadow:0 10px 30px #000a;pointer-events:none;overflow-wrap:anywhere}
.chat-toast b{color:#87dca8;font-weight:600;margin-right:6px}
.chat-panel{position:fixed;left:10px;top:108px;width:min(340px,calc(100vw - 20px));max-height:min(460px,calc(100dvh - 190px));display:flex;flex-direction:column;background:#091713;border:1px solid #9fd5af45;border-radius:14px;box-shadow:0 20px 60px #000c;overflow:hidden}
.chat-panel[hidden]{display:none}
.chat-head{display:flex;align-items:center;gap:8px;padding:8px 8px 8px 16px;border-bottom:1px solid #9fd5af1f}
.chat-head h2{flex:1;margin:0;font:600 15px/1 Arial,Helvetica,sans-serif;letter-spacing:0}
.chat-head button{min-width:44px;min-height:44px;border:0;border-radius:10px;background:transparent;color:#a9bbab;font:14px Arial,Helvetica,sans-serif;padding:0 10px;cursor:pointer}
.chat-head button:hover{background:#12291c;color:#f1ebd8}
.chat-head button[aria-pressed=true]{color:#f3b9ad}
.chat-log{flex:1;min-height:90px;overflow-y:auto;overscroll-behavior:contain;list-style:none;margin:0;padding:10px 14px;display:flex;flex-direction:column;gap:8px}
.chat-root .chat-log li{display:block;max-width:88%;min-height:0;align-self:flex-start;overflow-wrap:anywhere;border:0;border-radius:0;padding:0;background:none}
.chat-root .chat-log li.mine{align-self:flex-end;text-align:right}
.chat-log small{display:block;font-size:12px;color:#93a897}
.chat-log span{display:inline-block;background:#12291c;border-radius:12px 12px 12px 3px;padding:7px 11px;text-align:left}
.chat-root .chat-log li.mine span{background:#1d4a2c;border-radius:12px 12px 3px 12px}
.chat-root .chat-log li.note{align-self:center;max-width:100%;font-size:13px;color:#93a897;text-align:center}
.chat-quick{display:flex;gap:6px;overflow-x:auto;padding:8px 12px;border-top:1px solid #9fd5af1f;scrollbar-width:thin}
.chat-quick button{flex:none;min-height:44px;padding:0 14px;border-radius:99px;border:1px solid #9fd5af45;background:#0b1c13;color:#f1ebd8;font:14px Arial,Helvetica,sans-serif;cursor:pointer;white-space:nowrap}
.chat-quick button:hover{background:#12291c}
.chat-form{display:flex;gap:8px;padding:8px 12px 12px}
.chat-form[hidden]{display:none}
.chat-form input{flex:1;min-width:0;min-height:44px;border-radius:10px;border:1px solid #6e9e7780;background:#06110e;color:#f1ebd8;padding:8px 12px;font:16px Arial,Helvetica,sans-serif}
.chat-form button{min-height:44px;padding:0 16px;border-radius:10px;border:0;background:#4BE653;color:#06110e;font:600 14px Arial,Helvetica,sans-serif;cursor:pointer}
.chat-form button:disabled{opacity:.5;cursor:default}
.chat-status{margin:0;padding:0 14px 10px;font-size:13px;color:#a9bbab;min-height:0}
.chat-status:empty{display:none}
.chat-status[data-kind=error]{color:#f3b9ad}
dialog>.chat-root{left:auto;right:10px;top:10px}
dialog>.chat-root .chat-toast{left:auto;right:0;border-radius:12px 12px 2px 12px}
dialog>.chat-root .chat-panel{left:auto;right:10px;top:60px;max-height:min(460px,calc(100dvh - 80px))}
.chat-root .chat-panel button,.chat-root .chat-fab{margin:0}
@media(max-height:520px){body>.chat-root{top:88px}.chat-root .chat-panel{top:8px;left:64px;right:auto;max-height:calc(100dvh - 16px);width:min(340px,calc(100vw - 80px))}.chat-log{min-height:40px}}
`;

/**
 * @param {{ send: (body: {text?: string, q?: string}) => void }} opts
 */
export function createChat({ send }) {
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  if (!document.querySelector('style[data-chat]')) { const s = el('style', { textContent: CSS }); s.dataset.chat = ''; document.head.append(s); }

  let free = false;         // typing allowed here
  let on = true;            // the host allows chat
  let unread = 0;
  let muted = false;
  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* storage blocked */ }
  let toastTimer = null;

  const count = el('b');
  const fab = el('button', { type: 'button', className: 'chat-fab' });
  fab.setAttribute('aria-expanded', 'false');
  fab.setAttribute('aria-controls', 'chat-panel');
  fab.insertAdjacentHTML('afterbegin', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/></svg>');
  fab.append('Chat', count);

  const log = el('ol', { className: 'chat-log' });
  log.setAttribute('aria-live', 'polite');
  const muteBtn = el('button', { type: 'button' });
  const closeBtn = el('button', { type: 'button', textContent: '✕' });
  closeBtn.setAttribute('aria-label', 'Close chat');
  const quick = el('div', { className: 'chat-quick' });
  quick.setAttribute('aria-label', 'Quick phrases');
  for (const [q, text] of Object.entries(PHRASES)) quick.append(el('button', { type: 'button', textContent: text, onclick: () => say({ q }) }));
  const input = el('input', { type: 'text', maxLength: 200, autocomplete: 'off', placeholder: 'Say something', enterKeyHint: 'send' });
  input.setAttribute('aria-label', 'Message');
  const sendBtn = el('button', { type: 'submit', textContent: 'Send' });
  const form = el('form', { className: 'chat-form' }, input, sendBtn);
  const status = el('p', { className: 'chat-status' });
  status.setAttribute('role', 'status');
  const panel = el('section', { className: 'chat-panel', id: 'chat-panel', hidden: true },
    el('div', { className: 'chat-head' }, el('h2', { textContent: 'Table chat' }), muteBtn, closeBtn), log, quick, form, status);
  panel.setAttribute('aria-label', 'Table chat');
  const toast = el('p', { className: 'chat-toast', hidden: true });
  const root = el('div', { className: 'chat-root' }, fab, toast, panel);

  // A lobby or standings dialog covers the page and takes the keyboard: sit inside whichever is open, so chat still works there.
  function place() {
    const modal = [...document.querySelectorAll('dialog[open]')].filter((d) => d.matches(':modal')).pop();
    const home = modal ?? document.body;
    if (root.parentNode !== home) home.append(root);
  }
  const watcher = new MutationObserver(place);
  watcher.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'], childList: true });
  place();

  const note = (text, kind = 'info') => { status.textContent = text; status.dataset.kind = kind; };
  function paint() {
    count.textContent = unread ? (unread > 9 ? '9+' : String(unread)) : '';
    fab.setAttribute('aria-label', unread ? `Chat, ${unread} new` : 'Chat');
    muteBtn.textContent = muted ? 'Muted' : 'Mute';
    muteBtn.setAttribute('aria-pressed', String(muted));
    muteBtn.title = muted ? 'New messages do not pop up. Press to turn pop-ups back on.' : 'Stop new messages popping up';
    form.hidden = !free || !on;
    quick.hidden = !on;
    if (!on) note('The host has turned chat off.');
    else if (!free) note('This table uses quick phrases only.');
    else if (status.dataset.kind !== 'error') note('');
  }
  function open(yes) {
    panel.hidden = !yes;
    fab.setAttribute('aria-expanded', String(yes));
    if (yes) { unread = 0; toast.hidden = true; paint(); log.scrollTop = log.scrollHeight; if (free && on && matchMedia('(pointer:fine)').matches) input.focus(); }
    else fab.focus();
  }
  fab.addEventListener('click', () => open(panel.hidden));
  closeBtn.addEventListener('click', () => open(false));
  panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); open(false); } });
  muteBtn.addEventListener('click', () => {
    muted = !muted;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* storage blocked */ }
    if (muted) { unread = 0; toast.hidden = true; }
    paint();
  });

  function say(body) {
    if (!on) return;
    if (status.dataset.kind === 'error') note('');
    send(body);
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    say({ text });
    input.value = '';
  });

  function line(msg) {
    const text = messageText(msg);
    if (!text) return;
    const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    const who = msg.you ? el('small', { textContent: 'You' })
      : el('small', {}, document.createTextNode(msg.name || 'Player'), ` · ${seatLabel(msg.seat)}`);
    // A gold check beside a member's name.
    if (!msg.you && msg.name) isMember(msg.name).then(on => { if (on && who.isConnected) who.firstChild.after(memberBadge()); });
    // What a player typed is theirs: the language switch must not reword it. Quick phrases are ours.
    const said = el('span', { textContent: text });
    if (msg.text) said.dataset.noI18n = '';
    log.append(el('li', { className: msg.you ? 'mine' : '' }, who, said));
    while (log.children.length > MAX_LINES) log.firstChild.remove();
    if (stick) log.scrollTop = log.scrollHeight;
    if (msg.you || !panel.hidden || muted) return;
    unread++;
    const heard = el('span', { textContent: text });
    if (msg.text) heard.dataset.noI18n = '';
    toast.replaceChildren(el('b', { textContent: msg.name || 'Player' }), heard);
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 4500);
    paint();
  }

  paint();
  return {
    /** A message from the table. */
    receive(msg) { line(msg); },
    /** The table refused something this player tried to say. */
    error(message) { note(message, 'error'); if (panel.hidden) open(true); },
    /** `free`: typing allowed (rooms with friends). `on`: the host allows chat. */
    setMode(next) {
      const wasOn = on;
      free = next.free === true; on = next.on !== false;
      if (wasOn && !on) log.append(el('li', { className: 'note', textContent: 'The host turned chat off.' }));
      if (!wasOn && on) { log.append(el('li', { className: 'note', textContent: 'The host turned chat on.' })); status.dataset.kind = 'info'; }
      paint();
    },
    destroy() { watcher.disconnect(); clearTimeout(toastTimer); root.remove(); },
    get unread() { return unread; },
  };
}
