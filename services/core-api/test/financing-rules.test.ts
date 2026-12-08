// Financing's rules (docs/design/financing.md §3, F5, F8): the application and disbursal state
// machines take only their moves, and what is left of a sanction never goes below zero or counts a
// disbursal that lapsed or failed (property). Working capital (working-capital-credit.md): the
// summary carries only the consented keys, tenure and the payout months, and when it is sent again.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  APPLICATION,
  APPLICATION_STATUSES,
  contractorSummary,
  creditLeft,
  DISBURSAL,
  DISBURSAL_STATUSES,
  HISTORY_MONTHS,
  historyShareDue,
  leftToUse,
  payoutMonths,
  tenureMonths,
  WC_SHARE_EVERY_DAYS,
} from '../src/modules/financing';

describe('the state machines (§3)', () => {
  it('lets the lender decide, the customer accept or withdraw, and an approval lapse', () => {
    expect(APPLICATION.can('submitted', 'approved')).toBe(true);
    expect(APPLICATION.can('submitted', 'declined')).toBe(true);
    expect(APPLICATION.can('approved', 'accepted')).toBe(true);
    expect(APPLICATION.can('approved', 'expired')).toBe(true);
    expect(APPLICATION.can('accepted', 'withdrawn')).toBe(true);
    // Final states stay final; acceptance needs an approval first.
    for (const from of ['declined', 'withdrawn', 'expired'] as const) {
      for (const to of APPLICATION_STATUSES) expect(APPLICATION.can(from, to)).toBe(false);
    }
    expect(APPLICATION.can('submitted', 'accepted')).toBe(false);
    expect(() => APPLICATION.assert('declined', 'approved')).toThrow('Cannot move');
    expect(DISBURSAL.can('requested', 'paid')).toBe(true);
    for (const to of DISBURSAL_STATUSES) expect(DISBURSAL.can('paid', to)).toBe(false);
  });
});

describe('what is left of a sanction (F5)', () => {
  it('is the sanction less the disbursals asked for or paid, never below zero', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10_000_000_000n }),
        fc.array(
          fc.record({
            amountPaise: fc.bigInt({ min: 1n, max: 5_000_000_000n }),
            status: fc.constantFrom(...DISBURSAL_STATUSES),
          }),
          { maxLength: 8 },
        ),
        (sanction, disbursals) => {
          const used = disbursals
            .filter((d) => d.status === 'requested' || d.status === 'paid')
            .reduce((sum, d) => sum + d.amountPaise, 0n);
          const left = leftToUse(sanction, disbursals);
          expect(left).toBe(sanction > used ? sanction - used : 0n);
          expect(left).toBeGreaterThanOrEqual(0n);
        },
      ),
      { numRuns: 200 },
    );
    expect(leftToUse(null, [])).toBe(0n);
  });
});

describe('what a trade credit line can pay now (trade-credit.md TC5)', () => {
  it('is the lender’s available, at most the sanction, less drawdowns on their way', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10_000_000_000n }),
        fc.bigInt({ min: 0n, max: 12_000_000_000n }),
        fc.array(
          fc.record({
            amountPaise: fc.bigInt({ min: 1n, max: 5_000_000_000n }),
            status: fc.constantFrom(...DISBURSAL_STATUSES),
          }),
          { maxLength: 8 },
        ),
        (sanction, available, drawdowns) => {
          const cap = available < sanction ? available : sanction;
          const onTheWay = drawdowns
            .filter((d) => d.status === 'requested')
            .reduce((sum, d) => sum + d.amountPaise, 0n);
          const left = creditLeft(sanction, available, drawdowns);
          expect(left).toBe(cap > onTheWay ? cap - onTheWay : 0n);
          // Never more than the lender says or sanctioned, never below zero.
          expect(left <= cap && left >= 0n).toBe(true);
        },
      ),
      { numRuns: 200 },
    );
    expect(creditLeft(null, 1_000n, [])).toBe(0n);
  });
});

/** Instants between two dates, as `Date`s. */
const dateIn = (from: string, to: string) =>
  fc.integer({ min: Date.parse(from), max: Date.parse(to) }).map((ms) => new Date(ms));
const ANY_DATE = dateIn('2020-01-01', '2030-01-01');
const MAYBE_DATE = fc.option(ANY_DATE, { nil: null });

