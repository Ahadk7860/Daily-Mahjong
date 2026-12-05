// Controller for the 3D table: runs a hand through the rules engine, asks the
// bots or the player for each decision, and tells the view what changed.
// Test switches: ?auto=1 (a bot plays your seat) ?speed=0 (no pauses) ?seed=7 ?hands=5
import { Game, kindOf, kindName, mulberry32, WINDS, WIND_CHARS, PAY } from '../rules/engine.js';
import { decideSelf, decideClaim } from '../rules/bot.js';
import { TableView, TILE_SETS, LAYOUTS } from './scene.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const AUTO = params.has('auto');
const SPEED = params.has('speed') ? Number(params.get('speed')) : 1;
const MAX_HANDS = Number(params.get('hands') || 0);
const STOP_AT = Number(params.get('stopAt') || 0);   // freeze after this many discards (for screenshots)
const HUMAN = 1;
const NAMES = ['Jo', 'You', 'Leon', 'May'];
const sound = { play: (...a) => { try { if (typeof tableSound !== 'undefined') tableSound.play(...a); } catch { /* sound is optional */ } } };

const audit = window.__audit = { hands: 0, results: [], errors: [], done: false };
function fail(e) {
  audit.errors.push(String(e && e.stack || e));
  const box = $('error');
  box.textContent = 'Something went wrong: ' + (e && e.message || e);
  box.style.display = 'block';
  console.error(e);
}
window.addEventListener('error', e => fail(e.error || e.message));
window.addEventListener('unhandledrejection', e => { if (!(e.reason instanceof Cancelled)) fail(e.reason); });

const settings = { tiles: 'neon', layout: 'render', faan: 3, skill: 1 };
try { Object.assign(settings, JSON.parse(localStorage.getItem('mahjong3d') || '{}')); } catch { /* storage may be unavailable */ }
for (const k of ['tiles', 'layout', 'faan', 'skill']) if (params.has(k)) settings[k] = k === 'tiles' || k === 'layout' ? params.get(k) : Number(params.get(k));
if (!TILE_SETS[settings.tiles]) settings.tiles = 'neon';
if (!LAYOUTS[settings.layout]) settings.layout = 'render';
const save = () => { try { localStorage.setItem('mahjong3d', JSON.stringify(settings)); } catch { /* ignore */ } };

class Cancelled extends Error {}
let run = 0;
let ticks = 0;
const pause = ms => new Promise((resolve, reject) => {
  const id = run;
  // With ?speed=0 most pauses resolve at once; every 40th yields so the page can still paint.
  if (SPEED === 0 && ++ticks % 40) { resolve(); return; }
  setTimeout(() => (id === run ? resolve() : reject(new Cancelled())), ms * SPEED);
});

const view = new TableView($('stage'), { instant: SPEED === 0 });
view.setLayout(settings.layout);
let game = null;
const ui = { selected: null, hover: null, reveal: false };
let pending = null;            // the decision the table is waiting on from the player
let timerId = 0;

function name(p, possessive) {
  if (p === HUMAN) return possessive ? 'your' : 'You';
  return NAMES[p] + (possessive ? '’s' : '');
}
const setStatus = text => { $('status').textContent = text; };

function callout(text, sub) {
  const el = $('callout');
  el.innerHTML = '';
  el.append(text);
  if (sub) { const s = document.createElement('small'); s.textContent = sub; el.append(s); }
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
}

function setActions(buttons) {
  $('actions').replaceChildren(...buttons.map(b => {
    const el = document.createElement('button');
    el.type = 'button'; el.textContent = b.label; el.disabled = !!b.disabled;
    if (b.primary) el.className = 'primary';
    if (b.id) el.id = b.id;
    el.onclick = b.onClick;
    return el;
  }));
}

function stopTimer() { clearTimeout(timerId); $('timer').style.visibility = 'hidden'; }
function startTimer(ms, onDone) {
  stopTimer();
  const bar = $('timer').firstElementChild;
  $('timer').style.visibility = 'visible';
  bar.style.transition = 'none'; bar.style.transform = 'scaleX(1)'; void bar.offsetWidth;
  bar.style.transition = `transform ${ms}ms linear`; bar.style.transform = 'scaleX(0)';
  timerId = setTimeout(onDone, ms);
}

function sortedHand() {
  const jd = game.justDrew && game.justDrew.p === HUMAN ? game.justDrew.uid : null;
  const hand = game.hands[HUMAN].filter(u => u !== jd).sort((a, b) => kindOf(a) - kindOf(b) || a - b);
  return { hand, drawn: jd };
}

