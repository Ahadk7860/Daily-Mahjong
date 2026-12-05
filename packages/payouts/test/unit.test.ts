import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computePool,
  placePrizes,
  distributePrizes,
  payoutTableFor,
  generateTopPercentTable,
  largeFieldPaidPlaces,
  parseMoney,
  formatCents,
  Ledger,
  eventBalance,
  findRefCodes,
  makeRefCode,
  parseCsv,
  toCsv,
  escapeFormula,
  parseVenmoStatement,
  reconcileVenmo,
  applyReconciliation,
  confirmEntryManually,
  refundEntry,
  settleEvent,
  cancelEvent,
  buildSettlementSheet,
  settlementCsv,
  markPrizeSent,
  markPrizeReceived,
  venmoPayUrl,
  playerYearSummary,
  redeemTicket,
} from '../src/index.ts';

const actor = { by: 'admin', at: '2026-12-14T03:00:00Z' };

test('worked example from the build plan: 24 × $20, 10% cut', () => {
  const pool = computePool({ entryCents: 2000, cutBps: 1000 }, 24);
  assert.equal(pool.grossCents, 48000);
  assert.equal(pool.houseCutCents, 4800);
  assert.equal(pool.prizePoolCents, 43200);
  assert.equal(pool.overlayCents, 0);
  const table = payoutTableFor(24);
  assert.deepEqual(placePrizes(pool.prizePoolCents, table, 1), [19440, 11664, 7776, 4320]);
});

test('default house cut is 10%', () => {
  assert.equal(computePool({ entryCents: 2000 }, 10).houseCutCents, 2000);
});

test('flat cut per entry wins over percent', () => {
  const pool = computePool({ entryCents: 2000, cutBps: 1000, cutFlatCents: 300 }, 10);
  assert.equal(pool.houseCutCents, 3000);
  assert.equal(pool.prizePoolCents, 17000);
});

test('added money and guarantee with overlay', () => {
  const pool = computePool({ entryCents: 1000, cutBps: 1000, addedCents: 5000, guaranteeCents: 20000 }, 8);
  // gross 8000 + 5000 = 13000, cut 800, before guarantee 12200, guarantee 20000
  assert.equal(pool.grossCents, 13000);
  assert.equal(pool.poolBeforeGuaranteeCents, 12200);
  assert.equal(pool.prizePoolCents, 20000);
  assert.equal(pool.overlayCents, 7800);
});

test('guarantee below the pool has no overlay', () => {
  const pool = computePool({ entryCents: 2000, guaranteeCents: 10000 }, 24);
  assert.equal(pool.prizePoolCents, 43200);
  assert.equal(pool.overlayCents, 0);
});

test('house cut rounds down to the cent', () => {
  // 7 × $3.33 = $23.31, 10% = 233.1 cents -> 233
  assert.equal(computePool({ entryCents: 333, cutBps: 1000 }, 7).houseCutCents, 233);
});

test('payout tables by field size', () => {
  assert.deepEqual(payoutTableFor(4), [7000, 3000]);
  assert.deepEqual(payoutTableFor(7), [7000, 3000]);
  assert.deepEqual(payoutTableFor(8), [5000, 3000, 2000]);
  assert.deepEqual(payoutTableFor(16), [4500, 2700, 1800, 1000]);
  assert.deepEqual(payoutTableFor(63), [3800, 2200, 1400, 1000, 800, 800]);
  assert.equal(payoutTableFor(64).length, 10);
  assert.equal(largeFieldPaidPlaces(120), 18);
  assert.throws(() => payoutTableFor(3));
  assert.deepEqual(payoutTableFor(30, [6000, 4000]), [6000, 4000]);
  assert.throws(() => payoutTableFor(30, [6000, 3000]), /sum to 10000/);
  assert.throws(() => payoutTableFor(30, [4000, 6000]), /more than place/);
});

test('generated 64+ tables are valid and decreasing', () => {
  for (let n = 64; n <= 256; n++) {
    const t = generateTopPercentTable(n);
    assert.equal(t.reduce((a, b) => a + b, 0), 10000);
    for (let i = 1; i < t.length; i++) assert.ok(t[i]! <= t[i - 1]!);
  }
});

test('dollar unit: prizes round down to $1, leftover to 1st', () => {
  const prizes = placePrizes(43250, [4500, 2700, 1800, 1000], 100);
  // 194.625 -> 194, 116.775 -> 116, 77.85 -> 77, 43.25 -> 43; leftover 2.50 to 1st
  assert.deepEqual(prizes, [19650, 11600, 7700, 4300]);
  assert.equal(prizes.reduce((a, b) => a + b, 0), 43250);
});

