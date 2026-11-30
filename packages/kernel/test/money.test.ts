import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatInr, formatInrCompact, Money, MoneyWire } from '../src/index';

const paise = (value: bigint) => Money.ofPaise(value);

describe('Money construction', () => {
  it('creates from paise as bigint or safe integer', () => {
    expect(Money.ofPaise(150).amountPaise).toBe(150n);
    expect(Money.ofPaise(150n).amountPaise).toBe(150n);
  });

  it('rejects non-integer or unsafe numbers', () => {
    expect(() => Money.ofPaise(1.5)).toThrow(/integer/);
    expect(() => Money.ofPaise(Number.MAX_SAFE_INTEGER + 1)).toThrow(/integer/);
  });

  it('parses rupee strings exactly, without floats', () => {
    expect(Money.ofRupees('1234.56').amountPaise).toBe(123456n);
    expect(Money.ofRupees('0.1').amountPaise).toBe(10n);
    expect(Money.ofRupees('-7').amountPaise).toBe(-700n);
    expect(Money.ofRupees('100000000000.01').amountPaise).toBe(10000000000001n);
  });

  it('rejects rupee strings with more than two decimals or junk', () => {
    for (const bad of ['1.234', '1,000', 'abc', '', '1.', '.5', '1e3']) {
      expect(() => Money.ofRupees(bad), bad).toThrow(/rupee/i);
    }
  });

  it('is immutable', () => {
    const m = Money.ofPaise(100);
    expect(Object.isFrozen(m)).toBe(true);
  });
});

describe('Money arithmetic', () => {
  it('adds, subtracts, negates and multiplies', () => {
    expect(Money.add(paise(100n), paise(50n)).amountPaise).toBe(150n);
    expect(Money.sub(paise(100n), paise(150n)).amountPaise).toBe(-50n);
    expect(Money.negate(paise(100n)).amountPaise).toBe(-100n);
    expect(Money.multiply(paise(250n), 3n).amountPaise).toBe(750n);
  });

  it('sums a list, with zero for an empty list', () => {
    expect(Money.sum([paise(1n), paise(2n), paise(3n)]).amountPaise).toBe(6n);
    expect(Money.sum([]).amountPaise).toBe(0n);
  });

  it('compares', () => {
    expect(Money.compare(paise(1n), paise(2n))).toBe(-1);
    expect(Money.compare(paise(2n), paise(2n))).toBe(0);
    expect(Money.compare(paise(3n), paise(2n))).toBe(1);
    expect(Money.equals(paise(2n), paise(2n))).toBe(true);
    expect(Money.isZero(Money.zero())).toBe(true);
    expect(Money.isNegative(paise(-1n))).toBe(true);
  });
});

describe('Money.percentage (basis points, half-up to the paisa)', () => {
  it('computes the compliance worked example lines', () => {
    const service = Money.ofRupees('100000');
    expect(Money.percentage(service, 10n).amountPaise).toBe(10_000n); // TDS 194-O 0.1%
    expect(Money.percentage(service, 50n).amountPaise).toBe(50_000n); // GST TCS 0.5%
    expect(Money.percentage(service, 1800n).amountPaise).toBe(1_800_000n); // GST 18%
  });

  it('rounds half up away from zero', () => {
    expect(Money.percentage(paise(5n), 1000n).amountPaise).toBe(1n); // 0.5 -> 1
    expect(Money.percentage(paise(4n), 1000n).amountPaise).toBe(0n); // 0.4 -> 0
    expect(Money.percentage(paise(-5n), 1000n).amountPaise).toBe(-1n);
  });

  it('can round down when the caller asks', () => {
    expect(Money.percentage(paise(9n), 1000n, 'down').amountPaise).toBe(0n);
  });
});

describe('Money.allocate (largest remainder)', () => {
  it('splits 100 paise three ways without losing a paisa', () => {
    const parts = Money.allocate(paise(100n), [1n, 1n, 1n]).map((m) => m.amountPaise);
    expect(parts).toEqual([34n, 33n, 33n]);
  });

  it('rejects empty, negative or all-zero ratios', () => {
    expect(() => Money.allocate(paise(100n), [])).toThrow(/ratio/);
    expect(() => Money.allocate(paise(100n), [1n, -1n])).toThrow(/ratio/);
    expect(() => Money.allocate(paise(100n), [0n, 0n])).toThrow(/ratio/);
  });

  it('property: parts always sum to the total and each is within 1 paisa of its exact share', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }),
        fc.array(fc.bigInt({ min: 0n, max: 10_000n }), { minLength: 1, maxLength: 12 }),
        (total, ratios) => {
          fc.pre(ratios.some((r) => r > 0n));
          const parts = Money.allocate(paise(total), ratios);
          const sum = parts.reduce((acc, p) => acc + p.amountPaise, 0n);
          if (sum !== total) return false;
          const ratioSum = ratios.reduce((a, b) => a + b, 0n);
          return parts.every((p, i) => {
            const exactTimesSum = total * (ratios[i] as bigint);
            const diff = p.amountPaise * ratioSum - exactTimesSum;
            return (diff < 0n ? -diff : diff) < ratioSum;
          });
        },
      ),
    );
  });
});

describe('Money wire format', () => {
  it('serialises paise as a string and round-trips', () => {
    const wire = Money.toWire(paise(12345678901234567n));
    expect(wire).toEqual({ amountPaise: '12345678901234567', currency: 'INR' });
    expect(Money.fromWire(MoneyWire.parse(wire)).amountPaise).toBe(12345678901234567n);
  });

  it('rejects decimals or non-numeric strings on the wire', () => {
    expect(MoneyWire.safeParse({ amountPaise: '12.5', currency: 'INR' }).success).toBe(false);
    expect(MoneyWire.safeParse({ amountPaise: 12, currency: 'INR' }).success).toBe(false);
    expect(MoneyWire.safeParse({ amountPaise: '12', currency: 'USD' }).success).toBe(false);
  });
});

describe('formatInr', () => {
  it('groups rupees the Indian way and always shows paise', () => {
    expect(formatInr(Money.ofRupees('123456.78'))).toBe('₹1,23,456.78');
    expect(formatInr(Money.ofRupees('100000'))).toBe('₹1,00,000.00');
    expect(formatInr(Money.ofRupees('999'))).toBe('₹999.00');
    expect(formatInr(Money.ofPaise(5))).toBe('₹0.05');
    expect(formatInr(Money.ofRupees('-1234567.5'))).toBe('-₹12,34,567.50');
  });

  it('is exact for amounts beyond floating-point precision', () => {
    expect(formatInr(Money.ofPaise(123456789012345678n))).toBe('₹1,23,45,67,89,01,23,456.78');
  });
});

describe('formatInrCompact', () => {
  it.each([
    ['95000', '₹95,000'],
    ['99999.49', '₹99,999'],
    ['100000', '₹1 L'],
    ['120000', '₹1.2 L'],
    ['1234567', '₹12.35 L'],
    ['9999999', '₹1 Cr'],
    ['34500000', '₹3.45 Cr'],
    ['1234567890000', '₹1,23,456.79 Cr'],
    ['-250000', '-₹2.5 L'],
  ])('%s rupees reads %s', (rupees, expected) => {
    expect(formatInrCompact(Money.ofRupees(rupees))).toBe(expected);
  });
});
