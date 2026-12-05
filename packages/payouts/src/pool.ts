import { applyBps, assertNonNegativeCents, assertUnit, MoneyError, type Cents } from './money.ts';

/**
 * Money settings of one tournament. Mirrors the `tournaments` table:
 * entry_cents, cut_bps, cut_flat_cents, added_cents, guarantee_cents, unit_cents.
 */
export interface PoolConfig {
  /** Entry fee per player, in cents. */
  entryCents: Cents;
  /** House cut as basis points of entry fees (1000 = 10%). Used when cutFlatCents is not set. */
  cutBps?: number;
  /** House cut as a flat amount per entry. Takes precedence over cutBps when set. */
  cutFlatCents?: Cents | null;
  /** Money the house adds to the prize pool. */
  addedCents?: Cents;
  /** Minimum prize pool; the house covers any shortfall (the overlay). */
  guaranteeCents?: Cents;
  /** Prizes are rounded down to this unit: 1 (one cent) or 100 (one dollar). */
  unitCents?: Cents;
}

/** Default house cut: 10% of entries. */
export const DEFAULT_CUT_BPS = 1000;

export interface PoolBreakdown {
  /** Paid entries counted in the pool, including redeemed free-entry tickets. */
  entries: number;
  /** entries × fee. */
  entryRevenueCents: Cents;
  addedCents: Cents;
  /** entries × fee + added. */
  grossCents: Cents;
  houseCutCents: Cents;
  /** gross − house cut, before the guarantee is applied. */
  poolBeforeGuaranteeCents: Cents;
  /** max(gross − house cut, guarantee). This is exactly what is paid out in prizes. */
  prizePoolCents: Cents;
  /** guarantee − (gross − house cut) when the guarantee is larger, else 0. A house cost. */
  overlayCents: Cents;
}

export function normalizeConfig(cfg: PoolConfig): Required<Omit<PoolConfig, 'cutFlatCents'>> & { cutFlatCents: Cents | null } {
  const out = {
    entryCents: cfg.entryCents,
    cutBps: cfg.cutBps ?? DEFAULT_CUT_BPS,
    cutFlatCents: cfg.cutFlatCents ?? null,
    addedCents: cfg.addedCents ?? 0,
    guaranteeCents: cfg.guaranteeCents ?? 0,
    unitCents: cfg.unitCents ?? 1,
  };
  assertNonNegativeCents(out.entryCents, 'entryCents');
  assertNonNegativeCents(out.addedCents, 'addedCents');
  assertNonNegativeCents(out.guaranteeCents, 'guaranteeCents');
  if (out.cutFlatCents !== null) assertNonNegativeCents(out.cutFlatCents, 'cutFlatCents');
  if (!Number.isSafeInteger(out.cutBps) || out.cutBps < 0 || out.cutBps > 10_000) {
    throw new MoneyError(`cutBps must be an integer from 0 to 10000, got ${out.cutBps}`);
  }
  assertUnit(out.unitCents);
  return out;
}

/**
 * Prize pool math from the build plan:
 *   gross      = entries × fee + added
 *   house cut  = entries × fee × rate   (or a flat amount per entry)
 *   prize pool = max(gross − house cut, guarantee)
 * The house cut is rounded down to the cent and can never exceed entry revenue.
 */
export function computePool(cfg: PoolConfig, entries: number): PoolBreakdown {
  const c = normalizeConfig(cfg);
  if (!Number.isSafeInteger(entries) || entries < 0) throw new MoneyError(`entries must be a non-negative integer, got ${entries}`);
  const entryRevenueCents = entries * c.entryCents;
  const grossCents = entryRevenueCents + c.addedCents;
  const rawCut = c.cutFlatCents !== null ? entries * c.cutFlatCents : applyBps(entryRevenueCents, c.cutBps);
  const houseCutCents = Math.min(rawCut, entryRevenueCents);
  const poolBeforeGuaranteeCents = grossCents - houseCutCents;
  const prizePoolCents = Math.max(poolBeforeGuaranteeCents, c.guaranteeCents);
  const overlayCents = prizePoolCents - poolBeforeGuaranteeCents;
  return {
    entries,
    entryRevenueCents,
    addedCents: c.addedCents,
    grossCents,
    houseCutCents,
    poolBeforeGuaranteeCents,
    prizePoolCents,
    overlayCents,
  };
}
