// Samples' pure rules (docs/design/samples.md, D22): the box's cap, the seller's terms, the
// next-day promise, the 90-day window and its clock, the refund's states, and a checkout that
// puts samples in seller orders of their own, delivered free, at most five.
import { AppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  assertNoPendingSample,
  assertNotOwnSample,
  assertSampleRoom,
  assertSampleTerms,
  cappedRefund,
  consignmentKey,
  isSampleKey,
  isSellerMember,
  lineKey,
  MAX_SAMPLES_PER_ORDER,
  priceCheckout,
  qualifies,
  refundWindowEnds,
  SAMPLE_REFUND,
  samplePromise,
  sampleKey,
  type CheckoutLineInput,
} from '../src/modules/commerce';

const DAY_MS = 86_400_000;
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof AppError ? error.code : String(error);
  }
  return null;
};

const line = (over: Partial<CheckoutLineInput> = {}): CheckoutLineInput => ({
  sellerOrgId: 'org_a',
  locationId: 'slo_a',
  listItemId: null,
  priceItemId: 'cpi_1',
  variantId: 'var_1',
  sku: 'TILE-1',
  description: 'Tile',
  categoryId: 'cat_tiles',
  hsn: '69072100',
  unit: 'BOX',
  quantity: 10,
  unitPricePaise: 100_000n,
  gstRateBps: 1800,
  ...over,
});
const sample = (n: number, over: Partial<CheckoutLineInput> = {}) =>
  line({
    variantId: `var_s${n}`,
    priceItemId: `cpi_s${n}`,
    unit: 'PCS',
    quantity: 1,
    unitPricePaise: 30_000n,
    sample: true,
    ...over,
  });
const FREIGHT = { freightPaise: 28_400n, gstRateBps: 1800, gstPaise: 5_112n };

describe('the sample box (S2)', () => {
  it('takes a fifth sample and refuses a sixth', () => {
    expect(MAX_SAMPLES_PER_ORDER).toBe(5);
    expect(codeOf(() => assertSampleRoom(4))).toBeNull();
    expect(codeOf(() => assertSampleRoom(5))).toBe('SAMPLE_LIMIT');
  });

  it("keeps a seller's sample at a paisa to ₹5,000, with whole stock", () => {
    expect(codeOf(() => assertSampleTerms({ pricePaise: 1n, stock: 0 }))).toBeNull();
    expect(codeOf(() => assertSampleTerms({ pricePaise: 500_000n, stock: 10 }))).toBeNull();
    expect(codeOf(() => assertSampleTerms({ pricePaise: 0n, stock: 1 }))).toBe(
      'SAMPLE_PRICE_INVALID',
    );
    expect(codeOf(() => assertSampleTerms({ pricePaise: 500_001n, stock: 1 }))).toBe(
      'SAMPLE_PRICE_INVALID',
    );
    expect(codeOf(() => assertSampleTerms({ pricePaise: 100n, stock: -1 }))).toBe(
      'SAMPLE_STOCK_INVALID',
    );
    expect(codeOf(() => assertSampleTerms({ pricePaise: 100n, stock: 1.5 }))).toBe(
      'SAMPLE_STOCK_INVALID',
    );
  });
});