test('tie for 2nd shares places 2 and 3', () => {
  const d = distributePrizes(43200, [4500, 2700, 1800, 1000], [
    { userId: 'a', place: 1 },
    { userId: 'b', place: 2 },
    { userId: 'c', place: 2 },
    { userId: 'd', place: 4 },
    { userId: 'e', place: 5 },
  ]);
  const amt = Object.fromEntries(d.awards.map((a) => [a.userId, a.amountCents]));
  assert.deepEqual(amt, { a: 19440, b: 9720, c: 9720, d: 4320 });
});

test('tie straddling the last paid place shares only paid places', () => {
  const d = distributePrizes(10000, [5000, 3000, 2000], [
    { userId: 'a', place: 1 },
    { userId: 'b', place: 2 },
    { userId: 'c', place: 3 },
    { userId: 'd', place: 3 },
    { userId: 'e', place: 3 },
  ]);
  const amt = Object.fromEntries(d.awards.map((a) => [a.userId, a.amountCents]));
  // 2000 / 3 = 666 each, leftover 2 to 1st
  assert.deepEqual(amt, { a: 5002, b: 3000, c: 666, d: 666, e: 666 });
});

test('tie for 1st splits leftover by tieOrder', () => {
  const d = distributePrizes(1001, [7000, 3000], [
    { userId: 'x', place: 1, tieOrder: 2 },
    { userId: 'y', place: 1, tieOrder: 1 },
    { userId: 'z', place: 3 },
  ], 1);
  const amt = Object.fromEntries(d.awards.map((a) => [a.userId, a.amountCents]));
  assert.equal(amt.y, 501);
  assert.equal(amt.x, 500);
  assert.equal(amt.z, undefined);
  assert.equal(d.totalCents, 1001);
});

test('more paid places than finishers rolls unreached prizes to 1st', () => {
  const d = distributePrizes(10000, [5000, 3000, 2000], [
    { userId: 'a', place: 1 },
    { userId: 'b', place: 2 },
  ]);
  assert.deepEqual(d.awards.map((a) => a.amountCents), [7000, 3000]);
});

test('finishers must use competition ranking', () => {
  assert.throws(() => distributePrizes(100, [10000], [{ userId: 'a', place: 1 }, { userId: 'b', place: 1 }, { userId: 'c', place: 2 }]), /competition ranking/);
  assert.throws(() => distributePrizes(100, [10000], [{ userId: 'a', place: 2 }]), /competition ranking/);
});

test('money parsing and formatting without floats', () => {
  assert.equal(parseMoney('+ $1,234.56'), 123456);
  assert.equal(parseMoney('- $20.00'), -2000);
  assert.equal(parseMoney('$20'), 2000);
  assert.equal(parseMoney('0.1'), 10);
  assert.equal(parseMoney('(5.25)'), -525);
  assert.throws(() => parseMoney('abc'));
  assert.equal(formatCents(19440), '194.40');
  assert.equal(formatCents(-5), '-0.05');
});

test('reference codes', () => {
  let i = 0;
  const seq = [0, 0.5, 0.99];
  const code = makeRefCode(1042, () => seq[i++ % 3]!);
  assert.match(code, /^MJ-1042-[A-Z2-9]{3}$/);
  assert.deepEqual(findRefCodes('mahjong mj-1042-k7q thanks'), ['MJ-1042-K7Q']);
  assert.deepEqual(findRefCodes('MJ 1042 K7Q'), ['MJ-1042-K7Q']);
  assert.deepEqual(findRefCodes('xMJ-1042-K7Qx'), []);
  assert.deepEqual(findRefCodes('no code'), []);
});

test('csv round trip and formula escaping', () => {
  const text = toCsv([['a', 'b,c', 'say "hi"', '=SUM(A1)', '+1', '-2', '@x', 'line\nbreak']]);
  const [row] = parseCsv(text);
  assert.deepEqual(row, ['a', 'b,c', 'say "hi"', "'=SUM(A1)", "'+1", "'-2", "'@x", 'line\nbreak']);
  assert.equal(escapeFormula('plain'), 'plain');
});