function hud() {
  if (!game || !game.wall) return;
  const streak = game.streak ? ` · dealer streak ${game.streak}` : '';
  $('round').textContent = `${WINDS[game.roundWind]} round · Hand ${game.handInRound}${streak}`;
  $('wall').textContent = `Wall ${game.wall.length}`;
  for (const el of document.querySelectorAll('.seat')) {
    const p = Number(el.dataset.seat), w = game.seatWind(p);
    const score = game.scores[p];
    el.innerHTML = `<b>${WIND_CHARS[w]}</b> ${NAMES[p]} <small>${WINDS[w]}</small>${p === game.dealer ? ' <em>Dealer</em>' : ''} <span class="score">${score > 0 ? '+' : ''}${score}</span>`;
    el.classList.toggle('active', game.phase !== 'over' && game.phase !== 'deal' && game.phase !== 'flowers' && game.turn === p);
  }
  // The flat rack shown on narrow screens mirrors the standing hand.
  const rack = $('rack');
  const { hand, drawn } = sortedHand();
  const canPick = pending && pending.kind === 'turn';
  rack.replaceChildren(...[...hand, ...(drawn !== null ? [drawn] : [])].map(uid => {
    const b = document.createElement('button');
    b.type = 'button'; b.disabled = !canPick;
    b.setAttribute('aria-pressed', String(uid === ui.selected));
    b.setAttribute('aria-label', kindName(kindOf(uid)));
    if (uid === drawn) b.className = 'drawn';
    const img = document.createElement('img'); img.src = view.tileImage(kindOf(uid)); img.alt = '';
    b.append(img);
    b.onclick = () => tileClicked(uid);
    return b;
  }));
}

function refresh(extra) {
  view.sync(game, extra ? { ...ui, ...extra } : ui);
  hud();
}

// ---- Player input ----
function ask(kind, setup) {
  return new Promise((resolve, reject) => {
    const id = run;
    pending = { kind, resolve: v => { if (id !== run) return; pending = null; stopTimer(); setActions([]); resolve(v); }, reject };
    setup(pending.resolve);
    hud();
  });
}

function tileClicked(uid) {
  if (!pending || pending.kind !== 'turn' || !game.hands[HUMAN].includes(uid)) return;
  if (ui.selected === uid) { pending.resolve({ type: 'discard', uid }); return; }
  ui.selected = uid;
  sound.play('select');
  refresh();
  const btn = $('discard');
  if (btn) { btn.disabled = false; btn.textContent = `Discard ${kindName(kindOf(uid))}`; }
}
view.onTileClick = tileClicked;
view.onHover = uid => { ui.hover = pending && pending.kind === 'turn' ? uid : null; if (game && game.wall) view.sync(game, ui); };

window.addEventListener('keydown', e => {
  if (!pending || document.querySelector('dialog[open]')) return;
  if (pending.kind === 'turn') {
    const { hand, drawn } = sortedHand();
    const order = drawn !== null ? [...hand, drawn] : hand;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const i = order.indexOf(ui.selected);
      const next = i < 0 ? (e.key === 'ArrowLeft' ? order.length - 1 : 0) : (i + (e.key === 'ArrowLeft' ? -1 : 1) + order.length) % order.length;
      tileClicked(order[next]); e.preventDefault();
    } else if ((e.key === 'Enter' || e.key === ' ') && ui.selected !== null && document.activeElement.tagName !== 'BUTTON') {
      pending.resolve({ type: 'discard', uid: ui.selected }); e.preventDefault();
    }
  } else if (pending.kind === 'claim' && e.key === 'Escape') pending.resolve({ type: 'pass' });
});

function humanTurn() {
  const opts = game.selfOptions(HUMAN);
  return ask('turn', resolve => {
    ui.selected = null;
    const buttons = [];
    if (opts.win) buttons.push({ label: `Win · ${opts.win.faan} faan`, primary: true, onClick: () => resolve({ type: 'win' }) });
    for (const k of opts.kongs) buttons.push({ label: `Kong ${kindName(k.kind)}`, onClick: () => resolve({ type: 'kong', kind: k.kind }) });
    buttons.push({ id: 'discard', label: 'Discard', primary: !opts.win, disabled: true, onClick: () => ui.selected !== null && resolve({ type: 'discard', uid: ui.selected }) });
    setActions(buttons);
    if (opts.win) setStatus('Your hand is complete. Declare the win, or keep playing.');
    else if (opts.complete) setStatus(`Your hand is complete but scores ${opts.complete.faan} faan; this table needs ${game.minFaan}. Discard to keep building.`);
    else setStatus('Your turn. Pick a tile, then click it again to discard.');
  });
}

