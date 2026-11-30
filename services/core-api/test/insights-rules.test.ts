// Seller analytics' pure rules (docs/design/seller-analytics.md): the period (A6), the roll-ups of
// a period's orders (A4) and how a price stands against the others (Q4).
import { describe, expect, it } from 'vitest';
import { insightRules } from '../src/modules/commerce';

const { addDays, bps, istStart, periodOf, priceStanding, rollUp } = insightRules;
type OrderFacts = insightRules.OrderFacts;

const TODAY = '2026-10-15';

describe('the period (A6)', () => {
  it('is the week ending today by default, or the week from a given start', () => {
    expect(periodOf({}, TODAY)).toMatchObject({ from: '2026-10-09', to: '2026-10-15' });
    expect(periodOf({ from: '2026-10-01' }, TODAY)).toMatchObject({
      from: '2026-10-01',
      to: '2026-10-07',
    });
    // A start within the last week ends today, not after it.
    expect(periodOf({ from: '2026-10-12' }, TODAY)).toMatchObject({ to: TODAY });
    expect(periodOf({ to: '2026-10-10' }, TODAY).days).toEqual([
      '2026-10-04',
      '2026-10-05',
      '2026-10-06',
      '2026-10-07',
      '2026-10-08',
      '2026-10-09',
      '2026-10-10',
    ]);
  });

  it('crosses months and years by calendar days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(periodOf({ from: '2026-09-29', to: '2026-10-02' }, TODAY).days).toHaveLength(4);
  });

  it('allows 92 days and refuses 93, a reversed period, the future and impossible days', () => {
    expect(periodOf({ from: '2026-07-16', to: TODAY }, TODAY).days).toHaveLength(92);
    for (const input of [
      { from: '2026-07-15', to: TODAY },
      { from: '2026-10-12', to: '2026-10-11' },
      { from: '2026-10-14', to: '2026-10-16' },
      { from: '2026-02-30', to: '2026-03-02' },
      { from: '15-10-2026', to: TODAY },
    ]) {
      expect(() => periodOf(input, TODAY), JSON.stringify(input)).toThrow(
        expect.objectContaining({ code: 'PERIOD_INVALID', statusCode: 422 }),
      );
    }
  });

  it('starts an IST day at 18:30 UTC the evening before', () => {
    expect(istStart('2026-10-15').toISOString()).toBe('2026-10-14T18:30:00.000Z');
  });
});

describe('shares', () => {
  it('rounds to basis points and has none without a base', () => {
    expect(bps(1, 3)).toBe(3333);
    expect(bps(2, 3)).toBe(6667);
    expect(bps(0, 0)).toBeNull();
  });
});

const order = (over: Partial<OrderFacts> = {}): OrderFacts => ({
  id: 'mto_1',
  paidAt: new Date('2026-10-13T05:00:00.000Z'),
  status: 'confirmed',
  cancelReason: null,
  cancelledBy: null,
  acceptBy: new Date('2026-10-14T05:00:00.000Z'),
  confirmedAt: new Date('2026-10-13T08:00:00.000Z'),
  promisedDate: '2026-10-15',
  deliveredAt: null,
  city: 'Bengaluru',
  stateCode: '29',
  lines: [
    { lineNo: 1, variantId: 'var_a', quantity: 10, totalPaise: '118000' },
    { lineNo: 2, variantId: 'var_b', quantity: 2, totalPaise: '47200' },
  ],
  ...over,
});