describe('the promise (S4)', () => {
  const base = {
    nextDay: true,
    originCity: 'Bengaluru',
    siteCity: 'bengaluru ',
    leadDays: 3,
    holidays: new Set<string>(),
  };

  it('is the next working day in the launch city where the seller can', () => {
    expect(samplePromise({ ...base, today: '2026-10-13' })).toEqual({
      promisedDate: '2026-10-14',
      nextDay: true,
    });
    // Carriers work Saturdays (logistics.md): Saturday's sample comes Monday; a holiday is skipped.
    expect(samplePromise({ ...base, today: '2026-10-16' }).promisedDate).toBe('2026-10-17');
    expect(samplePromise({ ...base, today: '2026-10-17' }).promisedDate).toBe('2026-10-19');
    expect(
      samplePromise({ ...base, today: '2026-10-16', holidays: new Set(['2026-10-17']) })
        .promisedDate,
    ).toBe('2026-10-19');
  });

  it('is the lead days elsewhere, or for a seller that cannot', () => {
    expect(samplePromise({ ...base, nextDay: false, today: '2026-10-13' })).toEqual({
      promisedDate: '2026-10-16',
      nextDay: false,
    });
    expect(samplePromise({ ...base, siteCity: 'Mysuru', today: '2026-10-13' }).nextDay).toBe(false);
    expect(samplePromise({ ...base, originCity: 'Chennai', today: '2026-10-13' }).nextDay).toBe(
      false,
    );
    // Never sooner than a day, whatever the offer says.
    expect(
      samplePromise({ ...base, nextDay: false, leadDays: 0, today: '2026-10-13' }).promisedDate,
    ).toBe('2026-10-14');
  });

  it('is next day in each city the setting names, within that city only (R2-75)', () => {
    const cities = ['Bengaluru', 'Chennai'];
    const at = (originCity: string, siteCity: string) =>
      samplePromise({ ...base, originCity, siteCity, today: '2026-10-13', nextDayCities: cities })
        .nextDay;
    expect(at('Chennai', 'chennai ')).toBe(true);
    expect(at('Bengaluru', 'Bengaluru')).toBe(true);
    // One comparison with the site and Seller Hub (@platform/contracts/cities): spaces collapse.
    expect(
      samplePromise({
        ...base,
        originCity: 'navi  mumbai',
        siteCity: 'Navi Mumbai',
        today: '2026-10-13',
        nextDayCities: ['Navi Mumbai'],
      }).nextDay,
    ).toBe(true);
    expect(at('Chennai', 'Bengaluru')).toBe(false);
    expect(at('Mysuru', 'Mysuru')).toBe(false);
    expect(samplePromise({ ...base, today: '2026-10-13', nextDayCities: [] }).nextDay).toBe(false);
  });
});

describe('the 90-day window (S5)', () => {
  const deliveredAt = new Date('2026-10-16T10:30:00.000Z');
  const window = {
    samplePaidAt: new Date('2026-10-13T06:00:00.000Z'),
    windowEndsAt: refundWindowEnds(deliveredAt),
  };

  it('starts at the sample’s delivery and runs 90 days', () => {
    expect(window.windowEndsAt.getTime() - deliveredAt.getTime()).toBe(90 * DAY_MS);
  });

  it('counts a product paid after the sample and by the window’s end', () => {
    expect(qualifies(window, new Date('2026-10-20T00:00:00.000Z'))).toBe(true);
    // Ordered before the sample arrived, but after it was bought: counts.
    expect(qualifies(window, new Date('2026-10-14T00:00:00.000Z'))).toBe(true);
    expect(qualifies(window, window.windowEndsAt)).toBe(true);
    expect(qualifies(window, new Date(window.windowEndsAt.getTime() + 1))).toBe(false);
    // The sample's own checkout, or one before it, never counts; nor an unpaid order.
    expect(qualifies(window, window.samplePaidAt)).toBe(false);
    expect(qualifies(window, new Date('2026-10-01T00:00:00.000Z'))).toBe(false);
    expect(qualifies(window, null)).toBe(false);
  });

  it('moves a refund once: waiting → due → requested → refunded, or back to due on failure', () => {
    expect(SAMPLE_REFUND.can('waiting', 'due')).toBe(true);
    expect(SAMPLE_REFUND.can('waiting', 'expired')).toBe(true);
    expect(SAMPLE_REFUND.can('waiting', 'requested')).toBe(false);
    expect(SAMPLE_REFUND.can('due', 'requested')).toBe(true);
    expect(SAMPLE_REFUND.can('requested', 'refunded')).toBe(true);
    expect(SAMPLE_REFUND.can('requested', 'due')).toBe(true);
    expect(SAMPLE_REFUND.can('refunded', 'due')).toBe(false);
    expect(SAMPLE_REFUND.can('expired', 'due')).toBe(false);
    expect(SAMPLE_REFUND.can('due', 'waiting')).toBe(false);
  });

  it('ends a fee that will not be refunded: not qualifying, or nothing left (S7–S9)', () => {
    // The cap left no room; the customer belongs to the seller.
    expect(SAMPLE_REFUND.can('waiting', 'not_qualifying')).toBe(true);
    expect(SAMPLE_REFUND.can('due', 'not_qualifying')).toBe(true);
    // Payments found nothing the customer paid left in the hold.
    expect(SAMPLE_REFUND.can('due', 'not_refundable')).toBe(true);
    // A replayed key whose refund completed already.
    expect(SAMPLE_REFUND.can('due', 'refunded')).toBe(true);
    expect(SAMPLE_REFUND.can('requested', 'not_refundable')).toBe(false);
    expect(SAMPLE_REFUND.can('not_qualifying', 'due')).toBe(false);
    expect(SAMPLE_REFUND.can('not_refundable', 'due')).toBe(false);
  });
});

