import { parseCsv } from './csv.ts';
import { Ledger, type LedgerRow } from './ledger.ts';
import { MoneyError, parseMoney, type Cents } from './money.ts';
import { findRefCodes } from './refcode.ts';

/** Upload limit from the build plan. */
export const MAX_STATEMENT_BYTES = 1_000_000;

export interface VenmoTransaction {
  /** Venmo transaction ID. */
  id: string;
  datetime: string;
  type: string;
  status: string;
  note: string;
  from: string;
  to: string;
  /** Signed: positive is money received by the organizer. */
  amountCents: Cents;
  /** 1-based line in the file, for error messages. */
  line: number;
}

export interface ParsedStatement {
  transactions: VenmoTransaction[];
  /** Lines that looked like transactions but could not be read. */
  errors: { line: number; message: string }[];
}

function findColumn(header: string[], ...names: string[]): number {
  const norm = header.map((h) => h.trim().toLowerCase());
  for (const name of names) {
    const i = norm.indexOf(name.toLowerCase());
    if (i >= 0) return i;
  }
  for (const name of names) {
    const i = norm.findIndex((h) => h.startsWith(name.toLowerCase()));
    if (i >= 0) return i;
  }
  return -1;
}

/**
 * Read a Venmo statement CSV. Venmo puts a few title lines above the header
 * and summary lines below the transactions, so the header row is found by its
 * column names (ID, Note, Amount (total)) and rows without an ID are skipped.
 */
export function parseVenmoStatement(text: string): ParsedStatement {
  if (new TextEncoder().encode(text).length > MAX_STATEMENT_BYTES) {
    throw new MoneyError(`statement is larger than ${MAX_STATEMENT_BYTES} bytes`);
  }
  const rows = parseCsv(text);
  const headerIndex = rows.findIndex((r) => {
    const cells = r.map((c) => c.trim().toLowerCase());
    return cells.includes('id') && cells.includes('note') && cells.some((c) => c.startsWith('amount'));
  });
  if (headerIndex < 0) throw new MoneyError('this does not look like a Venmo statement: no header row with ID, Note and Amount');
  const header = rows[headerIndex]!;
  const col = {
    id: findColumn(header, 'ID'),
    datetime: findColumn(header, 'Datetime', 'Date'),
    type: findColumn(header, 'Type'),
    status: findColumn(header, 'Status'),
    note: findColumn(header, 'Note'),
    from: findColumn(header, 'From'),
    to: findColumn(header, 'To'),
    amount: findColumn(header, 'Amount (total)', 'Amount'),
  };

  const transactions: VenmoTransaction[] = [];
  const errors: ParsedStatement['errors'] = [];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const r = rows[i]!;
    const cell = (c: number): string => (c >= 0 ? (r[c] ?? '').trim() : '');
    const id = cell(col.id);
    if (!id) continue; // title, summary and blank lines
    try {
      transactions.push({
        id,
        datetime: cell(col.datetime),
        type: cell(col.type),
        status: cell(col.status),
        note: cell(col.note),
        from: cell(col.from),
        to: cell(col.to),
        amountCents: parseMoney(cell(col.amount)),
        line: i + 1,
      });
    } catch (e) {
      errors.push({ line: i + 1, message: (e as Error).message });
    }
  }
  return { transactions, errors };
}

/** What the app knows about one registration when matching payments. */
export interface EntryForMatching {
  userId: string;
  refCode: string;
  /** Entry status from the `entries` table. Only `registered` entries can be confirmed. */
  status: 'registered' | 'paid' | 'checked_in' | 'withdrawn' | 'refunded' | 'no_show';
}

export type MatchOutcome =
  | 'matched' // confirm this entry
  | 'already_paid' // entry is already paid (earlier import, manual confirm, or a second payment in this file)
  | 'duplicate_transaction' // this Venmo transaction ID was imported before
  | 'amount_mismatch' // reference found but amount is not the entry fee
  | 'unknown_ref' // a code that is not one of this event's registrations
  | 'not_registered' // code belongs to a withdrawn/refunded entry
  | 'multiple_refs' // note holds more than one of this event's codes
  | 'no_ref' // incoming payment with no code in the note
  | 'ignored'; // not an incoming, completed payment