describe('the roll-ups (A4)', () => {
  it('counts each order on its IST paid day, its lines by variant and its area', () => {
    const late = order({
      id: 'mto_2',
      // 23:30 IST on the 13th is still the 13th; 18:30 UTC is the 14th.
      paidAt: new Date('2026-10-13T18:30:00.000Z'),
      city: 'Mysuru',
      lines: [{ lineNo: 1, variantId: 'var_a', quantity: 1, totalPaise: '11800' }],
    });
    const r = rollUp([order(), late], []);
    expect(r.totals).toMatchObject({ orders: 2, units: 13, grossPaise: 177000n });
    expect(r.byDay.get('2026-10-13')).toMatchObject({ orders: 1, units: 12 });
    expect(r.byDay.get('2026-10-14')).toMatchObject({ orders: 1, units: 1 });
    expect(r.byVariant.get('var_a')).toMatchObject({ orders: 2, units: 11, grossPaise: 129800n });
    expect([...r.byArea.values()].map((a) => [a.city, a.orders])).toEqual([
      ['Bengaluru', 1],
      ['Mysuru', 1],
    ]);
  });

  it('counts a cancelled order as cancelled and ignores refunds on it, once', () => {
    const cancelled = order({ cancelReason: 'Not accepted in time.', cancelledBy: 'system' });
    const r = rollUp(
      [{ ...cancelled, confirmedAt: null }],
      [{ orderId: 'mto_1', returned: [], refunded: [{ lineNo: 1, totalPaise: '118000' }] }],
    );
    expect(r.totals).toMatchObject({
      cancelled: 1,
      cancelledPaise: 165200n,
      refundedPaise: 0n,
    });
    expect(r.fulfilment).toMatchObject({ acceptDue: 1, accepted: 0, cancelledUnaccepted: 1 });
  });

  it('counts returns and refunds against their lines’ variants', () => {
    const r = rollUp(
      [order()],
      [
        {
          orderId: 'mto_1',
          returned: [{ lineNo: 1, quantity: 3 }],
          refunded: [{ lineNo: 1, totalPaise: '35400' }],
        },
        // A claim: money back, no goods.
        { orderId: 'mto_1', returned: [], refunded: [{ lineNo: 2, totalPaise: '23600' }] },
        // Kept before its lines were: the totals only.
        { orderId: 'mto_1', returned: [], refunded: [{ lineNo: -1, totalPaise: '100' }] },
      ],
    );
    expect(r.totals).toMatchObject({ returns: 1, returnedUnits: 3, refundedPaise: 59100n });
    expect(r.byVariant.get('var_a')).toMatchObject({
      returns: 1,
      returnedUnits: 3,
      refundedPaise: 35400n,
    });
    expect(r.byVariant.get('var_b')).toMatchObject({ returns: 0, refundedPaise: 23600n });
  });

  it('measures acceptance by its deadline and delivery by the promised IST day', () => {
    const r = rollUp(
      [
        order({ id: 'a', deliveredAt: new Date('2026-10-15T18:00:00.000Z') }),
        order({
          id: 'b',
          confirmedAt: new Date('2026-10-14T06:00:00.000Z'),
          deliveredAt: new Date('2026-10-15T18:30:00.000Z'),
        }),
        order({ id: 'c', promisedDate: null, deliveredAt: new Date('2026-10-14T00:00:00.000Z') }),
        order({ id: 'd', cancelReason: 'Out of stock.', cancelledBy: 'seller' }),
        order({ id: 'e', cancelReason: 'Changed my mind.', cancelledBy: 'customer' }),
      ],
      [],
    );
    expect(r.fulfilment).toEqual({
      acceptDue: 5,
      accepted: 5,
      acceptedOnTime: 4,
      delivered: 3,
      deliveredPromised: 2,
      // 23:30 IST on the 15th is on time; 00:00 IST on the 16th is late.
      deliveredOnTime: 1,
      cancelledUnaccepted: 0,
      cancelledBySeller: 1,
      cancelledByCustomer: 1,
    });
  });
});

describe('price standing (Q4)', () => {
  it('compares with the lowest other seller and says when there is none', () => {
    expect(priceStanding(110n, [100n, 120n])).toEqual({
      lowestOtherPaise: 100n,
      otherSellers: 2,
      cheapest: false,
      gapBps: 1000,
    });
    expect(priceStanding(90n, [100n])).toMatchObject({ cheapest: true, gapBps: -1000 });
    expect(priceStanding(100n, [100n])).toMatchObject({ cheapest: true, gapBps: 0 });
    expect(priceStanding(100n, [])).toEqual({
      lowestOtherPaise: null,
      otherSellers: 0,
      cheapest: true,
      gapBps: null,
    });
  });
});
