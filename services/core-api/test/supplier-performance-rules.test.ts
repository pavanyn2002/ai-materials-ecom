// TD-18's performance rules (docs/design/supplier-statements.md S8 to S11): each figure's
// numerator, denominator, sample and exclusions from its orders' evidence; the original promise
// kept whatever the supplier reported later; "not enough history" below the least sample; a
// correction accepted, open and rejected; medians; the origin and category filters; and
// distribution's discounts, repeat buyers and slow stock.
import { describe, expect, it } from 'vitest';
import { supplierDistributionRules, supplierPerformanceRules } from '../src/modules/commerce';

const {
  contributionOf,
  contributions,
  filterEvidence,
  median,
  METRIC_KEYS,
  metricOf,
  performanceOf,
  windowOf,
} = supplierPerformanceRules;
const { discountsOf, repeatBuyers, slowStock } = supplierDistributionRules;
type OrderEvidence = supplierPerformanceRules.OrderEvidence;
type MetricKey = supplierPerformanceRules.MetricKey;

const TODAY = '2026-11-18';
const PAID = new Date('2026-11-02T04:30:00.000Z');
const hours = (n: number) => new Date(PAID.getTime() + n * 3_600_000);
let seq = 0;

/** An order delivered whole and on time, received in full, with nothing wrong. */
const order = (over: Partial<OrderEvidence> = {}): OrderEvidence => ({
  orderId: `mto_${++seq}`,
  locationId: 'slo_a',
  categoryIds: ['cat_tiles'],
  paidAt: PAID,
  cancelled: false,
  cancelledBy: null,
  confirmedAt: hours(2),
  promisedDate: '2026-11-05',
  deliveredAt: new Date('2026-11-05T09:00:00.000Z'),
  ordered: 100,
  hasReceipt: true,
  hasClosure: false,
  accepted: 100,
  short: 0,
  notShipped: 0,
  damaged: 0,
  rejected: 0,
  qualityReturned: 0,
  disputes: [],
  match: null,
  ...over,
});

const figure = (key: MetricKey, orders: OrderEvidence[], minSample = 1) =>
  metricOf(key, contributions(key, orders, [], TODAY), minSample);

describe('on time, against the original promise (S8 a, I5)', () => {
  it('counts a delivery on the promised IST day as on time and the day after as late', () => {
    const m = figure('on_time', [
      order(),
      // 23:30 IST on the promised day.
      order({ deliveredAt: new Date('2026-11-05T18:00:00.000Z') }),
      // 00:30 IST the next day.
      order({ deliveredAt: new Date('2026-11-05T19:00:00.000Z') }),
    ]);
    expect(m).toMatchObject({ numerator: 2, denominator: 3, sample: 3, value: 6667 });
  });

  it('counts an order past its promise and undelivered as late, whatever date was reported since', () => {
    const late = order({ deliveredAt: null, promisedDate: '2026-11-10' });
    expect(contributionOf('on_time', late, TODAY)).toMatchObject({
      excluded: null,
      numerator: 0,
      denominator: 1,
    });
    // The evidence carries only the original promise: there is no later date to measure against.
    expect(Object.keys(late)).not.toContain('expectedDate');
  });

  it('leaves out an order with no promise, one not yet due, and one the buyer cancelled', () => {
    const m = figure('on_time', [
      order(),
      order({ promisedDate: null }),
      order({ deliveredAt: null, promisedDate: '2026-11-25' }),
      order({ deliveredAt: null, cancelled: true, cancelledBy: 'customer' }),
      // Cancelled by the supplier after its promise passed: late.
      order({ deliveredAt: null, cancelled: true, cancelledBy: 'seller' }),
    ]);
    expect(m).toMatchObject({ numerator: 1, denominator: 2, sample: 2, value: 5000 });
    expect(m.exclusions).toEqual([
      { reason: 'no_promise', orders: 1 },
      { reason: 'promise_not_due', orders: 1 },
      { reason: 'cancelled_by_buyer', orders: 1 },
    ]);
  });

  it('leaves out an order its buyer’s balance held past the promise, not one paid in time', () => {
    const m = figure('on_time', [
      // The balance is still owed: the goods may not go, whatever the promise.
      order({ deliveredAt: null, balanceHeld: { paidAt: null } }),
      // Paid the day after the promise and delivered later still.
      order({
        deliveredAt: new Date('2026-11-08T09:00:00.000Z'),
        balanceHeld: { paidAt: new Date('2026-11-06T09:00:00.000Z') },
      }),
      // Paid in time and delivered late: the supplier's own lateness.
      order({
        deliveredAt: new Date('2026-11-08T09:00:00.000Z'),
        balanceHeld: { paidAt: new Date('2026-11-03T09:00:00.000Z') },
      }),
      order({ balanceHeld: { paidAt: new Date('2026-11-03T09:00:00.000Z') } }),
    ]);
    expect(m).toMatchObject({ numerator: 1, denominator: 2, sample: 2, value: 5000 });
    expect(m.exclusions).toEqual([{ reason: 'awaiting_balance', orders: 2 }]);
  });
});

