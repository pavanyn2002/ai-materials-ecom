// Money in integer paise (PRD §14.3 rule 2). No floats anywhere: amounts are bigint, rupee
// strings are parsed digit by digit, and rates are basis points (1 bp = 0.01%).
import { z } from 'zod';

export type Currency = 'INR';

export interface Money {
  readonly amountPaise: bigint;
  readonly currency: Currency;
}

/** Wire format: paise as a decimal string, because JSON numbers lose precision past 2^53. */
export const MoneyWire = z.object({
  amountPaise: z.string().regex(/^-?\d+$/, 'paise must be an integer string'),
  currency: z.literal('INR'),
});
export type MoneyWire = z.infer<typeof MoneyWire>;

export type Rounding = 'half_up' | 'down';

const RUPEES = /^-?\d+(\.\d{1,2})?$/;
const BASIS_POINTS = 10_000n;

const make = (amountPaise: bigint): Money => Object.freeze({ amountPaise, currency: 'INR' });
const abs = (value: bigint): bigint => (value < 0n ? -value : value);

function ofPaise(value: bigint | number): Money {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) {
    throw new RangeError(`Money.ofPaise needs a safe integer number of paise, got ${value}`);
  }
  return make(BigInt(value));
}

function ofRupees(value: string): Money {
  if (!RUPEES.test(value)) {
    throw new RangeError(`Invalid rupee amount "${value}": use digits with at most two decimals`);
  }
  const negative = value.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const paise = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return make(negative ? -paise : paise);
}

/** `amount × basisPoints / 10000`, rounded to the paisa (half-up away from zero by default). */
function percentage(money: Money, basisPoints: bigint, rounding: Rounding = 'half_up'): Money {
  const numerator = money.amountPaise * basisPoints;
  let quotient = abs(numerator) / BASIS_POINTS;
  const remainder = abs(numerator) % BASIS_POINTS;
  if (rounding === 'half_up' && remainder * 2n >= BASIS_POINTS) quotient += 1n;
  return make(numerator < 0n ? -quotient : quotient);
}

/**
 * Splits an amount by ratios with the largest-remainder method: parts always sum to the total
 * and each part is within one paisa of its exact share. Ties go to the earlier ratio.
 */
function allocate(money: Money, ratios: readonly bigint[]): Money[] {
  if (ratios.length === 0 || ratios.some((r) => r < 0n)) {
    throw new RangeError('Money.allocate needs at least one ratio and no negative ratio');
  }
  const ratioSum = ratios.reduce((a, b) => a + b, 0n);
  if (ratioSum === 0n) throw new RangeError('Money.allocate needs at least one non-zero ratio');

  const total = abs(money.amountPaise);
  const shares = ratios.map((ratio, index) => ({
    index,
    base: (total * ratio) / ratioSum,
    remainder: (total * ratio) % ratioSum,
  }));
  let leftover = total - shares.reduce((acc, share) => acc + share.base, 0n);
  const byRemainder = [...shares].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  const extra = new Set<number>();
  for (const share of byRemainder) {
    if (leftover === 0n) break;
    extra.add(share.index);
    leftover -= 1n;
  }
  const sign = money.amountPaise < 0n ? -1n : 1n;
  return shares.map((share) => make(sign * (share.base + (extra.has(share.index) ? 1n : 0n))));
}

export const Money = {
  ofPaise,
  ofRupees,
  zero: (): Money => make(0n),
  add: (a: Money, b: Money): Money => make(a.amountPaise + b.amountPaise),
  sub: (a: Money, b: Money): Money => make(a.amountPaise - b.amountPaise),
  negate: (a: Money): Money => make(-a.amountPaise),
  multiply: (a: Money, factor: bigint): Money => make(a.amountPaise * factor),
  sum: (items: readonly Money[]): Money =>
    make(items.reduce((acc, item) => acc + item.amountPaise, 0n)),
  percentage,
  allocate,
  compare: (a: Money, b: Money): -1 | 0 | 1 =>
    a.amountPaise < b.amountPaise ? -1 : a.amountPaise > b.amountPaise ? 1 : 0,
  equals: (a: Money, b: Money): boolean => a.amountPaise === b.amountPaise,
  isZero: (a: Money): boolean => a.amountPaise === 0n,
  isNegative: (a: Money): boolean => a.amountPaise < 0n,
  toWire: (a: Money): MoneyWire => ({ amountPaise: a.amountPaise.toString(), currency: 'INR' }),
  fromWire: (wire: MoneyWire): Money => make(BigInt(wire.amountPaise)),
} as const;
