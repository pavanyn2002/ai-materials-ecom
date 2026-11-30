// Trade buying extras' pure rules (docs/design/trade-extras.md §5, §8): a statement's IST month
// and totals with credit notes subtracting; reorders' dates (weeks, month ends, the 28th) and
// limits; store pickup's codes and their attempts and issues; the tier a spend earns, up only;
// and a pickup consignment priced without freight.
import { AppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  assertPickupOffered,
  assertReorder,
  byClient,
  checkPickupCode,
  counterPickupState,
  counterPickupView,
  firstReorderDay,
  issuePickupCode,
  istMonthBounds,
  paymentsOrderInvoices,
  mayReissue,
  nextReorderDay,
  priceCheckout,
  REORDER,
  statementTotals,
  type CounterPickupFacts,
  type StatementDocument,
} from '../src/modules/commerce';
import { earnedTier, rulesInForce, tierMove } from '../src/modules/pricing';

const KEY = Buffer.alloc(32, 7).toString('base64');
const ORDER = 'mto_01M4T000000000000000000P01';

const doc = (
  kind: StatementDocument['kind'],
  taxable: bigint,
  gst: bigint,
  interstate = false,
): StatementDocument => ({
  kind,
  taxablePaise: taxable,
  cgstPaise: interstate ? 0n : gst / 2n,
  sgstPaise: interstate ? 0n : gst / 2n,
  igstPaise: interstate ? gst : 0n,
  totalPaise: taxable + gst,
});