const STATEMENT = [
  'Account Statement - (@Organizer) ,,,,,,,,,,,,,,,,,,,,,',
  'Account Activity,,,,,,,,,,,,,,,,,,,,,',
  ',ID,Datetime,Type,Status,Note,From,To,Amount (total),Amount (tip),Amount (tax),Amount (fee),Tax Rate,Tax Exempt,Funding Source,Destination,Beginning Balance,Ending Balance,Statement Period Venmo Fees,Terminal Location,Year to Date Venmo Fees,Disclaimer',
  ',,,,,,,,,,,,,,,,$0.00,,,,,',
  ',4001,2026-12-14T01:00:00,Payment,Complete,MJ-7-AAA,Ann,Organizer,+ $20.00,,0,,0,,,Venmo balance,,,,Venmo,,',
  ',4002,2026-12-14T01:01:00,Payment,Complete,"entry mj-7-bbb, thanks",Bo,Organizer,+ $20.00,,0,,0,,,Venmo balance,,,,Venmo,,',
  ',4003,2026-12-14T01:02:00,Payment,Complete,MJ-7-CCC,Cy,Organizer,+ $10.00,,0,,0,,,Venmo balance,,,,Venmo,,',
  ',4004,2026-12-14T01:03:00,Payment,Complete,MJ-7-ZZZ,Di,Organizer,+ $20.00,,0,,0,,,Venmo balance,,,,Venmo,,',
  ',4005,2026-12-14T01:04:00,Payment,Complete,lunch,Ed,Organizer,+ $20.00,,0,,0,,,Venmo balance,,,,Venmo,,',
  ',4006,2026-12-14T01:05:00,Payment,Complete,MJ-7-AAA,Ann,Organizer,+ $20.00,,0,,0,,,Venmo balance,,,,Venmo,,',
  ',4007,2026-12-14T01:06:00,Payment,Complete,rent,Organizer,Fay,- $500.00,,0,,0,,Venmo balance,,,,,Venmo,,',
  ',4008,2026-12-14T01:07:00,Payment,Pending,MJ-7-DDD,Gil,Organizer,+ $20.00,,0,,0,,,Venmo balance,,,,Venmo,,',
  ',,,,,,,,,,,,,,,,,$80.00,$0.00,,$0.00,"Disclaimer, with comma"',
].join('\n');

test('venmo statement parsing and reconciliation', () => {
  const parsed = parseVenmoStatement(STATEMENT);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.transactions.length, 8);
  assert.equal(parsed.transactions[6]!.amountCents, -50000);
  const entries = [
    { userId: 'ann', refCode: 'MJ-7-AAA', status: 'registered' as const },
    { userId: 'bo', refCode: 'MJ-7-BBB', status: 'registered' as const },
    { userId: 'cy', refCode: 'MJ-7-CCC', status: 'registered' as const },
    { userId: 'dee', refCode: 'MJ-7-DDD', status: 'registered' as const },
  ];
  const rec = reconcileVenmo(parsed, entries, 2000);
  const outcome = Object.fromEntries(rec.results.map((r) => [r.transaction.id, r.outcome]));
  assert.deepEqual(outcome, {
    '4001': 'matched',
    '4002': 'matched',
    '4003': 'amount_mismatch',
    '4004': 'unknown_ref',
    '4005': 'no_ref',
    '4006': 'already_paid',
    '4007': 'ignored',
    '4008': 'ignored',
  });
  assert.deepEqual(rec.unpaid.map((e) => e.userId), ['cy', 'dee']);

  const ledger = new Ledger();
  applyReconciliation(ledger, 't7', rec, 'admin', actor.at);
  applyReconciliation(ledger, 't7', rec, 'admin', actor.at); // re-import: no duplicates
  assert.equal(ledger.rows.length, 2);
  const paidNow = entries.map((e) => (e.userId === 'ann' || e.userId === 'bo' ? { ...e, status: 'paid' as const } : e));
  const again = reconcileVenmo(parsed, paidNow, 2000, new Set(['4001', '4002']));
  assert.equal(again.matched.length, 0);
});

test('statement too large or wrong file', () => {
  assert.throws(() => parseVenmoStatement('a,b\n1,2'), /Venmo statement/);
  assert.throws(() => parseVenmoStatement('x'.repeat(1_000_001)), /larger than/);
});

test('ledger is append-only with validated signs and statuses', () => {
  const l = new Ledger();
  assert.throws(() => l.append({ tournamentId: 't', userId: 'u', type: 'entry', amountCents: -1, createdBy: 'a', createdAt: actor.at }), /positive/);
  assert.throws(() => l.append({ tournamentId: 't', userId: 'u', type: 'prize', amountCents: 1, createdBy: 'a', createdAt: actor.at }), /negative/);
  assert.throws(() => l.append({ tournamentId: 't', type: 'adjustment', amountCents: 5, createdBy: 'a', createdAt: actor.at }), /reason/);
  assert.throws(() => l.append({ tournamentId: 't', userId: 'u', type: 'entry', amountCents: 1.5, createdBy: 'a', createdAt: actor.at }), /whole number/);
  const row = l.append({ tournamentId: 't', userId: 'u', type: 'prize', amountCents: -100, createdBy: 'a', createdAt: actor.at });
  assert.equal(l.statusOf(row.id), 'pending');
  assert.throws(() => l.setStatus(row.id, 'received', 'a', actor.at), /cannot move/);
  l.setStatus(row.id, 'sent', 'a', actor.at, 'venmo:1');
  l.setStatus(row.id, 'received', 'u', actor.at);
  assert.throws(() => l.setStatus(row.id, 'sent', 'a', actor.at));
  assert.ok(Object.isFrozen(row));
  const copy = Ledger.from(l.rows, l.statusChanges);
  assert.equal(copy.statusOf(row.id), 'received');
  assert.equal(copy.externalRefOf(row.id), 'venmo:1');
});

