/**
 * Phase 5 "done when": 50 randomized events (field sizes 4–120, ties forced,
 * guarantees on and off) all balance to the cent, each going from registration
 * through Venmo CSV reconciliation to a completed settlement sheet.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Ledger,
  makeRefCode,
  parseVenmoStatement,
  reconcileVenmo,
  applyReconciliation,
  confirmEntryManually,
  redeemTicket,
  refundEntry,
  settleEvent,
  eventBalance,
  buildSettlementSheet,
  settlementCsv,
  markPrizeSent,
  computePool,
  payoutTableFor,
  parseCsv,
  formatCents,
  toCsv,
  type Finisher,
  type PoolConfig,
  type EntryForMatching,
} from '../src/index.ts';

/** Small seeded PRNG (mulberry32) so failures reproduce. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = Number(process.env.PAYOUT_SEED ?? 20261205);
const EVENTS = 50;
const FIELD_SIZES_TO_COVER = [4, 7, 8, 15, 16, 31, 32, 63, 64, 135];

function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}
function int(r: () => number, lo: number, hi: number): number {
  return lo + Math.floor(r() * (hi - lo + 1));
}

/** Build a Venmo statement CSV the way Venmo lays it out, with noise rows. */
function venmoCsv(rows: { id: string; note: string; amount: string; status?: string; from: string }[]): string {
  const header = ['', 'ID', 'Datetime', 'Type', 'Status', 'Note', 'From', 'To', 'Amount (total)', 'Amount (tip)', 'Amount (tax)', 'Amount (fee)', 'Funding Source', 'Destination'];
  return toCsv([
    ['Account Statement - (@Organizer)'],
    ['Account Activity'],
    header,
    ...rows.map((r) => ['', r.id, '2026-12-14T01:00:00', 'Payment', r.status ?? 'Complete', r.note, r.from, 'Organizer', r.amount, '', '0', '', '', 'Venmo balance']),
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '$0.00'],
  ]).replace(/'(\+ \$)/g, '$1').replace(/'(- \$)/g, '$1'); // toCsv escapes leading +/-; Venmo's real file does not
}

interface Stats {
  overlayEvents: number;
  tiedEvents: number;
  tieAtFirst: number;
  dollarUnit: number;
  flatCut: number;
  tickets: number;
  refunds: number;
  mismatches: number;
  sizes: number[];
}

