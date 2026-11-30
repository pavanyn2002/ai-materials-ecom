// An order's payout in Seller Hub (docs/design/payment-visibility.md Y2, Y3, Y8; plan TD-12):
// each state in words with the day it is due, why the money waits (only when the buyer lets the
// supplier see it), the quantities holding it, each payout with its bank reference and a failed
// one said so, and what is owed back; the new exception kind and step have their words. FG-12
// (money-edges.md M1 to M3): each payout's UTR, the accepted goods paid out in parts, and a
// recovery set off against the next payouts.
import { describe, expect, it } from 'vitest';
import { EXCEPTION_TEXT, NEXT_STEP_TEXT } from '../src/lib/fulfilment';
import { ERRORS } from '../src/lib/messages';
import {
  balanceText,
  disputedLineText,
  partReleaseLine,
  PAYOUT_STATE_TEXT,
  payoutLine,
  payoutSentence,
  recoveryLine,
  waitingText,
} from '../src/lib/payout';

const payout = (over: Record<string, unknown> = {}) =>
  ({
    id: 'pay_1',
    status: 'pending',
    waiting: false,
    amountPaise: '1050000',
    createdAt: '2026-10-20T04:30:00.000Z',
    sentAt: null,
    paidAt: null,
    bankRef: null,
    utr: null,
    ...over,
  }) as Parameters<typeof payoutLine>[0];

describe('the payout’s words (Y2)', () => {
  it('says each state, and the day a payable order is due', () => {
    expect(Object.keys(PAYOUT_STATE_TEXT).sort()).toEqual(
      ['disputed', 'held', 'none', 'paid', 'payable', 'payout_pending'].sort(),
    );
    expect(payoutSentence({ state: 'payable', releaseAt: '2026-10-19T10:30:00.000Z' })).toContain(
      'Due to you on',
    );
    expect(payoutSentence({ state: 'held', releaseAt: null })).toBe(PAYOUT_STATE_TEXT.held);
  });

  it('says why the money waits only when the buyer lets the supplier see it', () => {
    const reasons = [{ reason: 'receiving' as const, since: '2026-10-17T10:00:00.000Z' }];
    expect(waitingText({ state: 'disputed', reasonsShown: true, reasons })).toContain(
      'goods the site has held or not received',
    );
    expect(waitingText({ state: 'disputed', reasonsShown: false, reasons: [] })).toBeNull();
    expect(waitingText({ state: 'payable', reasonsShown: true, reasons })).toBeNull();
  });

  it('names the quantities holding the money', () => {
    expect(
      disputedLineText({ lineNo: 1, held: 2, short: 1, damaged: 0, rejected: 0 }, 'Grey tiles'),
    ).toBe('Grey tiles: 2 held, 1 short');
  });
});

describe('a deposit order’s balance (TD-16, partial-payments.md D11)', () => {
  const balance = (over: Record<string, unknown> = {}) =>
    ({
      balancePaise: '14400000',
      dueRule: 'before_dispatch',
      dueAt: '2026-11-25T06:30:00.000Z',
      state: 'due',
      paidAt: null,
      ...over,
    }) as NonNullable<Parameters<typeof balanceText>[0]>;

  it('says what the buyer owes, by when, and that dispatch waits for it', () => {
    const text = balanceText(balance());
    expect(text).toMatch(/^The buyer paid a deposit; the balance of ₹1,44,000(\.00)? is due by /);
    expect(text).toContain('25 Nov');
    expect(text).toMatch(/Dispatch after it is paid\.$/);
    expect(balanceText(balance({ state: 'overdue' }))).toContain('is overdue');
  });

  it('says the payout waits when the balance is owed after delivery', () => {
    expect(balanceText(balance({ dueRule: 'on_delivery' }))).toMatch(/Your payout waits for it\.$/);
    expect(balanceText(balance({ dueRule: 'on_delivery', dueAt: null }))).toContain(
      'is due after delivery',
    );
  });

  it('says a paid balance, and nothing without one, before the deposit or once cancelled', () => {
    expect(balanceText(balance({ state: 'paid', paidAt: '2026-11-20T05:00:00.000Z' }))).toMatch(
      /^Balance paid on /,
    );
    expect(balanceText(null)).toBeNull();
    expect(balanceText(balance({ state: 'waiting', dueAt: null }))).toBeNull();
    expect(balanceText(balance({ state: 'cancelled' }))).toBeNull();
  });
});