describe('quantities from receipts (S8 b, e, f)', () => {
  it('is in full by units accepted of units ordered, only where a receipt exists', () => {
    const m = figure('in_full', [
      order(),
      order({ accepted: 85, short: 10, rejected: 5 }),
      order({ hasReceipt: false, accepted: 0 }),
      // An excess accepted never counts above what was ordered.
      order({ accepted: 120 }),
    ]);
    expect(m).toMatchObject({
      counts: 'units',
      numerator: 285,
      denominator: 300,
      sample: 3,
      value: 9500,
    });
    expect(m.exclusions).toEqual([{ reason: 'no_receipt', orders: 1 }]);
  });

  it('counts short and unsent units, with a closure standing in for a receipt', () => {
    const m = figure('shortages', [
      order({ short: 10 }),
      order({ hasReceipt: false, hasClosure: true, notShipped: 40 }),
      order({ hasReceipt: false }),
    ]);
    expect(m).toMatchObject({ numerator: 50, denominator: 200, value: 2500, sample: 2 });
  });

  it('counts damaged, rejected and units returned for a fault', () => {
    const m = figure('quality_rejections', [
      order({ damaged: 3, rejected: 2 }),
      order({ qualityReturned: 5 }),
      order(),
    ]);
    expect(m).toMatchObject({ numerator: 10, denominator: 300, value: 333 });
  });
});

describe('acceptance, cancellations, disputes and matches (S8 c, d, g, h)', () => {
  it('takes the median hours to accept and counts those never accepted in time', () => {
    const m = figure('accept_response', [
      order({ confirmedAt: hours(1) }),
      order({ confirmedAt: hours(3) }),
      order({ confirmedAt: hours(20) }),
      order({ confirmedAt: null, cancelled: true, cancelledBy: 'system' }),
      order({ confirmedAt: null, cancelled: true, cancelledBy: 'customer' }),
      order({ confirmedAt: null }),
    ]);
    // Tenths of an hour: the median of 1, 3 and 20 is 3.
    expect(m).toMatchObject({ unit: 'hours', value: 30, numerator: 1, denominator: 3, sample: 3 });
    expect(m.exclusions).toEqual([
      { reason: 'cancelled', orders: 1 },
      { reason: 'not_accepted', orders: 1 },
    ]);
  });

  it('counts only the supplier’s cancellations against it', () => {
    const m = figure('cancellations', [
      order(),
      order({ cancelled: true, cancelledBy: 'seller' }),
      order({ cancelled: true, cancelledBy: 'system' }),
      order({ cancelled: true, cancelledBy: 'customer' }),
      order({ cancelled: true, cancelledBy: 'staff' }),
    ]);
    expect(m).toMatchObject({ numerator: 2, denominator: 5, value: 4000 });
  });

  it('takes the median hours to decide a dispute and says how many are still open', () => {
    const m = figure('dispute_resolution', [
      order({
        disputes: [
          { ref: 'clm_1', kind: 'claim', openedAt: hours(10), resolvedAt: hours(34) },
          { ref: 'oex_1', kind: 'shortage', openedAt: hours(10), resolvedAt: null },
        ],
      }),
      order({
        disputes: [{ ref: 'oex_2', kind: 'damage', openedAt: hours(10), resolvedAt: hours(58) }],
      }),
      order({
        disputes: [{ ref: 'oex_3', kind: 'quality_hold', openedAt: hours(1), resolvedAt: null }],
      }),
      order(),
    ]);
    // 24 and 48 hours decided: a median of 36; two still open.
    expect(m).toMatchObject({
      counts: 'disputes',
      value: 360,
      numerator: 2,
      denominator: 2,
      sample: 2,
    });
    expect(m.exclusions).toEqual([
      { reason: 'no_dispute', orders: 1 },
      { reason: 'still_open', orders: 1 },
    ]);
  });

  it('counts orders whose invoice match has findings, of those matched', () => {
    const m = figure('invoice_match', [
      order({ match: 'matched' }),
      order({ match: 'exceptions' }),
      order(),
    ]);
    expect(m).toMatchObject({ numerator: 1, denominator: 2, value: 5000 });
    expect(m.exclusions).toEqual([{ reason: 'not_matched', orders: 1 }]);
  });
});

