// Finance's rules: the second approver (F1), balanced entry lines, India days for the export and
// its one-year limit, the default periods, and the filters' checks.
import { describe, expect, it } from 'vitest';
import {
  approvalFor,
  entryLines,
  exportPeriod,
  HOLD_STATUS,
  holdSplit,
  isDay,
  isDisputeRef,
  isEntryKind,
  isFinancialYear,
  isIdempotencyKey,
  isMonth,
  isQuarter,
  isRef,
  namedLines,
  payoutInFlight,
  refundInFlight,
  istDay,
  istDayStart,
  istQuarter,
  lastIstMonth,
  MAX_LINES,
  retryFor,
  statusOf,
  type LineInput,
} from '../src/lib/finance';

const line = (account: string, debit = '', credit = '', partyRef = ''): LineInput => ({
  account,
  partyRef,
  debit,
  credit,
});

describe('approvalFor (F1)', () => {
  it('never lets the requester decide their own, even with the permission', () => {
    expect(approvalFor('usr_A', 'usr_A', true)).toBe('own');
    expect(approvalFor('usr_A', 'usr_A', false)).toBe('own');
  });

  it('lets another person decide only with the permission', () => {
    expect(approvalFor('usr_A', 'usr_B', true)).toBe('decide');
    expect(approvalFor('usr_A', 'usr_B', false)).toBe('view');
  });
});

describe('namedLines', () => {
  it('names each line’s account from the chart, and leaves an unknown one to its code', () => {
    const lines = [
      { account: 'pa_fees_expense', amountPaise: '1000' },
      { account: 'retired_account', amountPaise: '-1000' },
    ];
    const chart = [{ code: 'pa_fees_expense', name: 'Payment aggregator fees' }];
    expect(namedLines(lines, chart)).toEqual([
      { account: 'pa_fees_expense', amountPaise: '1000', accountName: 'Payment aggregator fees' },
      { account: 'retired_account', amountPaise: '-1000', accountName: undefined },
    ]);
    expect(lines[0]).not.toHaveProperty('accountName');
  });
});

describe('retryFor (SVC-8)', () => {
  const failed = (retryRequestedBy: string | null = null) => ({
    status: 'failed',
    retryRequestedBy,
  });

  it('lets Finance ask to retry a failed payout, and nothing else', () => {
    expect(retryFor(failed(), 'usr_A', true)).toBe('ask');
    expect(retryFor(failed(), 'usr_A', false)).toBe('none');
    expect(retryFor({ status: 'pending', retryRequestedBy: null }, 'usr_A', true)).toBe('none');
    expect(retryFor({ status: 'settled', retryRequestedBy: 'usr_A' }, 'usr_B', true)).toBe('none');
  });

  it('never lets the asker approve their own retry', () => {
    expect(retryFor(failed('usr_A'), 'usr_A', true)).toBe('own');
    expect(retryFor(failed('usr_A'), 'usr_B', true)).toBe('decide');
    expect(retryFor(failed('usr_A'), 'usr_B', false)).toBe('view');
  });
});

