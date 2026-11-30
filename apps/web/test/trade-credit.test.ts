// Trade credit's words in the customer area (docs/design/trade-credit.md §5): the credit line's
// key facts in the Directions' order, the lender's figures as rows, its dates, and whether the
// checkout offers paying with the line.
import { describe, expect, it } from 'vitest';
import { creditChoice, creditKfsRows, dayText, lineRows } from '../src/lib/account/trade-credit';

const KFS = {
  lender: 'Mock Finance Ltd (NBFC)',
  sanctionedPaise: '5000000',
  tenureMonths: 12,
  annualRateBps: 1350,
  aprBps: 1520,
  instalmentPaise: '447700',
  processingFeePaise: '50000',
  processingFeeGstPaise: '9000',
  totalRepayablePaise: '5431400',
  coolingOffDays: 3,
  grievanceOfficer: 'Grievance Officer, Mock Finance Ltd',
  interestFreeDays: 30,
};

describe('the credit line’s key facts', () => {
  it('reads as a limit with its interest-free days, never as a loan of ours', () => {
    const rows = creditKfsRows(KFS, 'en');
    expect(rows.map((r) => r.label)).toEqual([
      'Lender',
      'Credit limit',
      'Term',
      'Interest-free',
      'Interest after that',
      'Annual percentage rate (with fees)',
      'Monthly instalment if the whole limit is used',
      'Processing fee',
      'Total repaid if the whole limit is used over the term',
      'Cooling-off',
      'Grievances',
    ]);
    expect(rows.find((r) => r.label === 'Credit limit')?.value).toBe('₹50,000');
    expect(rows.find((r) => r.label === 'Interest-free')?.value).toBe(
      '30 days on each order paid with it',
    );
    expect(rows.find((r) => r.label === 'Interest after that')?.value).toBe('13.5% a year');
  });

  it('leaves out the interest-free row when the lender gives none', () => {
    const { interestFreeDays: _none, ...plain } = KFS;
    expect(creditKfsRows(plain, 'en').some((r) => r.label === 'Interest-free')).toBe(false);
  });
});

describe('the lender’s figures', () => {
  const line = {
    limitPaise: '5000000',
    outstandingPaise: '2655000',
    availablePaise: '2345000',
    onTheWayPaise: '0',
    leftToUsePaise: '2345000',
    nextDue: { amountPaise: '2655000', dueOn: '2026-11-12' },
  };

  it('says what the business owes the lender and what is left, with the next due date', () => {
    expect(lineRows(line, 'en')).toEqual([
      { label: 'Limit', value: '₹50,000' },
      { label: 'You owe the lender', value: '₹26,550' },
      { label: 'Left to use', value: '₹23,450' },
      { label: 'Next repayment to the lender', value: '₹26,550 by 12 Nov 2026' },
    ]);
  });

  it('names what the lender is paying now apart from what is owed', () => {
    const rows = lineRows({ ...line, onTheWayPaise: '100000', nextDue: null }, 'en');
    expect(rows.map((r) => r.label)).toEqual([
      'Limit',
      'You owe the lender',
      'Being paid by the lender now',
      'Left to use',
    ]);
  });

  it('writes the lender’s dates in words and leaves anything else as given', () => {
    expect(dayText('2026-10-01')).toBe('1 Oct 2026');
    expect(dayText('soon')).toBe('soon');
    expect(dayText('2026-13-01')).toBe('2026-13-01');
  });
});

describe('paying with the line at checkout', () => {
  const ready = { status: 'ready' as const, lender: 'Mock Finance', availablePaise: '500000' };

  it('is offered when the line covers the order, and said to be short when it does not', () => {
    expect(creditChoice(ready, '400000')).toEqual({
      kind: 'offer',
      lender: 'Mock Finance',
      availablePaise: '500000',
    });
    expect(creditChoice(ready, '500001')?.kind).toBe('short');
  });

  it('is not offered without a ready line or a price', () => {
    expect(creditChoice(null, '100')).toBeNull();
    expect(
      creditChoice({ status: 'not_owner', lender: null, availablePaise: null }, '100'),
    ).toBeNull();
    expect(
      creditChoice({ status: 'unavailable', lender: null, availablePaise: null }, '100'),
    ).toBeNull();
    expect(creditChoice(ready, null)).toBeNull();
  });
});