function humanClaim(o, claim) {
  const kind = kindOf(claim.uid);
  return ask('claim', resolve => {
    const buttons = [];
    if (o.win) buttons.push({ label: `Win · ${o.win.faan} faan`, primary: true, onClick: () => resolve({ type: 'win' }) });
    if (o.kong) buttons.push({ label: 'Kong', primary: !o.win, onClick: () => resolve({ type: 'kong' }) });
    if (o.pung) buttons.push({ label: 'Pung', primary: !o.win, onClick: () => resolve({ type: 'pung' }) });
    for (const kinds of o.chows || []) {
      const run3 = [...kinds, kind].sort((a, b) => a - b).map(k => (k % 9) + 1).join('-');
      buttons.push({ label: `Chow ${run3}`, primary: !o.win, onClick: () => resolve({ type: 'chow', kinds }) });
    }
    buttons.push({ label: 'Pass', onClick: () => resolve({ type: 'pass' }) });
    setActions(buttons);
    setStatus(claim.kind === 'rob'
      ? `${name(claim.from)} added a fourth ${kindName(kind)} to a pung. You can rob it to win.`
      : `${name(claim.from)} discarded ${kindName(kind)}. Claim it?`);
    startTimer(10000, () => resolve({ type: 'pass' }));
  });
}

// ---- One hand ----
const skillOf = p => (p === HUMAN ? 1 : settings.skill);
const CLAIM_WORDS = { pung: ['碰', 'Pung'], kong: ['槓', 'Kong'], chow: ['上', 'Chow'] };

async function step() {
  if (STOP_AT && game.discardCount >= STOP_AT && game.phase !== 'claim') { audit.stopped = true; await new Promise(() => {}); }
  if (game.phase === 'draw') {
    const p = game.turn;
    const ev = game.drawStep();
    if (ev.type === 'exhausted') return;
    refresh();
    if (ev.type === 'flower') {
      sound.play('land');
      setStatus(`${name(p)} drew ${kindName(kindOf(ev.uid))} and take${p === HUMAN ? '' : 's'} a replacement from the end of the wall.`);
      await pause(520);
      return;
    }
    if (p === HUMAN) sound.play('lift'); else setStatus(`${NAMES[p]} draws…`);
    await pause(p === HUMAN ? 240 : 420);
    return;
  }
  if (game.phase === 'discard') {
    const p = game.turn;
    let act;
    if (p === HUMAN && !AUTO) act = await humanTurn();
    else { await pause(p === HUMAN ? 200 : 520); act = decideSelf(game, p, skillOf(p)); }
    if (act.type === 'win') { game.declareSelfWin(p); return; }
    if (act.type === 'kong') {
      game.declareKong(p, act.kind);
      ui.selected = null;
      callout('槓', `${name(p)} declare${p === HUMAN ? '' : 's'} a kong of ${kindName(act.kind)}`);
      sound.play('claim');
      refresh();
      await pause(750);
      return;
    }
    const kind = kindOf(act.uid);
    game.discard(p, act.uid);
    ui.selected = null; ui.hover = null;
    sound.play('discard', p !== HUMAN);
    refresh();
    setStatus(`${name(p)} discarded ${kindName(kind)}.`);
    await pause(p === HUMAN ? 260 : 380);
    return;
  }
  if (game.phase === 'claim') {
    const claim = game.claim;
    const decisions = [];
    for (let q = 0; q < 4; q++) if (q !== HUMAN && claim.options[q]) decisions[q] = decideClaim(game, q, skillOf(q));
    const mine = claim.options[HUMAN];
    if (mine) {
      if (AUTO) decisions[HUMAN] = decideClaim(game, HUMAN, 1);
      else {
        // No prompt when a bot's win outranks everything the player could claim.
        const botWins = decisions.some((d, q) => q !== HUMAN && d && d.type === 'win');
        if (mine.win || !botWins) decisions[HUMAN] = await humanClaim(mine, claim);
      }
    }
    const res = game.resolveClaims(decisions);
    if (CLAIM_WORDS[res.type]) {
      const [zh, en] = CLAIM_WORDS[res.type];
      callout(zh, `${name(res.q)} ${res.q === HUMAN ? 'call' : 'calls'} ${en} on ${kindName(kindOf(claim.uid))}`);
      setStatus(`${name(res.q)} claimed ${kindName(kindOf(claim.uid))} for a ${en.toLowerCase()}.`);
      sound.play('claim');
      refresh();
      await pause(820);
    } else refresh();
  }
}