describe('entryLines', () => {
  it('signs debits + and credits − in paise, exactly', () => {
    const check = entryLines([
      line('write_offs', '1,500.50'),
      line('customer_holds', '', '1500.5', 'usr_01'),
    ]);
    expect(check.error).toBeNull();
    expect(check.lines).toEqual([
      { account: 'write_offs', amountPaise: '150050', role: 'debit' },
      { account: 'customer_holds', partyRef: 'usr_01', amountPaise: '-150050', role: 'credit' },
    ]);
    expect(check.debitPaise).toBe(150050n);
    expect(check.creditPaise).toBe(150050n);
  });

  it('refuses lines that do not balance, and still totals them', () => {
    const check = entryLines([line('a', '10'), line('b', '', '9.99')]);
    expect(check.error).toBe('entry_unbalanced');
    expect(check.debitPaise).toBe(1000n);
    expect(check.creditPaise).toBe(999n);
  });

  it('balances across many lines', () => {
    const check = entryLines([line('a', '10'), line('b', '5'), line('c', '', '15')]);
    expect(check.error).toBeNull();
  });

  it('needs at least two lines, ignoring untouched rows', () => {
    expect(entryLines([line('a', '10'), line('')]).error).toBe('entry_lines_few');
    expect(entryLines([]).error).toBe('entry_lines_few');
  });

  it('takes at most 50 lines', () => {
    const rows = Array.from({ length: MAX_LINES + 1 }, (_, i) =>
      i % 2 ? line('a', '', '1') : line('b', '1'),
    );
    expect(entryLines(rows).error).toBe('entry_lines_many');
  });

  it('needs exactly one positive amount and an account on each line', () => {
    for (const bad of [
      line('a', '10', '10'),
      line('a'),
      line('', '10'),
      line('a', '0'),
      line('a', '-5'),
      line('a', '1.234'),
      line('Bad Account', '10'),
      line('a', '10', '', 'not a ref'),
    ]) {
      expect(entryLines([bad, line('b', '', '10')]).error, JSON.stringify(bad)).toBe('entry_line');
    }
  });
});

describe('India days and the export period', () => {
  it('starts a day at midnight in India', () => {
    expect(istDayStart('2026-10-16')?.toISOString()).toBe('2026-10-15T18:30:00.000Z');
  });

  it('refuses what is not a real day', () => {
    for (const bad of ['2026-02-30', '2026-13-01', '16-10-2026', '', '2026-1-1']) {
      expect(istDayStart(bad), bad).toBeNull();
      expect(isDay(bad)).toBe(false);
    }
    expect(isDay('2028-02-29')).toBe(true);
  });

  it('covers both days in full', () => {
    expect(exportPeriod('2026-10-01', '2026-10-31')).toEqual({
      from: '2026-09-30T18:30:00.000Z',
      to: '2026-10-31T18:30:00.000Z',
    });
    expect(exportPeriod('2026-10-16', '2026-10-16')).toEqual({
      from: '2026-10-15T18:30:00.000Z',
      to: '2026-10-16T18:30:00.000Z',
    });
  });

  it('takes up to a year, a leap year included, and no more', () => {
    expect(exportPeriod('2026-04-01', '2027-03-31')).not.toBeNull();
    expect(exportPeriod('2027-04-01', '2028-03-31')).not.toBeNull(); // 366 days
    expect(exportPeriod('2026-04-01', '2027-04-01')).not.toBeNull(); // 366 days
    expect(exportPeriod('2026-04-01', '2027-04-02')).toBeNull();
  });

  it('refuses an end before the start, or a day that is not one', () => {
    expect(exportPeriod('2026-10-02', '2026-10-01')).toBeNull();
    expect(exportPeriod('2026-10-01', 'later')).toBeNull();
  });
});

describe('default periods', () => {
  // 2026-10-15 20:00 UTC is 16 October 01:30 in India.
  const lateNight = new Date('2026-10-15T20:00:00Z');

  it('reads the day in India, not UTC', () => {
    expect(istDay(lateNight)).toBe('2026-10-16');
    expect(istDay(lateNight, -1)).toBe('2026-10-15');
  });

  it('prepares last month’s GSTR-8, across a year end', () => {
    expect(lastIstMonth(lateNight)).toBe('2026-09');
    expect(lastIstMonth(new Date('2027-01-10T00:00:00Z'))).toBe('2026-12');
  });

  it('finds the financial year and TDS quarter', () => {
    expect(istQuarter(lateNight)).toEqual({ fy: '2026-27', quarter: 3 });
    expect(istQuarter(new Date('2026-04-01T00:00:00Z'))).toEqual({ fy: '2026-27', quarter: 1 });
    expect(istQuarter(new Date('2027-03-31T12:00:00Z'))).toEqual({ fy: '2026-27', quarter: 4 });
    // 1 January 2100 in India: the year 2099-00, its second year padded.
    expect(istQuarter(new Date('2099-12-31T19:00:00Z'))).toEqual({ fy: '2099-00', quarter: 4 });
  });
});