describe('what a product order brings back (S8, S9)', () => {
  it('caps the fees one order brings back at its goods of the product', () => {
    // ₹354 fee, ₹1,062 of goods: in full.
    expect(cappedRefund(35_400n, 106_200n, 0n)).toBe(35_400n);
    // A second fee on the same order: the room left.
    expect(cappedRefund(35_400n, 50_000n, 35_400n)).toBe(14_600n);
    // None left, or no goods of the product: nothing (it does not qualify).
    expect(cappedRefund(35_400n, 50_000n, 50_000n)).toBe(0n);
    expect(cappedRefund(35_400n, 0n, 0n)).toBe(0n);
    expect(cappedRefund(35_400n, 35_400n, 0n)).toBe(35_400n);
  });

  it('tells a member of the seller, and refuses its samples in the box', () => {
    expect(isSellerMember('usr_a', ['usr_b', 'usr_a'])).toBe(true);
    expect(isSellerMember('usr_a', ['usr_b'])).toBe(false);
    expect(isSellerMember('usr_a', undefined)).toBe(false);
    expect(codeOf(() => assertNotOwnSample('org_s', ['org_x', 'org_s']))).toBe('SAMPLE_OWN_SELLER');
    expect(codeOf(() => assertNotOwnSample('org_s', []))).toBeNull();
  });

  it('refuses a sample already in another checkout waiting for payment (S2)', () => {
    expect(codeOf(() => assertNoPendingSample(new Set(['var_a']), ['var_b', 'var_a']))).toBe(
      'SAMPLE_PENDING',
    );
    expect(codeOf(() => assertNoPendingSample(new Set(['var_a']), ['var_b']))).toBeNull();
    expect(codeOf(() => assertNoPendingSample(new Set(), ['var_a']))).toBeNull();
  });
});

describe('a checkout with samples (S3)', () => {
  const states = new Map([['org_a', '29']]);

  it('puts the samples in a seller order of their own, delivered free', () => {
    const priced = priceCheckout({
      lines: [line(), sample(1), sample(2)],
      siteStateCode: '29',
      sellerStateCodes: states,
      // Even a freight quoted under the sample box's key is not charged.
      freight: new Map([
        [consignmentKey('org_a', 'slo_a'), FREIGHT],
        [sampleKey('org_a', 'slo_a'), FREIGHT],
      ]),
    });
    expect(priced.orders.map((o) => [o.key, o.sample])).toEqual([
      ['org_a|slo_a', false],
      ['org_a|slo_a|sample', true],
    ]);
    const box = priced.orders[1]!;
    expect([box.freightPaise, box.freightGstPaise, box.deliveryMode]).toEqual([0n, 0n, 'platform']);
    // ₹300 and 18% GST each.
    expect(box.holdPaise).toBe(70_800n);
    expect(box.priced.lines.every((l) => l.sample === true && l.quantity === 1)).toBe(true);
    expect(priced.orders[0]!.priced.lines.some((l) => l.sample)).toBe(false);
    expect(priced.totals.totalPaise).toBe(priced.orders[0]!.holdPaise + box.holdPaise);
  });

  it('refuses a sixth sample in one checkout', () => {
    const five = [1, 2, 3, 4, 5].map((n) => sample(n));
    expect(
      codeOf(() =>
        priceCheckout({
          lines: five,
          siteStateCode: '29',
          sellerStateCodes: states,
          freight: new Map(),
        }),
      ),
    ).toBeNull();
    expect(
      codeOf(() =>
        priceCheckout({
          lines: [...five, sample(6)],
          siteStateCode: '29',
          sellerStateCodes: states,
          freight: new Map(),
        }),
      ),
    ).toBe('SAMPLE_LIMIT');
  });

  it('keys a line by its consignment and whether it is a sample', () => {
    expect(lineKey({ sellerOrgId: 'org_a', locationId: null })).toBe('org_a|city');
    expect(lineKey({ sellerOrgId: 'org_a', locationId: null, sample: true })).toBe(
      'org_a|city|sample',
    );
    expect(isSampleKey('org_a|city|sample')).toBe(true);
    expect(isSampleKey('org_a|city')).toBe(false);
  });
});
