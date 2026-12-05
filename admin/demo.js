// A stand-in for the database so the console can be tried without signing in:
// open /admin/?demo=1 on localhost. Nothing is saved and nothing leaves the page.
// It follows the same rules the database does where they shape the screens
// (reasons required, status moves, idempotency keys, an audit line per change).
import { Game, botAction, mulberry32, sha256Hex } from '../rules/engine.js';

const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const NAMES = ['Skyler', 'Mei_Lin', 'Ahad', 'Jasper', 'Wing', 'Priya', 'Tomas', 'Yuki', 'Dana', 'Leo_K', 'Farah', 'Chen', 'Olu', 'Ines', 'Rui', 'Hana'];

function playedHands(seed, count) {
  const g = new Game({ minFaan: 3 });
  const rand = mulberry32(seed);
  const hands = [];
  for (let n = 1; n <= count; n++) {
    const s = sha256Hex('demo ' + seed + ' ' + n);
    if (n === 1) g.startHand(s); else g.nextHand(s);
    g.advance();
    while (g.phase !== 'over') { for (const p of g.waitingOn()) g.apply(p, botAction(g, p, 1, rand)); g.advance(); }
    const log = g.handLog(), r = g.view(-1).result;
    hands.push({ id: seed * 100 + n, hand_no: n, seed: s, seed_hash: sha256Hex(s), engine_version: log.v, dealer: log.setup.dealer, round_wind: log.setup.roundWind,
      actions: log.actions, deltas: g.result.deltas.slice(), ended_at: new Date(Date.now() - 3600e3 + n * 240e3).toISOString(),
      result: { winner: r.type === 'win' ? r.winner : null, self_draw: !!r.selfDraw, discarder: r.type === 'win' && !r.selfDraw ? r.from : null, faan: r.faan ?? 0, setup: log.setup, scores: g.scores.slice() } });
  }
  return hands;
}

