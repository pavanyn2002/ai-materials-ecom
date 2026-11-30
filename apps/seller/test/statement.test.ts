// The supplier's account statement and performance in Seller Hub (docs/design/
// supplier-statements.md S1 to S10; plan TD-18): each kind of entry and each break in words,
// how fresh the account is, the sum a reader can check, the CSV with signed rupees and defused
// text; each figure's value with its counts, "not enough history" said plainly, the orders left
// out and why, and a correction's states and reason.
import { describe, expect, it } from 'vitest';
import {
  accountStatementCsv,
  BREAK_TEXT,
  breakLine,
  ENTRY_KINDS,
  freshnessText,
  KIND_TEXT,
  LINE_TEXT,
  reconciles,
  type AccountStatement,
} from '../src/lib/account-statement';
import { ERRORS, NOTICES } from '../src/lib/messages';
import {
  CORRECTION_STATUS_TEXT,
  correctionReason,
  EXCLUSION_TEXT,
  exclusionsText,
  isMetric,
  METRIC_KEYS,
  METRIC_TEXT,
  metricCounts,
  metricHeadline,
  metricValue,
  type MetricView,
} from '../src/lib/performance';

const totals = (over: Partial<AccountStatement['totals']> = {}): AccountStatement['totals'] => ({
  sale: '0',
  refund: '0',
  freight: '0',
  commission: '0',
  tds: '0',
  tcs: '0',
  withholding: '0',
  payout: '0',
  ...over,
});

const statement = (over: Partial<AccountStatement> = {}): AccountStatement =>
  ({
    orgId: 'org_1',
    from: '2026-10-01',
    to: '2026-10-31',
    locationId: null,
    openingPaise: '250000',
    totals: totals({
      sale: '1000000',
      refund: '-50000',
      freight: '-50000',
      commission: '-40000',
      tds: '-1000',
      tcs: '-9000',
      payout: '-850000',
    }),
    closingPaise: '250000',
    closing: { heldPaise: '200000', awaitingPayoutPaise: '50000', unexplainedPaise: '0' },
    owedBack: {
      openingPaise: '0',
      raisedPaise: '4000',
      recoveredPaise: '0',
      waivedPaise: '0',
      closingPaise: '4000',
      deducted: false,
    },
    netPositionPaise: '246000',
    byOrigin: [
      {
        locationId: 'slo_1',
        name: 'Peenya, yard',
        openingPaise: '250000',
        totals: totals({ sale: '1000000', payout: '-850000' }),
        closingPaise: '250000',
      },
    ],
    lines: [
      {
        id: 'sae_1',
        orderId: 'mto_1',
        locationId: 'slo_1',
        kind: 'sale',
        amountPaise: '1000000',
        occurredAt: '2026-10-13T06:00:00.000Z',
        ref: 'hld_1',
      },
      {
        id: 'sae_2',
        orderId: 'mto_1',
        locationId: 'slo_1',
        kind: 'payout',
        amountPaise: '-850000',
        occurredAt: '2026-10-21T06:00:00.000Z',
        ref: '=pay_1',
      },
    ],
    linesOmitted: 0,
    breaks: [],
    asOf: '2026-10-21T06:30:00.000Z',
    unposted: 0,
    ...over,
  }) as AccountStatement;

const metric = (over: Partial<MetricView> = {}): MetricView =>
  ({
    key: 'on_time',
    unit: 'share',
    counts: 'orders',
    value: 9750,
    numerator: 39,
    denominator: 40,
    sample: 40,
    insufficient: false,
    exclusions: [],
    disputed: 0,
    ...over,
  }) as MetricView;

describe('the statement’s words (S1, S5)', () => {
  it('names every kind of entry and every break', () => {
    for (const kind of ENTRY_KINDS) {
      expect(KIND_TEXT[kind]).toBeTruthy();
      expect(LINE_TEXT[kind]).toBeTruthy();
    }
    expect(Object.keys(BREAK_TEXT).sort()).toEqual([
      'payment_check',
      'refund_total',
      'release_mismatch',
      'unexplained_balance',
    ]);
    expect(
      breakLine({
        kind: 'release_mismatch',
        orderId: 'mto_1',
        amountPaise: '-10000',
        code: null,
        since: '2026-10-20T00:00:00.000Z',
      }),
    ).toBe(
      'A payout does not add up to what the order’s release left you: −₹100 (since 20 Oct 2026)',
    );
    expect(
      breakLine({
        kind: 'payment_check',
        orderId: 'mto_1',
        amountPaise: null,
        code: 'payout_failed',
        since: null,
      }),
    ).toBe('Our check of this order’s money found something to settle');
  });

  it('says how fresh the account is, and what is not on it yet', () => {
    expect(freshnessText({ asOf: '2026-10-21T06:30:00.000Z', unposted: 0 })).toBe(
      'Read from our payment records up to 2026-10-21 12:00 IST.',
    );
    expect(freshnessText({ asOf: null, unposted: 2 })).toBe(
      'Every order on it is settled. 2 paid orders are not on it yet; they appear within the hour.',
    );
    expect(freshnessText({ asOf: null, unposted: 1 })).toContain('1 paid order is not on it yet');
  });

  it('checks the sum: opening and every kind’s total make the closing', () => {
    expect(reconciles(statement())).toBe(true);
    expect(reconciles(statement({ closingPaise: '250001' }))).toBe(false);
  });
});

