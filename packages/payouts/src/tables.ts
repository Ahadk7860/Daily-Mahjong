import { FULL_BPS, MoneyError } from './money.ts';

/** A payout table: basis points of the prize pool for 1st, 2nd, 3rd... Must sum to 10000. */
export type PayoutTable = readonly number[];

export interface PayoutBracket {
  minPlayers: number;
  maxPlayers: number;
  table: PayoutTable;
}

/** Default tables from the build plan, chosen by field size. Editable per event. */
export const DEFAULT_BRACKETS: readonly PayoutBracket[] = [
  { minPlayers: 4, maxPlayers: 7, table: [7000, 3000] },
  { minPlayers: 8, maxPlayers: 15, table: [5000, 3000, 2000] },
  { minPlayers: 16, maxPlayers: 31, table: [4500, 2700, 1800, 1000] },
  { minPlayers: 32, maxPlayers: 63, table: [3800, 2200, 1400, 1000, 800, 800] },
];

export const MIN_PLAYERS = 4;
/** 64+ players pay the top 15%. */
export const LARGE_FIELD_PAID_BPS = 1500;

export function validatePayoutTable(table: PayoutTable): void {
  if (table.length === 0) throw new MoneyError('payout table is empty');
  let sum = 0;
  for (const [i, bps] of table.entries()) {
    if (!Number.isSafeInteger(bps) || bps <= 0) throw new MoneyError(`payout table place ${i + 1} must be a positive integer of bps, got ${bps}`);
    const prev = table[i - 1];
    if (prev !== undefined && bps > prev) throw new MoneyError(`payout table must not pay place ${i + 1} more than place ${i}`);
    sum += bps;
  }
  if (sum !== FULL_BPS) throw new MoneyError(`payout table must sum to 10000 bps (100%), got ${sum}`);
}

/** Number of paid places for a 64+ field: top 15%, rounded up. */
export function largeFieldPaidPlaces(players: number): number {
  return Math.ceil((players * LARGE_FIELD_PAID_BPS) / FULL_BPS);
}

/**
 * Suggested table for 64+ players (the plan leaves this to the admin; this is the
 * starting point the admin console can prefill). Pays the top 15% on a smooth curve
 * (weight 1/place^0.85), with every paid place at least 1%-ish and never more than the place above.
 */
export function generateTopPercentTable(players: number): PayoutTable {
  const places = largeFieldPaidPlaces(players);
  const weights = Array.from({ length: places }, (_, i) => 1 / Math.pow(i + 1, 0.85));
  const total = weights.reduce((a, b) => a + b, 0);
  const table = weights.map((w) => Math.max(1, Math.floor((w / total) * FULL_BPS)));
  // Give rounding leftovers (or take any excess) at 1st place so the table sums to 100%.
  const diff = FULL_BPS - table.reduce((a, b) => a + b, 0);
  table[0] = (table[0] ?? 0) + diff;
  validatePayoutTable(table);
  return table;
}

/**
 * Pick the payout table for a field of `players` paid entries.
 * `overrides` (an event's own payout_table) wins when given.
 */
export function payoutTableFor(players: number, overrides?: PayoutTable | null, brackets: readonly PayoutBracket[] = DEFAULT_BRACKETS): PayoutTable {
  if (overrides) {
    validatePayoutTable(overrides);
    return overrides;
  }
  if (!Number.isSafeInteger(players) || players < MIN_PLAYERS) {
    throw new MoneyError(`a tournament needs at least ${MIN_PLAYERS} paid players, got ${players}`);
  }
  const bracket = brackets.find((b) => players >= b.minPlayers && players <= b.maxPlayers);
  if (bracket) return bracket.table;
  return generateTopPercentTable(players);
}
