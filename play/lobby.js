// Rooms with friends: the room panel (share link, your name, seats, who is
// asking to join, rules, start), the host's controls, the "table is full"
// wait and the end-of-session standings. Loaded only when the page is used
// online. Everything a player typed (names) goes in as text, never as markup.

const WIND = ['東', '南', '西', '北'];
const WIND_NAME = ['East', 'South', 'West', 'North'];
const RULE_FIELDS = [
  ['minFaan', 'Winning hand minimum', [[3, '3 faan (classic)'], [1, '1 faan (easier)'], [0, 'No minimum']]],
  ['hands', 'Length', [[4, '4 hands'], [8, '8 hands'], [16, '16 hands']]],
  ['speed', 'Turn time', [['fast', '10 seconds'], ['normal', '20 seconds'], ['slow', '40 seconds']]],
  ['botLevel', 'Bots', [[0, 'Beginner'], [1, 'Medium'], [2, 'Master']]],
  ['tiles', 'Tile set', [['neon', 'Neon'], ['after-dark', 'After Dark']]],
];

const CSS = `
.lobby{width:min(620px,94vw)}
.lobby .code{font:700 34px system-ui,sans-serif;letter-spacing:.12em;color:#ffe2a6}
.lobby .share{display:flex;gap:8px;margin:10px 0 4px}
.lobby .share input,.lobby .me-name input{flex:1;min-width:0;font:inherit;color:inherit;background:#0f1a15;border:1px solid #ffffff2e;border-radius:8px;padding:8px 10px}
.lobby .me-name{display:flex;gap:10px;align-items:center;margin:12px 0 0;color:#c9b48d}
.lobby .me-name input{max-width:240px}
.lobby ul{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.lobby li{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;border:1px solid #ffffff2e;border-radius:10px;padding:8px 12px;background:#0f1a15;min-height:52px}
.lobby li.me{border-color:#edbd79;background:#22301f}
.lobby li.asking{border-color:#e9b378;background:#2a2416}
.lobby li .w{font:700 24px system-ui,sans-serif;color:#e9b378;width:28px;text-align:center}
.lobby li .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lobby li .n.none{color:#a9b9af}
.lobby .tag{font-size:16px;border-radius:5px;padding:1px 7px;background:#ffffff1c;color:#d8e3d6;white-space:nowrap}
.lobby .tag.ok{background:#3c6b3a;color:#e6f6e2}.lobby .tag.host{background:#e9b378;color:#201a13;font-weight:700}.lobby .tag.away{background:#5b2b23;color:#ffd0c4}
.lobby li button{padding:5px 10px}
.lobby li .manage{flex-basis:100%;display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.lobby .rules{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.lobby .rules label{display:grid;gap:4px;color:#c9b48d}
.lobby select{font:inherit;color:#f2ebd8;background:#0f1a15;border:1px solid #ffffff2e;border-radius:8px;padding:8px}
.lobby select:disabled{opacity:.8}
.lobby .door{display:flex;gap:10px;align-items:center;margin-top:12px}
.lobby .door input{accent-color:#edbd79;width:18px;height:18px}
.lobby .note{min-height:24px;color:#ffd0c4}
.lobby .hint{color:#a9b9af}
.lobby .row{position:sticky;bottom:-22px;margin:8px -24px -22px;padding:12px 24px 18px;background:#15221c;border-top:1px solid #ffffff1c;align-items:center}
.lobby .row .gap{flex:1}
.lobby .note:empty{display:none}
#knock{position:fixed;z-index:8;left:50%;top:64px;transform:translateX(-50%);display:flex;gap:10px;align-items:center;max-width:94vw;background:#2a2416;color:#f3ecda;border:1px solid #e9b378;border-radius:12px;padding:8px 12px;box-shadow:0 8px 30px #000a}
#knock[hidden]{display:none}
#knock span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c !== null && c !== undefined && c !== false));
  return node;
}

function ensureStyle() {
  if (!document.getElementById('lobby-style')) document.head.append(el('style', { id: 'lobby-style', textContent: CSS }));
}

function rulesForm(rules, editable, onChange) {
  const box = el('div', { className: 'rules' });
  for (const [key, label, options] of RULE_FIELDS) {
    const select = el('select', { disabled: !editable, name: key });
    for (const [value, text] of options) select.append(el('option', { value: String(value), textContent: text, selected: rules[key] === value }));
    select.onchange = () => {
      const picked = options.find(o => String(o[0]) === select.value);
      if (picked) onChange({ [key]: picked[0] });
    };
    box.append(el('label', {}, label, select));
  }
  return box;
}

/**
 * The room around a table.
 * @param {{ send: (op: object) => void, link: string, fresh?: boolean, canRename?: boolean, onName?: (name: string) => void,
 *           onPlaying?: () => void, onRules?: (rules: object) => void }} opts
 *   fresh: this visitor has just made the room, so the link is copied for them straight away.
 *   keepOpen: the table runs in this browser (no game server), so the host is told to keep the page open.
 */
export function createLobbyUI({ send, link, fresh = false, canRename = false, keepOpen = false, onName, onPlaying, onRules }) {
  ensureStyle();
  const dlg = el('dialog', { className: 'lobby' });
  dlg.setAttribute('aria-label', 'Room');
  // Escape must not hide the only way forward; during a game the panel is optional and closes like any other.
  dlg.addEventListener('cancel', e => { if (!canClose()) e.preventDefault(); });
  document.body.append(dlg);
  const tools = document.querySelector('.tools');
  const pauseBtn = el('button', { type: 'button', hidden: true });
  const roomBtn = el('button', { type: 'button', hidden: true, textContent: 'Invite', onclick: () => { peek = true; render(); } });
  tools?.prepend(roomBtn, pauseBtn);
  // During a game the host hears a knock without the panel covering the table.
  const knock = el('div', { id: 'knock', hidden: true });
  knock.setAttribute('role', 'status');
  document.body.append(knock);
  // The name field outlives each redraw so typing is never interrupted.
  const nameInput = el('input', { maxLength: 20, autocomplete: 'nickname', enterKeyHint: 'done', placeholder: 'Your name' });
  nameInput.setAttribute('aria-label', 'Your name');
  let sentName = '';
  const sendName = () => {
    const name = nameInput.value.replace(/\s+/g, ' ').trim();
    if (!name || name === sentName) return;
    sentName = name;
    onName?.(name);
    send({ op: 'name', name });
  };
  nameInput.onchange = sendName;
  nameInput.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); sendName(); nameInput.blur(); } };

  let last = null;
  let moving = -1;              // host: the seat picked up to move
  let managing = -1;            // host: the seat whose controls are open
  let peek = false;             // the panel was opened by hand during a game
  let note = '';
  let copied = false;
  let copyHelp = false;          // the browser refused the clipboard: the link is selected to copy by hand
  let autoCopy = fresh;

  const canClose = () => !!last && last.state === 'playing' && last.you >= 0;

  async function copyLink(input) {
    copyHelp = false;
    try { await navigator.clipboard.writeText(link); copied = true; }
    catch {
      // Some browsers refuse the clipboard (in-app browsers, strict settings): try the older way, then ask for a manual copy.
      copied = false;
      try { input?.focus(); input?.select(); copied = document.execCommand('copy'); } catch { /* manual copy below */ }
      copyHelp = !copied && !!input;   // only after a press on the button, not the automatic copy of a new room
    }
    render();
    if (copyHelp) { const box = dlg.querySelector('.share input'); box?.focus(); box?.select(); }
  }

  function shareRow() {
    const input = el('input', { value: link, readOnly: true });
    input.setAttribute('aria-label', 'Link to this room');
    input.onfocus = () => input.select();
    const row = el('div', { className: 'share' }, input,
      el('button', { type: 'button', className: copied ? '' : 'primary', textContent: copied ? 'Copied' : 'Copy link', onclick: () => copyLink(input) }));
    // Phones: the system share sheet (Messages, WhatsApp, WeChat…).
    if (navigator.share && matchMedia('(pointer:coarse)').matches) {
      row.append(el('button', { type: 'button', textContent: 'Share', onclick: () => navigator.share({ title: 'Mahjong', text: 'Join my mahjong table', url: link }).catch(() => {}) }));
    }
    return row;
  }

  function seatRow(room, s, i) {
    const row = el('li', { className: i === room.you ? 'me' : '' });
    const label = s.kind === 'human' ? s.name : s.kind === 'bot' ? 'Bot' : 'Empty seat';
    row.append(el('span', { className: 'w', textContent: WIND[i], title: WIND_NAME[i] }),
      el('span', { className: 'n' + (s.kind === 'human' ? '' : ' none'), textContent: i === room.you ? `${label} (you)` : label }));
    if (s.host) row.append(el('span', { className: 'tag host', textContent: 'Host' }));
    if (s.kind === 'human' && !s.connected) row.append(el('span', { className: 'tag away', textContent: 'Away' }));
    else if (s.kind === 'human' && room.state === 'lobby') row.append(el('span', { className: 'tag' + (s.ready || s.host ? ' ok' : ''), textContent: s.ready || s.host ? 'Ready' : 'Not ready' }));
    const button = (text, onclick, to = row) => to.append(el('button', { type: 'button', textContent: text, onclick }));
    const inLobby = room.state === 'lobby';
    if (room.host && moving >= 0 && inLobby) {
      if (i === moving) button('Cancel', () => { moving = -1; render(); });
      else button('Put here', () => { send({ op: 'move', from: moving, to: i }); moving = -1; });
      return row;
    }
    // A seat to take: any free seat in the lobby; a bot's seat for someone arriving during a game.
    const free = s.kind !== 'human' && i !== room.you;
    if (free && !room.pending && (inLobby || (room.state === 'playing' && room.you < 0 && s.kind === 'bot'))) {
      button(room.you < 0 && s.kind === 'bot' && !inLobby ? 'Take this seat' : 'Sit here', () => send({ op: 'sit', seat: i }));
    }
    if (!room.host) return row;
    if (inLobby && s.kind === 'empty') button('Add bot', () => send({ op: 'bot', seat: i, add: true }));
    if (inLobby && s.kind === 'bot') button('Remove bot', () => send({ op: 'bot', seat: i, add: false }));
    if (s.kind === 'human' && i !== room.you && room.state !== 'finished') {
      const open = managing === i;
      const toggle = el('button', { type: 'button', textContent: open ? 'Done' : 'Manage', onclick: () => { managing = open ? -1 : i; render(); } });
      toggle.setAttribute('aria-expanded', String(open));
      row.append(toggle);
      if (open) {
        const more = el('div', { className: 'manage' });
        if (inLobby) button('Move', () => { moving = i; managing = -1; render(); }, more);
        button('Make host', () => { managing = -1; send({ op: 'host', seat: i }); }, more);
        button(inLobby ? 'Remove' : 'Remove (a bot takes over)', () => { managing = -1; send({ op: 'kick', seat: i }); }, more);
        row.append(more);
      }
    }
    return row;
  }

  function requestRows(room) {
    return room.requests.map(r => el('li', { className: 'asking' },
      el('span', { className: 'n', textContent: `${r.name} wants to join` }),
      el('button', { type: 'button', className: 'primary', textContent: 'Let in', onclick: () => send({ op: 'admit', key: r.key, ok: true }) }),
      el('button', { type: 'button', textContent: 'No', onclick: () => send({ op: 'admit', key: r.key, ok: false }) })));
  }

  function renderKnock(room) {
    const r = room.host && room.state === 'playing' && !dlg.open ? room.requests[0] : null;
    knock.hidden = !r;
    if (!r) return;
    knock.replaceChildren(el('span', { textContent: `${r.name} wants to join${room.requests.length > 1 ? ` (+${room.requests.length - 1})` : ''}` }),
      el('button', { type: 'button', className: 'primary', textContent: 'Let in', onclick: () => send({ op: 'admit', key: r.key, ok: true }) }),
      el('button', { type: 'button', textContent: 'No', onclick: () => send({ op: 'admit', key: r.key, ok: false }) }));
  }

  function render() {
    const room = last;
    if (!room) return;
    const waiting = room.you < 0;
    const playing = room.state === 'playing' && !waiting;
    const typing = document.activeElement === nameInput ? [nameInput.selectionStart, nameInput.selectionEnd] : null;

    pauseBtn.hidden = !(playing && room.host);
    roomBtn.hidden = !playing;
    if (playing) {
      pauseBtn.textContent = room.paused ? 'Resume game' : 'Pause after this hand';
      pauseBtn.setAttribute('aria-pressed', String(room.paused));
      pauseBtn.onclick = () => send({ op: 'pause', paused: !room.paused });
      roomBtn.textContent = room.requests.length ? `Invite (${room.requests.length})` : 'Invite';
      if (!peek) {
        if (dlg.open) dlg.close();
        renderKnock(room);
        return;
      }
    } else peek = false;

    dlg.replaceChildren();
    const noteEl = el('p', { className: 'note', textContent: note });
    noteEl.setAttribute('role', 'alert');
    dlg.append(el('h2', {}, 'Room ', el('span', { className: 'code', textContent: room.code })));

    if (room.pending) {
      dlg.append(el('p', { textContent: 'The host has been asked to let you in. You will be seated the moment they say yes.' }));
    } else if (waiting && room.state === 'playing') {
      dlg.append(el('p', { textContent: room.seats.some(s => s.kind === 'bot')
        ? 'A game is in progress. Take a bot\'s seat to join in now: you pick up its hand.'
        : 'This table is full and a game is in progress. You will get a seat if one opens or the host starts another game.' }));
    } else if (room.state === 'finished') {
      dlg.append(el('h3', { textContent: 'Final standings' }));
      const table = el('table');
      for (const s of room.standings ?? []) {
        table.append(el('tr', {}, el('td', { textContent: `${s.place}. ${s.name}${s.seat === room.you ? ' (you)' : ''}` }),
          el('td', { className: s.points > 0 ? 'plus' : s.points < 0 ? 'minus' : '', textContent: `${s.points > 0 ? '+' : ''}${s.points}` })));
      }
      dlg.append(table, el('p', { className: 'hint', textContent: room.host ? 'Play again keeps everyone in the same seats.' : 'Waiting for the host to start another game.' }));
    } else {
      dlg.append(el('p', { textContent: copied && fresh && room.state === 'lobby'
        ? 'The link is copied. Paste it to your friends: anyone who opens it makes a free account in a minute and sits down.'
        : 'Send this link to your friends. Anyone who opens it makes a free account in a minute and sits down. Bots take any seat left empty.' }), shareRow());
      if (copyHelp) dlg.append(el('p', { className: 'hint', textContent: `Your browser would not copy it for you. The link is selected: press ${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘C' : 'Ctrl+C'}, or press and hold it on a phone.` }));
    }

    if (keepOpen && room.state !== 'finished') dlg.append(el('p', { className: 'hint', textContent: 'This table runs in your browser. Keep this page open while your friends play.' }));
    if (canRename) {
      if (!typing && room.name && !/^Guest( \d+)?$/.test(room.name)) { nameInput.value = room.name; sentName = room.name; }
      dlg.append(el('label', { className: 'me-name' }, 'Your name', nameInput));
    }

    if (room.requests.length) dlg.append(el('h3', { textContent: 'Asking to join' }), el('ul', {}, ...requestRows(room)));
    dlg.append(el('h3', { textContent: room.watching ? `Seats · ${room.watching} watching` : 'Seats' }), el('ul', {}, ...room.seats.map((s, i) => seatRow(room, s, i))));

    if (room.state === 'lobby') {
      dlg.append(el('h3', { textContent: room.host ? 'Rules' : 'Rules (set by the host)' }), rulesForm(room.rules, room.host, rules => send({ op: 'rules', rules })));
      if (waiting && !room.pending) dlg.append(el('p', { className: 'hint', textContent: 'Every seat is taken. You can stay here in case one opens.' }));
    }
    if (room.host && room.state !== 'finished') {
      const box = el('input', { type: 'checkbox', checked: room.ask, onchange: () => send({ op: 'ask', on: box.checked }) });
      dlg.append(el('label', { className: 'door' }, box, 'Ask me before anyone new sits down'));
      const talk = el('input', { type: 'checkbox', checked: room.chat !== false, onchange: () => send({ op: 'chat', on: talk.checked }) });
      dlg.append(el('label', { className: 'door' }, talk, 'Let players chat in this room'));
    }

    const row = el('div', { className: 'row' });
    if (playing) {
      if (room.host) row.append(el('button', { type: 'button', textContent: 'End game', onclick: () => { peek = false; send({ op: 'stop' }); } }));
      row.append(el('span', { className: 'gap' }), el('button', { type: 'button', className: 'primary', textContent: 'Back to the table', onclick: () => { peek = false; render(); } }));
    } else {
      row.append(el('a', { href: './', textContent: 'Leave', className: 'hint', onclick: () => send({ op: 'leave' }) }));
      if (room.state === 'lobby' && !waiting) {
        if (room.host) row.append(el('button', { type: 'button', className: 'primary', textContent: 'Start game', onclick: () => send({ op: 'start' }) }));
        else {
          const ready = room.seats[room.you].ready;
          row.append(el('button', { type: 'button', className: ready ? '' : 'primary', textContent: ready ? 'Not ready' : 'I am ready', onclick: () => send({ op: 'ready', ready: !ready }) }));
        }
      }
      if (room.state === 'finished' && room.host) row.append(el('button', { type: 'button', className: 'primary', textContent: 'Play again', onclick: () => send({ op: 'again' }) }));
    }
    dlg.append(noteEl, row);
    if (!dlg.open) {
      for (const open of document.querySelectorAll('dialog[open]')) if (open !== dlg) open.close();
      dlg.showModal();
      // A newcomer who has not said who they are starts in the name field.
      if (canRename && !sentName && !waiting && room.state === 'lobby') nameInput.focus();
    }
    if (typing) { nameInput.focus(); try { nameInput.setSelectionRange(typing[0], typing[1]); } catch { /* not a text field state */ } }
    renderKnock(room);
    if (autoCopy && room.state === 'lobby') { autoCopy = false; void copyLink(null); }
  }

  dlg.addEventListener('close', () => { if (peek) { peek = false; if (last) renderKnock(last); } });

  return {
    get room() { return last; },
    update(room) {
      const was = last?.state;
      if (!last) onRules?.(room.rules);
      last = room;
      note = '';
      if (room.state !== 'lobby') moving = -1;
      if (managing >= 0 && room.seats[managing].kind !== 'human') managing = -1;
      render();
      if (room.state === 'playing' && was !== 'playing') onPlaying?.();
    },
    error(message) { note = message; if (last && canClose() && !dlg.open) peek = true; render(); },
  };
}

