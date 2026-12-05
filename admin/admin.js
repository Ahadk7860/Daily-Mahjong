// The organizer console: events, entries and payments, results, the settlement
// sheet, the review queue with hand replay, players, the audit log and roles.
//
// Access: a staff role and a two-factor session, both checked by the database
// on every read and every change (see data.js). This page only decides what to show.
import * as money from './money.js';
import { ALL_KINDS, WINDS, WIND_CHARS, kindName, parseSeed, replayHand, sha256Hex } from '../rules/engine.js';
import { h, clear, toast, ask, usd, when, tag, table, busy } from './ui.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
let data, me;

async function start() {
  if (params.has('demo') && LOCAL) {
    data = (await import('./demo.js')).createDemoData(params.get('gate') ?? '');
  } else {
    const { initAccount } = await import('../lib/account/index.js');
    const account = await initAccount({ turnstileContainer: '#turnstile', redirectTo: location.origin + location.pathname });
    data = (await import('./data.js')).createData(account.supabase, account.auth);
    account.supabase.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') gate(); });
  }
  window.addEventListener('hashchange', route);
  await gate();
}

// ---- Getting in ----

async function gate() {
  try { me = await data.me(); } catch (err) { return show(h('div', { class: 'gate' }, h('div', { class: 'card' }, h('h1', {}, 'Organizer console'), h('p', { class: 'bad' }, String(err.message || err))))); }
  if (!me || me.guest) return signInScreen();
  if (!me.role) return show(gateCard('No staff role', h('p', {}, 'This account (' + (me.email ?? 'no email') + ') is not an organizer. Ask an admin to give it a role, then reload.'),
    h('button', { onclick: () => data.signOut().then(gate) }, 'Sign out')));
  if (!me.twoFactor) return me.factorId ? codeScreen(me.factorId) : enrollScreen();
  shell();
  route();
}

const gateCard = (title, ...body) => h('div', { class: 'gate' }, h('div', { class: 'card' }, h('h1', {}, title), ...body));

function signInScreen() {
  const email = h('input', { type: 'email', placeholder: 'you@example.com', autocomplete: 'email', required: true });
  const note = h('p', { class: 'hint' });
  show(gateCard('Organizer console',
    h('p', { class: 'dim' }, 'Staff only. Sign in with the account that holds your organizer role. You will be asked for a two-factor code next.'),
    h('div', { class: 'stack' },
      h('button', { class: 'primary', onclick: e => busy(e.target, async () => { await data.signInWithGoogle(); if (data.demo) await gate(); }) }, 'Continue with Google'),
      h('form', { onsubmit: e => { e.preventDefault(); busy(e.submitter, async () => { await data.sendEmailLink(email.value); note.textContent = 'Check your email for the sign-in link.'; }); } },
        h('label', {}, 'Or get a sign-in link by email', email), h('button', {}, 'Email me a link')),
      note)));
}

async function enrollScreen() {
  show(gateCard('Set up two-factor', h('p', { class: 'loading' }, 'Preparing…')));
  let f;
  try { f = await data.enrollTwoFactor(); } catch (err) { return show(gateCard('Set up two-factor', h('p', { class: 'bad' }, String(err.message || err)))); }
  const code = codeInput();
  show(gateCard('Set up two-factor',
    h('p', { class: 'dim' }, 'Organizer accounts need a second step. Scan this with an authenticator app (Google Authenticator, 1Password, Authy), then enter the 6-digit code it shows.'),
    f.qr ? h('img', { class: 'qr', src: f.qr, alt: 'QR code for your authenticator app' }) : null,
    h('p', { class: 'hint' }, 'Cannot scan? Enter this key by hand: ', h('span', { class: 'mono' }, f.secret)),
    h('form', { onsubmit: e => { e.preventDefault(); busy(e.submitter, async () => { await data.verifyTwoFactor(f.factorId, code.value); await gate(); }); } },
      h('label', {}, 'Code from the app', code), h('button', { class: 'primary' }, 'Turn on two-factor'))));
  code.focus();
}

function codeScreen(factorId) {
  const code = codeInput();
  show(gateCard('Two-factor code',
    h('p', { class: 'dim' }, 'Enter the 6-digit code from your authenticator app.'),
    h('form', { onsubmit: e => { e.preventDefault(); busy(e.submitter, async () => { await data.verifyTwoFactor(factorId, code.value); await gate(); }); } },
      h('label', {}, 'Code', code), h('button', { class: 'primary' }, 'Continue')),
    h('p', {}, h('button', { class: 'small', onclick: () => data.signOut().then(gate) }, 'Sign out'))));
  code.focus();
}

const codeInput = () => h('input', { inputmode: 'numeric', pattern: '[0-9]{6}', maxlength: 6, autocomplete: 'one-time-code', required: true, placeholder: '123456' });

// ---- The frame ----

let main, navLinks, flagCount;

function show(node) { clear(app); app.append(node); }

function shell() {
  flagCount = h('span', { class: 'count', hidden: true });
  navLinks = [
    ['#events', 'Events'], ['#flags', 'Review queue', flagCount], ['#players', 'Players'],
    ...(me.role === 'admin' ? [['#audit', 'Audit log'], ['#roles', 'Staff roles']] : []),
  ].map(([href, label, extra]) => h('a', { href }, label, extra ?? null));
  main = h('main');
  show(h('div', { class: 'shell' },
    h('nav', {}, h('div', { class: 'brand' }, h('b', {}, '東'), 'Console'), ...navLinks,
      h('div', { class: 'who' }, h('span', {}, (me.email ?? 'Signed in') + ' · ' + me.role), h('button', { class: 'small', onclick: () => data.signOut().then(() => { main = null; return gate(); }) }, 'Sign out'))),
    main));
  data.flags('open').then(f => { flagCount.textContent = f.length; flagCount.hidden = !f.length; }).catch(() => {});
}

const SCREENS = { events: eventsScreen, event: eventScreen, flags: flagsScreen, players: playersScreen, player: playerScreen, replay: replayScreen, audit: auditScreen, roles: rolesScreen };
let routeNo = 0;

