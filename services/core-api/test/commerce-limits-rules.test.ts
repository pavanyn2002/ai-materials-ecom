// Commerce's pure rules with their limits passed in (configuration.md §10 S3, R2-74): each takes
// the setting in force, and with none behaves exactly as its old constant did (C10).
import { describe, expect, it } from 'vitest';
import {
  acceptDeadline,
  assertReorder,
  assertSampleTerms,
  checkRfqLines,
  claimDeadline,
  closesAt,
  ratingTenths,
  refundWindowEnds,
} from '../src/modules/commerce';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const at = new Date('2026-10-13T06:00:00.000Z');
const later = (ms: number) => new Date(at.getTime() + ms);

describe('order windows', () => {
  it('claims run the order’s own window from the confirmation, never past the release', () => {
    const order = { deliveredAt: at, releaseAt: later(7 * DAY_MS), acknowledgedAt: later(HOUR_MS) };
    expect(claimDeadline(order)).toEqual(later(49 * HOUR_MS));
    expect(claimDeadline({ ...order, claimWindowHours: 24 })).toEqual(later(25 * HOUR_MS));
    expect(claimDeadline({ ...order, claimWindowHours: 720 })).toEqual(later(7 * DAY_MS));
  });

  it('acceptance and sample windows take the hours and days given', () => {
    expect(acceptDeadline(at)).toEqual(later(24 * HOUR_MS));
    expect(acceptDeadline(at, 12 * HOUR_MS)).toEqual(later(12 * HOUR_MS));
    expect(refundWindowEnds(at)).toEqual(later(90 * DAY_MS));
    expect(refundWindowEnds(at, 30 * DAY_MS)).toEqual(later(30 * DAY_MS));
  });
});

describe('trade limits', () => {
  it('a request for quotes keeps to the lines, quantity and bidding days given', () => {
    const line = { sku: 'T-1', quantity: 5 };
    expect(() => checkRfqLines([line, line])).not.toThrow();
    expect(() => checkRfqLines([line, line], { maxLines: 1, maxQuantity: 10 })).toThrow(
      'Ask for 1 to 1 items.',
    );
    expect(() => checkRfqLines([line], { maxLines: 5, maxQuantity: 4 })).toThrow(
      'ask for 1 to 4 units',
    );
    expect(closesAt(at, '2027-01-01')).toEqual(later(14 * DAY_MS));
    expect(closesAt(at, '2027-01-01', 3)).toEqual(later(3 * DAY_MS));
  });

  it('a reorder keeps to the lines, quantity and repeat given', () => {
    const ok = {
      name: 'Site stock',
      lines: [{ variantId: 'var_1', quantity: 20 }],
      schedule: { cadence: 'weeks', everyWeeks: 6 } as const,
    };
    expect(() => assertReorder(ok)).not.toThrow();
    const limits = { maxLines: 1, maxQuantity: 10, maxEveryWeeks: 4 };
    expect(() => assertReorder(ok, limits)).toThrow('Order at most 10 of an item.');
    expect(() =>
      assertReorder({ ...ok, lines: [{ variantId: 'var_1', quantity: 2 }] }, limits),
    ).toThrow('Repeat every 1 to 4 weeks.');
  });
});

describe('storefront rules', () => {
  it('a rating counts after the reviews given, with the neutral rating before', () => {
    const few = { average: 4.6, count: 2 };
    expect(ratingTenths(few)).toBe(30);
    expect(ratingTenths(few, { minReviews: 2, neutralTenths: 30 })).toBe(46);
    expect(ratingTenths({ average: null, count: 0 }, { minReviews: 1, neutralTenths: 25 })).toBe(
      25,
    );
  });

  it('a sample costs at most the price given, named in rupees', () => {
    expect(() => assertSampleTerms({ pricePaise: 500_000n, stock: 1 })).not.toThrow();
    expect(() => assertSampleTerms({ pricePaise: 300_000n, stock: 1 }, 200_000n)).toThrow(
      'A sample costs ₹0.01 to ₹2,000 before GST.',
    );
  });
});
