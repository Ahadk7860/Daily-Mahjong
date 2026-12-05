import { assertCents, MoneyError, type Cents } from './money.ts';

/**
 * Append-only money ledger, mirroring the `ledger` table in the build plan.
 *
 * Sign convention: amounts are signed from the point of view of the event's prize
 * account. Money coming in is positive, money going out is negative:
 *
 *   entry      +  a player's entry fee was received
 *   ticket     +  a free-entry ticket was redeemed; the house funds the entry
 *   added      +  added money the house puts into the prize pool
 *   overlay    +  the house covers a guarantee shortfall
 *   refund     −  an entry fee was returned to a player
 *   prize      −  a prize owed / paid to a player
 *   house_cut  −  the house's cut leaves the prize account
 *   adjustment ±  a correction, always with a reason
 *
 * Once an event is settled, every row for it sums to exactly zero. This is the plan's
 * check "entries received − refunds = prizes + house cut − overlay", extended with the
 * `ticket` and `added` rows the plan also asks for, so it holds to the cent.
 */
export type LedgerType = 'entry' | 'ticket' | 'added' | 'overlay' | 'refund' | 'prize' | 'house_cut' | 'adjustment';

export type LedgerStatus = 'pending' | 'confirmed' | 'sent' | 'received';

const SIGN: Record<LedgerType, 1 | -1 | 0> = {
  entry: 1,
  ticket: 1,
  added: 1,
  overlay: 1,
  refund: -1,
  prize: -1,
  house_cut: -1,
  adjustment: 0,
};

/** Status changes allowed on a row. Rows themselves never change; a change is a new event. */
const NEXT_STATUS: Record<LedgerStatus, readonly LedgerStatus[]> = {
  pending: ['confirmed', 'sent'],
  confirmed: [],
  sent: ['received'],
  received: [],
};

export interface LedgerRow {
  readonly id: string;
  readonly seq: number;
  readonly tournamentId: string;
  /** Null for house rows (house_cut, overlay, added). */
  readonly userId: string | null;
  readonly type: LedgerType;
  readonly amountCents: Cents;
  /** Status the row was written with. Use `statusOf` for the current status. */
  readonly status: LedgerStatus;
  readonly externalRef: string | null;
  readonly note: string | null;
  readonly createdBy: string;
  /** ISO-8601 UTC. */
  readonly createdAt: string;
  /** Retries with the same key return the existing row instead of writing a second one. */
  readonly idempotencyKey: string | null;
}

export interface StatusChange {
  readonly rowId: string;
  readonly from: LedgerStatus;
  readonly to: LedgerStatus;
  readonly externalRef: string | null;
  readonly by: string;
  readonly at: string;
}

export interface AppendInput {
  tournamentId: string;
  userId?: string | null;
  type: LedgerType;
  amountCents: Cents;
  status?: LedgerStatus;
  externalRef?: string | null;
  note?: string | null;
  createdBy: string;
  createdAt: string;
  idempotencyKey?: string | null;
}

export class LedgerError extends MoneyError {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerError';
  }
}

export class Ledger {
  readonly #rows: LedgerRow[] = [];
  readonly #changes: StatusChange[] = [];
  readonly #byKey = new Map<string, LedgerRow>();
  readonly #byId = new Map<string, LedgerRow>();
  readonly #status = new Map<string, LedgerStatus>();

  /** Rebuild a ledger from stored rows and status changes (e.g. loaded from Postgres). */
  static from(rows: readonly LedgerRow[], changes: readonly StatusChange[] = []): Ledger {
    const ledger = new Ledger();
    for (const r of [...rows].sort((a, b) => a.seq - b.seq)) ledger.#insert(r);
    for (const c of changes) ledger.#applyChange(c);
    return ledger;
  }

  get rows(): readonly LedgerRow[] {
    return this.#rows;
  }

  get statusChanges(): readonly StatusChange[] {
    return this.#changes;
  }

  append(input: AppendInput): LedgerRow {
    if (input.idempotencyKey) {
      const existing = this.#byKey.get(input.idempotencyKey);
      if (existing) return existing;
    }
    assertCents(input.amountCents, 'amountCents');
    const sign = SIGN[input.type];
    if (sign === undefined) throw new LedgerError(`unknown ledger type ${String(input.type)}`);
    if (input.amountCents === 0) throw new LedgerError(`${input.type} row must not be zero`);
    if (sign !== 0 && Math.sign(input.amountCents) !== sign) {
      throw new LedgerError(`${input.type} rows must be ${sign > 0 ? 'positive' : 'negative'}, got ${input.amountCents}`);
    }
    if (input.type === 'adjustment' && !input.note?.trim()) throw new LedgerError('an adjustment needs a reason in note');
    const playerTypes: LedgerType[] = ['entry', 'ticket', 'refund', 'prize'];
    if (playerTypes.includes(input.type) && !input.userId) throw new LedgerError(`${input.type} row needs a userId`);
    if (!input.createdBy) throw new LedgerError('createdBy is required');
    if (Number.isNaN(Date.parse(input.createdAt))) throw new LedgerError(`createdAt is not a date: ${input.createdAt}`);

    const seq = this.#rows.length + 1;
    const row: LedgerRow = Object.freeze({
      id: `${input.tournamentId}:${seq}`,
      seq,
      tournamentId: input.tournamentId,
      userId: input.userId ?? null,
      type: input.type,
      amountCents: input.amountCents,
      status: input.status ?? (input.type === 'prize' ? 'pending' : 'confirmed'),
      externalRef: input.externalRef ?? null,
      note: input.note ?? null,
      createdBy: input.createdBy,
      createdAt: input.createdAt,
      idempotencyKey: input.idempotencyKey ?? null,
    });
    this.#insert(row);
    return row;
  }

