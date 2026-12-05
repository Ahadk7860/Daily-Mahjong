// Rooms with friends: the lobby sheet (seats, rules, ready, start), the
// "table is full" wait, the end-of-session standings, and the sheet that makes
// a new room. Loaded only when the page is used online. Everything a player
// typed (names) goes in as text, never as markup.

const WIND = ['東', '南', '西', '北'];
const WIND_NAME = ['East', 'South', 'West', 'North'];
const RULE_FIELDS = [
  ['minFaan', 'Winning hand minimum', [[3, '3 faan (classic)'], [1, '1 faan (easier)'], [0, 'No minimum']]],
  ['hands', 'Length', [[4, '4 hands'], [8, '8 hands'], [16, '16 hands']]],
  ['speed', 'Turn time', [['fast', '10 seconds'], ['normal', '20 seconds'], ['slow', '40 seconds']]],
  ['botLevel', 'Bots', [[1, 'Sharp'], [0, 'Relaxed']]],
  ['tiles', 'Tile set', [['neon', 'Neon'], ['after-dark', 'After Dark']]],
];

const CSS = `
.lobby{width:min(620px,94vw)}
.lobby .code{font:34px Instrument,Georgia,serif;letter-spacing:.12em;color:#ffe2a6}
.lobby .share{display:flex;gap:8px;margin:10px 0 4px}
.lobby .share input{flex:1;min-width:0;font:inherit;color:inherit;background:#0f1a15;border:1px solid #ffffff2e;border-radius:8px;padding:8px 10px}
.lobby ul{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.lobby li{display:flex;align-items:center;gap:10px;border:1px solid #ffffff2e;border-radius:10px;padding:8px 12px;background:#0f1a15;min-height:52px}
.lobby li.me{border-color:#edbd79;background:#22301f}
.lobby li .w{font:24px Instrument,Georgia,serif;color:#e9b378;width:28px;text-align:center}
.lobby li .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lobby li .n.none{color:#a9b9af}
.lobby .tag{font-size:16px;border-radius:5px;padding:1px 7px;background:#ffffff1c;color:#d8e3d6;white-space:nowrap}
.lobby .tag.ok{background:#3c6b3a;color:#e6f6e2}.lobby .tag.host{background:#e9b378;color:#201a13;font-weight:700}.lobby .tag.away{background:#5b2b23;color:#ffd0c4}
.lobby li button{padding:5px 10px}
.lobby .rules{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.lobby .rules label{display:grid;gap:4px;color:#c9b48d}
.lobby select{font:inherit;color:#f2ebd8;background:#0f1a15;border:1px solid #ffffff2e;border-radius:8px;padding:8px}
.lobby select:disabled{opacity:.8}
.lobby .note{min-height:24px;color:#ffd0c4}
.lobby .hint{color:#a9b9af}
.lobby .row{position:sticky;bottom:-22px;margin:8px -24px -22px;padding:12px 24px 18px;background:#15221c;border-top:1px solid #ffffff1c;align-items:center}
.lobby .note:empty{display:none}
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
 * The lobby around a table.
 * @param {{ send: (op: object) => void, link: string, onPlaying?: () => void, onRules?: (rules: object) => void }} opts
 */
export function createLobbyUI({ send, link, onPlaying, onRules }) {
  ensureStyle();
  const dlg = el('dialog', { className: 'lobby' });
  dlg.setAttribute('aria-label', 'Room');
  dlg.addEventListener('cancel', e => e.preventDefault());       // Escape must not hide the only way forward
  document.body.append(dlg);
  const pauseBtn = el('button', { type: 'button', hidden: true });
  document.querySelector('.tools')?.prepend(pauseBtn);
  let last = null;
  let moving = -1;              // host: the seat picked up to move
  let note = '';
  let copied = false;

  function seatRow(room, s, i) {
    const row = el('li', { className: i === room.you ? 'me' : '' });
    const label = s.kind === 'human' ? s.name : s.kind === 'bot' ? 'Bot' : 'Empty seat';
    row.append(el('span', { className: 'w', textContent: WIND[i], title: WIND_NAME[i] }),
      el('span', { className: 'n' + (s.kind === 'human' ? '' : ' none'), textContent: i === room.you ? `${label} (you)` : label }));
    if (s.host) row.append(el('span', { className: 'tag host', textContent: 'Host' }));
    if (s.kind === 'human' && !s.connected) row.append(el('span', { className: 'tag away', textContent: 'Away' }));
    else if (s.kind === 'human' && room.state === 'lobby') row.append(el('span', { className: 'tag' + (s.ready || s.host ? ' ok' : ''), textContent: s.ready || s.host ? 'Ready' : 'Not ready' }));
    if (room.state !== 'lobby') return row;
    const button = (text, onclick) => row.append(el('button', { type: 'button', textContent: text, onclick }));
    if (room.host && moving >= 0) {
      if (i === moving) button('Cancel', () => { moving = -1; render(); });
      else button('Put here', () => { send({ op: 'move', from: moving, to: i }); moving = -1; });
      return row;
    }
    if (s.kind !== 'human' && i !== room.you) button('Sit here', () => send({ op: 'sit', seat: i }));
    if (room.host) {
      if (s.kind === 'empty') button('Add bot', () => send({ op: 'bot', seat: i, add: true }));
      if (s.kind === 'bot') button('Remove bot', () => send({ op: 'bot', seat: i, add: false }));
      if (s.kind === 'human' && i !== room.you) button('Move', () => { moving = i; render(); });
    }
    return row;
  }

  function render() {
    const room = last;
    if (!room) return;
    const waiting = room.you < 0;
    dlg.replaceChildren();
    const noteEl = el('p', { className: 'note', textContent: note });
    noteEl.setAttribute('role', 'alert');

    if (room.state === 'playing' && !waiting) {
      if (dlg.open) dlg.close();
      pauseBtn.hidden = !room.host;
      pauseBtn.textContent = room.paused ? 'Resume game' : 'Pause after this hand';
      pauseBtn.setAttribute('aria-pressed', String(room.paused));
      pauseBtn.onclick = () => send({ op: 'pause', paused: !room.paused });
      return;
    }
    pauseBtn.hidden = true;

    dlg.append(el('h2', {}, 'Room ', el('span', { className: 'code', textContent: room.code })));
    if (waiting && room.state !== 'lobby') {
      dlg.append(el('p', { textContent: 'This table is full and a game is in progress. You will get a seat if the host starts another game.' }));
    } else if (room.state === 'finished') {
      dlg.append(el('h3', { textContent: 'Final standings' }));
      const table = el('table');
      for (const s of room.standings ?? []) {
        table.append(el('tr', {}, el('td', { textContent: `${s.place}. ${s.name}${s.seat === room.you ? ' (you)' : ''}` }),
          el('td', { className: s.points > 0 ? 'plus' : s.points < 0 ? 'minus' : '', textContent: `${s.points > 0 ? '+' : ''}${s.points}` })));
      }
      dlg.append(table, el('p', { className: 'hint', textContent: room.host ? 'Play again keeps everyone in the same seats.' : 'Waiting for the host to start another game.' }));
    } else {
      const input = el('input', { value: link, readOnly: true });
      input.setAttribute('aria-label', 'Link to this room');
      input.onfocus = () => input.select();
      const copy = el('button', { type: 'button', textContent: copied ? 'Copied' : 'Copy link', onclick: async () => {
        try { await navigator.clipboard.writeText(link); copied = true; } catch { input.focus(); }
        render();
      } });
      dlg.append(el('p', { textContent: 'Send this link to up to three friends. Bots take any seat left empty.' }), el('div', { className: 'share' }, input, copy));
    }

    if (room.state === 'lobby' || !waiting) {
      dlg.append(el('h3', { textContent: 'Seats' }), el('ul', {}, ...room.seats.map((s, i) => seatRow(room, s, i))));
    }
    if (room.state === 'lobby') {
      dlg.append(el('h3', { textContent: room.host ? 'Rules' : 'Rules (set by the host)' }), rulesForm(room.rules, room.host, rules => send({ op: 'rules', rules })));
      if (waiting) dlg.append(el('p', { className: 'hint', textContent: 'Every seat is taken. You can stay here in case one opens.' }));
    }

    const row = el('div', { className: 'row' });
    row.append(el('a', { href: './', textContent: 'Leave', className: 'hint', onclick: () => send({ op: 'leave' }) }));
    if (room.state === 'lobby' && !waiting) {
      if (room.host) row.append(el('button', { type: 'button', className: 'primary', textContent: 'Start game', onclick: () => send({ op: 'start' }) }));
      else {
        const ready = room.seats[room.you].ready;
        row.append(el('button', { type: 'button', className: ready ? '' : 'primary', textContent: ready ? 'Not ready' : 'I am ready', onclick: () => send({ op: 'ready', ready: !ready }) }));
      }
    }
    if (room.state === 'finished' && room.host) row.append(el('button', { type: 'button', className: 'primary', textContent: 'Play again', onclick: () => send({ op: 'again' }) }));
    dlg.append(noteEl, row);
    if (!dlg.open) {
      for (const open of document.querySelectorAll('dialog[open]')) if (open !== dlg) open.close();
      dlg.showModal();
    }
  }

  return {
    get room() { return last; },
    update(room) {
      const was = last?.state;
      if (!last) onRules?.(room.rules);
      last = room;
      note = '';
      if (room.state !== 'lobby') moving = -1;
      render();
      if (room.state === 'playing' && was !== 'playing') onPlaying?.();
    },
    error(message) { note = message; render(); },
  };
}

/** The sheet that makes a new room. Resolves with the room code, or null if closed. */
export function openCreateDialog({ api, token, defaults = {} }) {
  ensureStyle();
  return new Promise(resolve => {
    const rules = { minFaan: 3, hands: 8, speed: 'normal', botLevel: 1, tiles: 'neon', ...defaults };
    const dlg = el('dialog', { className: 'lobby' });
    const note = el('p', { className: 'note' });
    note.setAttribute('role', 'alert');
    const create = el('button', { type: 'button', className: 'primary', textContent: 'Create room' });
    const done = code => { dlg.close(); dlg.remove(); resolve(code); };
    create.onclick = async () => {
      create.disabled = true;
      note.textContent = '';
      try {
        const res = await fetch(`${api}/rooms`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await token()}` }, body: JSON.stringify(rules) });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.code) throw new Error(body.message || 'The room could not be made. Try again in a moment.');
        done(body.code);
      } catch (e) {
        note.textContent = e instanceof TypeError ? 'Could not reach the game server. Check your connection and try again.' : e.message;
        create.disabled = false;
      }
    };
    dlg.append(el('h2', { textContent: 'Play with friends' }),
      el('p', { textContent: 'Make a room, send the link to your friends, and start when everyone is in. Bots fill empty seats.' }),
      el('h3', { textContent: 'Rules' }), rulesForm(rules, true, change => Object.assign(rules, change)),
      note, el('div', { className: 'row' }, el('button', { type: 'button', textContent: 'Cancel', onclick: () => done(null) }), create));
    dlg.addEventListener('cancel', e => { e.preventDefault(); done(null); });
    document.body.append(dlg);
    dlg.showModal();
  });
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
    if (t.state === 'break') return `Round ${t.round} is over. ${t.round >= t.rounds ? 'The final table' : `Round ${t.round + 1}`} starts in ${clock(endsAt - Date.now())}.`;
    const where = t.table !== null ? ` You are at table ${t.table}, ${WINDS[t.seat]} seat.` : t.you ? ' Your table has finished; waiting for the others.' : '';
    return (t.state === 'final' ? 'Final table.' : `Round ${t.round} of ${t.rounds}.`) + where;
  }

  function render() {
    const t = last;
    if (!t) return;
    const table = el('table');
    const line = r => el('tr', { className: r.you ? 'total' : '' }, el('td', { textContent: `${r.place}. ${r.name}${r.you ? ' (you)' : ''}` }),
      el('td', { textContent: `${r.points} pts · ${r.raw > 0 ? '+' : ''}${r.raw}${r.prize ? ` · $${(r.prize / 100).toFixed(2)}` : ''}` }));
    for (const r of t.top) table.append(line(r));
    if (t.you && !t.top.some(r => r.you)) table.append(el('tr', {}, el('td', { textContent: '…' }), el('td')), line(t.you));
    const status = el('p', { textContent: headline(t) });
    status.setAttribute('role', 'status');
    dlg.replaceChildren(el('h2', { textContent: t.name }), status,
      el('h3', { textContent: t.state === 'done' ? 'Final places' : 'Standings' }), table,
      el('p', { className: 'hint', textContent: 'Points: 4 for first at your table each round, 2 for second, 1 for third. The second number is raw points.' }),
      el('div', { className: 'row' }, el('button', { type: 'button', textContent: 'Close', onclick: () => dlg.close() })));
  }

  return {
    update(t) {
      const was = last;
      last = t;
      endsAt = Date.now() + (t.nextInMs ?? 0);
      clearInterval(tick);
      if (t.state === 'break') tick = setInterval(render, 1000);
      render();
      const resting = t.state === 'break' || t.state === 'done' || t.state === 'cancelled';
      // Open when play stops; get out of the way when a new round begins.
      if (resting && (!was || was.state !== t.state) && !dlg.open) {
        for (const open of document.querySelectorAll('dialog[open]')) open.close();
        dlg.showModal();
      } else if (!resting && was && was.round !== t.round && dlg.open) dlg.close();
    },
  };
}