/**
 * Make a room in one request. A text/plain body with no Authorization header needs no CORS preflight.
 * @param {{ api: string, token?: string, name?: string, rules?: object }} opts  token '' = ask for a guest pass
 * @returns {Promise<{ code: string, token?: string, name?: string }>}
 */
export async function createRoom({ api, token = '', name = '', rules = {} }) {
  let res;
  try {
    res = await fetch(`${api}/rooms`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ rules, name, ...(token ? { token } : {}) }) });
  } catch { throw new Error('Could not reach the game server. Check your connection and try again.'); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.code) throw Object.assign(new Error(body.message || 'The room could not be made. Try again in a moment.'), { code: body.error });
  return body;
}

/** Tournament standings: opens by itself between rounds and at the end; a toolbar button brings it back during play. */
export function createTournamentUI() {
  ensureStyle();
  const dlg = el('dialog', { className: 'lobby' });
  dlg.setAttribute('aria-label', 'Tournament standings');
  document.body.append(dlg);
  const button = el('button', { type: 'button', textContent: 'Standings', onclick: () => { render(); if (!dlg.open) dlg.showModal(); } });
  document.querySelector('.tools')?.prepend(button);
  let last = null;
  let endsAt = 0;
  let tick = null;

  const clock = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const WINDS = ['East', 'South', 'West', 'North'];

  function headline(t) {
    if (t.state === 'cancelled') return 'This event was cancelled: too few players checked in. Paid entries are refunded.';
    if (t.state === 'done') return t.you ? `Finished. You placed ${t.you.place} of ${t.players}.` : 'Finished.';
    if (t.state === 'arena') {
      const a = t.arena ?? {};
      const left = endsAt - Date.now();
      if (t.table !== null) return `You are at table ${t.table}, ${WINDS[t.seat]} seat. New matches start for another ${clock(left)}.`;
      if (!a.entered) return left > 0 ? 'You are watching. Join from the tournaments page to play; joining is open for another ' + clock(left) + '.' : 'You are watching. Joining has closed.';
      if (left <= 0) return 'No more matches start now. The standings are final when the last tables finish.';
      return `Finding your next table… New matches start for another ${clock(left)}.`;
    }
    if (t.state === 'break') return `Round ${t.round} is over. ${t.round >= t.rounds ? 'The final table' : `Round ${t.round + 1}`} starts in ${clock(endsAt - Date.now())}.`;
    const where = t.table !== null ? ` You are at table ${t.table}, ${WINDS[t.seat]} seat.` : t.you ? ' Your table has finished; waiting for the others.' : '';
    return (t.state === 'final' ? 'Final table.' : `Round ${t.round} of ${t.rounds}.`) + where;
  }

  function render() {
    const t = last;
    if (!t) return;
    const table = el('table');
    const line = (r, i) => el('tr', { className: r.you ? 'total' : '' }, el('td', { textContent: `${i ?? r.place}. ${r.name}${r.rating ? ` (${r.rating})` : ''}${r.fire ? ' 🔥' : ''}${r.you ? ' (you)' : ''}` }),
      el('td', { textContent: `${r.points} pts${r.matches !== undefined ? ` · ${r.matches} played` : ''} · ${r.raw > 0 ? '+' : ''}${r.raw}${r.prize ? ` · $${(r.prize / 100).toFixed(2)}` : ''}` }));
    t.top.forEach((r, i) => table.append(line(r, i + 1)));
    if (t.you && !t.top.some(r => r.you)) table.append(el('tr', {}, el('td', { textContent: '…' }), el('td')), line(t.you));
    const status = el('p', { textContent: headline(t) });
    status.setAttribute('role', 'status');
    const mine = t.myRating ? el('p', { className: 'my-rating', textContent: `Your rating: ${t.myRating.label}${t.myRating.change ? ` (${t.myRating.change > 0 ? '+' : ''}${t.myRating.change} last match)` : ''}` }) : null;
    dlg.replaceChildren(el('h2', { textContent: t.name }), status, ...(mine ? [mine] : []),
      el('h3', { textContent: t.state === 'done' ? 'Final places' : 'Standings' }), table,
      el('p', { className: 'hint', textContent: t.arena
        ? `Points: 4 for first in a match, 2 for second, 1 for third. After two firsts in a row, each further first counts double (🔥). Play ${t.arena.minMatches} matches to be eligible for prizes. The last number is raw points.`
        : 'Points: 4 for first at your table each round, 2 for second, 1 for third. The second number is raw points.' }),
      el('div', { className: 'row' }, el('button', { type: 'button', textContent: 'Close', onclick: () => dlg.close() })));
  }

  return {
    update(t) {
      const was = last;
      last = t;
      endsAt = Date.now() + (t.state === 'arena' ? t.arena?.joinInMs ?? 0 : t.nextInMs ?? 0);
      clearInterval(tick);
      if (t.state === 'break' || t.state === 'arena') tick = setInterval(() => { if (dlg.open) render(); }, 1000);
      render();
      const resting = t.state === 'break' || t.state === 'done' || t.state === 'cancelled';
      // Open when play stops; get out of the way when a new round begins.
      if (resting && (!was || was.state !== t.state) && !dlg.open) {
        for (const open of document.querySelectorAll('dialog[open]')) open.close();
        dlg.showModal();
      } else if (!resting && was && was.round !== t.round && dlg.open) dlg.close();
      // Arena: the standings come up between your matches and get out of the way when you are seated again.
      if (t.state === 'arena') {
        const seated = t.table !== null, wasSeated = !!was && was.table !== null;
        // (A few seconds late after a match, so the last hand's result can be read first.)
        const show = () => { if (last?.state === 'arena' && last.table === null && !dlg.open) { for (const open of document.querySelectorAll('dialog[open]')) open.close(); render(); dlg.showModal(); } };
        if (!seated && !was) show();
        else if (!seated && wasSeated) setTimeout(show, 6000);
        else if (seated && !wasSeated && dlg.open) dlg.close();
      }
    },
  };
}