async function route() {
  if (!main) return;
  const [name = 'events', ...args] = location.hash.replace(/^#/, '').split('/').filter(Boolean);
  const screen = SCREENS[name] ?? eventsScreen;
  for (const a of navLinks) a.classList.toggle('on', a.getAttribute('href') === '#' + (name === 'event' || name === 'replay' ? 'events' : name === 'player' ? 'players' : name));
  const mine = ++routeNo;
  clear(main);
  if (data.demo) main.append(h('div', { class: 'demo' }, 'Demo data. Nothing here is real and nothing is saved.'));
  const body = h('div', {}, h('p', { class: 'loading' }, 'Loading…'));
  main.append(body);
  try {
    const node = await screen(...args.map(decodeURIComponent));
    if (mine !== routeNo) return;
    clear(body); body.append(node);
  } catch (err) {
    if (mine !== routeNo) return;
    clear(body); body.append(h('div', { class: 'card' }, h('p', { class: 'bad' }, String(err.message || err)), h('button', { onclick: route }, 'Try again')));
    if (/two-factor/i.test(String(err.message))) gate();
  }
}
const reload = () => route();

// ---- Events ----

const STATUS_TAG = { draft: '', registration: 'gold', check_in: 'gold', running: 'good', final_table: 'good', completed: '', cancelled: 'bad' };
const STATUS_LABEL = { draft: 'Draft', registration: 'Registration open', check_in: 'Check-in', running: 'Running', final_table: 'Final table', completed: 'Completed', cancelled: 'Cancelled' };
const NEXT_STATUS = { draft: [['registration', 'Open registration']], registration: [['check_in', 'Open check-in'], ['cancelled', 'Cancel event']], check_in: [['cancelled', 'Cancel event']], running: [], final_table: [], completed: [], cancelled: [] };
const eventCode = id => 'EV' + id.replace(/[^a-z0-9]/gi, '').slice(0, 8).toUpperCase();

async function eventsScreen() {
  const events = await data.events();
  return h('div', {},
    h('div', { class: 'row spread mid' }, h('h1', {}, 'Events'), h('button', { class: 'primary', onclick: newEvent }, 'New event')),
    events.length ? table(['Event', 'Starts', 'Status', ['Entry', 'num'], ['Ledger', 'num']], events.map(t => [
      h('a', { href: '#event/' + t.id }, '#' + t.number + ' ' + t.name), when(t.start_at), tag(STATUS_LABEL[t.status], STATUS_TAG[t.status]),
      [t.entry_cents ? usd(t.entry_cents) : 'Free', 'num'],
      [t.status === 'completed' ? (t.balance?.balanced ? tag('Balanced', 'good') : tag('Off by ' + usd(t.balance?.net_cents ?? 0), 'bad')) : h('span', { class: 'dim' }, usd((t.balance?.entries_cents ?? 0) + (t.balance?.tickets_cents ?? 0)) + ' in'), 'num'],
    ])) : h('p', { class: 'empty' }, 'No events yet. Create the first one.'));
}

async function newEvent() {
  const tomorrow7 = new Date(); tomorrow7.setDate(tomorrow7.getDate() + 1); tomorrow7.setHours(19, 0, 0, 0);
  const local = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const f = await ask('New event', [
    { name: 'name', label: 'Name', value: 'Nightly 7 PM', required: true },
    { name: 'start', label: 'Starts (your local time)', type: 'datetime-local', value: local(tomorrow7), required: true },
    { name: 'entry', label: 'Entry fee in dollars (0 for a free event)', type: 'number', value: '10', min: 0, step: '0.01' },
    { name: 'cut', label: 'House cut, percent of entries', type: 'number', value: '10', min: 0, max: 100, step: '0.5' },
    { name: 'added', label: 'Added money in dollars', type: 'number', value: '0', min: 0, step: '0.01' },
    { name: 'guarantee', label: 'Guaranteed prize pool in dollars', type: 'number', value: '0', min: 0, step: '0.01' },
    { name: 'min', label: 'Fewest players to run', type: 'number', value: '8', min: 4, max: 256 },
    { name: 'unit', label: 'Round prizes to', type: 'select', options: [['1', 'the cent'], ['100', 'the dollar']] },
  ], 'Create as a draft');
  if (!f) return;
  const t = await data.createEvent({ name: f.name.trim(), start_at: new Date(f.start).toISOString(), entry_cents: money.parseMoney(f.entry || '0'), cut_bps: Math.round(Number(f.cut) * 100),
    added_cents: money.parseMoney(f.added || '0'), guarantee_cents: money.parseMoney(f.guarantee || '0'), min_players: Number(f.min), unit_cents: Number(f.unit) });
  toast('Draft created. Open registration when you are ready.');
  location.hash = '#event/' + t.id;
}

async function eventScreen(id, tab = 'overview') {
  const events = await data.events();
  const t = events.find(e => e.id === id);
  if (!t) return h('p', { class: 'empty' }, 'That event does not exist.');
  const tabs = [['overview', 'Overview'], ['entries', 'Entries and payments'], ['results', 'Results'], ['settlement', 'Settlement'], ['tables', 'Tables and replay']];
  const body = await ({ overview: eventOverview, entries: eventEntries, results: eventResults, settlement: eventSettlement, tables: eventTables }[tab] ?? eventOverview)(t);
  return h('div', {},
    h('div', { class: 'crumbs' }, h('a', { href: '#events' }, 'Events'), ' / #' + t.number),
    h('div', { class: 'row mid' }, h('h1', {}, t.name), tag(STATUS_LABEL[t.status], STATUS_TAG[t.status])),
    h('p', { class: 'dim' }, when(t.start_at) + ' · ' + (t.entry_cents ? usd(t.entry_cents) + ' entry' : 'Free entry') + ' · join code ' + eventCode(t.id)),
    h('div', { class: 'tabs' }, ...tabs.map(([k, label]) => h('a', { href: '#event/' + id + '/' + k, class: k === tab ? 'on' : '' }, label))),
    body);
}

function moneyConfig(t) {
  return { entryCents: Number(t.entry_cents), cutBps: t.cut_bps, cutFlatCents: Number(t.cut_flat_cents) > 0 ? Number(t.cut_flat_cents) : null,
    addedCents: Number(t.added_cents), guaranteeCents: Number(t.guarantee_cents), unitCents: t.unit_cents };
}

async function eventOverview(t) {
  const entries = await data.entries(t.id);
  const count = s => entries.filter(e => s.includes(e.status)).length;
  const paid = count(['paid', 'checked_in', 'no_show']);
  const pool = money.computePool(moneyConfig(t), paid);
  const b = t.balance ?? {};
  const actions = NEXT_STATUS[t.status].map(([status, label]) => h('button', { class: status === 'cancelled' ? 'danger' : 'primary', onclick: async e => {
    if (status === 'cancelled' && !(await ask('Cancel this event?', [], 'Cancel the event', 'Paid entries will need refunds from the Entries tab. This cannot be undone.'))) return;
    busy(e.target, async () => { await data.setEventStatus(t.id, status); toast(label + ': done'); reload(); });
  } }, label));
  const f = t.format ?? {};
  return h('div', {},
    h('div', { class: 'grid' },
      stat(count(['registered']), 'Registered, not paid'), stat(count(['paid']), 'Paid'), stat(count(['checked_in']), 'Checked in'),
      stat(usd(pool.prizePoolCents), 'Prize pool at ' + paid + ' paid'), stat(usd(pool.houseCutCents), 'House cut'), pool.overlayCents ? stat(usd(pool.overlayCents), 'Overlay the house covers') : null),
    actions.length ? h('div', { class: 'card' }, h('div', { class: 'row mid' }, ...actions),
      h('p', { class: 'hint' }, t.status === 'check_in' || t.status === 'registration' ? 'The event starts by itself at its start time. Players who paid and have not checked in by then are marked no-show.' : 'Players cannot see a draft.')) : null,
    h('h2', {}, 'Settings'),
    table(['Setting', 'Value'], [
      ['House cut', t.cut_flat_cents > 0 ? usd(t.cut_flat_cents) + ' per entry' : (t.cut_bps / 100) + '% of entries'], ['Added money', usd(t.added_cents)], ['Guarantee', usd(t.guarantee_cents)],
      ['Players', t.min_players + ' to ' + t.max_players], ['Format', (f.rounds ?? 3) + ' rounds of ' + (f.hands_per_round ?? 8) + ' hands, final of ' + (f.final_hands ?? 8) + ', ' + (f.carry_over_pct ?? 50) + '% of points carried in'],
      ['Round cap', (f.round_cap_minutes ?? 25) + ' minutes'], ['Payout table', t.payout_table ? t.payout_table.map(b => b / 100 + '%').join(' / ') : 'Default for the field size'], ['Prizes rounded to', t.unit_cents === 100 ? 'the dollar' : 'the cent'],
    ]),
    h('h2', {}, 'Ledger'),
    h('div', { class: 'grid' }, stat(usd((b.entries_cents ?? 0) + (b.tickets_cents ?? 0)), 'Entries and tickets in'), stat(usd(b.refunds_cents ?? 0), 'Refunds'), stat(usd(b.prizes_cents ?? 0), 'Prizes'), stat(usd(b.house_cut_cents ?? 0), 'House cut'),
      stat(b.balanced ? 'Balanced' : usd(b.net_cents ?? 0), b.balanced ? 'Every cent accounted for' : 'Not yet paid out or settled')));
}
const stat = (value, label) => h('div', { class: 'stat' }, h('b', {}, String(value)), h('span', {}, label));

// ---- Entries and payments ----

const ENTRY_TAG = { registered: 'warn', paid: 'good', checked_in: 'good', withdrawn: '', refunded: '', no_show: 'bad' };
const ENTRY_LABEL = { registered: 'Not paid', paid: 'Paid', checked_in: 'Checked in', withdrawn: 'Withdrawn', refunded: 'Refunded', no_show: 'No-show' };

async function eventEntries(t) {
  const [entries, ledger] = await Promise.all([data.entries(t.id), data.ledger(t.id)]);
  const refunded = new Set(ledger.filter(r => r.type === 'refund').map(r => r.entry_id));
  const paidRow = e => ledger.find(r => r.entry_id === e.id && (r.type === 'entry' || r.type === 'ticket'));

  const confirm = async e => {
    const f = await ask('Confirm payment from ' + e.name, [
      { name: 'via', label: 'Paid by', type: 'select', options: [['venmo', 'Venmo'], ['zelle', 'Zelle'], ['manual', 'Cash or other'], ['ticket', 'Free-entry ticket']] },
      { name: 'ref', label: 'Transaction ID or note (optional)' },
    ], 'Mark as paid', 'Reference code ' + e.ref_code + ' · ' + usd(t.entry_cents));
    if (!f) return;
    await data.confirmPayment(e.id, f.via, f.ref.trim());
    toast(e.name + ' is paid'); reload();
  };
  const change = async (e, status, title, withRefund) => {
    const f = await ask(title + ': ' + e.name, [{ name: 'reason', label: 'Reason (kept in the audit log)', required: true }], title,
      withRefund ? 'This records a refund of ' + usd(t.entry_cents) + ' owed to the player. Send the money yourself, then mark it sent on the Settlement tab.' : null);
    if (!f) return;
    await data.setEntryStatus(e.id, status, f.reason.trim());
    if (withRefund) await data.addLedger({ type: 'refund', amountCents: -Number(paidRow(e).amount_cents), userId: e.user_id, tournamentId: t.id, entryId: e.id, note: f.reason.trim(), status: 'pending', key: 'refund:' + e.id });
    toast('Done'); reload();
  };
  const actions = e => {
    const out = [];
    if (e.status === 'registered') out.push(h('button', { class: 'small primary', onclick: () => confirm(e) }, 'Confirm payment'), h('button', { class: 'small', onclick: () => change(e, 'withdrawn', 'Withdraw') }, 'Withdraw'));
    const canRefund = paidRow(e) && !refunded.has(e.id) && paidRow(e).type === 'entry';
    if (['paid', 'checked_in', 'no_show', 'withdrawn'].includes(e.status) && canRefund) out.push(h('button', { class: 'small', onclick: () => change(e, 'refunded', 'Refund', true) }, 'Refund'));
    if (e.status === 'paid') out.push(h('button', { class: 'small', onclick: () => change(e, 'checked_in', 'Check in by hand') }, 'Check in'));
    return h('div', { class: 'row' }, ...out);
  };
  const upload = h('input', { type: 'file', accept: '.csv,text/csv', onchange: ev => statementUpload(t, entries, ev.target).catch(err => toast(String(err.message || err), true)) });
  const result = h('div', { id: 'reconcile' });
  return h('div', {},
    t.entry_cents ? h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, 'Match a Venmo statement'),
      h('p', { class: 'hint' }, 'Download the statement CSV from Venmo and choose it here. Payments are matched to entries by the reference code in the note and the exact amount. Nothing is confirmed until you press the button.'),
      upload, result) : null,
    entries.length ? h('div', { class: 'scroll' }, table(['Player', 'Reference', 'Status', 'Paid by', 'Registered', ''], entries.map(e => [
      h('a', { href: '#player/' + e.user_id }, e.name), h('span', { class: 'mono' }, e.ref_code), tag(ENTRY_LABEL[e.status], ENTRY_TAG[e.status]),
      e.paid_via ? e.paid_via + (e.paid_ref ? ' · ' + e.paid_ref : '') : '', when(e.registered_at), actions(e),
    ]))) : h('p', { class: 'empty' }, 'Nobody has registered yet.'));
}