describe('never a bare score (I4)', () => {
  it('gives no rate below the least sample, and still the counts', () => {
    const m = figure('on_time', [order(), order()], 5);
    expect(m).toMatchObject({
      value: null,
      insufficient: true,
      sample: 2,
      numerator: 2,
      denominator: 2,
    });
    expect(figure('on_time', [order(), order()], 2)).toMatchObject({
      value: 10_000,
      insufficient: false,
    });
  });

  it('gives every figure its key, unit, counts and sample, and nothing composite', () => {
    const all = performanceOf([order(), order({ match: 'matched' })], [], TODAY, 1);
    expect(all.map((m) => m.key)).toEqual([...METRIC_KEYS]);
    for (const m of all) {
      expect(Object.keys(m).sort()).toEqual(
        [
          'counts',
          'denominator',
          'disputed',
          'exclusions',
          'insufficient',
          'key',
          'numerator',
          'sample',
          'unit',
          'value',
        ].sort(),
      );
    }
    expect(performanceOf([], [], TODAY, 1).every((m) => m.value === null && m.insufficient)).toBe(
      true,
    );
  });

  it('takes the middle value, and the mean of two middles', () => {
    expect(median([])).toBeNull();
    expect(median([5])).toBe(5);
    expect(median([9, 1, 5])).toBe(5);
    expect(median([1, 3, 5, 100])).toBe(4);
  });
});

describe('corrections (S10)', () => {
  it('leaves an accepted order out, marks an open one, and ignores a rejected one', () => {
    const a = order({ deliveredAt: new Date('2026-11-07T09:00:00.000Z') });
    const b = order({ deliveredAt: new Date('2026-11-07T09:00:00.000Z') });
    const c = order({ deliveredAt: new Date('2026-11-07T09:00:00.000Z') });
    const d = order();
    const rows = contributions(
      'on_time',
      [a, b, c, d],
      [
        { orderId: a.orderId, metric: 'on_time', status: 'accepted' },
        { orderId: b.orderId, metric: 'on_time', status: 'open' },
        { orderId: c.orderId, metric: 'on_time', status: 'rejected' },
        // Another figure's correction changes nothing here.
        { orderId: d.orderId, metric: 'in_full', status: 'accepted' },
      ],
      TODAY,
    );
    const m = metricOf('on_time', rows, 1);
    expect(m).toMatchObject({ numerator: 1, denominator: 3, sample: 3, disputed: 1 });
    expect(m.exclusions).toEqual([{ reason: 'corrected', orders: 1 }]);
  });

  it('lets the request that stands decide when an earlier one was rejected', () => {
    const a = order({ deliveredAt: new Date('2026-11-07T09:00:00.000Z') });
    const b = order({ deliveredAt: new Date('2026-11-07T09:00:00.000Z') });
    // Newest first, as they are read: the rejected ones are older.
    const rows = contributions(
      'on_time',
      [a, b],
      [
        { orderId: a.orderId, metric: 'on_time', status: 'accepted' },
        { orderId: b.orderId, metric: 'on_time', status: 'open' },
        { orderId: a.orderId, metric: 'on_time', status: 'rejected' },
        { orderId: b.orderId, metric: 'on_time', status: 'rejected' },
      ],
      TODAY,
    );
    const m = metricOf('on_time', rows, 1);
    expect(m).toMatchObject({ sample: 1, disputed: 1 });
    expect(m.exclusions).toEqual([{ reason: 'corrected', orders: 1 }]);
  });
});

