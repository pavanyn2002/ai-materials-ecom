// Package pricing without a database (docs/design/packages.md K1, K3): line quantities and
// amounts, Pricing's totals, quantity bounds and city availability.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lineQuantity, pricePackage } from '../src/modules/catalogue';

const FLOOR = 'wki_01M4T000000000000000000001';
const SKIRTING = 'wki_01M4T000000000000000000002';

const pkg = {
  id: 'pkg_01M4T000000000000000000001',
  slug: 'floor-tiling',
  serviceCode: 'tiling',
  name: 'Floor tiling',
  summary: 'Labour per sq ft, with skirting',
  tier: null,
  kind: 'measured' as const,
  unit: 'sqft' as const,
  minQuantity: '50',
  maxQuantity: '2000',
  lines: [
    { workItemId: FLOOR, perUnit: '1' },
    { workItemId: SKIRTING, perUnit: '0.125' },
  ],
  jobMinutes: null,
  status: 'active' as const,
  version: 3,
  createdBy: 'usr_1',
  createdAt: new Date(),
  updatedAt: new Date(),
};

const inputs = (floor = 4550n, skirting = 9000n) => ({
  rates: new Map([
    [FLOOR, { rateId: 'rte_floor', ratePaise: floor }],
    [SKIRTING, { rateId: 'rte_skirting', ratePaise: skirting }],
  ]),
  workItems: new Map([
    [FLOOR, { name: 'Floor tiling, labour only', unit: 'sqft' }],
    [SKIRTING, { name: 'Skirting, supply and fix', unit: 'rft' }],
  ]),
  sacRateBps: 1800,
  at: new Date('2026-10-14T06:00:00Z'),
});

const code = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (error) {
    return (error as { code?: string }).code;
  }
};

describe('package pricing (K1)', () => {
  it('multiplies each line’s share of the quantity by its rate, and totals with GST', () => {
    const quote = pricePackage(pkg, 'Bengaluru', '82.5', inputs());
    expect(quote.lines.map((l) => [l.quantity, l.rateId, l.amountPaise])).toEqual([
      ['82.5', 'rte_floor', '375375'],
      ['10.3125', 'rte_skirting', '92813'],
    ]);
    expect(quote.totals).toEqual({
      taxablePaise: '468188',
      gstPaise: '84274',
      cgstPaise: '42137',
      sgstPaise: '42137',
      totalPaise: '552462',
    });
    expect(quote).toMatchObject({ packageVersion: 3, quantity: '82.5', sacRateBps: 1800 });
  });

  it('property: the total is the sum of the line amounts plus GST at the SAC rate', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 50, max: 2000 }),
        fc.integer({ min: 0, max: 99 }),
        fc.bigInt({ min: 0n, max: 10_000_000n }),
        fc.bigInt({ min: 0n, max: 10_000_000n }),
        (whole, cents, floor, skirting) => {
          const quantity = whole === 2000 ? '2000' : `${whole}.${String(cents).padStart(2, '0')}`;
          const quote = pricePackage(pkg, 'Pune', quantity, inputs(floor, skirting));
          const taxable = quote.lines.reduce((sum, l) => sum + BigInt(l.amountPaise), 0n);
          expect(BigInt(quote.totals.taxablePaise)).toBe(taxable);
          expect(BigInt(quote.totals.totalPaise)).toBe(taxable + BigInt(quote.totals.gstPaise));
        },
      ),
    );
  });

  it('refuses quantities outside the package’s range, and cities without every rate (K3)', () => {
    expect(code(() => pricePackage(pkg, 'Pune', '49.99', inputs()))).toBe('QUANTITY_OUT_OF_RANGE');
    expect(code(() => pricePackage(pkg, 'Pune', '2000.01', inputs()))).toBe(
      'QUANTITY_OUT_OF_RANGE',
    );
    expect(code(() => pricePackage(pkg, 'Pune', '60.555', inputs()))).toBe('QUANTITY_INVALID');
    const partial = { ...inputs(), rates: new Map([[FLOOR, { rateId: 'r', ratePaise: 1n }]]) };
    expect(code(() => pricePackage(pkg, 'Pune', '60', partial))).toBe('PACKAGE_NOT_OFFERED');
  });

  it('keeps line quantities exact, so the amount is rate × the quantity shown', () => {
    expect(lineQuantity('82.5', '0.125')).toBe('10.3125');
    expect(lineQuantity('100', '1')).toBe('100');
    expect(lineQuantity('0.05', '0.011')).toBe('0.00055');
    // The largest a package allows prices without error.
    const big = {
      ...pkg,
      maxQuantity: '999999.99',
      lines: [{ workItemId: FLOOR, perUnit: '9999.999' }],
    };
    const quote = pricePackage(big, 'Pune', '999999.99', inputs());
    expect(quote.lines[0]?.quantity).toBe('9999998900.00001');
  });

  it('does not offer a package whose service cannot be priced', () => {
    expect(code(() => pricePackage(pkg, 'Pune', '60', { ...inputs(), sacRateBps: null }))).toBe(
      'PACKAGE_NOT_OFFERED',
    );
  });
});