const OUTCOME = { already_paid: 'Already paid', duplicate_transaction: 'Seen in an earlier upload', amount_mismatch: 'Wrong amount', unknown_ref: 'Code not from this event', not_registered: 'Entry withdrawn or refunded', multiple_refs: 'More than one code', no_ref: 'No code in the note' };

async function statementUpload(t, entries, input) {
  const file = input.files[0], out = document.getElementById('reconcile');
  if (!file) return;
  if (file.size > money.MAX_STATEMENT_BYTES) throw new Error('That file is larger than 1 MB. Export a shorter date range.');
  const statement = money.parseVenmoStatement(await file.text());
  const seen = new Set((await data.imports(t.id)).flatMap(i => i.rows.filter(r => r.outcome === 'matched').map(r => r.id)));
  const rec = money.reconcileVenmo(statement, entries.map(e => ({ userId: e.user_id, refCode: e.ref_code, status: e.status })), Number(t.entry_cents), seen);
  const byUser = new Map(entries.map(e => [e.user_id, e]));
  const apply = async btn => busy(btn, async () => {
    for (const m of rec.matched) await data.confirmPayment(byUser.get(m.userId).id, 'venmo', 'venmo:' + m.transaction.id);
    await data.recordImport(t.id, file.name, rec.results.filter(r => r.outcome !== 'ignored').map(r => ({ id: r.transaction.id, outcome: r.outcome, ref: r.refCode, cents: r.transaction.amountCents, from: money.escapeFormula(r.transaction.from) })), rec.matched.length, rec.mismatches.length);
    toast(rec.matched.length + ' payments confirmed'); reload();
  });
  clear(out);
  out.append(
    h('p', {}, h('b', { class: 'good' }, rec.matched.length + ' matched'), ' · ', h('b', { class: rec.mismatches.length ? 'warn' : '' }, rec.mismatches.length + ' need a look'), ' · ' + rec.unpaid.length + ' registered players with no payment in this file',
      statement.errors.length ? ' · ' + statement.errors.length + ' unreadable lines' : ''),
    rec.matched.length ? h('button', { class: 'primary', onclick: e => apply(e.target) }, 'Confirm ' + rec.matched.length + ' payments') : null,
    rec.mismatches.length ? h('div', { class: 'scroll' }, table(['From', ['Amount', 'num'], 'Note', 'Problem'], rec.mismatches.map(m => [m.transaction.from, [usd(m.transaction.amountCents), 'num'], m.transaction.note, tag(OUTCOME[m.outcome] ?? m.outcome, 'warn')]))) : null,
    rec.unpaid.length ? h('p', { class: 'hint' }, 'Still unpaid: ' + rec.unpaid.map(u => byUser.get(u.userId)?.name).join(', ')) : null);
}