async function playHand() {
  ui.selected = null; ui.hover = null; ui.reveal = false;
  setActions([]);
  for (const d of view.dice) d.mesh.visible = false;
  refresh({ stagger: SPEED ? 5 : 0 });
  setStatus('Shuffling and building the four walls…');
  sound.play('deal');
  await pause(1500);
  view.rollDice(game.dice, game.dealer);
  setStatus(`${name(game.dealer)} roll${game.dealer === HUMAN ? '' : 's'} ${game.dice.join(' + ')} = ${game.diceTotal}. The wall breaks in front of ${name(game.breakWall) === 'You' ? 'you' : name(game.breakWall)}.`);
  await pause(1500);
  setStatus('Dealing 13 tiles each, 14 to the dealer…');
  while (game.phase === 'deal') { game.dealStep(); refresh(); sound.play('land'); await pause(130); }
  await pause(300);
  let ev;
  while ((ev = game.flowerStep())) {
    refresh();
    sound.play('land');
    setStatus(`${name(ev.p)} show${ev.p === HUMAN ? '' : 's'} ${kindName(kindOf(ev.flower))} and take${ev.p === HUMAN ? '' : 's'} a replacement.`);
    await pause(460);
  }
  refresh();
  if (view.layout.wall.regroup) { setStatus('The walls are pushed in to the middle.'); await pause(650); }
  while (game.phase !== 'over') await step();
}

function tileImg(uid, cls) {
  const img = document.createElement('img');
  img.src = view.tileImage(kindOf(uid)); img.alt = kindName(kindOf(uid));
  if (cls) img.className = cls;
  return img;
}

function showResult() {
  const r = game.result, body = $('resultBody');
  body.innerHTML = '';
  const h = document.createElement('h2'), sub = document.createElement('p');
  body.append(h, sub);
  if (r.type === 'draw') {
    h.textContent = 'Drawn hand';
    sub.textContent = `The wall ran out with no winner. No points change hands and ${name(game.dealer)} keep${game.dealer === HUMAN ? '' : 's'} the deal.`;
  } else {
    const w = r.winner;
    h.textContent = w === HUMAN ? 'You win!' : `${NAMES[w]} wins`;
    sub.textContent = r.selfDraw ? `Self-drawn ${kindName(kindOf(r.tile))}.` : `Won on ${name(r.from, true)} discard of ${kindName(kindOf(r.tile))}.`;
    const row = document.createElement('div'); row.className = 'tilesrow';
    const concealed = game.hands[w].filter(u => u !== r.tile).sort((a, b) => kindOf(a) - kindOf(b));
    for (const u of concealed) row.append(tileImg(u));
    row.append(Object.assign(document.createElement('span'), { className: 'gap' }), tileImg(r.tile, 'win'));
    for (const m of game.melds[w]) { row.append(Object.assign(document.createElement('span'), { className: 'gap' })); for (const u of m.tiles) row.append(tileImg(u)); }
    if (game.flowers[w].length) { row.append(Object.assign(document.createElement('span'), { className: 'gap' })); for (const u of game.flowers[w]) row.append(tileImg(u)); }
    body.append(row);
    const t = document.createElement('table');
    for (const [label, faan] of r.parts) t.insertAdjacentHTML('beforeend', `<tr><td>${label}</td><td>${faan} faan</td></tr>`);
    t.insertAdjacentHTML('beforeend', `<tr class="total"><td>Total${r.parts.reduce((n, p) => n + p[1], 0) > r.faan ? ' (limit)' : ''}</td><td>${r.faan} faan · ${PAY[r.faan]} points</td></tr>`);
    body.append(t);
  }
  const h3 = document.createElement('h3'); h3.textContent = 'Scores';
  const s = document.createElement('table');
  for (let p = 0; p < 4; p++) {
    const d = r.deltas[p];
    s.insertAdjacentHTML('beforeend', `<tr><td>${WIND_CHARS[game.seatWind(p)]} ${NAMES[p]}</td><td><span class="${d > 0 ? 'plus' : d < 0 ? 'minus' : ''}">${d > 0 ? '+' : ''}${d}</span> &nbsp; ${game.scores[p]}</td></tr>`);
  }
  body.append(h3, s);
  return new Promise((resolve, reject) => {
    const id = run, dlg = $('result');
    $('again').onclick = () => { dlg.close(); id === run ? resolve() : reject(new Cancelled()); };
    dlg.oncancel = e => e.preventDefault();
    dlg.showModal();
  });
}