export interface MatchResult {
  transaction: VenmoTransaction;
  outcome: MatchOutcome;
  refCode: string | null;
  userId: string | null;
  message: string;
}

export interface Reconciliation {
  results: MatchResult[];
  matched: MatchResult[];
  /** Rows needing the organizer's eye (everything except matched and ignored). */
  mismatches: MatchResult[];
  /** Registered entries with no payment in this file. */
  unpaid: EntryForMatching[];
}

const COMPLETE = new Set(['complete', 'completed', 'settled']);

/**
 * Match statement rows to registrations by reference code and amount.
 * Pure: nothing is written. Use `applyReconciliation` to record the matches.
 */
export function reconcileVenmo(
  statement: ParsedStatement,
  entries: readonly EntryForMatching[],
  entryFeeCents: Cents,
  previouslyImportedIds: ReadonlySet<string> = new Set(),
): Reconciliation {
  const byRef = new Map(entries.map((e) => [e.refCode.toUpperCase(), e]));
  const paidNow = new Set<string>();
  const seenIds = new Set<string>();
  const results: MatchResult[] = [];

  for (const t of statement.transactions) {
    const result = (outcome: MatchOutcome, message: string, refCode: string | null = null, userId: string | null = null): void => {
      results.push({ transaction: t, outcome, refCode, userId, message });
    };
    if (t.amountCents <= 0 || (t.status && !COMPLETE.has(t.status.toLowerCase()))) {
      result('ignored', t.amountCents <= 0 ? 'outgoing payment' : `status ${t.status}`);
      continue;
    }
    if (previouslyImportedIds.has(t.id) || seenIds.has(t.id)) {
      result('duplicate_transaction', `transaction ${t.id} was already imported`);
      continue;
    }
    seenIds.add(t.id);
    const codes = findRefCodes(t.note);
    const ours = codes.filter((c) => byRef.has(c));
    if (codes.length === 0) {
      result('no_ref', 'no reference code in the note');
      continue;
    }
    if (ours.length === 0) {
      result('unknown_ref', `no registration has code ${codes.join(', ')}`, codes[0] ?? null);
      continue;
    }
    if (ours.length > 1) {
      result('multiple_refs', `note has several codes: ${ours.join(', ')}`);
      continue;
    }
    const code = ours[0]!;
    const entry = byRef.get(code)!;
    if (t.amountCents !== entryFeeCents) {
      result('amount_mismatch', `received ${t.amountCents} cents, entry fee is ${entryFeeCents}`, code, entry.userId);
      continue;
    }
    if (entry.status === 'withdrawn' || entry.status === 'refunded') {
      result('not_registered', `entry is ${entry.status}`, code, entry.userId);
      continue;
    }
    if (entry.status !== 'registered' || paidNow.has(code)) {
      result('already_paid', 'entry is already paid; this may need a refund', code, entry.userId);
      continue;
    }
    paidNow.add(code);
    result('matched', 'confirmed', code, entry.userId);
  }

  return {
    results,
    matched: results.filter((r) => r.outcome === 'matched'),
    mismatches: results.filter((r) => r.outcome !== 'matched' && r.outcome !== 'ignored'),
    unpaid: entries.filter((e) => e.status === 'registered' && !paidNow.has(e.refCode.toUpperCase())),
  };
}

/**
 * Write a confirmed `entry` ledger row for every match. Idempotent per Venmo transaction
 * ID, so importing the same statement twice writes nothing new.
 */
export function applyReconciliation(
  ledger: Ledger,
  tournamentId: string,
  reconciliation: Reconciliation,
  actor: string,
  at: string,
): LedgerRow[] {
  return reconciliation.matched.map((m) =>
    ledger.append({
      tournamentId,
      userId: m.userId,
      type: 'entry',
      amountCents: m.transaction.amountCents,
      status: 'confirmed',
      externalRef: `venmo:${m.transaction.id}`,
      note: m.refCode,
      createdBy: actor,
      createdAt: at,
      idempotencyKey: `venmo:${m.transaction.id}`,
    }),
  );
}
