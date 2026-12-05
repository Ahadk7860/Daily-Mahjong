import { toCsv } from './csv.ts';
import type { Ledger, LedgerStatus } from './ledger.ts';
import { formatCents, type Cents } from './money.ts';
import { ordinal, type Award } from './payouts.ts';

export interface PayeeDetails {
  displayName: string;
  venmoHandle?: string | null;
  zelleContact?: string | null;
}

export type SettlementLineStatus = 'awaiting_details' | 'pending' | 'sent' | 'received';

export interface SettlementLine {
  place: number;
  /** "1st", "T-3rd" for a tie. */
  placeLabel: string;
  userId: string;
  displayName: string;
  amountCents: Cents;
  venmoHandle: string | null;
  zelleContact: string | null;
  /** Prefilled "Open in Venmo" link, or null when there is no handle. */
  venmoUrl: string | null;
  /** Payment note, e.g. "Daily Mahjong – Dec 14 – 2nd place". */
  note: string;
  status: SettlementLineStatus;
  ledgerRowId: string | null;
  /** Venmo transaction ID once the line is marked sent. */
  externalRef: string | null;
}

export interface SettlementSheet {
  tournamentId: string;
  title: string;
  lines: SettlementLine[];
  totalCents: Cents;
  sentCents: Cents;
  outstandingCents: Cents;
}

/** Venmo usernames: 5–30 letters, digits, hyphens or underscores. A leading @ is dropped. */
export function normalizeVenmoHandle(handle: string | null | undefined): string | null {
  if (!handle) return null;
  const h = handle.trim().replace(/^@/, '');
  return /^[A-Za-z0-9_-]{5,30}$/.test(h) ? h : null;
}

/** Venmo web link that opens a prefilled payment (and the app on phones where supported). */
export function venmoPayUrl(handle: string, amountCents: Cents, note: string): string {
  const params = new URLSearchParams({
    txn: 'pay',
    audience: 'private',
    recipients: handle,
    amount: formatCents(amountCents),
    note,
  });
  return `https://venmo.com/?${params.toString()}`;
}

export interface SettlementInput {
  tournamentId: string;
  /** Event name used in notes, e.g. "Daily Mahjong". */
  eventName: string;
  /** Short date for notes, e.g. "Dec 14". */
  dateLabel: string;
  awards: readonly Award[];
  payees: ReadonlyMap<string, PayeeDetails>;
  /** When given, line status and transaction IDs come from the ledger's prize rows. */
  ledger?: Ledger;
}

export function buildSettlementSheet(input: SettlementInput): SettlementSheet {
  const prizeRows = new Map(
    (input.ledger?.forTournament(input.tournamentId) ?? []).filter((r) => r.type === 'prize' && r.userId).map((r) => [r.userId!, r]),
  );
  const lines: SettlementLine[] = input.awards.map((a) => {
    const payee = input.payees.get(a.userId);
    const handle = normalizeVenmoHandle(payee?.venmoHandle);
    const zelle = payee?.zelleContact?.trim() || null;
    const placeLabel = `${a.tied ? 'T-' : ''}${ordinal(a.place)}`;
    const note = `${input.eventName} – ${input.dateLabel} – ${ordinal(a.place)} place${a.tied ? ' (tie)' : ''}`;
    const row = prizeRows.get(a.userId);
    let status: SettlementLineStatus = 'pending';
    let externalRef: string | null = null;
    if (row && input.ledger) {
      const s: LedgerStatus = input.ledger.statusOf(row.id);
      status = s === 'sent' || s === 'received' ? s : 'pending';
      externalRef = input.ledger.externalRefOf(row.id);
    }
    if (status === 'pending' && !handle && !zelle) status = 'awaiting_details';
    return {
      place: a.place,
      placeLabel,
      userId: a.userId,
      displayName: payee?.displayName ?? a.userId,
      amountCents: a.amountCents,
      venmoHandle: handle,
      zelleContact: zelle,
      venmoUrl: handle ? venmoPayUrl(handle, a.amountCents, note) : null,
      note,
      status,
      ledgerRowId: row?.id ?? null,
      externalRef,
    };
  });
  const totalCents = lines.reduce((s, l) => s + l.amountCents, 0);
  const sentCents = lines.filter((l) => l.status === 'sent' || l.status === 'received').reduce((s, l) => s + l.amountCents, 0);
  return {
    tournamentId: input.tournamentId,
    title: `${input.eventName} – ${input.dateLabel}`,
    lines,
    totalCents,
    sentCents,
    outstandingCents: totalCents - sentCents,
  };
}

/** Mark a line paid: the organizer pastes the Venmo transaction ID. */
export function markPrizeSent(ledger: Ledger, line: SettlementLine, transactionId: string, by: string, at: string): void {
  if (!line.ledgerRowId) throw new Error(`settlement line for ${line.userId} has no ledger row`);
  if (!transactionId.trim()) throw new Error('a Venmo transaction ID is required');
  ledger.setStatus(line.ledgerRowId, 'sent', by, at, `venmo:${transactionId.trim()}`);
}

/** The winner confirms the prize arrived. */
export function markPrizeReceived(ledger: Ledger, line: SettlementLine, by: string, at: string): void {
  if (!line.ledgerRowId) throw new Error(`settlement line for ${line.userId} has no ledger row`);
  ledger.setStatus(line.ledgerRowId, 'received', by, at);
}

/** CSV download for the organizer's records. Formula-like cells are escaped. */
export function settlementCsv(sheet: SettlementSheet): string {
  const header = ['Place', 'Player', 'Amount (USD)', 'Venmo', 'Zelle', 'Note', 'Status', 'Transaction ID'];
  const body = sheet.lines.map((l) => [
    l.placeLabel,
    l.displayName,
    formatCents(l.amountCents),
    l.venmoHandle ?? '',
    l.zelleContact ?? '',
    l.note,
    l.status,
    l.externalRef ?? '',
  ]);
  return toCsv([header, ...body, [], ['Total', '', formatCents(sheet.totalCents)]]);
}
