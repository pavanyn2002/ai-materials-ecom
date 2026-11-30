// AMC plan rules (docs/design/amc-plans.md §5, A1, A3, A4): each visit's share of the price for
// any price, visit count, GST rate and fee rule; released + refunded = paid for any plan and any
// point it is cancelled; due dates over month ends and 29 February; windows; renewal; machines.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addMonths,
  AMC_PLAN,
  AMC_SUBSCRIPTION,
  dueDates,
  moneyOf,
  opensOn,
  paidOf,
  planEnd,
  remindersDue,
  renewable,
  renewalStart,
  visitShares,
  type VisitMoney,
} from '../src/modules/aftersales';
import type { FeeRule } from '../src/modules/pricing';

const visitCount = fc.integer({ min: 1, max: 12 });
const rate = fc.constantFrom(0n, 500n, 1200n, 1800n, 2800n);
const fee = fc.oneof(
  fc.constant(undefined),
  fc.bigInt({ min: 0n, max: 1500n }).map((rateBps): FeeRule => ({ rateBps })),
  fc.bigInt({ min: 0n, max: 50_000n }).map((amountPaise): FeeRule => ({ amountPaise })),
);
/** A plan: N visits and a yearly taxable price of at least ₹1 a visit. */
const plan = visitCount.chain((visits) =>
  fc.record({
    visits: fc.constant(visits),
    taxable: fc.bigInt({ min: 100n * BigInt(visits), max: 50_000_000n }),
    rate,
    fee,
  }),
);

describe('each visit’s share (A1)', () => {
  it('splits ₹2,999.99 over four visits as the design’s example', () => {
    const shares = visitShares(299_999n, 4, 1800n, undefined, 1800n);
    expect(shares.map((s) => s.taxablePaise)).toEqual([74_999n, 74_999n, 74_999n, 75_002n]);
    expect(shares.map((s) => s.gstPaise)).toEqual([13_500n, 13_500n, 13_500n, 13_500n]);
    expect(shares.map((s) => s.sharePaise)).toEqual([88_499n, 88_499n, 88_499n, 88_502n]);
    expect(paidOf(shares)).toBe(353_999n);
  });

  it('adds up to the price, only the last visit differs, and every share is positive', () => {
    fc.assert(
      fc.property(plan, ({ visits, taxable, rate: bps, fee: rule }) => {
        const shares = visitShares(taxable, visits, bps, rule, 1800n);
        expect(shares).toHaveLength(visits);
        expect(shares.reduce((sum, s) => sum + s.taxablePaise, 0n)).toBe(taxable);
        expect(shares.every((s) => s.taxablePaise >= 100n)).toBe(true);
        const first = shares[0]!.taxablePaise;
        expect(shares.slice(0, -1).every((s) => s.taxablePaise === first)).toBe(true);
        const last = shares.at(-1)!.taxablePaise;
        expect(last - first >= 0n && last - first < BigInt(visits)).toBe(true);
        for (const s of shares) {
          expect(s.sharePaise).toBe(s.taxablePaise + s.gstPaise + s.feePaise + s.feeGstPaise);
        }
        expect(paidOf(shares)).toBe(shares.reduce((sum, s) => sum + s.sharePaise, 0n));
      }),
    );
  });

  it('refuses a visit count outside 1–12 and a price below ₹1 a visit', () => {
    expect(() => visitShares(10_000n, 0, 1800n, undefined, 1800n)).toThrow();
    expect(() => visitShares(10_000n, 13, 1800n, undefined, 1800n)).toThrow();
    expect(() => visitShares(399n, 4, 1800n, undefined, 1800n)).toThrow();
  });
});

/** How a visit's hold ends: released, refunded, or split by a dispute's settlement. */
type Outcome = { kind: 'released' } | { kind: 'refunded' } | { kind: 'split'; refund: bigint };

describe('released + refunded = paid (A4, D28)', () => {
  const visitOf = (share: ReturnType<typeof visitShares>[number], outcome: Outcome): VisitMoney => {
    const base = {
      amountPaise: share.taxablePaise + share.gstPaise,
      feePaise: share.feePaise,
      feeGstPaise: share.feeGstPaise,
    };
    if (outcome.kind === 'refunded') {
      return { ...base, status: 'refunded', splitRefundPaise: null, splitRefundedAt: null };
    }
    if (outcome.kind === 'split') {
      return {
        ...base,
        status: 'released',
        splitRefundPaise: outcome.refund,
        splitRefundedAt: new Date('2026-12-01T00:00:00.000Z'),
      };
    }
    return { ...base, status: 'released', splitRefundPaise: null, splitRefundedAt: null };
  };

  it('holds for any plan, visit count and cancellation point', () => {
    fc.assert(
      fc.property(
        plan.chain((p) =>
          fc.record({
            p: fc.constant(p),
            // Visits before the cancellation are done and released; the rest refunded.
            cancelAt: fc.integer({ min: 0, max: p.visits }),
          }),
        ),
        ({ p, cancelAt }) => {
          const shares = visitShares(p.taxable, p.visits, p.rate, p.fee, 1800n);
          const visits = shares.map((s, i) =>
            visitOf(s, i < cancelAt ? { kind: 'released' } : { kind: 'refunded' }),
          );
          const { released, refunded } = moneyOf(visits);
          expect(released + refunded).toBe(paidOf(shares));
          expect(refunded).toBe(shares.slice(cancelAt).reduce((sum, s) => sum + s.sharePaise, 0n));
        },
      ),
    );
  });

  it('holds whatever each visit’s outcome, a dispute’s split included', () => {
    fc.assert(
      fc.property(
        plan.chain((p) =>
          fc.record({
            p: fc.constant(p),
            outcomes: fc.array(
              fc.oneof(
                fc.constant<Outcome>({ kind: 'released' }),
                fc.constant<Outcome>({ kind: 'refunded' }),
                fc.double({ min: 0, max: 1, noNaN: true }).map((f) => ({ kind: 'split', f })),
              ),
              { minLength: p.visits, maxLength: p.visits },
            ),
          }),
        ),
        ({ p, outcomes }) => {
          const shares = visitShares(p.taxable, p.visits, p.rate, p.fee, 1800n);
          const visits = shares.map((s, i) => {
            const o = outcomes[i] as Outcome | { kind: 'split'; f: number };
            if (o.kind !== 'split') return visitOf(s, o);
            const refund = BigInt(Math.floor(Number(s.sharePaise) * (o as { f: number }).f));
            return visitOf(s, { kind: 'split', refund });
          });
          const { released, refunded } = moneyOf(visits);
          expect(released + refunded).toBe(paidOf(shares));
          expect(released >= 0n && refunded >= 0n).toBe(true);
        },
      ),
    );
  });

  it('counts nothing for a visit still held', () => {
    const [share] = visitShares(100_000n, 1, 1800n, undefined, 1800n);
    const held: VisitMoney = {
      ...visitOf(share!, { kind: 'released' }),
      status: 'completed',
    };
    expect(moneyOf([held])).toEqual({ released: 0n, refunded: 0n });
  });
});

