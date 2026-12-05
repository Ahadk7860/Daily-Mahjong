// Settlement: the prize pool and prizes of a finished event, the ledger rows that
// record them, and a whole paid event settled unattended.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import type { LedgerRow } from '@daily-mahjong/payouts';
import { SupabaseBackend, planSettlement, tournamentCode } from '../src/index.ts';
import type { Entrant, TournamentMoney, TournamentSpec, User } from '../src/index.ts';
import { Player, boot, until } from './helpers.ts';

const T = 'eeee5555-0000-4000-8000-000000000005';
const AT = '2026-12-05T03:00:00.000Z';
const ids = (n: number) => Array.from({ length: n }, (_, i) => `u${String(i + 1).padStart(2, '0')}`);
const entry = (userId: string, i: number, cents: number, type: LedgerRow['type'] = 'entry'): LedgerRow =>
  ({ id: String(i + 1), seq: i + 1, tournamentId: T, userId, type, amountCents: cents, status: 'confirmed', externalRef: null, note: null, createdBy: 'staff', createdAt: AT, idempotencyKey: `entry:e-${userId}` });
const places = (us: string[]) => us.map((userId, i) => ({ userId, place: i + 1, tieOrder: i }));
const sum = (rows: { amountCents: number }[]) => rows.reduce((a, r) => a + r.amountCents, 0);

test('a paid event: 10% cut, default table for the field, and the ledger nets to zero', () => {
  const us = ids(16);
  const money: TournamentMoney = { config: { entryCents: 1000, cutBps: 1000 }, payoutTable: null, ledger: us.map((u, i) => entry(u, i, 1000)) };
  const plan = planSettlement(T, money, places(us), AT)!;
  assert.equal(plan.pool.prizePoolCents, 14400);
  assert.equal(plan.pool.houseCutCents, 1600);
  assert.deepEqual(plan.awards.map(a => [a.userId, a.amountCents]), [['u01', 6480], ['u02', 3888], ['u03', 2592], ['u04', 1440]]);
  assert.deepEqual(plan.rows.map(r => r.type), ['house_cut', 'prize', 'prize', 'prize', 'prize']);
  assert.ok(plan.rows.filter(r => r.type === 'prize').every(r => r.status === 'pending' && r.amountCents < 0), 'prizes are owed, not paid');
  assert.equal(sum(money.ledger) + sum(plan.rows), 0);
  assert.equal(plan.netCents, 0);
  assert.deepEqual(plan.rows.map(r => r.idempotencyKey), [`house_cut:${T}`, ...['u01', 'u02', 'u03', 'u04'].map(u => `prize:${T}:${u}`)]);
});

test('a no-show who paid stays in the pool; a ticket counts as a paid entry; a guarantee adds an overlay', () => {
  const us = ids(8);
  const ledger = us.map((u, i) => entry(u, i, 2000, i === 7 ? 'ticket' : 'entry'));
  const money: TournamentMoney = { config: { entryCents: 2000, cutBps: 1000, guaranteeCents: 20000, unitCents: 100 }, payoutTable: null, ledger };
  // u08 paid and never showed: seven finishers, eight entries in the pool.
  const plan = planSettlement(T, money, places(us.slice(0, 7)), AT)!;
  assert.equal(plan.pool.entries, 8);
  assert.equal(plan.pool.poolBeforeGuaranteeCents, 14400);
  assert.equal(plan.pool.overlayCents, 5600);
  assert.equal(sum(plan.awards), 20000);
  assert.ok(plan.awards.every(a => a.amountCents % 100 === 0), 'whole dollars');
  assert.ok(plan.rows.some(r => r.type === 'overlay' && r.amountCents === 5600));
  assert.equal(sum(ledger) + sum(plan.rows), 0);
});

