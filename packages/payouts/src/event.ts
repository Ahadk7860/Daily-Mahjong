import { eventBalance, LedgerError, paidEntryCentsByPlayer, type Ledger, type LedgerRow } from './ledger.ts';
import { normalizeConfig, computePool, type PoolBreakdown, type PoolConfig } from './pool.ts';
import { distributePrizes, type Award, type Finisher, type PrizeDistribution } from './payouts.ts';
import { payoutTableFor, type PayoutTable } from './tables.ts';

/** Who did it and when, for every ledger write. */
export interface Actor {
  by: string;
  /** ISO-8601 UTC. */
  at: string;
}

/** Organizer confirms one entry by hand (the "one by one" path in the admin console). */
export function confirmEntryManually(ledger: Ledger, tournamentId: string, userId: string, amountCents: number, actor: Actor, externalRef: string | null = null): LedgerRow {
  return ledger.append({
    tournamentId,
    userId,
    type: 'entry',
    amountCents,
    status: 'confirmed',
    externalRef,
    note: 'confirmed by organizer',
    createdBy: actor.by,
    createdAt: actor.at,
    idempotencyKey: `entry:${tournamentId}:${userId}`,
  });
}

/** A free-entry ticket redeemed for this event: counts as a paid entry, funded by the house. */
export function redeemTicket(ledger: Ledger, tournamentId: string, userId: string, entryCents: number, ticketId: string, actor: Actor): LedgerRow {
  return ledger.append({
    tournamentId,
    userId,
    type: 'ticket',
    amountCents: entryCents,
    status: 'confirmed',
    externalRef: `ticket:${ticketId}`,
    note: 'free-entry ticket',
    createdBy: actor.by,
    createdAt: actor.at,
    idempotencyKey: `ticket:${ticketId}`,
  });
}

/**
 * Refund whatever the player has paid into this event (withdrawal, cancellation, or an
 * admin-granted no-show refund). Returns null when they have nothing to refund.
 * A ticket entry is "refunded" back to the house, which keeps the event balanced.
 */
export function refundEntry(ledger: Ledger, tournamentId: string, userId: string, reason: string, actor: Actor): LedgerRow | null {
  const paid = paidEntryCentsByPlayer(ledger.rows, tournamentId).get(userId) ?? 0;
  if (paid <= 0) return null;
  return ledger.append({
    tournamentId,
    userId,
    type: 'refund',
    amountCents: -paid,
    status: 'pending',
    note: reason,
    createdBy: actor.by,
    createdAt: actor.at,
  });
}

/** Players with a paid entry (entry fee or ticket, not refunded) in this event. */
export function paidPlayers(ledger: Ledger, tournamentId: string, entryCents: number): string[] {
  const out: string[] = [];
  for (const [userId, cents] of paidEntryCentsByPlayer(ledger.rows, tournamentId)) {
    if (cents === 0) continue;
    if (cents !== entryCents) {
      throw new LedgerError(`player ${userId} has ${cents} cents of entry money in event ${tournamentId}; expected 0 or ${entryCents}. Fix it with a refund or adjustment first.`);
    }
    out.push(userId);
  }
  return out;
}

export interface SettleInput {
  tournamentId: string;
  config: PoolConfig;
  /** The event's own payout table, or null for the default by field size. */
  payoutTable?: PayoutTable | null;
  /** Final places of human finishers. No-shows and bots are not listed. */
  finishers: readonly Finisher[];
  actor: Actor;
}

export interface Settlement {
  pool: PoolBreakdown;
  table: PayoutTable;
  distribution: PrizeDistribution;
  /** Ledger rows written: added, house_cut, overlay, and one pending prize row per award. */
  rows: LedgerRow[];
  prizeRowByUser: Map<string, LedgerRow>;
}

/**
 * Complete an event: count paid entries from the ledger, compute the pool and prizes,
 * and write the house and prize rows. Afterwards the event's ledger nets to zero.
 * Safe to retry: rows use idempotency keys.
 */
export function settleEvent(ledger: Ledger, input: SettleInput): Settlement {
  const { tournamentId, actor } = input;
  const cfg = normalizeConfig(input.config);
  if (ledger.forTournament(tournamentId).some((r) => r.type === 'prize' && !r.idempotencyKey?.startsWith(`prize:${tournamentId}:`))) {
    throw new LedgerError(`event ${tournamentId} already has prize rows written outside settlement`);
  }
  const paid = new Set(paidPlayers(ledger, tournamentId, cfg.entryCents));
  for (const f of input.finishers) {
    if (!paid.has(f.userId)) throw new LedgerError(`finisher ${f.userId} has no paid entry in event ${tournamentId}`);
  }
  const pool = computePool(cfg, paid.size);
  const table = payoutTableFor(paid.size, input.payoutTable);
  const distribution = distributePrizes(pool.prizePoolCents, table, input.finishers, cfg.unitCents);

  const base = { tournamentId, createdBy: actor.by, createdAt: actor.at, status: 'confirmed' as const };
  const rows: LedgerRow[] = [];
  if (pool.addedCents > 0) {
    rows.push(ledger.append({ ...base, type: 'added', amountCents: pool.addedCents, note: 'added money', idempotencyKey: `added:${tournamentId}` }));
  }
  if (pool.houseCutCents > 0) {
    rows.push(ledger.append({ ...base, type: 'house_cut', amountCents: -pool.houseCutCents, note: 'house cut', idempotencyKey: `house_cut:${tournamentId}` }));
  }
  if (pool.overlayCents > 0) {
    rows.push(ledger.append({ ...base, type: 'overlay', amountCents: pool.overlayCents, note: 'guarantee overlay', idempotencyKey: `overlay:${tournamentId}` }));
  }
  const prizeRowByUser = new Map<string, LedgerRow>();
  for (const a of distribution.awards) {
    const row = ledger.append({
      ...base,
      status: 'pending',
      userId: a.userId,
      type: 'prize',
      amountCents: -a.amountCents,
      note: awardNote(a),
      idempotencyKey: `prize:${tournamentId}:${a.userId}`,
    });
    rows.push(row);
    prizeRowByUser.set(a.userId, row);
  }

  const balance = eventBalance(ledger.rows, tournamentId);
  if (!balance.balanced) {
    throw new LedgerError(`event ${tournamentId} does not balance after settlement: off by ${balance.netCents} cents`);
  }
  return { pool, table, distribution, rows, prizeRowByUser };
}

/** Cancel an event (field below minimum): refund every paid entry. The ledger then nets to zero. */
export function cancelEvent(ledger: Ledger, tournamentId: string, actor: Actor): LedgerRow[] {
  const out: LedgerRow[] = [];
  for (const userId of paidEntryCentsByPlayer(ledger.rows, tournamentId).keys()) {
    const row = refundEntry(ledger, tournamentId, userId, 'event cancelled', actor);
    if (row) out.push(row);
  }
  return out;
}

function awardNote(a: Award): string {
  return a.tied ? `place ${a.place} (tied ${a.tiedWith} ways)` : `place ${a.place}`;
}