function runEvent(index: number, r: () => number, stats: Stats): void {
  const tournamentId = `evt-${index}`;
  const eventNo = 1000 + index;
  const registered = index < FIELD_SIZES_TO_COVER.length ? FIELD_SIZES_TO_COVER[index]! + int(r, 0, 3) : int(r, 4, 124);
  const entryCents = pick(r, [500, 1000, 1337, 2000, 2500, 5000, 999]);
  const unitCents = r() < 0.4 ? 100 : 1;
  const flat = r() < 0.25;
  const cfg: PoolConfig = {
    entryCents,
    cutBps: flat ? undefined : pick(r, [0, 500, 1000, 1000, 1250, 1500]),
    cutFlatCents: flat ? int(r, 0, Math.floor(entryCents / 4)) : null,
    addedCents: r() < 0.3 ? int(r, 1, 50000) : 0,
    unitCents,
  };
  if (r() < 0.5) {
    // guarantee on: sometimes far above the field, sometimes below
    cfg.guaranteeCents = int(r, 1, Math.ceil(registered * entryCents * 1.5));
  }
  if (unitCents === 100) stats.dollarUnit++;
  if (flat) stats.flatCut++;

  const ledger = new Ledger();
  const actor = { by: 'organizer', at: `2026-12-${String(1 + (index % 28)).padStart(2, '0')}T02:00:00Z` };

  // 1. Registration: every player gets a reference code.
  const taken = new Set<string>();
  const players = Array.from({ length: registered }, (_, i) => {
    const refCode = makeRefCode(eventNo, r, taken);
    taken.add(refCode);
    return { userId: `${tournamentId}-u${i}`, refCode, regOrder: i };
  });

  // 2. Payment: most pay by Venmo, some get a free ticket, some pay the wrong amount
  //    and are confirmed by hand later, a few never pay.
  const ticketHolders = new Set<string>();
  const wrongAmount = new Set<string>();
  const neverPay = new Set<string>();
  const csvRows: Parameters<typeof venmoCsv>[0] = [];
  let txn = index * 10_000;
  for (const p of players) {
    const roll = r();
    if (roll < 0.08) ticketHolders.add(p.userId);
    else if (roll < 0.12 && registered - neverPay.size > 4) neverPay.add(p.userId);
    else if (roll < 0.16) {
      wrongAmount.add(p.userId);
      csvRows.push({ id: String(++txn), note: `mahjong ${p.refCode.toLowerCase()}`, amount: `+ $${formatCents(entryCents - 100)}`, from: p.userId });
    } else {
      const note = pick(r, [p.refCode, `entry ${p.refCode} thx`, p.refCode.replace(/-/g, ' ')]);
      csvRows.push({ id: String(++txn), note, amount: `+ $${formatCents(entryCents)}`, from: p.userId });
    }
  }
  // Noise: outgoing payments, pending payments, unknown codes, a duplicate payment.
  csvRows.push({ id: String(++txn), note: 'rent', amount: '- $500.00', from: 'Organizer' });
  csvRows.push({ id: String(++txn), note: `MJ-${eventNo}-000`, amount: `+ $${formatCents(entryCents)}`, from: 'stranger' });
  csvRows.push({ id: String(++txn), note: 'birthday', amount: '+ $5.00', from: 'friend' });
  const payer = players.find((p) => !ticketHolders.has(p.userId) && !neverPay.has(p.userId) && !wrongAmount.has(p.userId));
  if (payer) {
    csvRows.push({ id: String(++txn), note: payer.refCode, amount: `+ $${formatCents(entryCents)}`, from: payer.userId });
    csvRows.push({ id: String(++txn), note: payer.refCode, amount: `+ $${formatCents(entryCents)}`, from: payer.userId, status: 'Pending' });
  }
  // shuffle rows
  for (let i = csvRows.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [csvRows[i], csvRows[j]] = [csvRows[j]!, csvRows[i]!];
  }

  // 3. Reconcile the uploaded CSV.
  const statement = parseVenmoStatement(venmoCsv(csvRows));
  assert.equal(statement.errors.length, 0);
  const entries: EntryForMatching[] = players.map((p) => ({ userId: p.userId, refCode: p.refCode, status: 'registered' }));
  const rec = reconcileVenmo(statement, entries, entryCents);
  applyReconciliation(ledger, tournamentId, rec, actor.by, actor.at);
  // importing the same file again changes nothing
  const ids = new Set(rec.matched.map((m) => m.transaction.id));
  const afterImport = entries.map((e) => (rec.matched.some((m) => m.userId === e.userId) ? { ...e, status: 'paid' as const } : e));
  assert.equal(reconcileVenmo(statement, afterImport, entryCents, ids).matched.length, 0);
  applyReconciliation(ledger, tournamentId, rec, actor.by, actor.at);

  const matchedUsers = new Set(rec.matched.map((m) => m.userId!));
  for (const p of players) {
    const shouldMatch = !ticketHolders.has(p.userId) && !neverPay.has(p.userId) && !wrongAmount.has(p.userId);
    assert.equal(matchedUsers.has(p.userId), shouldMatch, `${p.userId} match`);
  }
  const outcomes = rec.mismatches.map((m) => m.outcome);
  assert.equal(outcomes.filter((o) => o === 'amount_mismatch').length, wrongAmount.size);
  assert.ok(outcomes.includes('unknown_ref'));
  assert.ok(outcomes.includes('no_ref'));
  if (payer) assert.ok(outcomes.includes('already_paid'));
  stats.mismatches += rec.mismatches.length;

  // Organizer sorts out the mismatches: short payers top up and are confirmed by hand,
  // ticket holders redeem.
  for (const u of wrongAmount) confirmEntryManually(ledger, tournamentId, u, entryCents, actor, 'manual');
  let ticketNo = 0;
  for (const u of ticketHolders) redeemTicket(ledger, tournamentId, u, entryCents, `${tournamentId}-tk${ticketNo++}`, actor);
  stats.tickets += ticketHolders.size;

  // 4. Withdrawals before check-in get a full refund.
  const paidSoFar = players.filter((p) => !neverPay.has(p.userId));
  const withdrawals = new Set<string>();
  for (const p of paidSoFar) {
    if (r() < 0.05 && paidSoFar.length - withdrawals.size > 4) withdrawals.add(p.userId);
  }
  for (const u of withdrawals) assert.ok(refundEntry(ledger, tournamentId, u, 'withdrew before check-in', actor));
  stats.refunds += withdrawals.size;

  const inField = paidSoFar.filter((p) => !withdrawals.has(p.userId));
  assert.ok(inField.length >= 4, 'field has at least 4 players');
  stats.sizes.push(inField.length);

  // 5. Play: a few no-shows (kept in the pool), the rest finish with forced ties.
  const noShows = new Set(inField.filter(() => r() < 0.04).slice(0, Math.max(0, inField.length - 2)).map((p) => p.userId));
  const finishersPool = inField.filter((p) => !noShows.has(p.userId));
  for (let i = finishersPool.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [finishersPool[i], finishersPool[j]] = [finishersPool[j]!, finishersPool[i]!];
  }
  const finishers: Finisher[] = [];
  let pos = 0;
  let forcedTie = false;
  let tieAtFirst = false;
  const forceFirst = index % 5 === 0;
  while (pos < finishersPool.length) {
    const place = pos + 1;
    const remaining = finishersPool.length - pos;
    let size = 1;
    if ((place === 1 && forceFirst) || (place > 1 && place <= 8 && r() < 0.3) || (!forcedTie && place === 2)) {
      size = Math.min(remaining, int(r, 2, 4));
    }
    if (size > 1) {
      forcedTie = true;
      if (place === 1) tieAtFirst = true;
    }
    for (let k = 0; k < size; k++) {
      const p = finishersPool[pos + k]!;
      finishers.push({ userId: p.userId, place, tieOrder: p.regOrder });
    }
    pos += size;
  }
  assert.ok(forcedTie, 'every event has a tie');
  stats.tiedEvents++;
  if (tieAtFirst) stats.tieAtFirst++;

  // 6. Settle.
  const settlement = settleEvent(ledger, { tournamentId, config: cfg, finishers, actor });
  const expectedPool = computePool(cfg, inField.length);
  assert.deepEqual(settlement.pool, expectedPool);
  if (expectedPool.overlayCents > 0) stats.overlayEvents++;
  assert.deepEqual(settlement.table, payoutTableFor(inField.length));

  // Balances to the cent.
  const bal = eventBalance(ledger.rows, tournamentId);
  assert.equal(bal.netCents, 0, `${tournamentId} nets to zero`);
  // The plan's form of the check, extended with tickets and added money.
  assert.equal(
    bal.entriesCents + bal.ticketsCents - bal.refundsCents,
    bal.prizesCents + bal.houseCutCents - bal.overlayCents - bal.addedCents,
  );
  assert.equal(bal.entriesCents + bal.ticketsCents - bal.refundsCents, inField.length * entryCents);
  assert.equal(bal.prizesCents, expectedPool.prizePoolCents);
  assert.equal(bal.houseCutCents, expectedPool.houseCutCents);
  assert.equal(bal.overlayCents, expectedPool.overlayCents);

  // Prize rules.
  const awards = settlement.distribution.awards;
  assert.equal(awards.reduce((s, a) => s + a.amountCents, 0), expectedPool.prizePoolCents);
  const firstPlace = new Set(finishers.filter((f) => f.place === 1).map((f) => f.userId));
  for (const a of awards) {
    assert.ok(Number.isSafeInteger(a.amountCents) && a.amountCents > 0);
    if (!firstPlace.has(a.userId)) assert.equal(a.amountCents % unitCents, 0, 'non-winners get whole units');
  }
  // Better place never earns less; tied players earn the same (1st-place ties within one unit + remainder).
  const byPlace = new Map<number, number[]>();
  for (const a of awards) byPlace.set(a.place, [...(byPlace.get(a.place) ?? []), a.amountCents]);
  let prevMin = Infinity;
  for (const place of [...byPlace.keys()].sort((x, y) => x - y)) {
    const amts = byPlace.get(place)!;
    const max = Math.max(...amts);
    const min = Math.min(...amts);
    if (place === 1) assert.ok(max - min < 2 * unitCents, 'tied winners within a unit');
    else assert.equal(max, min, 'tied players share evenly');
    assert.ok(max <= prevMin || place === 1, 'prizes do not increase with place');
    prevMin = Math.min(prevMin, min);
  }

  // 7. Settlement sheet; some winners lack a Venmo handle.
  const payees = new Map(
    awards.map((a, i) => [a.userId, { displayName: i % 4 === 3 ? `=HYPERLINK("x")${i}` : `Player ${a.userId}`, venmoHandle: i % 5 === 4 ? null : `@player_${index}_${i}` }]),
  );
  let sheet = buildSettlementSheet({ tournamentId, eventName: 'Daily Mahjong', dateLabel: 'Dec 14', awards, payees, ledger });
  assert.equal(sheet.totalCents, expectedPool.prizePoolCents);
  for (const line of sheet.lines) {
    if (line.venmoHandle) {
      const url = new URL(line.venmoUrl!);
      assert.equal(url.searchParams.get('amount'), formatCents(line.amountCents));
      markPrizeSent(ledger, line, `${txn++}`, actor.by, actor.at);
    } else {
      assert.equal(line.status, 'awaiting_details');
    }
  }
  sheet = buildSettlementSheet({ tournamentId, eventName: 'Daily Mahjong', dateLabel: 'Dec 14', awards, payees, ledger });
  assert.equal(sheet.sentCents + sheet.outstandingCents, sheet.totalCents);
  assert.equal(sheet.outstandingCents, sheet.lines.filter((l) => l.status === 'awaiting_details').reduce((s, l) => s + l.amountCents, 0));
  const csv = parseCsv(settlementCsv(sheet));
  for (const row of csv) for (const cell of row) assert.ok(!/^[=+\-@]/.test(cell), `cell escaped: ${cell}`);
  const csvTotal = csv.slice(1, 1 + sheet.lines.length).reduce((s, row) => s + Math.round(Number(row[2]) * 100), 0);
  assert.equal(csvTotal, sheet.totalCents);

  // Still balanced after status changes (statuses never move money).
  assert.equal(eventBalance(ledger.rows, tournamentId).netCents, 0);
}