describe('payouts and what is owed back (Y3, Y8)', () => {
  it('gives a paid payout’s bank reference, and says a failed or waiting one', () => {
    expect(
      payoutLine(payout({ status: 'paid', paidAt: '2026-10-21T05:00:00.000Z', bankRef: 'UTR123' })),
    ).toMatch(/^₹10,500(\.00)?: paid on .+ · bank reference UTR123$/);
    expect(payoutLine(payout({ status: 'failed' }))).toContain('the transfer failed');
    expect(payoutLine(payout({ waiting: true }))).toContain('waiting for your bank account');
  });

  it('adds the bank’s UTR after the transfer reference when Payments has it (FG-12 M3)', () => {
    expect(
      payoutLine(
        payout({
          status: 'paid',
          paidAt: '2026-10-21T05:00:00.000Z',
          bankRef: 'pout_9',
          utr: 'HDFC0000123456',
        }),
      ),
    ).toMatch(/ · bank reference pout_9 · UTR HDFC0000123456$/);
    expect(payoutLine(payout({ status: 'sent', utr: 'HDFC0000123456' }))).toMatch(
      /^₹10,500(\.00)?: sent · UTR HDFC0000123456$/,
    );
    expect(payoutLine(payout({ status: 'paid' }))).not.toContain('UTR');
  });

  it('says what is owed back and how it was settled', () => {
    const owed = {
      id: 'prc_1',
      returnId: 'ret_1',
      amountPaise: '20000',
      status: 'open' as const,
      reference: null,
      openedAt: '2026-10-22T05:00:00.000Z',
      decidedAt: null,
      setOffId: null,
    };
    expect(recoveryLine(owed)).toContain('owed back for a return refunded after you were paid');
    expect(recoveryLine({ ...owed, status: 'recovered', reference: 'NEFT 1' })).toContain(
      'settled (NEFT 1)',
    );
    expect(recoveryLine({ ...owed, status: 'waived' })).toContain('waived');
  });

  it('says a recovery set off against the next payouts, and not once it is settled (FG-12 M2)', () => {
    const owed = {
      id: 'prc_1',
      returnId: 'ret_1',
      amountPaise: '20000',
      status: 'open' as const,
      reference: null,
      openedAt: '2026-10-22T05:00:00.000Z',
      decidedAt: null,
      setOffId: 'sof_1',
    };
    expect(recoveryLine(owed)).toMatch(
      /^₹200(\.00)? owed back for a return refunded after you were paid: it comes off your next payouts and shows on your statement$/,
    );
    expect(recoveryLine(owed)).not.toContain('our team will call you');
    expect(recoveryLine({ ...owed, status: 'recovered', reference: 'Set off' })).toContain(
      'settled (Set off)',
    );
  });

  it('has words for an overdue balance and a refused dispatch (TD-16)', () => {
    expect(EXCEPTION_TEXT.balance_overdue).toContain('Balance overdue');
    expect(ERRORS['BALANCE_DUE']).toContain('dispatch once it is paid');
  });

  it('has words for the payment exception and its step', () => {
    expect(EXCEPTION_TEXT.payment_mismatch).toBeTruthy();
    expect(NEXT_STEP_TEXT.reconcile_payment).toBeTruthy();
  });
});

describe('accepted goods paid out in parts (FG-12 M1)', () => {
  const item = (lineNo: number) => (lineNo === 1 ? 'Grey tiles' : `Line ${lineNo}`);
  const part = (over: Record<string, unknown> = {}) =>
    ({
      seq: 1,
      status: 'released',
      releasedPaise: '980000',
      releasedAt: '2026-11-20T05:00:00.000Z',
      lines: [
        { lineNo: 1, quantity: 98 },
        { lineNo: 2, quantity: 4 },
      ],
      ...over,
    }) as Parameters<typeof partReleaseLine>[0];

  it('names the goods paid out in a part and the day', () => {
    expect(partReleaseLine(part(), item)).toMatch(
      /^Part 1: ₹9,800(\.00)? released for 98 × Grey tiles, 4 × Line 2 on .+$/,
    );
    expect(partReleaseLine(part({ releasedAt: null }), item)).toMatch(
      /released for 98 × Grey tiles, 4 × Line 2$/,
    );
  });

  it('says a part still being paid out', () => {
    expect(partReleaseLine(part({ seq: 2, status: 'asked', releasedAt: null }), item)).toMatch(
      /^Part 2: ₹9,800(\.00)? for 98 × Grey tiles, 4 × Line 2, being released$/,
    );
  });
});