test('full small event: manual confirms, withdrawal, ticket, settlement, sheet', () => {
  const l = new Ledger();
  const players = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
  for (const p of players.slice(0, 5)) confirmEntryManually(l, 'ev', p, 2000, actor);
  redeemTicket(l, 'ev', 'p6', 2000, 'tk1', actor);
  confirmEntryManually(l, 'ev', 'p7', 2000, actor);
  refundEntry(l, 'ev', 'p7', 'withdrew before check-in', actor);
  const s = settleEvent(l, {
    tournamentId: 'ev',
    config: { entryCents: 2000, cutBps: 1000 },
    finishers: players.map((userId, i) => ({ userId, place: i + 1 })),
    actor,
  });
  assert.equal(s.pool.entries, 6);
  assert.equal(s.pool.prizePoolCents, 10800);
  assert.deepEqual(s.distribution.awards.map((a) => a.amountCents), [7560, 3240]);
  assert.ok(eventBalance(l.rows, 'ev').balanced);
  // retrying settlement writes nothing new
  const before = l.rows.length;
  settleEvent(l, { tournamentId: 'ev', config: { entryCents: 2000, cutBps: 1000 }, finishers: players.map((userId, i) => ({ userId, place: i + 1 })), actor });
  assert.equal(l.rows.length, before);

  const payees = new Map([
    ['p1', { displayName: '=cmd|calc', venmoHandle: '@Winner-One' }],
    ['p2', { displayName: 'Two' }],
  ]);
  let sheet = buildSettlementSheet({ tournamentId: 'ev', eventName: 'Daily Mahjong', dateLabel: 'Dec 14', awards: s.distribution.awards, payees, ledger: l });
  assert.equal(sheet.lines[0]!.status, 'pending');
  assert.equal(sheet.lines[0]!.note, 'Daily Mahjong – Dec 14 – 1st place');
  assert.equal(sheet.lines[0]!.venmoUrl, venmoPayUrl('Winner-One', 7560, 'Daily Mahjong – Dec 14 – 1st place'));
  assert.match(sheet.lines[0]!.venmoUrl!, /amount=75\.60/);
  assert.equal(sheet.lines[1]!.status, 'awaiting_details');
  markPrizeSent(l, sheet.lines[0]!, '998877', 'admin', actor.at);
  sheet = buildSettlementSheet({ tournamentId: 'ev', eventName: 'Daily Mahjong', dateLabel: 'Dec 14', awards: s.distribution.awards, payees, ledger: l });
  assert.equal(sheet.lines[0]!.status, 'sent');
  assert.equal(sheet.lines[0]!.externalRef, 'venmo:998877');
  assert.equal(sheet.sentCents, 7560);
  assert.equal(sheet.outstandingCents, 3240);
  markPrizeReceived(l, sheet.lines[0]!, 'p1', actor.at);
  const csv = settlementCsv(sheet);
  assert.ok(csv.includes("'=cmd|calc"));
  assert.ok(!/(^|,)=cmd/m.test(csv));
  assert.equal(playerYearSummary(l.rows, 'p1', 2026).winningsCents, 7560);
});

test('cancelled event refunds everyone and balances', () => {
  const l = new Ledger();
  for (const p of ['a', 'b', 'c']) confirmEntryManually(l, 'c1', p, 1500, actor);
  const refunds = cancelEvent(l, 'c1', actor);
  assert.equal(refunds.length, 3);
  assert.ok(eventBalance(l.rows, 'c1').balanced);
  assert.equal(refundEntry(l, 'c1', 'a', 'again', actor), null);
});

test('settlement rejects a finisher without a paid entry', () => {
  const l = new Ledger();
  for (const p of ['a', 'b', 'c', 'd']) confirmEntryManually(l, 'x', p, 1000, actor);
  assert.throws(
    () => settleEvent(l, { tournamentId: 'x', config: { entryCents: 1000 }, finishers: [{ userId: 'zz', place: 1 }], actor }),
    /no paid entry/,
  );
});