describe('a statement month and its totals (E2, Q2)', () => {
  it('bounds the calendar month in IST', () => {
    const { from, to } = istMonthBounds('2026-10');
    expect(from.toISOString()).toBe('2026-09-30T18:30:00.000Z');
    expect(to.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(istMonthBounds('2026-12').to.toISOString()).toBe('2026-12-31T18:30:00.000Z');
    for (const bad of ['2026-13', '2026-1', '26-10', '2026-00']) {
      expect(() => istMonthBounds(bad)).toThrow(AppError);
    }
  });

  it('sums invoices and subtracts credit notes, zero for none', () => {
    expect(statementTotals([])).toEqual({
      taxablePaise: 0n,
      cgstPaise: 0n,
      sgstPaise: 0n,
      igstPaise: 0n,
      totalPaise: 0n,
    });
    const totals = statementTotals([
      doc('supply', 1_000_000n, 180_000n),
      doc('supply', 500_000n, 90_000n, true),
      doc('credit_note', 200_000n, 36_000n),
    ]);
    expect(totals).toEqual({
      taxablePaise: 1_300_000n,
      cgstPaise: 72_000n,
      sgstPaise: 72_000n,
      igstPaise: 90_000n,
      totalPaise: 1_534_000n,
    });
  });

  it('groups by client label, named first and unlabelled last', () => {
    const groups = byClient([
      { ...doc('supply', 100n, 18n), clientLabel: null },
      { ...doc('supply', 200n, 36n), clientLabel: 'Mehta villa' },
      { ...doc('credit_note', 50n, 9n), clientLabel: 'Mehta villa' },
      { ...doc('supply', 300n, 54n), clientLabel: 'Arora flat' },
    ]);
    expect(groups.map((g) => [g.client, g.documents, g.totals.totalPaise])).toEqual([
      ['Arora flat', 1, 354n],
      ['Mehta villa', 2, 177n],
      [null, 1, 118n],
    ]);
  });
});

describe('a reorder’s days and limits (E3)', () => {
  const weeks = (n: number) => ({ cadence: 'weeks' as const, everyWeeks: n });
  const monthly = (d: number) => ({ cadence: 'monthly' as const, dayOfMonth: d });

  it('starts a cadence from today: weeks on, or the next day of the month', () => {
    expect(firstReorderDay(weeks(2), '2026-10-21')).toBe('2026-11-04');
    expect(firstReorderDay(monthly(28), '2026-10-21')).toBe('2026-10-28');
    expect(firstReorderDay(monthly(21), '2026-10-21')).toBe('2026-11-21');
    expect(firstReorderDay(monthly(1), '2026-12-15')).toBe('2027-01-01');
  });

  it('moves on weekly from its last day and monthly on its day, always past today (§7)', () => {
    expect(nextReorderDay(weeks(1), '2026-10-21', '2026-10-21')).toBe('2026-10-28');
    // Down for three weeks: offered once, the next day after today on its weekly rhythm.
    expect(nextReorderDay(weeks(1), '2026-10-01', '2026-10-21')).toBe('2026-10-22');
    expect(nextReorderDay(weeks(12), '2026-10-21', '2026-10-21')).toBe('2027-01-13');
    expect(nextReorderDay(monthly(28), '2026-01-28', '2026-01-28')).toBe('2026-02-28');
    expect(nextReorderDay(monthly(28), '2026-02-28', '2026-02-28')).toBe('2026-03-28');
    expect(nextReorderDay(monthly(5), '2026-08-05', '2026-10-21')).toBe('2026-11-05');
    expect(nextReorderDay(monthly(28), '2026-12-28', '2026-12-28')).toBe('2027-01-28');
  });

  it('holds 1–50 distinct lines, every 1–12 weeks or a day 1–28', () => {
    const line = { variantId: 'var_1', quantity: 2 };
    const ok = { name: 'Monthly site stock', lines: [line], schedule: weeks(4) };
    expect(() => assertReorder(ok)).not.toThrow();
    const refusals = [
      { ...ok, name: '  ' },
      { ...ok, name: 'x'.repeat(61) },
      { ...ok, lines: [] },
      { ...ok, lines: Array.from({ length: 51 }, (_, i) => ({ variantId: `v${i}`, quantity: 1 })) },
      { ...ok, lines: [line, line] },
      { ...ok, lines: [{ ...line, quantity: 0 }] },
      { ...ok, schedule: weeks(0) },
      { ...ok, schedule: weeks(13) },
      { ...ok, schedule: monthly(29) },
      { ...ok, schedule: monthly(0) },
    ];
    for (const input of refusals) {
      expect(() => assertReorder(input)).toThrow(
        expect.objectContaining({ code: 'REORDER_INVALID' }),
      );
    }
  });

  it('pauses and takes up again, and ends for good (§3)', () => {
    expect(REORDER.can('active', 'paused')).toBe(true);
    expect(REORDER.can('paused', 'active')).toBe(true);
    expect(REORDER.can('paused', 'ended')).toBe(true);
    expect(REORDER.can('ended', 'active')).toBe(false);
  });
});

describe('store pickup codes (E4)', () => {
  const facts = (over: Partial<CounterPickupFacts> = {}): CounterPickupFacts => ({
    id: ORDER,
    pickupCodeHmac: null,
    pickupCodeIssues: 0,
    pickupCodeAttempts: 0,
    pickedUpAt: null,
    ...over,
  });

  it('issues six digits whose digest is bound to the order and the issue', () => {
    const { code, hmac } = issuePickupCode(KEY, ORDER, 1);
    expect(code).toMatch(/^\d{6}$/);
    const issued = facts({ pickupCodeHmac: hmac, pickupCodeIssues: 1 });
    expect(checkPickupCode(KEY, issued, code)).toBe(true);
    expect(checkPickupCode(KEY, { ...issued, pickupCodeIssues: 2 }, code)).toBe(false);
    expect(checkPickupCode(KEY, { ...issued, id: 'mto_01M4T000000000000000000P02' }, code)).toBe(
      false,
    );
    expect(checkPickupCode(KEY, issued, 'abcdef')).toBe(false);
    expect(checkPickupCode(KEY, facts(), code)).toBe(false);
  });

  it('locks at five wrong entries and gives at most five codes', () => {
    const { hmac } = issuePickupCode(KEY, ORDER, 1);
    expect(counterPickupState(facts())).toBe('not_issued');
    const active = facts({ pickupCodeHmac: hmac, pickupCodeIssues: 1, pickupCodeAttempts: 4 });
    expect(counterPickupView(active)).toMatchObject({
      state: 'active',
      attemptsLeft: 1,
      issuesLeft: 4,
    });
    expect(counterPickupState({ ...active, pickupCodeAttempts: 5 })).toBe('locked');
    expect(mayReissue({ ...active, pickupCodeIssues: 4 })).toBe(true);
    expect(mayReissue({ ...active, pickupCodeIssues: 5 })).toBe(false);
    const done = { ...active, pickedUpAt: new Date('2026-10-21T06:00:00.000Z') };
    expect(counterPickupState(done)).toBe('picked_up');
    expect(mayReissue(done)).toBe(false);
  });

  it('prices a pickup consignment without freight; samples are still delivered', () => {
    const line = {
      sellerOrgId: 'org_s',
      locationId: 'slo_a',
      listItemId: null,
      priceItemId: 'cpi_1',
      variantId: 'var_1',
      sku: 'TILE',
      description: 'Tile',
      categoryId: 'cat_1',
      hsn: '690721',
      unit: 'BOX' as const,
      quantity: 10,
      unitPricePaise: 100_000n,
      gstRateBps: 1800,
    };
    const freight = new Map([
      ['org_s|slo_a', { freightPaise: 50_000n, gstRateBps: 1800, gstPaise: 9_000n }],
    ]);
    const input = {
      lines: [line],
      siteStateCode: '29',
      sellerStateCodes: new Map([['org_s', '29']]),
      freight,
    };
    const delivered = priceCheckout(input);
    expect(delivered.orders[0]).toMatchObject({ deliveryMode: 'platform', freightPaise: 50_000n });
    const collected = priceCheckout({ ...input, pickup: new Set(['slo_a']) });
    expect(collected.orders[0]).toMatchObject({
      deliveryMode: 'pickup',
      freightPaise: 0n,
      freightGstPaise: 0n,
    });
    expect(collected.totals.totalPaise).toBe(collected.totals.goodsPaise);
    const sample = priceCheckout({
      ...input,
      lines: [{ ...line, sample: true, quantity: 1 }],
      pickup: new Set(['slo_a']),
    });
    expect(sample.orders[0]?.deliveryMode).toBe('platform');
  });

  it('collects only from a location of the cart’s goods', () => {
    const lines = [
      { locationId: 'slo_a' },
      { locationId: null },
      { locationId: 'slo_b', sample: true },
    ];
    expect(() => assertPickupOffered(['slo_a'], lines)).not.toThrow();
    for (const chosen of [['slo_b'], ['slo_c'], ['slo_a', 'slo_x']]) {
      expect(() => assertPickupOffered(chosen, lines)).toThrow(
        expect.objectContaining({ code: 'PICKUP_NOT_OFFERED', status: 422 }),
      );
    }
  });
});

describe('the tier a spend earns, up only (E5)', () => {
  const discounts = new Map([
    ['silver', 300],
    ['gold', 500],
    ['platinum', 800],
  ]);
  const rules = [
    { tier: 'silver', minSpendPaise: 10_000_000n },
    { tier: 'gold', minSpendPaise: 50_000_000n },
    { tier: 'platinum', minSpendPaise: 200_000_000n },
  ];

  it('earns the met rule with the largest default discount', () => {
    expect(earnedTier(rules, discounts, 9_999_999n)).toBeNull();
    expect(earnedTier(rules, discounts, 10_000_000n)).toBe('silver');
    expect(earnedTier(rules, discounts, 60_000_000n)).toBe('gold');
    expect(earnedTier(rules, discounts, 300_000_000n)).toBe('platinum');
    // A tier with no default discount in force gives nothing to earn.
    expect(earnedTier(rules, new Map([['silver', 300]]), 300_000_000n)).toBe('silver');
  });

  it('moves only up: never lower, nor to the same tier', () => {
    const move = (spendPaise: bigint, currentTier: string | null) =>
      tierMove({ rules, defaultDiscountBps: discounts, spendPaise, currentTier });
    expect(move(60_000_000n, null)).toBe('gold');
    expect(move(60_000_000n, 'silver')).toBe('gold');
    expect(move(60_000_000n, 'gold')).toBeNull();
    expect(move(60_000_000n, 'platinum')).toBeNull();
    expect(move(1n, 'silver')).toBeNull();
    // A tier Ops gave that has no default discount in force is not known to be lower: kept.
    expect(move(60_000_000n, 'bespoke')).toBeNull();
  });

  it('keeps each tier’s latest rule in force', () => {
    const at = new Date('2026-10-21T00:00:00.000Z');
    const rows = [
      { tier: 'gold', minSpendPaise: 1n, effectiveFrom: new Date('2026-01-01T00:00:00.000Z') },
      { tier: 'gold', minSpendPaise: 2n, effectiveFrom: new Date('2026-06-01T00:00:00.000Z') },
      { tier: 'gold', minSpendPaise: 3n, effectiveFrom: new Date('2026-12-01T00:00:00.000Z') },
    ];
    expect(rulesInForce(rows, at)).toEqual([{ tier: 'gold', minSpendPaise: 2n }]);
  });
});

describe('a statement’s documents from Payments (E2)', () => {
  it('asks only the month, at most 200 ids a call and four calls at a time', async () => {
    const calls: { ids: string[]; issuedFrom?: string; issuedTo?: string }[] = [];
    let inFlight = 0;
    let most = 0;
    const payments = {
      async GET(_path: string, init: { params: { query: Record<string, string> } }) {
        const { ids, issuedFrom, issuedTo } = init.params.query;
        calls.push({ ids: ids!.split(','), issuedFrom, issuedTo });
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return { response: new Response(null, { status: 200 }), data: { invoices: [] } };
      },
    };
    const ids = Array.from({ length: 1001 }, (_, i) => `inv_${String(i).padStart(26, '0')}`);
    const from = new Date('2026-09-30T18:30:00.000Z');
    const to = new Date('2026-10-31T18:30:00.000Z');
    await paymentsOrderInvoices(payments as never).byIds(ids, { from, to });
    expect(calls).toHaveLength(6);
    expect(calls.every((c) => c.ids.length <= 200)).toBe(true);
    expect(calls.flatMap((c) => c.ids)).toEqual(ids);
    expect(calls.every((c) => c.issuedFrom === from.toISOString())).toBe(true);
    expect(calls.every((c) => c.issuedTo === to.toISOString())).toBe(true);
    expect(most).toBe(4);
  });
});