describe('filters and the window (S8)', () => {
  it('filters by origin and by any line’s category', () => {
    const list = [
      order({ locationId: 'slo_a', categoryIds: ['cat_tiles'] }),
      order({ locationId: 'slo_b', categoryIds: ['cat_tiles', 'cat_adhesive'] }),
      order({ locationId: null, categoryIds: ['cat_paint'] }),
    ];
    expect(filterEvidence(list, {})).toHaveLength(3);
    expect(filterEvidence(list, { locationId: 'slo_b' })).toHaveLength(1);
    expect(filterEvidence(list, { categoryId: 'cat_tiles' })).toHaveLength(2);
    expect(filterEvidence(list, { locationId: 'slo_a', categoryId: 'cat_adhesive' })).toHaveLength(
      0,
    );
  });

  it('is whole days ending today', () => {
    expect(windowOf('2026-11-18', 90)).toEqual({ from: '2026-08-21', to: '2026-11-18' });
    expect(windowOf('2026-03-01', 1)).toEqual({ from: '2026-03-01', to: '2026-03-01' });
  });
});

describe('distribution (S11)', () => {
  it('adds the sellers’ own discounts, {Brand}’s promotions and trade-tier lines of kept orders', () => {
    const line = (over: Record<string, unknown>) => ({ lineNo: 1, ...over }) as never;
    const d = discountsOf([
      { cancelled: false, lines: [line({ sellerDiscountPaise: '5000' }), line({})] },
      { cancelled: false, lines: [line({ discountPaise: '2000', tierDiscountBps: 300 })] },
      { cancelled: false, lines: [line({})] },
      { cancelled: true, lines: [line({ sellerDiscountPaise: '9999' })] },
    ]);
    expect(d).toEqual({ sellerPaise: 5000n, platformPaise: 2000n, tierLines: 1, orders: 2 });
  });

  it('counts a buyer as repeat who had bought before, by checkouts up to the period’s end', () => {
    expect(
      repeatBuyers(
        new Set(['org_a', 'usr_b', 'usr_c']),
        new Map([
          ['org_a', 3],
          ['usr_b', 1],
          ['usr_c', 2],
          ['usr_old', 5],
        ]),
      ),
    ).toEqual({ buyers: 3, repeat: 2 });
  });

  it('finds stock on hand that did not sell, largest value first', () => {
    const offers = [
      { id: 'cpi_1', variantId: 'var_1', locationId: 'slo_a', stockOnHand: 10, pricePaise: 5_000n },
      { id: 'cpi_2', variantId: 'var_2', locationId: null, stockOnHand: 4, pricePaise: 90_000n },
      { id: 'cpi_3', variantId: 'var_3', locationId: 'slo_a', stockOnHand: 7, pricePaise: 1_000n },
      { id: 'cpi_4', variantId: 'var_4', locationId: 'slo_a', stockOnHand: 0, pricePaise: 1_000n },
    ];
    const slow = slowStock(offers, new Set(['cpi_3']));
    expect(slow).toMatchObject({ offers: 2, units: 14, valuePaise: 410_000n });
    expect(slow.listed.map((o) => o.offerId)).toEqual(['cpi_2', 'cpi_1']);
  });
});