// ---- Results ----

async function eventResults(t) {
  const entries = (await data.entries(t.id)).filter(e => e.place != null || ['checked_in', 'no_show'].includes(e.status)).sort((a, b) => (a.place ?? 1e9) - (b.place ?? 1e9));
  if (!entries.some(e => e.place != null)) return h('p', { class: 'empty' }, 'Results appear here when the event finishes. The server records places and points by itself.');
  const edit = async e => {
    const f = await ask('Change the result for ' + e.name, [
      { name: 'place', label: 'Place', type: 'number', value: e.place ?? '', min: 1, required: true }, { name: 'points', label: 'Points', type: 'number', value: e.points ?? 0, required: true },
      { name: 'prize', label: 'Prize in dollars', type: 'number', value: ((e.prize_cents ?? 0) / 100).toFixed(2), min: 0, step: '0.01' }, { name: 'reason', label: 'Reason (kept in the audit log)', required: true },
    ], 'Save the change', 'This changes what players see. It does not change the ledger: add an adjustment on the Settlement tab if money is affected.');
    if (!f) return;
    await data.setEntryResult(e.id, Number(f.place), Number(f.points), money.parseMoney(f.prize || '0'), f.reason.trim());
    toast('Result changed'); reload();
  };
  return h('div', { class: 'scroll' }, table([['Place', 'num'], 'Player', ['Points', 'num'], ['Prize', 'num'], ''], entries.map(e => [
    [e.place ?? '', 'num'], h('a', { href: '#player/' + e.user_id }, e.name), [e.points ?? '', 'num'], [e.prize_cents ? usd(e.prize_cents) : '', 'num'],
    e.place != null ? h('button', { class: 'small', onclick: () => edit(e) }, 'Adjust') : tag('No-show', 'bad'),
  ])));
}

// ---- Settlement ----

const toLedger = rows => money.Ledger.from(rows.map(r => ({ id: String(r.id), seq: Number(r.id), tournamentId: r.tournament_id, userId: r.user_id, type: r.type, amountCents: Number(r.amount_cents), status: r.status,
  externalRef: r.status_ref ?? r.external_ref ?? null, note: r.note, createdBy: 'db', createdAt: r.created_at, idempotencyKey: r.idempotency_key })));