describe('the statement as CSV (S3)', () => {
  it('lists the summary, the pickup addresses and the entries in signed rupees', () => {
    const rows = accountStatementCsv(statement()).split('\r\n');
    expect(rows).toContain('Opening balance,2500.00');
    expect(rows).toContain('Orders paid,10000.00');
    expect(rows).toContain('Refunds to buyers,-500.00');
    expect(rows).toContain('Paid to your bank,-8500.00');
    expect(rows).toContain('Closing balance,2500.00');
    expect(rows).toContain('You owe back (not deducted),40.00');
    expect(rows).toContain('Net position,2460.00');
    // A name with a comma is quoted; a record that looks like a formula is defused.
    expect(rows.some((r) => r.startsWith('"Peenya, yard",2500.00,10000.00'))).toBe(true);
    expect(rows).toContain("2026-10-21 11:30,Paid to your bank,mto_1,'=pay_1,-8500.00");
  });

  it('says when entries are left out of the list', () => {
    expect(accountStatementCsv(statement({ linesOmitted: 12 }))).toContain(
      '12 more entries are in the totals',
    );
  });
});

describe('performance’s words (S8, I4)', () => {
  it('names every figure with its formula, and every reason an order is left out', () => {
    for (const key of METRIC_KEYS) {
      expect(METRIC_TEXT[key].title).toBeTruthy();
      expect(METRIC_TEXT[key].formula.length).toBeGreaterThan(40);
    }
    expect(METRIC_KEYS).toHaveLength(8);
    expect(Object.keys(EXCLUSION_TEXT)).toHaveLength(11);
    expect(isMetric('on_time')).toBe(true);
    expect(isMetric('score')).toBe(false);
  });

  it('shows a share as a percentage and a median as hours or days', () => {
    expect(metricValue({ unit: 'share', value: 9750 })).toBe('97.5%');
    expect(metricValue({ unit: 'share', value: 10_000 })).toBe('100%');
    expect(metricValue({ unit: 'hours', value: 35 })).toBe('3.5 hours');
    expect(metricValue({ unit: 'hours', value: 10 })).toBe('1 hour');
    expect(metricValue({ unit: 'hours', value: 720 })).toBe('3 days');
    expect(metricValue({ unit: 'share', value: null })).toBeNull();
  });

  it('never shows a rate without enough history, and always the counts', () => {
    const thin = metric({
      value: null,
      insufficient: true,
      sample: 2,
      numerator: 2,
      denominator: 2,
    });
    expect(metricHeadline(thin, 5)).toBe('Not enough history yet (2 of 5 orders needed)');
    expect(metricCounts(thin)).toBe('2 of 2 orders; 2 orders counted');
    expect(metricHeadline(metric(), 5)).toBe('97.5%');
    expect(metricCounts(metric())).toBe('39 of 40 orders; 40 orders counted');
    expect(
      metricCounts(
        metric({
          key: 'accept_response',
          unit: 'hours',
          value: 30,
          numerator: 1,
          denominator: 3,
          sample: 3,
        }),
      ),
    ).toBe('3 orders counted; 3 timed, 1 never accepted in time');
    expect(
      metricCounts(
        metric({
          key: 'dispute_resolution',
          unit: 'hours',
          counts: 'disputes',
          numerator: 2,
          denominator: 2,
          sample: 1,
        }),
      ),
    ).toBe('1 order counted; 2 timed, 2 still open');
  });

  it('says which orders are left out and why', () => {
    expect(exclusionsText(metric())).toBeNull();
    expect(
      exclusionsText(
        metric({
          exclusions: [
            { reason: 'no_promise', orders: 1 },
            { reason: 'corrected', orders: 2 },
          ],
        }),
      ),
    ).toBe('Left out: 1 no promised date; 2 left out after your correction was accepted.');
  });

  it('has a correction’s states, its notice and its refusals, and checks the reason', () => {
    expect(Object.keys(CORRECTION_STATUS_TEXT).sort()).toEqual(['accepted', 'open', 'rejected']);
    expect(NOTICES.correction_asked).toContain('Our team decides');
    for (const code of [
      'STATEMENTS_OFF',
      'PERFORMANCE_OFF',
      'DISTRIBUTION_OFF',
      'CORRECTION_EXISTS',
      'CORRECTIONS_FULL',
      'NOT_IN_WINDOW',
      'correction_reason',
    ]) {
      expect(ERRORS[code]).toBeTruthy();
    }
    expect(correctionReason('  The carrier was late.  ')).toBe('The carrier was late.');
    expect(correctionReason('x')).toBeNull();
    expect(correctionReason(null)).toBeNull();
    expect(correctionReason('y'.repeat(501))).toBeNull();
  });
});
