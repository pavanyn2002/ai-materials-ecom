// Milestone discounting's rules (docs/design/milestone-discounting.md §3, MD3, MD5, MD7; TP-09):
// each reason a milestone is not offered, the one book with the lender (a property over any mix of
// open requests), the state the lender may know, and the label it reads.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { milestoneDiscountingRules as rules } from '../src/modules/financing';

const NOW = new Date('2026-11-27T06:00:00.000Z');
const DAY = 86_400_000;
const limits = {
  minMilestonePaise: 10_000_00n,
  maxMilestonePaise: 25_00_000_00n,
  maxOpenRequests: 20,
  maxOpenPaise: 1_00_00_000_00n,
  minDaysToRelease: 1,
};
const awaiting = (over: Partial<rules.MilestoneReceivable> = {}): rules.MilestoneReceivable => ({
  milestoneId: 'pms_1',
  projectId: 'prj_1',
  position: 2,
  title: 'Tiling',
  status: 'completed',
  amountPaise: 2_00_000_00n,
  completedAt: new Date(NOW.getTime() - DAY),
  releaseAt: new Date(NOW.getTime() + 6 * DAY),
  ...over,
});
const empty = { count: 0, totalPaise: 0n, orderOpen: false };

describe('which milestone may be offered (MD3)', () => {
  it('offers a completed, funded milestone with days to its release', () => {
    expect(rules.milestoneProblems(awaiting(), limits, empty, NOW)).toEqual([]);
  });

  it('names each reason it may not be', () => {
    for (const status of ['pending', 'funding', 'funded', 'approved', 'released', 'issue']) {
      expect(rules.milestoneProblems(awaiting({ status }), limits, empty, NOW)).toContain(
        'MILESTONE_NOT_AWAITING',
      );
    }
    expect(rules.milestoneProblems(awaiting({ amountPaise: 100n }), limits, empty, NOW)).toContain(
      'MILESTONE_AMOUNT',
    );
    expect(
      rules.milestoneProblems(
        awaiting({ releaseAt: new Date(NOW.getTime() + DAY / 2) }),
        limits,
        empty,
        NOW,
      ),
    ).toContain('MILESTONE_RELEASING');
    expect(rules.milestoneProblems(awaiting({ releaseAt: null }), limits, empty, NOW)).toContain(
      'MILESTONE_RELEASING',
    );
    expect(
      rules.milestoneProblems(awaiting(), limits, { ...empty, orderOpen: true }, NOW),
    ).toContain('FINANCING_OPEN');
  });

  it('counts invoices and milestones in one book with the lender (MD7)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.bigInt({ min: 1n, max: 50_00_000_00n }), { maxLength: 30 }),
        fc.bigInt({ min: 10_000_00n, max: 25_00_000_00n }),
        (open, amount) => {
          const book = {
            count: open.length,
            totalPaise: open.reduce((a, b) => a + b, 0n),
            orderOpen: false,
          };
          const over =
            book.count >= limits.maxOpenRequests || book.totalPaise + amount > limits.maxOpenPaise;
          const problems = rules.milestoneProblems(
            awaiting({ amountPaise: amount }),
            limits,
            book,
            NOW,
          );
          expect(problems.includes('FINANCING_LIMIT')).toBe(over);
        },
      ),
    );
  });

  it('throws the first reason as its route answers', () => {
    expect(() =>
      rules.assertMilestoneEligible(awaiting({ status: 'funded' }), limits, empty, NOW),
    ).toThrow(expect.objectContaining({ code: 'MILESTONE_NOT_AWAITING', status: 409 }));
  });
});

describe('what the lender reads (MD5)', () => {
  it('labels a milestone by its place and title, never the customer', () => {
    expect(rules.milestoneLabel(awaiting())).toBe('Milestone 2: Tiling');
    expect(rules.milestoneLabel(awaiting({ title: 'x'.repeat(300) })).length).toBe(120);
    expect(rules.MILESTONE_CONSENT_FIELDS).not.toContain('customer');
    expect(rules.milestoneConsentText('Acme', 'Mock Finance')).toContain(
      'Nothing about our customer, the site or the contract is shared.',
    );
  });

  it('maps the milestone’s state to what the lender may know', () => {
    expect(rules.milestoneState('completed')).toBe('held');
    expect(rules.milestoneState('approved')).toBe('held');
    expect(rules.milestoneState('released')).toBe('released');
    expect(rules.milestoneState('issue')).toBe('claimed');
    for (const s of ['refunding', 'refunded', 'settling', 'cancelled']) {
      expect(rules.milestoneState(s)).toBe('refunded');
    }
  });
});