async function session() {
  ++run;
  stopTimer(); pending = null;
  if ($('result').open) $('result').close();
  const seed = params.has('seed') ? Number(params.get('seed')) : (Date.now() ^ (Math.random() * 2 ** 31)) >>> 0;
  game = new Game({ rng: mulberry32(seed), minFaan: settings.faan });
  window.__mj = { game, view, ui, seed };
  try {
    for (let first = true; ; first = false) {
      if (first) game.startHand(); else game.nextHand();
      await playHand();
      const r = game.result;
      ui.reveal = true;
      refresh();
      audit.hands++;
      audit.results.push(r.type === 'win' ? `${NAMES[r.winner]} ${r.faan}f${r.selfDraw ? ' self' : ''}` : 'draw');
      if (r.type === 'win') { sound.play('win'); callout(r.winner === HUMAN ? '食糊!' : '食糊', `${name(r.winner)} win${r.winner === HUMAN ? '' : 's'} with ${r.faan} faan`); }
      else callout('流局', 'The wall is empty. Drawn hand.');
      setStatus(r.type === 'win' ? `${name(r.winner)} win${r.winner === HUMAN ? '' : 's'} the hand.` : 'Drawn hand.');
      if (MAX_HANDS && audit.hands >= MAX_HANDS) { audit.done = true; return; }
      await pause(1400);
      if (AUTO) await pause(600); else await showResult();
    }
  } catch (e) {
    if (!(e instanceof Cancelled)) fail(e);
  }
}

// ---- Top bar ----
function tilesLabel() {
  $('tileset').textContent = `Tiles: ${TILE_SETS[settings.tiles].label}`;
  $('layout').textContent = `Layout: ${LAYOUTS[settings.layout].label}`;
}
$('layout').onclick = () => {
  const names = Object.keys(LAYOUTS);
  settings.layout = names[(names.indexOf(settings.layout) + 1) % names.length];
  save(); tilesLabel();
  view.setLayout(settings.layout);
  for (const d of view.dice) d.mesh.visible = false;
  if (game && game.dice && game.phase !== 'deal') view.rollDice(game.dice, game.dealer);
  refresh();
};
$('tileset').onclick = async () => {
  const names = Object.keys(TILE_SETS);
  settings.tiles = names[(names.indexOf(settings.tiles) + 1) % names.length];
  save(); tilesLabel();
  await view.setTileSet(settings.tiles);
  hud();
};
$('view').onclick = () => {
  const top = view.rig.mode !== 'top';
  view.setCameraMode(top ? 'top' : 'seat');
  $('view').textContent = top ? 'Seat view' : 'Top view';
};
$('help').onclick = () => $('guide').showModal();
$('newgame').onclick = () => openStart();

function openStart() {
  const dlg = $('start');
  for (const [field, value] of [['tiles', settings.tiles], ['faan', settings.faan], ['skill', settings.skill]]) {
    const input = dlg.querySelector(`input[name="${field}"][value="${value}"]`);
    if (input) input.checked = true;
  }
  dlg.querySelector('form').onsubmit = async () => {
    const data = new FormData(dlg.querySelector('form'));
    settings.tiles = data.get('tiles') || settings.tiles;
    settings.faan = Number(data.get('faan') ?? settings.faan);
    settings.skill = Number(data.get('skill') ?? settings.skill);
    save(); tilesLabel();
    run++;                                   // stop any hand in progress
    if (pending) { const p = pending; pending = null; p.reject(new Cancelled()); }
    await view.setTileSet(settings.tiles);
    session();
  };
  if (!dlg.open) dlg.showModal();
}

(async function boot() {
  try {
    tilesLabel();
    await view.setTileSet(settings.tiles);
    // Show built walls behind the start sheet.
    game = new Game({ rng: mulberry32(1), minFaan: settings.faan });
    game.startHand();
    refresh();
    $('loading').remove();
    // Fetch the other tile set in the background so switching is instant.
    for (const n of Object.keys(TILE_SETS)) if (n !== settings.tiles) view.loadSet(n).catch(() => {});
    if (AUTO || params.has('seed')) session(); else openStart();
  } catch (e) { $('loading').remove(); fail(e); }
})();