test(`${EVENTS} randomized events balance to the cent (seed ${SEED})`, () => {
  const r = rng(SEED);
  const stats: Stats = { overlayEvents: 0, tiedEvents: 0, tieAtFirst: 0, dollarUnit: 0, flatCut: 0, tickets: 0, refunds: 0, mismatches: 0, sizes: [] };
  for (let i = 0; i < EVENTS; i++) runEvent(i, r, stats);

  // The run actually covered what the plan asks for.
  assert.equal(stats.tiedEvents, EVENTS);
  assert.ok(stats.overlayEvents > 0, 'some guarantees created an overlay');
  assert.ok(stats.tieAtFirst > 0, 'some ties for 1st');
  assert.ok(stats.dollarUnit > 0 && stats.flatCut > 0 && stats.tickets > 0 && stats.refunds > 0);
  assert.ok(Math.min(...stats.sizes) <= 7, 'smallest bracket covered');
  assert.ok(Math.max(...stats.sizes) >= 64, 'large-field bracket covered');
  console.log(`seed ${SEED}: field sizes ${Math.min(...stats.sizes)}–${Math.max(...stats.sizes)}, overlays ${stats.overlayEvents}, ties for 1st ${stats.tieAtFirst}, $1 unit ${stats.dollarUnit}, flat cut ${stats.flatCut}, tickets ${stats.tickets}, refunds ${stats.refunds}, CSV mismatches flagged ${stats.mismatches}`);
});

test('randomized run holds across 20 more seeds', () => {
  for (let s = 1; s <= 20; s++) {
    const r = rng(SEED + s * 7919);
    const stats: Stats = { overlayEvents: 0, tiedEvents: 0, tieAtFirst: 0, dollarUnit: 0, flatCut: 0, tickets: 0, refunds: 0, mismatches: 0, sizes: [] };
    for (let i = 0; i < EVENTS; i++) runEvent(i, r, stats);
  }
});