async function eventSettlement(t) {
  const [entries, rows] = await Promise.all([data.entries(t.id), data.ledger(t.id)]);
  const byUser = new Map(entries.map(e => [e.user_id, e]));
  const balance = money.eventBalance(toLedger(rows).rows, t.id);
  const prizeRows = rows.filter(r => r.type === 'prize');
  const placed = entries.filter(e => e.place != null).sort((a, b) => a.place - b.place);
  const head = h('div', { class: 'grid' }, stat(usd(balance.entriesCents + balance.ticketsCents + balance.addedCents + balance.overlayCents), 'Money in'), stat(usd(balance.prizesCents), 'Prizes'), stat(usd(balance.houseCutCents), 'House cut'), stat(usd(balance.refundsCents), 'Refunds'),
    h('div', { class: 'stat' }, h('b', { class: balance.balanced ? 'good' : 'warn' }, balance.balanced ? 'Balanced' : usd(balance.netCents)), h('span', {}, balance.balanced ? 'In equals out, to the cent' : 'Left over until the event is settled')));

  if (!prizeRows.length) {
    if (!placed.length) return h('div', {}, head, h('p', { class: 'empty' }, 'The settlement sheet appears when the event has finished.'));
    // The server settles by itself; this is for the time it could not (it says why in its log).
    let plan = null, problem = null;
    try { plan = money.planSettlement(t.id, { config: moneyConfig(t), payoutTable: t.payout_table, ledger: toLedger(rows).rows }, placed.map((e, i) => ({ userId: e.user_id, place: e.place, tieOrder: i })), new Date().toISOString()); }
    catch (err) { problem = String(err.message || err); }
    if (problem) return h('div', {}, head, h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, 'This event cannot be settled yet'), h('p', { class: 'bad' }, problem), h('p', { class: 'hint' }, 'Put the ledger right on the Entries tab (confirm the missing payment, or refund), then come back.')));
    if (!plan) return h('div', {}, head, h('p', { class: 'empty' }, 'A free event with no added money: there is nothing to pay out.'));
    const settle = btn => busy(btn, async () => {
      for (const r of plan.rows) await data.addLedger({ type: r.type, amountCents: r.amountCents, userId: r.userId, tournamentId: t.id, entryId: r.userId ? byUser.get(r.userId)?.id : null, note: r.note, status: r.status, key: r.idempotencyKey });
      const prize = new Map(plan.awards.map(a => [a.userId, a.amountCents]));
      for (const e of placed) await data.setEntryResult(e.id, e.place, e.points ?? 0, prize.get(e.user_id) ?? 0, 'settlement');
      toast('Settled. Now pay each prize and mark it sent.'); reload();
    });
    return h('div', {}, head, h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, 'Not settled yet'),
      h('p', {}, 'Prize pool ' + usd(plan.pool.prizePoolCents) + ' from ' + plan.pool.entries + ' paid entries, house cut ' + usd(plan.pool.houseCutCents) + (plan.pool.overlayCents ? ', overlay ' + usd(plan.pool.overlayCents) : '') + '.'),
      table(['Place', 'Player', ['Prize', 'num']], plan.awards.map(a => [(a.tied ? 'T-' : '') + money.ordinal(a.place), byUser.get(a.userId)?.name ?? a.userId, [usd(a.amountCents), 'num']])),
      h('p', {}, h('button', { class: 'primary', onclick: e => settle(e.target) }, 'Settle this event'))));
  }

  const ledger = toLedger(rows);
  const awards = prizeRows.map(r => ({ userId: r.user_id, place: byUser.get(r.user_id)?.place ?? 0, tied: /tied/.test(r.note ?? ''), tiedWith: 1, amountCents: -Number(r.amount_cents) })).sort((a, b) => a.place - b.place);
  const payees = new Map(entries.map(e => [e.user_id, { displayName: e.name, venmoHandle: e.venmo, zelleContact: e.zelle }]));
  const d = new Date(t.start_at);
  const sheet = money.buildSettlementSheet({ tournamentId: t.id, eventName: 'Daily Mahjong', dateLabel: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), awards, payees, ledger });
  const markSent = async line => {
    const f = await ask('Mark ' + usd(line.amountCents) + ' to ' + line.displayName + ' as sent', [{ name: 'txn', label: 'Venmo transaction ID (or how it was paid)', required: true }], 'Mark as sent', 'Only after the money has actually gone. This cannot be undone.');
    if (!f) return;
    await data.setLedgerStatus(Number(line.ledgerRowId), 'sent', (/^\d{6,}$/.test(f.txn.trim()) ? 'venmo:' : '') + f.txn.trim(), null);
    toast('Marked as sent'); reload();
  };
  const SENT = { awaiting_details: ['Needs payment details', 'warn'], pending: ['To pay', 'gold'], sent: ['Sent', 'good'], received: ['Received', 'good'] };
  const download = () => {
    const url = URL.createObjectURL(new Blob([money.settlementCsv(sheet)], { type: 'text/csv' }));
    h('a', { href: url, download: 'settlement-' + t.number + '.csv' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const refunds = rows.filter(r => r.type === 'refund');
  const refundSent = async r => {
    const f = await ask('Mark refund of ' + usd(-r.amount_cents) + ' as sent', [{ name: 'txn', label: 'Transaction ID (or how it was paid)', required: true }], 'Mark as sent');
    if (!f) return;
    await data.setLedgerStatus(r.id, 'sent', f.txn.trim(), null); toast('Marked as sent'); reload();
  };
  const adjust = async () => {
    const f = await ask('Add an adjustment', [{ name: 'amount', label: 'Amount in dollars (negative takes money out of the event)', type: 'number', step: '0.01', required: true }, { name: 'note', label: 'Reason (kept in the ledger and audit log)', required: true }], 'Add to the ledger', 'Ledger rows are never edited. A correction is a new row.');
    if (!f) return;
    const cents = Math.round(Number(f.amount) * 100);
    if (!cents) throw new Error('The amount cannot be zero');
    await data.addLedger({ type: 'adjustment', amountCents: cents, tournamentId: t.id, note: f.note.trim() }); toast('Adjustment added'); reload();
  };
  return h('div', {}, head,
    h('div', { class: 'row spread mid' }, h('h2', {}, 'Prizes to pay: ' + usd(sheet.outstandingCents) + ' of ' + usd(sheet.totalCents) + ' outstanding'), h('div', { class: 'row' }, h('button', { onclick: download }, 'Download CSV'), h('button', { onclick: () => adjust().catch(err => toast(String(err.message || err), true)) }, 'Add adjustment'))),
    h('div', { class: 'scroll' }, table(['Place', 'Player', ['Amount', 'num'], 'Pay to', 'Status', ''], sheet.lines.map(l => [
      l.placeLabel, h('a', { href: '#player/' + l.userId }, l.displayName), [usd(l.amountCents), 'num'],
      l.venmoHandle ? '@' + l.venmoHandle : l.zelleContact ? 'Zelle ' + l.zelleContact : h('span', { class: 'warn' }, 'No details yet'),
      h('span', {}, tag(...SENT[l.status]), l.externalRef ? h('span', { class: 'mono dim' }, ' ' + l.externalRef) : null),
      l.status === 'pending' || l.status === 'awaiting_details' ? h('div', { class: 'row' }, l.venmoUrl ? h('a', { class: 'btn small primary', href: l.venmoUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Open in Venmo') : null, h('button', { class: 'small', onclick: () => markSent(l) }, 'Mark sent')) : '',
    ]))),
    h('p', { class: 'hint' }, 'The app never moves money. Pay each prize from your own Venmo, then mark it sent with the transaction ID. The note is filled in for you: "' + (sheet.lines[0]?.note ?? '') + '".'),
    refunds.length ? h('div', {}, h('h2', {}, 'Refunds'), table(['Player', ['Amount', 'num'], 'Reason', 'Status', ''], refunds.map(r => [byUser.get(r.user_id)?.name ?? '', [usd(-r.amount_cents), 'num'], r.note ?? '', tag(...(SENT[r.status] ?? [r.status, ''])),
      r.status === 'pending' ? h('button', { class: 'small', onclick: () => refundSent(r) }, 'Mark sent') : '']))) : null,
    h('details', { class: 'raw' }, h('summary', {}, 'Every ledger row for this event (' + rows.length + ')'),
      h('div', { class: 'scroll' }, table(['#', 'Type', 'Player', ['Amount', 'num'], 'Status', 'Note', 'When'], rows.map(r => [r.id, r.type, byUser.get(r.user_id)?.name ?? (r.user_id ? r.user_id.slice(0, 8) : 'House'), [usd(r.amount_cents), 'num'], r.status, r.note ?? '', when(r.created_at)])))));
}

// ---- Tables and replay ----

async function eventTables(t) {
  const games = await data.games(t.id);
  if (!games.length) return h('p', { class: 'empty' }, 'Tables appear here once the event is running.');
  const rounds = [...new Set(games.map(g => g.round))];
  return h('div', {}, ...rounds.map(r => h('div', {}, h('h2', {}, 'Round ' + r), table(['Table', 'East', 'South', 'West', 'North', ''], games.filter(g => g.round === r).map(g => [
    g.table, ...[0, 1, 2, 3].map(i => g.seats[i]?.name ?? ''), h('a', { class: 'btn small', href: '#replay/' + g.id }, 'Hands'),
  ])))));
}

const ACTION_TEXT = { discard: 'discards', win: 'wins', kong: 'declares a kong', pung: 'claims a pung', chow: 'claims a chow', pass: 'passes' };

async function replayScreen(gameId, handNo) {
  const [hands, names] = await Promise.all([data.hands(gameId), data.seatsOf(gameId)]);
  if (!hands.length) return h('p', { class: 'empty' }, 'No finished hands are recorded for this table.');
  const list = h('div', { class: 'row' }, ...hands.map(x => h('a', { class: 'btn small' + (String(x.hand_no) === String(handNo) ? ' primary' : ''), href: '#replay/' + gameId + '/' + x.hand_no },
    'Hand ' + x.hand_no + (x.result?.winner != null ? ' · ' + (names[x.result.winner] ?? 'Seat ' + x.result.winner) + ' ' + x.result.faan + ' faan' : ' · draw'))));
  const top = h('div', {}, h('div', { class: 'crumbs' }, h('button', { class: 'small', onclick: () => history.back() }, 'Back')), h('h1', {}, 'Hand replay'), h('p', { class: 'dim' }, 'Seats in order: ' + names.join(', ')), list);
  const hand = hands.find(x => String(x.hand_no) === String(handNo));
  if (!hand) return h('div', {}, top, h('p', { class: 'empty' }, 'Choose a hand.'));

  let replay, problem = null;
  try { replay = replayHand({ v: hand.engine_version, seed: parseSeed(hand.seed), setup: hand.result.setup, actions: hand.actions }); } catch (err) { problem = String(err.message || err); }
  if (problem) return h('div', {}, top, h('div', { class: 'card' }, h('p', { class: 'bad' }, 'This hand does not replay: ' + problem), h('p', { class: 'hint' }, 'The stored actions are not ones the engine would allow. Treat the record as damaged.')));
  const hashOk = sha256Hex(String(hand.seed)) === hand.seed_hash;
  const same = JSON.stringify(replay.steps.at(-1).view.result?.deltas ?? null) === JSON.stringify(hand.deltas);
  const checks = h('div', { class: 'row mid' }, tag(hashOk ? 'Seed matches the hash shown before the deal' : 'Seed does NOT match its hash', hashOk ? 'good' : 'bad'), tag(same ? 'Replay gives the recorded result' : 'Replay does NOT give the recorded result', same ? 'good' : 'bad'));

  const board = h('div', { class: 'replay' }), label = h('b', {}), slider = h('input', { type: 'range', min: 0, max: replay.steps.length - 1, value: 0 });
  const img = (tile, cls) => h('img', { src: '../tiles/' + ALL_KINDS[tile[1]] + '.webp', alt: kindName(tile[1]), title: kindName(tile[1]), class: cls ?? '', loading: 'lazy' });
  const draw = i => {
    const step = replay.steps[i], v = step.view;
    slider.value = i;
    const a = step.action;
    label.textContent = i === 0 ? 'The deal' : (i + ' of ' + (replay.steps.length - 1) + ': ' + (names[step.by] ?? 'Seat ' + step.by) + ' ' + (ACTION_TEXT[a.type] ?? a.type) + discardName(step));
    clear(board);
    const hot = new Set(step.events.filter(e => e.e === 'discard').map(e => e.tile[0]));
    v.seats.forEach((s, p) => {
      const won = v.result?.type === 'win' && v.result.winner === p;
      board.append(h('div', { class: 'seatrow' + (won ? ' won' : v.turn === p && !v.result ? ' turn' : '') },
        h('header', {}, h('b', {}, WIND_CHARS[(p - v.dealer + 4) % 4]), h('span', {}, names[p] ?? 'Seat ' + p), p === v.dealer ? tag('Dealer', 'gold') : null, h('span', { class: 'dim' }, (v.scores[p] > 0 ? '+' : '') + v.scores[p]), won ? tag('Wins with ' + v.result.faan + ' faan', 'good') : null),
        h('div', { class: 'tiles' }, ...(s.tiles ?? []).slice().sort((x, y) => x[1] - y[1]).map(x => img(x)),
          ...s.melds.flatMap(m => [h('span', { class: 'gap' }), ...m.tiles.map(x => img(x))]), ...(s.flowers.length ? [h('span', { class: 'gap' }), ...s.flowers.map(x => img(x))] : [])),
        s.discards.length ? h('div', { class: 'tiles small', style: 'margin-top:6px' }, h('span', { class: 'lbl' }, 'Discards'), ...s.discards.map(x => img(x, hot.has(x[0]) ? 'hot' : ''))) : null));
    });
  };
  const discardName = step => { const d = step.events.find(e => e.e === 'discard'); return d ? ' ' + kindName(d.tile[1]) : ''; };
  let timer = null;
  const go = d => draw(Math.max(0, Math.min(replay.steps.length - 1, Number(slider.value) + d)));
  const play = h('button', { onclick: () => { if (timer) { clearInterval(timer); timer = null; play.textContent = 'Play'; return; } play.textContent = 'Pause';
    timer = setInterval(() => { if (!play.isConnected || Number(slider.value) >= replay.steps.length - 1) { clearInterval(timer); timer = null; play.textContent = 'Play'; return; } go(1); }, 700); } }, 'Play');
  slider.oninput = () => draw(Number(slider.value));
  draw(0);
  return h('div', {}, top, h('h2', {}, 'Hand ' + hand.hand_no + ' · ' + WINDS[hand.round_wind] + ' round'), checks,
    h('div', { class: 'card' }, h('div', { class: 'steps' }, h('button', { onclick: () => go(-1), 'aria-label': 'Previous step' }, '◀'), play, h('button', { onclick: () => go(1), 'aria-label': 'Next step' }, '▶'), slider), h('p', {}, label)),
    board,
    h('details', { class: 'raw' }, h('summary', {}, 'Seed and hash'), h('p', { class: 'mono' }, 'seed ' + hand.seed), h('p', { class: 'mono' }, 'hash ' + hand.seed_hash)));
}

// ---- Review queue ----

const FLAG_TITLE = { deal_in_pattern: 'Repeated deal-ins to one opponent', passed_win: 'Wins declined off one opponent', shared_ip: 'Same network address', timing_pattern: 'Machine-like timing', seating_pattern: 'Seated together unusually often' };

async function flagsScreen(status = 'open') {
  const flags = await data.flags(status);
  const review = async (f, to, title) => {
    const r = await ask(title, [{ name: 'note', label: 'What you found (kept in the audit log)', required: true }], title, to === 'actioned' ? 'This only records your decision. Refunds, result changes or removing a player are done by hand on the event.' : null);
    if (!r) return;
    await data.reviewFlag(f.id, to, r.note.trim()); toast('Recorded'); reload();
  };
  const shared = async (f, box) => {
    clear(box); box.append(h('span', { class: 'dim' }, 'Looking…'));
    const games = f.user_ids.length > 1 ? await data.gamesOf(f.user_ids, f.tournament_id) : [];
    clear(box);
    box.append(games.length ? h('div', { class: 'row' }, ...games.map(g => h('a', { class: 'btn small', href: '#replay/' + g.id }, 'Round ' + g.round + ' table ' + g.table))) : h('span', { class: 'dim' }, f.user_ids.length > 1 ? 'They did not share a table in this event.' : 'Open the event\'s Tables tab to find this player\'s hands.'));
  };
  return h('div', {},
    h('h1', {}, 'Review queue'),
    h('p', { class: 'dim' }, 'Patterns the server noticed. Each needs a person: nothing here has been acted on, and honest play sets these off too.'),
    h('div', { class: 'tabs' }, ...[['open', 'Open'], ['actioned', 'Actioned'], ['dismissed', 'Dismissed']].map(([k, l]) => h('a', { href: '#flags/' + k, class: k === status ? 'on' : '' }, l))),
    flags.length ? h('div', {}, ...flags.map(f => {
      const box = h('div', { style: 'margin-top:8px' });
      const { note, ...numbers } = f.evidence ?? {};
      return h('div', { class: 'card' },
        h('div', { class: 'row spread mid' }, h('b', {}, FLAG_TITLE[f.kind] ?? f.kind), h('span', { class: 'dim' }, when(f.created_at))),
        h('p', {}, ...f.user_ids.flatMap((id, i) => [i ? ', ' : '', h('a', { href: '#player/' + id }, f.names[i])]), f.tournament_id ? h('span', {}, ' · ', h('a', { href: '#event/' + f.tournament_id }, 'event')) : null),
        note ? h('p', {}, note) : null,
        h('p', { class: 'hint mono' }, Object.entries(numbers).filter(([, v]) => typeof v !== 'object' && !/^[0-9a-f-]{36}$/.test(String(v))).map(([k, v]) => k + ' ' + v).join(' · ')),
        f.review_note ? h('p', {}, h('span', { class: 'dim' }, 'Review: '), f.review_note) : null,
        status === 'open' ? h('div', { class: 'row' }, h('button', { class: 'small', onclick: () => shared(f, box).catch(err => toast(String(err.message || err), true)) }, 'Hands they shared'),
          h('button', { class: 'small', onclick: () => review(f, 'dismissed', 'Dismiss: nothing wrong') }, 'Dismiss'), h('button', { class: 'small danger', onclick: () => review(f, 'actioned', 'Record action taken') }, 'Record action taken')) : null,
        box);
    })) : h('p', { class: 'empty' }, status === 'open' ? 'Nothing waiting for review.' : 'None.'));
}

// ---- Players ----

async function playersScreen() {
  const results = h('div', {});
  const q = h('input', { type: 'search', placeholder: 'Start of a display name', oninput: debounce(async () => {
    const list = await data.findPlayers(q.value);
    clear(results);
    results.append(list.length ? table(['Player', 'Venmo', 'Joined'], list.map(p => [h('a', { href: '#player/' + p.id }, p.name), p.venmo ? '@' + p.venmo : '', when(p.since)])) : h('p', { class: 'empty' }, q.value.trim().length < 2 ? 'Type at least two letters.' : 'No player by that name.'));
  }) });
  setTimeout(() => q.focus());
  return h('div', {}, h('h1', {}, 'Players'), h('div', { class: 'row' }, q), results);
}

async function playerScreen(id) {
  const [p, events] = await Promise.all([data.player(id), data.events()]);
  if (!p?.name) return h('p', { class: 'empty' }, 'That player does not exist.');
  const ev = new Map(events.map(e => [e.id, e]));
  const net = p.ledger.reduce((a, r) => a + (r.type === 'prize' ? -r.amount_cents : r.type === 'entry' ? -r.amount_cents : r.type === 'refund' ? -r.amount_cents : 0), 0);
  return h('div', {},
    h('div', { class: 'crumbs' }, h('a', { href: '#players' }, 'Players')), h('h1', {}, p.name),
    h('p', { class: 'dim' }, 'Joined ' + when(p.since) + (p.guest ? ' · guest account' : '') + (p.country ? ' · ' + [p.state, p.country].filter(Boolean).join(', ') : '')),
    h('div', { class: 'grid' }, stat(p.venmo ? '@' + p.venmo : 'None', 'Venmo'), stat(p.zelle ?? 'None', 'Zelle'), stat(p.entries.length, 'Events entered'), stat(usd(net), 'Prizes less entry fees'), stat(p.flags.filter(f => f.status === 'open').length, 'Open flags')),
    h('h2', {}, 'Events'),
    p.entries.length ? table(['Event', 'Status', ['Place', 'num'], ['Prize', 'num']], p.entries.map(e => [h('a', { href: '#event/' + e.tournament_id }, ev.get(e.tournament_id) ? '#' + ev.get(e.tournament_id).number + ' ' + ev.get(e.tournament_id).name : 'Event'), tag(ENTRY_LABEL[e.status], ENTRY_TAG[e.status]), [e.place ?? '', 'num'], [e.prize_cents ? usd(e.prize_cents) : '', 'num']])) : h('p', { class: 'empty' }, 'None yet.'),
    h('h2', {}, 'Ledger'),
    p.ledger.length ? table(['When', 'Type', ['Amount', 'num'], 'Status', 'Note'], p.ledger.map(r => [when(r.created_at), r.type, [usd(r.amount_cents), 'num'], r.status, r.note ?? ''])) : h('p', { class: 'empty' }, 'No money rows.'),
    p.flags.length ? h('div', {}, h('h2', {}, 'Flags'), table(['When', 'Kind', 'Status'], p.flags.map(f => [when(f.created_at), FLAG_TITLE[f.kind] ?? f.kind, f.status]))) : null);
}

// ---- Admins: audit log and roles ----

async function auditScreen() {
  const rows = await data.audit({ limit: 200 });
  const names = await data.names(rows.map(r => r.actor_id));
  return h('div', {}, h('h1', {}, 'Audit log'), h('p', { class: 'dim' }, 'Every change made by staff or by the server, newest first. Rows cannot be edited or removed.'),
    rows.length ? h('div', { class: 'scroll' }, table(['When', 'Who', 'Action', 'Target', 'Change'], rows.map(r => [when(r.at, true), r.actor_id ? names.get(r.actor_id) ?? r.actor_id.slice(0, 8) : 'Server', h('span', { class: 'mono' }, r.action), h('span', { class: 'mono' }, r.target ?? ''),
      h('details', { class: 'raw' }, h('summary', {}, summary(r)), r.before ? h('pre', {}, 'before ' + JSON.stringify(r.before, null, 1)) : null, h('pre', {}, 'after ' + JSON.stringify(r.after, null, 1)))]))) : h('p', { class: 'empty' }, 'Nothing has been changed yet.'));
}
function summary(r) {
  const a = r.after ?? {};
  return a.reason ? 'Reason: ' + a.reason : a.note ? a.note : a.status ? (r.before?.status ? r.before.status + ' to ' : '') + a.status : 'role' in a ? 'role ' + (a.role ?? 'removed') : 'Details';
}

async function rolesScreen() {
  const roles = await data.roles();
  const results = h('div', {});
  const grant = async (p, role) => { await data.setRole(p.id, role); toast(p.name + ' is now ' + role); reload(); };
  const q = h('input', { type: 'search', placeholder: 'Find a player by display name', oninput: debounce(async () => {
    const list = (await data.findPlayers(q.value)).filter(p => !p.guest && !roles.some(r => r.user_id === p.id));
    clear(results);
    if (list.length) results.append(table(['Player', ''], list.map(p => [p.name, h('div', { class: 'row' }, h('button', { class: 'small', onclick: () => grant(p, 'organizer').catch(err => toast(String(err.message || err), true)) }, 'Make organizer'), h('button', { class: 'small', onclick: () => grant(p, 'admin').catch(err => toast(String(err.message || err), true)) }, 'Make admin'))])));
  }) });
  const remove = async r => {
    if (!(await ask('Remove ' + r.name + '\'s ' + r.role + ' role?', [], 'Remove role'))) return;
    await data.setRole(r.user_id, null); toast('Role removed'); reload();
  };
  return h('div', {}, h('h1', {}, 'Staff roles'),
    h('p', { class: 'dim' }, 'Organizers run events, confirm payments and settle. Admins can also see the audit log and change roles. Everyone needs two-factor. You cannot change your own role.'),
    table(['Who', 'Role', 'Since', ''], roles.map(r => [r.name, tag(r.role, r.role === 'admin' ? 'gold' : ''), when(r.granted_at), r.user_id === me.id ? h('span', { class: 'dim' }, 'You') : h('button', { class: 'small danger', onclick: () => remove(r).catch(err => toast(String(err.message || err), true)) }, 'Remove')])),
    h('h2', {}, 'Give someone a role'), h('div', { class: 'row' }, q), results);
}

function debounce(fn, ms = 250) {
  let t;
  return () => { clearTimeout(t); t = setTimeout(() => fn().catch(err => toast(String(err.message || err), true)), ms); };
}

window.addEventListener('unhandledrejection', e => { toast(String(e.reason?.message || e.reason), true); });
start().catch(err => show(h('div', { class: 'gate' }, h('div', { class: 'card' }, h('h1', {}, 'Organizer console'), h('p', { class: 'bad' }, String(err.message || err))))));
