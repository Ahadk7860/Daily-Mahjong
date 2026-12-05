import { applyBps, assertNonNegativeCents, assertUnit, floorToUnit, MoneyError, type Cents } from './money.ts';
import { validatePayoutTable, type PayoutTable } from './tables.ts';

/**
 * Prize for each paid place before ties are considered.
 * Each prize is rounded down to the event's unit; the leftover goes to 1st place,
 * so the prizes always add up to the pool exactly.
 */
export function placePrizes(prizePoolCents: Cents, table: PayoutTable, unitCents: Cents = 1): Cents[] {
  assertNonNegativeCents(prizePoolCents, 'prizePoolCents');
  assertUnit(unitCents);
  validatePayoutTable(table);
  const prizes = table.map((bps) => floorToUnit(applyBps(prizePoolCents, bps), unitCents));
  const leftover = prizePoolCents - prizes.reduce((a, b) => a + b, 0);
  prizes[0] = (prizes[0] ?? 0) + leftover;
  return prizes;
}

/** One human finisher. Bots never appear here: they score but never place or win prizes. */
export interface Finisher {
  userId: string;
  /**
   * Finishing place after every tiebreak, in standard competition ranking:
   * players still tied share a place and the next place is skipped (1, 2, 2, 4).
   */
  place: number;
  /**
   * Order used to hand out the last indivisible cents/dollars inside a tie
   * (the plan's final tiebreak is earliest registration, so pass registration order).
   * Lower goes first. Defaults to the order of the input array.
   */
  tieOrder?: number;
}

export interface Award {
  userId: string;
  place: number;
  /** True when the player shared their place with others. */
  tied: boolean;
  /** Number of players sharing this place (1 when not tied). */
  tiedWith: number;
  amountCents: Cents;
}

export interface PrizeDistribution {
  /** Prize per place before ties (index 0 = 1st). */
  placePrizesCents: Cents[];
  /** Every finisher who receives money, best place first. */
  awards: Award[];
  /** Always equals the prize pool. */
  totalCents: Cents;
}

function validateFinishers(finishers: readonly Finisher[]): void {
  if (finishers.length === 0) throw new MoneyError('no finishers');
  const seen = new Set<string>();
  for (const f of finishers) {
    if (seen.has(f.userId)) throw new MoneyError(`finisher ${f.userId} listed twice`);
    seen.add(f.userId);
    if (!Number.isSafeInteger(f.place) || f.place < 1) throw new MoneyError(`finisher ${f.userId} has invalid place ${f.place}`);
  }
  // Competition ranking: a place p held by k players means places p..p+k-1 are covered
  // and the next place in use is p+k.
  const counts = new Map<number, number>();
  for (const f of finishers) counts.set(f.place, (counts.get(f.place) ?? 0) + 1);
  const places = [...counts.keys()].sort((a, b) => a - b);
  let expected = 1;
  for (const p of places) {
    if (p !== expected) throw new MoneyError(`places must use competition ranking (1, 2, 2, 4); expected place ${expected}, found ${p}`);
    expected = p + (counts.get(p) ?? 0);
  }
}

/**
 * Split the prize pool between finishers.
 *
 * - Players tied at a place share the prizes for every place they cover, split evenly,
 *   each share rounded down to the unit.
 * - All leftover from rounding, from tie splits, and from paid places nobody reached
 *   (more paid places than finishers, e.g. after no-shows) goes to 1st place. If 1st place
 *   is itself shared, the tied winners split it; any last indivisible units go to them one
 *   at a time in `tieOrder`, and a final sub-unit remainder to the first of them.
 *
 * The awards always sum to the prize pool exactly.
 */
export function distributePrizes(
  prizePoolCents: Cents,
  table: PayoutTable,
  finishers: readonly Finisher[],
  unitCents: Cents = 1,
): PrizeDistribution {
  validateFinishers(finishers);
  const prizes = placePrizes(prizePoolCents, table, unitCents);

  const indexed = finishers.map((f, i) => ({ ...f, order: f.tieOrder ?? i }));
  const groups = new Map<number, typeof indexed>();
  for (const f of indexed) {
    const g = groups.get(f.place) ?? [];
    g.push(f);
    groups.set(f.place, g);
  }
  for (const g of groups.values()) g.sort((a, b) => a.order - b.order || (a.userId < b.userId ? -1 : 1));

  const amounts = new Map<string, Cents>();
  let leftover = 0;
  let covered = 0;
  const sortedPlaces = [...groups.keys()].sort((a, b) => a - b);

  for (const place of sortedPlaces) {
    const group = groups.get(place)!;
    const start = place - 1;
    const total = prizes.slice(start, start + group.length).reduce((a, b) => a + b, 0);
    covered = Math.max(covered, start + group.length);
    if (place === 1) continue; // 1st place is settled last, after all leftovers are known
    const share = floorToUnit(Math.floor(total / group.length), unitCents);
    for (const f of group) amounts.set(f.userId, share);
    leftover += total - share * group.length;
  }
  // Paid places below the last finisher.
  leftover += prizes.slice(covered).reduce((a, b) => a + b, 0);

  const winners = groups.get(1)!;
  const firstTotal = prizes.slice(0, winners.length).reduce((a, b) => a + b, 0) + leftover;
  const share = floorToUnit(Math.floor(firstTotal / winners.length), unitCents);
  let remainder = firstTotal - share * winners.length;
  for (const f of winners) {
    let amount = share;
    if (remainder >= unitCents) {
      amount += unitCents;
      remainder -= unitCents;
    }
    amounts.set(f.userId, amount);
  }
  if (remainder > 0) {
    const first = winners[0]!;
    amounts.set(first.userId, amounts.get(first.userId)! + remainder);
  }

  const awards: Award[] = [];
  for (const place of sortedPlaces) {
    const group = groups.get(place)!;
    for (const f of group) {
      const amountCents = amounts.get(f.userId) ?? 0;
      if (amountCents > 0) {
        awards.push({ userId: f.userId, place, tied: group.length > 1, tiedWith: group.length, amountCents });
      }
    }
  }
  const totalCents = awards.reduce((a, w) => a + w.amountCents, 0);
  if (totalCents !== prizePoolCents) {
    throw new MoneyError(`internal error: awards sum to ${totalCents}, pool is ${prizePoolCents}`);
  }
  return { placePrizesCents: prizes, awards, totalCents };
}

/** "1st", "2nd", "3rd", "11th", "22nd"... */
export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}