describe('form checks', () => {
  it('takes months, financial years and quarters as Payments does', () => {
    expect(isMonth('2026-09')).toBe(true);
    expect(isMonth('2026-13')).toBe(false);
    expect(isFinancialYear('2026-27')).toBe(true);
    expect(isFinancialYear('2099-00')).toBe(true);
    expect(isFinancialYear('2026-28')).toBe(false);
    expect(isQuarter('4')).toBe(true);
    expect(isQuarter('5')).toBe(false);
  });

  it('checks references, entry kinds and idempotency keys', () => {
    expect(isRef('usr_01HZ')).toBe(true);
    expect(isRef('a b')).toBe(false);
    expect(isRef('x'.repeat(65))).toBe(false);
    expect(isDisputeRef('DSP-123_a')).toBe(true);
    expect(isDisputeRef('DSP 1')).toBe(false);
    expect(isEntryKind('write_off')).toBe(true);
    expect(isEntryKind('gift')).toBe(false);
    expect(isIdempotencyKey('3f2c1b9e-8a7d-4c6b-9e5f-1a2b3c4d5e6f')).toBe(true);
    expect(isIdempotencyKey('not-a-key')).toBe(false);
  });

  it('reads the screen again only while a payout or a refund is on its way (FI-07)', () => {
    const inFlight = (statuses: string[], test: (row: { status: string }) => boolean) =>
      statuses.filter((status) => test({ status }));
    expect(inFlight(['pending', 'instructed', 'settled', 'failed'], payoutInFlight)).toEqual([
      'pending',
      'instructed',
    ]);
    // A refund waiting for a second approver waits for a person, so it does not poll.
    expect(
      inFlight(
        ['awaiting_approval', 'requested', 'instructed', 'completed', 'failed', 'rejected'],
        refundInFlight,
      ),
    ).toEqual(['requested', 'instructed']);
  });

  it('names statuses, and shows an unknown one as itself', () => {
    expect(statusOf(HOLD_STATUS, 'held').label).toBe('Held');
    expect(statusOf(HOLD_STATUS, 'frozen')).toEqual({ label: 'frozen', tone: 'neutral' });
  });
});

describe('holdSplit (promotions.md §5, P5)', () => {
  const wire = (amountPaise: string) => ({ amountPaise });
  const hold = (amount: string, refunded: string, contribution: string, returned: string) => ({
    amount: wire(amount),
    refunded: wire(refunded),
    contribution: wire(contribution),
    contributionReturned: wire(returned),
  });

  it('leaves a hold without a promotion as the customer’s alone', () => {
    expect(holdSplit(hold('100000', '25000', '0', '0'))).toEqual({
      promoted: false,
      customerPaidPaise: '100000',
      paidLeftPaise: '75000',
      contributionLeftPaise: '0',
    });
  });

  it('splits what is left between the customer and the platform', () => {
    // ₹1,000 held, ₹200 of it the platform's; ₹300 refunded, ₹50 of that returned to the platform.
    expect(holdSplit(hold('100000', '30000', '20000', '5000'))).toEqual({
      promoted: true,
      customerPaidPaise: '80000',
      paidLeftPaise: '55000',
      contributionLeftPaise: '15000',
    });
    expect(holdSplit(hold('100000', '100000', '20000', '20000'))).toMatchObject({
      paidLeftPaise: '0',
      contributionLeftPaise: '0',
    });
  });

  it('leaves the contribution to enter: the whole remainder is more than the customer paid', () => {
    // The refund form starts at what is left and an empty contribution: a full refund sent as it
    // stands is refused (REFUND_EXCEEDS_PAID) until the platform's part is entered.
    const split = holdSplit(hold('100000', '30000', '20000', '5000'));
    const remaining = 100000n - 30000n;
    expect(BigInt(split.paidLeftPaise) + BigInt(split.contributionLeftPaise)).toBe(remaining);
    expect(remaining > BigInt(split.paidLeftPaise)).toBe(true);
  });
});