test('settling twice writes nothing twice', () => {
  const us = ids(8);
  const money: TournamentMoney = { config: { entryCents: 500 }, payoutTable: [6000, 4000], ledger: us.map((u, i) => entry(u, i, 500)) };
  const first = planSettlement(T, money, places(us), AT)!;
  const stored = first.rows.map((r, i): LedgerRow => ({ id: String(100 + i), seq: 100 + i, tournamentId: T, userId: r.userId, type: r.type, amountCents: r.amountCents, status: r.status, externalRef: null, note: r.note, createdBy: 'db', createdAt: AT, idempotencyKey: r.idempotencyKey }));
  const again = planSettlement(T, { ...money, ledger: [...money.ledger, ...stored] }, places(us), AT)!;
  assert.deepEqual(again.rows, []);
  assert.deepEqual(again.awards, first.awards);
});

test('a free event has nothing to settle; a freeroll with added money pays from the house', () => {
  const us = ids(8);
  assert.equal(planSettlement(T, { config: { entryCents: 0 }, payoutTable: null, ledger: [] }, places(us), AT), null);
  const plan = planSettlement(T, { config: { entryCents: 0, addedCents: 10000 }, payoutTable: null, ledger: [] }, places(us), AT)!;
  assert.deepEqual(plan.awards.map(a => a.amountCents), [5000, 3000, 2000]);
  assert.deepEqual(plan.rows.map(r => r.type), ['added', 'prize', 'prize', 'prize']);
  assert.equal(sum(plan.rows), 0);
});

test('a finisher without a paid entry stops the settlement and nothing is planned', () => {
  const us = ids(8);
  const money: TournamentMoney = { config: { entryCents: 1000 }, payoutTable: null, ledger: us.slice(0, 7).map((u, i) => entry(u, i, 1000)) };
  assert.throws(() => planSettlement(T, money, places(us), AT), /no paid entry/);
});

// ---- A whole event ----

const people = (n: number): User[] => Array.from({ length: n }, (_, i) => ({ id: `p${String(i + 1).padStart(2, '0')}`, name: `Player ${i + 1}`, guest: false }));
const entrants = (us: User[]): Entrant[] => us.map((u, i) => ({ userId: u.id, entryId: `entry-${u.id}`, name: u.name, registeredAt: 1000 + i }));
const spec = (id: string): TournamentSpec => ({ id, name: 'Paid test event', minPlayers: 4, maxPlayers: 256, format: { roundCapMs: 0, breakMs: 40, minFaan: 0, rounds: 1, handsPerRound: 2, finalHands: 2 } });

test('a paid event settles itself when it finishes, and players see their prizes', async () => {
  const { server, backend, url } = await boot({ tournamentPollMs: 0, tournamentStartMs: 2000, settleRetryMs: 20 });
  const us = people(8);
  const s = spec('ffff6666-0000-4000-8000-000000000006');
  const ledger = us.map((u, i): LedgerRow => ({ ...entry(u.id, i, 1000), tournamentId: s.id }));
  backend.tournaments.set(s.id, { spec: s, startAt: 0, status: 'check_in', entrants: entrants(us), results: [], money: { config: { entryCents: 1000, cutBps: 1000 }, payoutTable: null }, ledger });
  const tour = await server.startTournament(s, entrants(us));
  assert.equal(tour.code, tournamentCode(s.id));
  const players = us.map(u => new Player(url, tour.code, u).connect());
  await until('the event to finish', () => tour.state === 'done', 60000);
  const saved = backend.tournaments.get(s.id)!;
  await until('the settlement', () => saved.prizes !== undefined);
  const order = tour.finalOrder();
  assert.deepEqual([...saved.prizes!], [[order[0].id, 3600], [order[1].id, 2160], [order[2].id, 1440]]);
  assert.equal(sum(saved.ledger!), 0, 'the event balances');
  assert.equal(saved.ledger!.filter(r => r.type === 'prize').length, 3);
  assert.equal(saved.ledger!.find(r => r.type === 'house_cut')!.amountCents, -800);
  const winner = players[us.findIndex(u => u.id === order[0].id)];
  await until('the winner to see the prize', () => winner.tour?.you?.prize === 3600);
  assert.equal(winner.tour!.top[0].prize, 3600);
  assert.equal(winner.tour!.top[3].prize, undefined);
  await server.drain();
});

