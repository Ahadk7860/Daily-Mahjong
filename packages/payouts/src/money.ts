/**
 * Money helpers. Every amount in this package is an integer number of cents.
 * Floating point is never used for money: percentages are basis points
 * (1 bp = 0.01%, 10_000 bp = 100%) and all division rounds down explicitly.
 */

export type Cents = number;

/** 100% in basis points. */
export const FULL_BPS = 10_000;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export function assertCents(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`${label} must be a whole number of cents, got ${value}`);
  }
}

export function assertNonNegativeCents(value: number, label: string): void {
  assertCents(value, label);
  if (value < 0) throw new MoneyError(`${label} must not be negative, got ${value}`);
}

/** floor(amount * bps / 10000) without leaving integer arithmetic. */
export function applyBps(amount: Cents, bps: number): Cents {
  assertNonNegativeCents(amount, 'amount');
  if (!Number.isSafeInteger(bps) || bps < 0) throw new MoneyError(`bps must be a non-negative integer, got ${bps}`);
  const product = amount * bps;
  if (!Number.isSafeInteger(product)) {
    return Number((BigInt(amount) * BigInt(bps)) / BigInt(FULL_BPS));
  }
  return Math.floor(product / FULL_BPS);
}

/** Round a non-negative amount down to a whole multiple of `unit` cents. */
export function floorToUnit(amount: Cents, unit: Cents): Cents {
  assertNonNegativeCents(amount, 'amount');
  assertUnit(unit);
  return amount - (amount % unit);
}

export function assertUnit(unit: Cents): void {
  if (!Number.isSafeInteger(unit) || unit < 1) throw new MoneyError(`unit must be a positive whole number of cents, got ${unit}`);
}

/** 19440 -> "194.40", -500 -> "-5.00". */
export function formatCents(amount: Cents): string {
  assertCents(amount, 'amount');
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  const dollars = Math.floor(abs / 100);
  const cents = abs % 100;
  return `${sign}${dollars}.${cents.toString().padStart(2, '0')}`;
}

/** 19440 -> "$194.40". */
export function formatUsd(amount: Cents): string {
  const s = formatCents(amount);
  return s.startsWith('-') ? `-$${s.slice(1)}` : `$${s}`;
}

/**
 * Parse a money string such as "+ $1,234.56", "- $20.00", "$20", "20.5" or "(20.00)"
 * into signed integer cents, without floating point.
 */
export function parseMoney(input: string): Cents {
  let s = input.trim();
  if (s === '') throw new MoneyError('empty amount');
  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) {
    s = s.slice(1).trim();
  }
  s = s.replace(/^\$\s*/, '').replace(/^USD\s*/i, '').replace(/,/g, '').trim();
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new MoneyError(`not a money amount: "${input}"`);
  const whole = Number(m[1]);
  const frac = Number(((m[2] ?? '') + '00').slice(0, 2));
  const cents = whole * 100 + frac;
  assertCents(cents, 'amount');
  return negative ? -cents : cents;
}
