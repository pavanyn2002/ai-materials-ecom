// A supplier's account, figures and corrections in Ops (docs/design/supplier-statements.md S5,
// S8, S10; plan TD-18): every figure has its title and is shown with its counts (never a bare
// rate, and "not enough history" in words), every break has its words with its amount, and a
// correction's decision is read from its form only as core-api takes it.
import { describe, expect, it } from 'vitest';
import { ERRORS, NOTICES } from '../src/lib/messages';
import {
  BREAK_TEXT,
  breakText,
  CORRECTION_STATUS,
  METRIC_TITLE,
  metricLine,
  readDecision,
  type SupplierMetric,
} from '../src/lib/supplier-performance';

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const metric = (over: Partial<SupplierMetric> = {}): SupplierMetric =>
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
  }) as SupplierMetric;

const ID = 'pfc_0123456789ABCDEFGHJKMNPQRS';

describe('a supplier’s figures (S8, I4)', () => {
  it('has a title for each of the eight figures and a word for each correction state', () => {
    expect(Object.keys(METRIC_TITLE)).toHaveLength(8);
    expect(Object.keys(CORRECTION_STATUS).sort()).toEqual(['accepted', 'open', 'rejected']);
  });

  it('shows a figure with its counts, what is left out and what is disputed', () => {
    expect(metricLine(metric())).toBe('97.5% (39 of 40 orders; 40 orders counted)');
    expect(
      metricLine(
        metric({
          exclusions: [
            { reason: 'no_promise', orders: 2 },
            { reason: 'corrected', orders: 1 },
          ],
          disputed: 1,
        }),
      ),
    ).toBe('97.5% (39 of 40 orders; 40 orders counted, 3 left out, 1 disputed)');
    expect(
      metricLine(
        metric({
          key: 'accept_response',
          unit: 'hours',
          value: 35,
          numerator: 1,
          denominator: 12,
          sample: 12,
        }),
      ),
    ).toBe('3.5 h (12 timed, 1 unanswered or open; 12 orders counted)');
  });

  it('says there is not enough history instead of a rate', () => {
    expect(
      metricLine(
        metric({ value: null, insufficient: true, sample: 2, numerator: 2, denominator: 2 }),
      ),
    ).toBe('not enough history (2 of 2 orders; 2 orders counted)');
    expect(
      metricLine(
        metric({ value: null, insufficient: false, sample: 6, numerator: 0, denominator: 0 }),
      ),
    ).toBe('nothing to measure (0 of 0 orders; 6 orders counted)');
  });
});

describe('the account’s breaks (S5)', () => {
  it('names each break, with its amount or its finding', () => {
    expect(Object.keys(BREAK_TEXT).sort()).toEqual([
      'payment_check',
      'refund_total',
      'release_mismatch',
      'unexplained_balance',
    ]);
    expect(
      breakText({
        kind: 'release_mismatch',
        orderId: 'mto_1',
        amountPaise: '-10000',
        code: null,
        since: null,
      }),
    ).toContain('Payouts do not add up to the release: ');
    expect(
      breakText({
        kind: 'payment_check',
        orderId: 'mto_1',
        amountPaise: null,
        code: 'payout_failed',
        since: null,
      }),
    ).toBe('Payment check finding (payout_failed)');
  });
});

describe('a correction’s decision (S10)', () => {
  it('is read only as core-api takes it', () => {
    expect(
      readDecision(form({ id: ID, decision: 'accepted', note: ' The carrier’s scan shows it. ' })),
    ).toEqual({ id: ID, decision: 'accepted', note: 'The carrier’s scan shows it.' });
    expect(
      readDecision(form({ id: ID, decision: 'rejected', note: 'No evidence.' })),
    ).toMatchObject({ decision: 'rejected' });
    expect(readDecision(form({ id: 'pfc_1', decision: 'accepted', note: 'Fine.' }))).toBeNull();
    expect(readDecision(form({ id: ID, decision: 'waived', note: 'Fine.' }))).toBeNull();
    expect(readDecision(form({ id: ID, decision: 'accepted', note: 'x' }))).toBeNull();
  });

  it('has its notice and its refusal', () => {
    expect(NOTICES.correction_decided).toBeTruthy();
    expect(ERRORS.CORRECTION_DECIDED).toContain('already');
  });
});