describe('the working-capital summary (working-capital-credit.md WC1)', () => {
  const SUMMARY_KEYS = [
    'payoutsPaise',
    'projectsCompleted',
    'quickJobsCompleted',
    'ratingAverage',
    'ratingCount',
    'tenureMonths',
    'windowMonths',
  ];

  it('carries exactly the consented keys, whatever else a port returns', () => {
    fc.assert(
      fc.property(
        fc.record({
          projectsCompleted: fc.integer({ min: -5, max: 500 }),
          quickJobsCompleted: fc.integer({ min: -5, max: 5_000 }),
          payoutsPaise: fc.bigInt({ min: -1_000n, max: 100_000_000_000n }),
          reviews: fc.record({
            count: fc.integer({ min: 0, max: 1_000 }),
            average: fc.option(fc.double({ min: 1, max: 5, noNaN: true }), { nil: null }),
          }),
          verifiedAt: MAYBE_DATE,
          // What a port might add by mistake: a name, a client's phone.
          legalName: fc.string(),
          clientPhone: fc.string(),
        }),
        dateIn('2024-01-01', '2031-01-01'),
        (facts, now) => {
          const summary = contractorSummary(facts, now);
          expect(Object.keys(summary).sort()).toEqual(SUMMARY_KEYS);
          expect(summary.windowMonths).toBe(HISTORY_MONTHS);
          expect(summary.projectsCompleted).toBeGreaterThanOrEqual(0);
          expect(summary.quickJobsCompleted).toBeGreaterThanOrEqual(0);
          expect(summary.payoutsPaise >= 0n).toBe(true);
          expect(summary.tenureMonths).toBeGreaterThanOrEqual(0);
          // No rating without reviews; otherwise one decimal.
          if (summary.ratingCount === 0) expect(summary.ratingAverage).toBeNull();
          if (summary.ratingAverage !== null) {
            const tenths = summary.ratingAverage * 10;
            expect(Math.abs(tenths - Math.round(tenths))).toBeLessThan(1e-9);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('counts whole months of tenure, never negative and never fewer later', () => {
    const since = new Date('2025-01-15T00:00:00Z');
    expect(tenureMonths(since, new Date('2026-01-14T00:00:00Z'))).toBe(11);
    expect(tenureMonths(since, new Date('2026-01-15T00:00:00Z'))).toBe(12);
    expect(tenureMonths(null, since)).toBe(0);
    // India's day decides: 00:30 on 15 January in India is still the 14th in UTC.
    expect(tenureMonths(new Date('2025-01-15T02:00:00Z'), new Date('2026-01-14T19:00:00Z'))).toBe(
      12,
    );
    fc.assert(
      fc.property(ANY_DATE, ANY_DATE, fc.integer({ min: 0, max: 4_000 }), (from, now, days) => {
        const later = new Date(now.getTime() + days * 86_400_000);
        expect(tenureMonths(from, now)).toBeGreaterThanOrEqual(0);
        expect(tenureMonths(from, later)).toBeGreaterThanOrEqual(tenureMonths(from, now));
      }),
      { numRuns: 200 },
    );
  });

  it('reads payouts over the 12 IST months ending with this one', () => {
    // 31 March 2026, 20:00 UTC is already 1 April in India.
    const months = payoutMonths(new Date('2026-03-31T20:00:00Z'));
    expect(months).toHaveLength(12);
    expect(months[0]).toBe('2025-05');
    expect(months.at(-1)).toBe('2026-04');
    fc.assert(
      fc.property(ANY_DATE, (now) => {
        const list = payoutMonths(now);
        expect(new Set(list).size).toBe(12);
        expect([...list].sort()).toEqual(list);
      }),
      { numRuns: 100 },
    );
  });
});

describe('when the summary is sent again (WC2)', () => {
  const NOW = new Date('2026-10-26T06:00:00Z');
  const DAY = 86_400_000;

  it('is due 30 days on for an accepted line whose consent stands', () => {
    const line = {
      product: 'working_capital',
      status: 'accepted' as const,
      consentWithdrawnAt: null,
      sharedAt: new Date(NOW.getTime() - WC_SHARE_EVERY_DAYS * DAY),
    };
    const recent = { ...line, sharedAt: new Date(NOW.getTime() - 29 * DAY) };
    expect(historyShareDue(line, NOW)).toBe(true);
    expect(historyShareDue(recent, NOW)).toBe(false);
    expect(historyShareDue({ ...line, sharedAt: null }, NOW)).toBe(true);
  });

  it('is never due after a withdrawal, before acceptance, or for another product', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('working_capital', 'credit_line', 'project_loan'),
        fc.constantFrom(...APPLICATION_STATUSES),
        MAYBE_DATE,
        MAYBE_DATE,
        dateIn('2020-01-01', '2031-01-01'),
        (product, status, consentWithdrawnAt, sharedAt, now) => {
          const due = historyShareDue({ product, status, consentWithdrawnAt, sharedAt }, now);
          const standing =
            consentWithdrawnAt === null && status === 'accepted' && product === 'working_capital';
          if (!standing) expect(due).toBe(false);
        },
      ),
      { numRuns: 300 },
    );
  });
});