describe('due dates and windows (§5, A3)', () => {
  it('spreads visits evenly from the first day', () => {
    expect(dueDates('2026-10-13', 4)).toEqual([
      '2026-10-13',
      '2027-01-13',
      '2027-04-13',
      '2027-07-13',
    ]);
    expect(dueDates('2026-10-13', 1)).toEqual(['2026-10-13']);
    expect(dueDates('2026-10-13', 12)).toHaveLength(12);
  });

  it('takes a month’s last day where it lacks the day, 29 February in a leap year', () => {
    expect(addMonths('2027-11-30', 3)).toBe('2028-02-29');
    expect(addMonths('2026-11-30', 3)).toBe('2027-02-28');
    expect(dueDates('2026-01-31', 12)[1]).toBe('2026-02-28');
    expect(dueDates('2028-01-31', 12)[1]).toBe('2028-02-29');
  });

  it('keeps every due date within the plan, in order', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 3000 }), visitCount, (offset, visits) => {
        const start = new Date(Date.UTC(2025, 0, 1 + offset)).toISOString().slice(0, 10);
        const dues = dueDates(start, visits);
        expect(dues[0]).toBe(start);
        expect([...dues].sort()).toEqual(dues);
        expect(dues.every((d) => d >= start && d <= planEnd(start))).toBe(true);
      }),
    );
  });

  it('opens a visit the horizon before it is due, never before the plan starts', () => {
    expect(opensOn('2027-01-13', '2026-10-13', 14)).toBe('2026-12-30');
    expect(opensOn('2026-10-13', '2026-10-13', 14)).toBe('2026-10-13');
    expect(opensOn('2026-10-20', '2026-10-13', 14)).toBe('2026-10-13');
  });

  it('ends a plan 12 months on less a day', () => {
    expect(planEnd('2026-10-13')).toBe('2027-10-12');
    expect(planEnd('2028-02-29')).toBe('2029-02-28');
  });
});

describe('renewal (Q7)', () => {
  it('opens 30 days before the end and closes 30 after', () => {
    expect(renewable('2027-10-12', '2027-09-11', 30)).toBe(false);
    expect(renewable('2027-10-12', '2027-09-12', 30)).toBe(true);
    expect(renewable('2027-10-12', '2027-11-11', 30)).toBe(true);
    expect(renewable('2027-10-12', '2027-11-12', 30)).toBe(false);
  });

  it('starts the day after the end, or today once that has passed', () => {
    expect(renewalStart('2027-10-12', '2027-10-01')).toBe('2027-10-13');
    expect(renewalStart('2027-10-12', '2027-10-20')).toBe('2027-10-20');
  });

  it('owes the first reminder 30 days before and the last 7 days before', () => {
    expect(remindersDue('2027-10-12', '2027-09-11', 30, 7)).toBe(0);
    expect(remindersDue('2027-10-12', '2027-09-12', 30, 7)).toBe(1);
    expect(remindersDue('2027-10-12', '2027-10-05', 30, 7)).toBe(2);
    // The leads in either order.
    expect(remindersDue('2027-10-12', '2027-09-12', 7, 30)).toBe(1);
  });
});

describe('the machines (§2, §3)', () => {
  it('moves a subscription from payment to active, then cancelled or ended', () => {
    expect(AMC_SUBSCRIPTION.can('pending_payment', 'active')).toBe(true);
    expect(AMC_SUBSCRIPTION.can('pending_payment', 'lapsed')).toBe(true);
    expect(AMC_SUBSCRIPTION.can('active', 'cancelled')).toBe(true);
    expect(AMC_SUBSCRIPTION.can('active', 'ended')).toBe(true);
    expect(AMC_SUBSCRIPTION.can('pending_payment', 'cancelled')).toBe(false);
    expect(AMC_SUBSCRIPTION.can('cancelled', 'active')).toBe(false);
    expect(AMC_SUBSCRIPTION.can('ended', 'active')).toBe(false);
  });

  it('publishes a draft and archives a plan, never back', () => {
    expect(AMC_PLAN.can('draft', 'active')).toBe(true);
    expect(AMC_PLAN.can('active', 'archived')).toBe(true);
    expect(AMC_PLAN.can('archived', 'active')).toBe(false);
    expect(AMC_PLAN.can('active', 'draft')).toBe(false);
  });
});