// `gate` acts out the steps before the console opens: 'signin', 'norole', 'enroll' or 'code'.
export function createDemoData(gate = '') {
  const now = Date.now();
  const players = NAMES.map((name, i) => ({ id: uuid(i + 1), name, guest: false, since: new Date(now - (40 - i) * 86400e3).toISOString(),
    venmo: i % 5 === 4 ? null : name.replace('_', '-') + '-mj', zelle: i % 5 === 4 && i !== 9 ? name.toLowerCase() + '@example.com' : null, country: 'US', state: 'CA' }));
  const who = new Map(players.map(p => [p.id, p]));
  const me = { id: uuid(1), email: 'organizer@example.com', guest: false, role: gate === 'norole' ? null : 'admin', twoFactor: !['enroll', 'code'].includes(gate), factorId: gate === 'enroll' ? null : 'demo' };
  let signedIn = gate !== 'signin';
  const T1 = uuid(101), T2 = uuid(102), T3 = uuid(103);
  const base = { reg_opens_at: new Date(now - 7 * 86400e3).toISOString(), cut_bps: 1000, cut_flat_cents: 0, added_cents: 0, guarantee_cents: 0, payout_table: null, min_players: 4, max_players: 256,
    format: { rounds: 3, hands_per_round: 8, round_cap_minutes: 25, final_hands: 8, carry_over_pct: 50 }, unit_cents: 1 };
  const events = [
    { ...base, id: T2, number: 12, name: 'Nightly 7 PM', status: 'registration', start_at: new Date(now + 5 * 3600e3).toISOString(), entry_cents: 1000 },
    { ...base, id: T1, number: 11, name: 'Nightly 7 PM', status: 'completed', start_at: new Date(now - 19 * 3600e3).toISOString(), entry_cents: 1000 },
    { ...base, id: T3, number: 13, name: 'Saturday Freeroll', status: 'draft', start_at: new Date(now + 53 * 3600e3).toISOString(), entry_cents: 0, added_cents: 10000 },
  ];
  let ledgerId = 0;
  const ledger = [], audit = [], imports = [];
  const log = (action, target, before, after) => audit.unshift({ id: audit.length + 1, actor_id: me.id, action, target, before, after, at: new Date().toISOString() });
  const addRow = r => {
    if (r.idempotency_key) { const old = ledger.find(x => x.idempotency_key === r.idempotency_key); if (old) return old; }
    const row = { id: ++ledgerId, user_id: null, tournament_id: null, entry_id: null, external_ref: null, note: null, idempotency_key: null, created_by: me.id, created_at: new Date().toISOString(), status_ref: null, status_at: new Date().toISOString(), ...r };
    ledger.push(row);
    return row;
  };
  const code = (no, i) => 'MJ-' + no + '-' + 'ABCDEFGHJKMNPQRSTUVWXYZ'[i] + '7' + 'KQRSTUVWXYZ23456789'[i];
  const entries = [];
  // Last night's event: 16 played, places known, not yet settled so the console can do it.
  players.forEach((p, i) => {
    const e = { id: uuid(200 + i), tournament_id: T1, user_id: p.id, ref_code: code(11, i), status: i === 15 ? 'no_show' : 'checked_in', paid_via: i === 3 ? 'ticket' : 'venmo', paid_ref: i === 3 ? 'ticket:launch' : '40' + (17000000 + i * 7919),
      place: i === 15 ? null : i + 1, points: i === 15 ? null : Math.max(0, 12 - i), prize_cents: null, registered_at: new Date(now - 30 * 3600e3 + i * 600e3).toISOString() };
    entries.push(e);
    addRow({ user_id: p.id, tournament_id: T1, entry_id: e.id, type: i === 3 ? 'ticket' : 'entry', amount_cents: 1000, status: 'confirmed', external_ref: e.paid_ref, idempotency_key: 'entry:' + e.id });
  });
  // Tonight's event: ten registered, six paid.
  players.slice(0, 10).forEach((p, i) => {
    const e = { id: uuid(300 + i), tournament_id: T2, user_id: p.id, ref_code: code(12, i), status: i < 6 ? 'paid' : 'registered', paid_via: i < 6 ? 'venmo' : null, paid_ref: i < 6 ? '41' + (22000000 + i * 104729) : null,
      place: null, points: null, prize_cents: null, registered_at: new Date(now - 10 * 3600e3 + i * 900e3).toISOString() };
    entries.push(e);
    if (i < 6) addRow({ user_id: p.id, tournament_id: T2, entry_id: e.id, type: 'entry', amount_cents: 1000, status: 'confirmed', external_ref: e.paid_ref, idempotency_key: 'entry:' + e.id });
  });
  const games = [1, 2].map(n => ({ id: uuid(400 + n), tournament_id: T1, round: 1, table: n, status: 'finished', seats: players.slice((n - 1) * 4, n * 4).map((p, seat) => ({ seat, userId: p.id, name: p.name, points: 0 })), hands: null }));
  const flags = [
    { id: uuid(501), kind: 'deal_in_pattern', user_ids: [players[5].id, players[6].id], tournament_id: T1, status: 'open', created_at: new Date(now - 17 * 3600e3).toISOString(), review_note: null,
      evidence: { discarder: players[5].id, winner: players[6].id, dealIns: 4, handsTogether: 8, chance: 0.00074, note: 'Dealt in 4 times in 8 hands at the same table. An ordinary player does that about 6% of hands.' } },
    { id: uuid(502), kind: 'shared_ip', user_ids: [players[5].id, players[6].id], tournament_id: T1, status: 'open', created_at: new Date(now - 17 * 3600e3).toISOString(), review_note: null,
      evidence: { fingerprint: '9f2c41d07ab35e16', players: 2, seatedTogetherHands: 8, note: 'These entrants connected from the same network address. Housemates and shared offices do this too.' } },
    { id: uuid(503), kind: 'timing_pattern', user_ids: [players[11].id], tournament_id: T1, status: 'open', created_at: new Date(now - 17 * 3600e3).toISOString(), review_note: null,
      evidence: { decisions: 212, meanMs: 1504, spread: 0.031, under250msShare: 0, note: 'Response times are almost identical from move to move. People vary far more.' } },
  ];
  const roles = [{ user_id: players[0].id, role: 'admin', granted_at: new Date(now - 30 * 86400e3).toISOString() }, { user_id: players[2].id, role: 'organizer', granted_at: new Date(now - 20 * 86400e3).toISOString() }];
  const balanceOf = id => {
    const rows = ledger.filter(r => r.tournament_id === id), sum = t => rows.filter(r => r.type === t).reduce((a, r) => a + r.amount_cents, 0);
    const net = rows.reduce((a, r) => a + r.amount_cents, 0);
    return { tournament_id: id, entries_cents: sum('entry'), tickets_cents: sum('ticket'), added_cents: sum('added'), overlay_cents: sum('overlay'), refunds_cents: -sum('refund'), prizes_cents: -sum('prize'), house_cut_cents: -sum('house_cut'), adjustments_cents: sum('adjustment'), net_cents: net, balanced: net === 0 };
  };
  const need = (v, msg) => { if (!String(v ?? '').trim()) throw new Error(msg); };
  const entry = id => { const e = entries.find(x => x.id === id); if (!e) throw new Error('entry not found'); return e; };
  const wait = v => new Promise(r => setTimeout(() => r(structuredClone(v)), 60));

  return {
    demo: true,
    me: () => wait(signedIn ? me : null),
    signInWithGoogle: async () => { signedIn = true; }, sendEmailLink: async () => ({ status: 'sent' }), signOut: async () => { signedIn = false; },
    enrollTwoFactor: async () => ({ factorId: 'demo', qr: '', secret: 'JBSW Y3DP EHPK 3PXP' }),
    async verifyTwoFactor(_factorId, code) {
      if (!/^[0-9]{6}$/.test(String(code)) || code === '000000') throw new Error('That code is not right. Check the app and try again.');
      me.twoFactor = true; me.factorId = 'demo';
    },
    events: () => wait(events.map(t => ({ ...t, balance: balanceOf(t.id) }))),
    async createEvent(f) {
      need(f.name, 'name is required');
      const t = { ...base, id: uuid(110 + events.length), number: 11 + events.length, status: 'draft', entry_cents: 0, ...f };
      events.unshift(t); log('tournament.create', 'tournament:' + t.id, null, t);
      return wait(t);
    },
    async setEventStatus(id, status) {
      const t = events.find(x => x.id === id);
      if (['completed', 'cancelled'].includes(t.status)) throw new Error('tournament is ' + t.status);
      log('tournament.status', 'tournament:' + id, { status: t.status }, { status }); t.status = status;
      return wait(t);
    },
    entries: id => wait(entries.filter(e => e.tournament_id === id).map(e => ({ ...e, name: who.get(e.user_id).name, venmo: who.get(e.user_id).venmo, zelle: who.get(e.user_id).zelle }))),
    async confirmPayment(id, via, ref) {
      const e = entry(id);
      if (['paid', 'checked_in'].includes(e.status)) return wait(e);
      if (e.status !== 'registered') throw new Error('entry is ' + e.status);
      const before = { ...e };
      Object.assign(e, { status: 'paid', paid_via: via, paid_ref: ref || null });
      addRow({ user_id: e.user_id, tournament_id: e.tournament_id, entry_id: id, type: via === 'ticket' ? 'ticket' : 'entry', amount_cents: events.find(t => t.id === e.tournament_id).entry_cents, status: 'confirmed', external_ref: ref || null, idempotency_key: 'entry:' + id });
      log('entry.confirm_payment', 'entry:' + id, before, { ...e });
      return wait(e);
    },
    async setEntryStatus(id, status, reason) {
      need(reason, 'a reason is required');
      const e = entry(id), before = { ...e };
      e.status = status; log('entry.status', 'entry:' + id, before, { ...e, reason });
      return wait(e);
    },
    async setEntryResult(id, place, points, prize, reason) {
      const e = entry(id), before = { ...e };
      if (e.place != null && e.prize_cents != null && !String(reason ?? '').trim()) throw new Error('changing a recorded result needs a reason');
      Object.assign(e, { place, points, prize_cents: prize }); log('entry.result', 'entry:' + id, before, { ...e, reason });
      return wait(e);
    },
    imports: id => wait(imports.filter(i => i.tournament_id === id)),
    async recordImport(id, file, rows, matched, unmatched) {
      imports.unshift({ id: uuid(600 + imports.length), tournament_id: id, file_name: file, rows, matched, unmatched, created_at: new Date().toISOString() });
      log('payment.import', 'tournament:' + id, null, { file, matched, unmatched });
    },
    ledger: id => wait(ledger.filter(r => r.tournament_id === id)),
    async addLedger(r) {
      if (r.type === 'entry') throw new Error('use staff_confirm_payment for entry fees');
      const row = addRow({ user_id: r.userId ?? null, tournament_id: r.tournamentId ?? null, entry_id: r.entryId ?? null, type: r.type, amount_cents: r.amountCents, note: r.note ?? null, external_ref: r.externalRef ?? null,
        status: r.status ?? (r.type === 'prize' ? 'pending' : 'confirmed'), idempotency_key: r.key ?? null });
      log('ledger.add', 'ledger:' + row.id, null, { ...row });
      return wait(row);
    },
    async setLedgerStatus(id, status, ref, note) {
      const row = ledger.find(r => r.id === id);
      const ok = { pending: ['confirmed', 'sent'], sent: ['received'], confirmed: [], received: [] }[row.status];
      if (!ok.includes(status)) throw new Error('cannot move ledger row ' + id + ' from ' + row.status + ' to ' + status);
      log('ledger.status', 'ledger:' + id, { status: row.status }, { status, external_ref: ref, note });
      Object.assign(row, { status, status_ref: ref || null, status_at: new Date().toISOString() });
      return status;
    },
    flags: (status = 'open') => wait(flags.filter(f => f.status === status).map(f => ({ ...f, names: f.user_ids.map(id => who.get(id)?.name ?? id.slice(0, 8)) }))),
    async reviewFlag(id, status, note) {
      const f = flags.find(x => x.id === id);
      log('flag.review', 'flag:' + id, { status: f.status }, { status, note });
      Object.assign(f, { status, review_note: note, reviewed_at: new Date().toISOString() });
    },
    games: id => wait(games.filter(g => g.tournament_id === id).map(({ hands, ...g }) => g)),
    gamesOf: (ids, tid) => wait(games.filter(g => (!tid || g.tournament_id === tid) && ids.every(id => g.seats.some(s => s.userId === id))).map(g => ({ id: g.id, round: g.round, table: g.table }))),
    async hands(gameId) {
      const g = games.find(x => x.id === gameId);
      if (!g) return [];
      g.hands ??= playedHands(Number(gameId.slice(-3)), 4);
      return wait(g.hands);
    },
    seatsOf: gameId => wait((games.find(g => g.id === gameId)?.seats ?? []).map(s => s.name)),
    findPlayers: q => wait(players.filter(p => p.name.toLowerCase().startsWith(String(q).toLowerCase())).slice(0, 20)),
    player: id => wait({ ...who.get(id), entries: entries.filter(e => e.user_id === id), ledger: ledger.filter(r => r.user_id === id).reverse(), flags: flags.filter(f => f.user_ids.includes(id)) }),
    audit: () => wait(audit),
    roles: () => wait(roles.map(r => ({ ...r, name: who.get(r.user_id).name }))),
    async setRole(id, role) {
      if (id === me.id) throw new Error('admins cannot change their own role');
      const i = roles.findIndex(r => r.user_id === id), old = roles[i]?.role ?? null;
      if (i >= 0) roles.splice(i, 1);
      if (role) roles.push({ user_id: id, role, granted_at: new Date().toISOString() });
      log('role.set', 'user:' + id, { role: old }, { role });
    },
    names: async ids => new Map(ids.map(id => [id, who.get(id)?.name ?? id.slice(0, 8)])),
  };
}