  /** Record a status change (e.g. a prize marked `sent` with the Venmo transaction ID). */
  setStatus(rowId: string, to: LedgerStatus, by: string, at: string, externalRef: string | null = null): StatusChange {
    const row = this.#byId.get(rowId);
    if (!row) throw new LedgerError(`no ledger row ${rowId}`);
    const from = this.statusOf(rowId);
    const change: StatusChange = Object.freeze({ rowId, from, to, externalRef, by, at });
    this.#applyChange(change);
    return change;
  }

  statusOf(rowId: string): LedgerStatus {
    const s = this.#status.get(rowId);
    if (!s) throw new LedgerError(`no ledger row ${rowId}`);
    return s;
  }

  /** Latest external reference for a row (the one it was written with, or from a later status change). */
  externalRefOf(rowId: string): string | null {
    for (let i = this.#changes.length - 1; i >= 0; i--) {
      const c = this.#changes[i]!;
      if (c.rowId === rowId && c.externalRef) return c.externalRef;
    }
    return this.#byId.get(rowId)?.externalRef ?? null;
  }

  forTournament(tournamentId: string): LedgerRow[] {
    return this.#rows.filter((r) => r.tournamentId === tournamentId);
  }

  forPlayer(userId: string): LedgerRow[] {
    return this.#rows.filter((r) => r.userId === userId);
  }

  #insert(row: LedgerRow): void {
    if (this.#byId.has(row.id)) throw new LedgerError(`duplicate ledger row id ${row.id}`);
    this.#rows.push(row);
    this.#byId.set(row.id, row);
    this.#status.set(row.id, row.status);
    if (row.idempotencyKey) this.#byKey.set(row.idempotencyKey, row);
  }

  #applyChange(change: StatusChange): void {
    const current = this.#status.get(change.rowId);
    if (!current) throw new LedgerError(`no ledger row ${change.rowId}`);
    if (current !== change.from || !NEXT_STATUS[current].includes(change.to)) {
      throw new LedgerError(`cannot move row ${change.rowId} from ${current} to ${change.to}`);
    }
    this.#changes.push(change);
    this.#status.set(change.rowId, change.to);
  }
}

export interface EventBalance {
  tournamentId: string;
  entriesCents: Cents;
  ticketsCents: Cents;
  addedCents: Cents;
  overlayCents: Cents;
  refundsCents: Cents;
  prizesCents: Cents;
  houseCutCents: Cents;
  adjustmentsCents: Cents;
  /** Sum of every row. Zero once the event is settled. */
  netCents: Cents;
  balanced: boolean;
}

/**
 * Per-event check shown in the admin console (red when not balanced).
 * Amounts are reported as positive magnitudes except adjustments, which keep their sign.
 */
export function eventBalance(rows: readonly LedgerRow[], tournamentId: string): EventBalance {
  const sums: Record<LedgerType, Cents> = { entry: 0, ticket: 0, added: 0, overlay: 0, refund: 0, prize: 0, house_cut: 0, adjustment: 0 };
  let net = 0;
  for (const r of rows) {
    if (r.tournamentId !== tournamentId) continue;
    sums[r.type] += r.amountCents;
    net += r.amountCents;
  }
  return {
    tournamentId,
    entriesCents: sums.entry,
    ticketsCents: sums.ticket,
    addedCents: sums.added,
    overlayCents: sums.overlay,
    refundsCents: 0 - sums.refund,
    prizesCents: 0 - sums.prize,
    houseCutCents: 0 - sums.house_cut,
    adjustmentsCents: sums.adjustment,
    netCents: net,
    balanced: net === 0,
  };
}

/** Net paid entry money per player for an event: entries + tickets − refunds (+ player adjustments). */
export function paidEntryCentsByPlayer(rows: readonly LedgerRow[], tournamentId: string): Map<string, Cents> {
  const out = new Map<string, Cents>();
  for (const r of rows) {
    if (r.tournamentId !== tournamentId || !r.userId) continue;
    if (r.type === 'entry' || r.type === 'ticket' || r.type === 'refund') {
      out.set(r.userId, (out.get(r.userId) ?? 0) + r.amountCents);
    }
  }
  return out;
}

export interface PlayerYearSummary {
  userId: string;
  year: number;
  /** Prizes won in the year (positive). */
  winningsCents: Cents;
  /** Entry fees paid in the year, net of refunds (tickets excluded: the house paid those). */
  entryFeesCents: Cents;
}

/** Yearly winnings for a player's tax records. Year is taken from createdAt in UTC. */
export function playerYearSummary(rows: readonly LedgerRow[], userId: string, year: number): PlayerYearSummary {
  let winningsCents = 0;
  let entryFeesCents = 0;
  for (const r of rows) {
    if (r.userId !== userId || new Date(r.createdAt).getUTCFullYear() !== year) continue;
    if (r.type === 'prize') winningsCents += -r.amountCents;
    if (r.type === 'entry' || r.type === 'refund') entryFeesCents += r.amountCents;
  }
  return { userId, year, winningsCents, entryFeesCents };
}