test('a settlement that cannot be written is tried again; the placings are never lost', async () => {
  const { server, backend, url } = await boot({ tournamentPollMs: 0, tournamentStartMs: 2000, settleRetryMs: 20 });
  const us = people(8);
  const s = spec('abab7777-0000-4000-8000-000000000007');
  const ledger = us.map((u, i): LedgerRow => ({ ...entry(u.id, i, 1000), tournamentId: s.id }));
  backend.tournaments.set(s.id, { spec: s, startAt: 0, status: 'check_in', entrants: entrants(us), results: [], money: { config: { entryCents: 1000 }, payoutTable: null }, ledger });
  const tour = await server.startTournament(s, entrants(us));
  us.map(u => new Player(url, tour.code, u).connect());
  const saved = backend.tournaments.get(s.id)!;
  // The money tables go away just as the event ends, for a moment.
  const real = backend.saveSettlement.bind(backend);
  let failures = 2;
  backend.saveSettlement = async plan => { if (failures-- > 0) throw new Error('database unavailable'); return real(plan); };
  await until('the event to finish', () => tour.state === 'done', 60000);
  await until('the settlement', () => saved.prizes !== undefined);
  assert.equal(saved.results.length, 8);
  assert.equal(sum(saved.ledger!), 0);
  await server.drain();
});

// ---- The calls to Supabase ----

test('the Supabase backend reads the event money and writes the settlement with the SQL function\'s own argument names', async () => {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const http = createServer((req, res) => {
    let raw = '';
    req.on('data', d => { raw += d; });
    req.on('end', () => {
      const path = req.url!;
      calls.push({ method: req.method!, path, body: raw ? JSON.parse(raw) : null });
      const json = (data: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
      if (path.startsWith('/rest/v1/tournaments')) return json([{ entry_cents: 1000, cut_bps: 1000, cut_flat_cents: 0, added_cents: 0, guarantee_cents: 0, unit_cents: 1, payout_table: null }]);
      if (path.startsWith('/rest/v1/ledger_current')) return json(ids(8).map((u, i) => ({ id: i + 1, user_id: u, type: 'entry', amount_cents: 1000, status: 'confirmed', external_ref: null, note: null, idempotency_key: `entry:e-${u}`, created_at: AT })));
      json({ status: 'settled', rows_written: 4 });
    });
  });
  await new Promise<void>(r => http.listen(0, '127.0.0.1', r));
  try {
    const backend = new SupabaseBackend({ url: `http://127.0.0.1:${(http.address() as { port: number }).port}`, serviceKey: 'service-key' });
    const money = (await backend.tournamentMoney(T))!;
    assert.equal(money.config.cutFlatCents, null, 'a flat cut of 0 means the percentage applies');
    assert.equal(money.ledger.length, 8);
    const plan = planSettlement(T, money, places(ids(8)), AT)!;
    assert.equal(plan.pool.houseCutCents, 800);
    await backend.saveSettlement(plan);
    const call = calls.at(-1)!;
    assert.equal(call.path, '/rest/v1/rpc/record_settlement');
    const sql = readFileSync(new URL('../../../supabase/migrations/20261205000700_settlement.sql', import.meta.url), 'utf8');
    const signature = sql.slice(sql.indexOf('create function public.record_settlement('), sql.indexOf('returns jsonb'));
    const params = [...signature.matchAll(/(p_\w+) (?:uuid|jsonb)/g)].map(m => m[1]).sort();
    assert.deepEqual(Object.keys(call.body as object).sort(), params);
    const body = call.body as { p_rows: Record<string, unknown>[]; p_prizes: Record<string, unknown>[] };
    assert.deepEqual(Object.keys(body.p_rows[0]).sort(), ['amount_cents', 'idempotency_key', 'note', 'status', 'type', 'user_id']);
    assert.deepEqual(body.p_prizes[0], { user_id: 'u01', prize_cents: 3600 });
  } finally { http.close(); http.closeAllConnections(); }
});
