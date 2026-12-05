// Settling a finished tournament: the prize pool, who is paid what, and the
// ledger rows that record it. The sums are done by @daily-mahjong/payouts; this
// file only joins the tournament's result to the event's ledger.
//
// The app never moves money. Settlement writes what is owed (pending prize rows);
// the organizer pays by hand from the settlement sheet and marks each one sent.
import {
  computePool, distributePrizes, eventBalance, Ledger, payoutTableFor, settleEvent,
  type Award, type Finisher, type LedgerRow, type PoolBreakdown, type PoolConfig,
} from '@daily-mahjong/payouts';

// What the database holds about an event's money when it finishes.
export interface TournamentMoney {
  config: PoolConfig;
  payoutTable: number[] | null;      // the event's own table, or null for the default by field size
  ledger: LedgerRow[];               // every ledger row of the event so far
}

export interface SettlementRow {
  userId: string | null;
  type: LedgerRow['type'];
  amountCents: number;
  status: LedgerRow['status'];
  note: string | null;
  idempotencyKey: string;
}

export interface SettlementPlan {
  tournamentId: string;
  pool: PoolBreakdown;
  table: number[];
  awards: Award[];
  rows: SettlementRow[];             // rows to add; a retry adds none twice (idempotency keys)
  netCents: number;                  // the event's ledger after settlement: always 0
}

export const SYSTEM_ACTOR = 'system';

// Returns null when the event has no money in it at all (a free event with nothing added).
// Throws when the ledger and the result do not agree, e.g. a finisher without a paid entry:
// nothing is written then, and an organizer settles by hand once the ledger is put right.
export function planSettlement(tournamentId: string, money: TournamentMoney, finishers: readonly Finisher[], at: string): SettlementPlan | null {
  const cfg = money.config;
  const free = cfg.entryCents === 0;
  if (free && !(cfg.addedCents ?? 0) && !(cfg.guaranteeCents ?? 0)) return null;
  if (!finishers.length) throw new Error('no finishers to settle');

  const ledger = Ledger.from(money.ledger);
  const before = new Set(ledger.rows.map(r => r.id));
  const actor = { by: SYSTEM_ACTOR, at };
  let pool: PoolBreakdown, table: readonly number[], awards: Award[];

  if (!free) {
    const s = settleEvent(ledger, { tournamentId, config: cfg, payoutTable: money.payoutTable, finishers, actor });
    pool = s.pool; table = s.table; awards = s.distribution.awards;
  } else {
    // A freeroll: nobody pays in, so the field is whoever played, and the house funds the whole pool.
    pool = computePool(cfg, finishers.length);
    table = payoutTableFor(finishers.length, money.payoutTable);
    const dist = distributePrizes(pool.prizePoolCents, table, finishers, cfg.unitCents ?? 1);
    awards = dist.awards;
    const base = { tournamentId, createdBy: actor.by, createdAt: at };
    if (pool.addedCents > 0) ledger.append({ ...base, type: 'added', amountCents: pool.addedCents, note: 'added money', idempotencyKey: `added:${tournamentId}` });
    if (pool.overlayCents > 0) ledger.append({ ...base, type: 'overlay', amountCents: pool.overlayCents, note: 'guarantee overlay', idempotencyKey: `overlay:${tournamentId}` });
    for (const a of awards) {
      ledger.append({ ...base, status: 'pending', userId: a.userId, type: 'prize', amountCents: -a.amountCents, note: a.tied ? `place ${a.place} (tied ${a.tiedWith} ways)` : `place ${a.place}`, idempotencyKey: `prize:${tournamentId}:${a.userId}` });
    }
  }

  const balance = eventBalance(ledger.rows, tournamentId);
  if (!balance.balanced) throw new Error(`event ${tournamentId} does not balance after settlement: off by ${balance.netCents} cents`);
  const rows = ledger.rows.filter(r => !before.has(r.id)).map(r => ({
    userId: r.userId, type: r.type, amountCents: r.amountCents, status: r.status, note: r.note, idempotencyKey: r.idempotencyKey!,
  }));
  return { tournamentId, pool, table: [...table], awards, rows, netCents: balance.netCents };
}
