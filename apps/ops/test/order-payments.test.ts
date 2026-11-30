// A marketplace order's money in Ops (docs/design/payment-visibility.md §6; plan TD-12):
// every buyer and supplier state and every finding of the check has its words and what Ops do,
// every bank transfer's outcome (TD-13) is named, and a recovery's decision is read from its form
// only as core-api takes it.
import { describe, expect, it } from 'vitest';
import {
  BALANCE_RULE,
  BALANCE_STATE,
  balanceLine,
  BUYER_STATE,
  CREDIT_OUTCOME,
  FINDING_TEXT,
  HOLD_PAYMENT_KIND,
  holdPaymentLine,
  isSetOff,
  partReleaseLine,
  PAYOUT_STATE,
  readRecoveryDecision,
  SUPPLIER_STATE,
  supplierPayoutLine,
} from '../src/lib/order-payments';

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('the money’s words (Y1, Y2, Y4)', () => {
  it('names every state and finding', () => {
    expect(Object.keys(BUYER_STATE).sort()).toEqual(
      ['confirmed', 'failed', 'initiated', 'refund_pending', 'refunded'].sort(),
    );
    expect(Object.keys(SUPPLIER_STATE)).toHaveLength(6);
    expect(Object.keys(FINDING_TEXT).sort()).toEqual(
      [
        'capture_missing',
        'release_missed',
        'release_overdue',
        'payout_failed',
        'payout_waiting',
        'refund_failed',
        'refund_overdue',
        'refund_missed',
        'dispute_missing',
        'dispute_stale',
        // TD-13 (material-bank-transfer.md T12): a returned payment whose refund failed.
        'payment_return_failed',
        // TD-16 (partial-payments.md D6): the hold and the order's balance disagree.
        'balance_unapplied',
      ].sort(),
    );
  });

  it('names what became of every bank transfer received (TD-13 T12)', () => {
    expect(Object.keys(CREDIT_OUTCOME).sort()).toEqual(
      ['duplicate', 'excess', 'funded', 'late', 'returned', 'short'].sort(),
    );
    expect(FINDING_TEXT.payment_return_failed).toContain('Finance');
  });
});

describe('a deposit order’s balance and its hold’s payments (TD-16)', () => {
  const balance = {
    percentBps: 2000,
    depositPaise: '3600000',
    balancePaise: '14400000',
    dueRule: 'before_dispatch' as const,
    dueAt: '2026-11-25T06:30:00.000Z',
    state: 'overdue' as const,
    payable: true,
    paidAt: null,
  };

  it('names every state, rule and kind of payment, and the finding', () => {
    expect(Object.keys(BALANCE_STATE).sort()).toEqual(
      ['cancelled', 'due', 'overdue', 'paid', 'waiting'].sort(),
    );
    expect(Object.keys(BALANCE_RULE).sort()).toEqual(['before_dispatch', 'on_delivery']);
    expect(Object.keys(HOLD_PAYMENT_KIND).sort()).toEqual(['first', 'top_up']);
    expect(FINDING_TEXT.balance_unapplied).toContain('Finance');
  });

  it('says the balance in a line: owed, the deposit, its rule, state and days', () => {
    const line = balanceLine(balance);
    expect(line).toContain('(20%)');
    expect(line).toContain('owed before dispatch: overdue, due ');
    expect(line).not.toContain('paid ');
    expect(
      balanceLine({ ...balance, state: 'paid', paidAt: '2026-11-20T05:00:00.000Z' }),
    ).toContain(', paid ');
    expect(balanceLine({ ...balance, dueRule: 'on_delivery', state: 'due', dueAt: null })).toMatch(
      /owed after delivery: due$/,
    );
  });

  it('lists a payment of the hold with what was refunded to it', () => {
    const first = {
      intentId: 'pi_1',
      kind: 'first' as const,
      amountPaise: '3600000',
      capturedAt: '2026-11-18T05:00:00.000Z',
      refundedPaise: '0',
    };
    expect(holdPaymentLine(first)).toMatch(/^First payment: .+, captured /);
    expect(holdPaymentLine(first)).not.toContain('refunded');
    expect(
      holdPaymentLine({ ...first, kind: 'top_up', capturedAt: null, refundedPaise: '50000' }),
    ).toMatch(/^Top-up \(the balance\): .+, not captured, .+ refunded to it$/);
  });
});

describe('a recovery’s decision (Y8)', () => {
  it('needs a note, and a reference to call it recovered', () => {
    expect(
      readRecoveryDecision(
        form({ decision: 'recovered', reference: 'NEFT 123', note: 'Paid back by transfer.' }),
      ),
    ).toEqual({ decision: 'recovered', reference: 'NEFT 123', note: 'Paid back by transfer.' });
    expect(readRecoveryDecision(form({ decision: 'recovered', note: 'Paid back.' }))).toBeNull();
    expect(readRecoveryDecision(form({ decision: 'waived', note: 'Goodwill.' }))).toEqual({
      decision: 'waived',
      reference: null,
      note: 'Goodwill.',
    });
    expect(readRecoveryDecision(form({ decision: 'waived', note: 'no' }))).toBeNull();
    expect(readRecoveryDecision(form({ decision: 'refund', note: 'Goodwill.' }))).toBeNull();
  });
});

describe('the supplier’s payouts, parts and set-offs (FG-12 M1 to M3)', () => {
  const payout = {
    id: 'pay_1',
    status: 'paid' as const,
    waiting: false,
    amountPaise: '50000',
    createdAt: '2026-11-20T06:00:00.000Z',
    sentAt: '2026-11-20T07:00:00.000Z',
    paidAt: null,
    bankRef: 'TRF1',
    utr: 'UTR0000123456',
  };

  it('names every payout state, and says a payout with its bank references and UTR', () => {
    expect(Object.keys(PAYOUT_STATE).sort()).toEqual(['failed', 'paid', 'pending', 'sent']);
    const line = supplierPayoutLine(payout);
    expect(line).toMatch(/^Payout ₹500\.00: paid /);
    expect(line).toContain('· bank reference TRF1 · UTR UTR0000123456');
    expect(
      supplierPayoutLine({
        ...payout,
        status: 'pending',
        waiting: true,
        sentAt: null,
        bankRef: null,
        utr: null,
      }),
    ).toBe('Payout ₹500.00: waiting to be sent (waiting for the seller’s bank account)');
  });

  it('says each part of the accepted goods paid out, being paid, or refused', () => {
    const part = {
      seq: 1,
      status: 'released' as const,
      releasedPaise: '30000',
      releasedAt: null,
      lines: [
        { lineNo: 1, quantity: 98 },
        { lineNo: 2, quantity: 3 },
      ],
    };
    expect(partReleaseLine(part)).toBe('Part 1: ₹300.00 for line 1 × 98, line 2 × 3, released');
    expect(partReleaseLine({ ...part, releasedAt: '2026-11-21T06:00:00.000Z' })).toMatch(
      /released \S/,
    );
    expect(partReleaseLine({ ...part, seq: 2, status: 'asked' })).toMatch(
      /^Part 2: .*being released$/,
    );
    expect(partReleaseLine({ ...part, status: 'refused' })).toMatch(/refused by Payments/);
  });

  it('leaves a recovery set off against payouts to Finance', () => {
    expect(isSetOff({ setOffId: 'sof_1' })).toBe(true);
    expect(isSetOff({ setOffId: null })).toBe(false);
  });
});
