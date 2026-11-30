// TD-13's pure rules (docs/design/material-bank-transfer.md T2 to T6, T12): who may pay a checkout
// by bank transfer, how long its account stays open and its stock is held, Payments' intent checked
// before its account is ever shown (each check failing alone), and a returned payment named by why.
import { AppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  checkoutTransferRules,
  checkoutTransferSettings,
  paymentCheckRules,
  paymentStatusRules,
} from '../src/modules/commerce';

const {
  assertTransferAllowed,
  closedAtPayments,
  transferStatus,
  transferTimes,
  verifyTransfer,
  TRANSFER_HOLD_CEILING_MINUTES,
} = checkoutTransferRules;
const { returnedAs } = paymentStatusRules;

const T0 = new Date('2026-11-17T06:00:00.000Z');
const HOUR = 3_600_000;

const codeOf = (fn: () => void): string | null => {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof AppError ? error.code : 'NOT_APP_ERROR';
  }
};

describe('who may pay by bank transfer (T2)', () => {
  const allowed = { enabled: true, minPaise: 1_000_000n, payPaise: 2_500_000n, emi: false };

  it('lets a checkout at or above the minimum through when switched on', () => {
    expect(codeOf(() => assertTransferAllowed(allowed))).toBeNull();
    expect(codeOf(() => assertTransferAllowed({ ...allowed, payPaise: 1_000_000n }))).toBeNull();
  });

  it('refuses it switched off, below the minimum, or with a no-cost EMI plan', () => {
    expect(codeOf(() => assertTransferAllowed({ ...allowed, enabled: false }))).toBe(
      'BANK_TRANSFER_UNAVAILABLE',
    );
    expect(codeOf(() => assertTransferAllowed({ ...allowed, payPaise: 999_999n }))).toBe(
      'BANK_TRANSFER_BELOW_MIN',
    );
    expect(codeOf(() => assertTransferAllowed({ ...allowed, emi: true }))).toBe(
      'BANK_TRANSFER_EMI',
    );
  });

  it('names the minimum with its refusal', () => {
    try {
      assertTransferAllowed({ ...allowed, payPaise: 1n });
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({ status: 422, details: { minPaise: '1000000' } });
    }
  });
});

describe('the window and the stock (T3, T4)', () => {
  const base = {
    opened: T0,
    windowHours: 24,
    holdStock: true,
    cardWindowMinutes: 30,
    graceMinutes: 5,
  };

  it('closes the account the window after checkout, holding the stock for it and the grace', () => {
    expect(transferTimes(base)).toEqual({
      payBy: new Date(T0.getTime() + 24 * HOUR),
      holdMinutes: 24 * 60 + 5,
    });
  });

  it('holds the stock only for the card window and the grace when told not to hold it', () => {
    expect(transferTimes({ ...base, holdStock: false })).toEqual({
      payBy: new Date(T0.getTime() + 24 * HOUR),
      holdMinutes: 35,
    });
  });

  it('never holds a transfer’s stock beyond its ceiling', () => {
    const longest = transferTimes({ ...base, windowHours: 72, graceMinutes: 120 });
    expect(longest.holdMinutes).toBe(TRANSFER_HOLD_CEILING_MINUTES);
    expect(TRANSFER_HOLD_CEILING_MINUTES).toBe(72 * 60 + 120);
  });

  it('knows an account Payments has closed from one it cannot vouch for', () => {
    expect(closedAtPayments('captured')).toBe(true);
    expect(closedAtPayments('expired')).toBe(true);
    expect(closedAtPayments('created')).toBe(false);
    expect(closedAtPayments('frozen')).toBe(false);
  });

  it('reads the checkout’s state as the buyer’s transfer', () => {
    expect(transferStatus('pending_payment')).toBe('waiting');
    expect(transferStatus('paid')).toBe('paid');
    expect(transferStatus('lapsed')).toBe('lapsed');
  });
});

describe('the account shown only once verified (T5)', () => {
  const closes = new Date(T0.getTime() + 24 * HOUR);
  const checkout = { intentId: 'pi_1', payPaise: 2_652_024n, expiresAt: closes };
  const intent = {
    id: 'pi_1',
    status: 'created',
    methodRequested: 'bank_transfer',
    amountPaise: 2_652_024n,
    providerOrderRef: 'va_1',
    expiresAt: closes,
    checkout: {
      kind: 'bank_transfer',
      vaRef: 'va_1',
      accountNumber: '2223330000000001',
      ifsc: 'MOCK0000001',
      beneficiaryName: 'Brand Escrow (mock)',
      upiId: 'brand.0000000001@mock',
      upiQr: 'upi://pay?pa=brand.0000000001@mock&pn=Brand&cu=INR',
      amountPaise: '2652024',
      closesAt: closes.toISOString(),
    } as Record<string, unknown>,
  };

  it('shows Payments’ account when every check passes', () => {
    expect(verifyTransfer(checkout, intent)).toEqual({
      ok: true,
      account: {
        beneficiaryName: 'Brand Escrow (mock)',
        accountNumber: '2223330000000001',
        ifsc: 'MOCK0000001',
        upiId: 'brand.0000000001@mock',
        upiQr: 'upi://pay?pa=brand.0000000001@mock&pn=Brand&cu=INR',
      },
    });
  });

  it('shows the account without UPI when Payments gives none', () => {
    const { upiId: _u, upiQr: _q, ...bankOnly } = intent.checkout;
    const verified = verifyTransfer(checkout, { ...intent, checkout: bankOnly });
    expect(verified).toMatchObject({ ok: true, account: { upiId: null, upiQr: null } });
  });

  it.each([
    ['intent', { id: 'pi_2' }],
    ['method', { methodRequested: 'checkout' }],
    ['kind', { checkout: { ...intent.checkout, kind: 'bank_escrow' } }],
    ['account_ref', { checkout: { ...intent.checkout, vaRef: 'va_2' } }],
    ['amount', { amountPaise: 2_652_023n }],
    ['status', { status: 'captured' }],
    ['closes', { expiresAt: new Date(closes.getTime() + 60_000) }],
    ['details', { checkout: { ...intent.checkout, ifsc: 'not an ifsc' } }],
    ['details', { checkout: { ...intent.checkout, accountNumber: '12' } }],
    ['details', { checkout: { ...intent.checkout, upiQr: 'https://pay.example/qr' } }],
  ] as const)('shows nothing when the %s check fails', (failed, change) => {
    expect(verifyTransfer(checkout, { ...intent, ...change })).toEqual({ ok: false, failed });
  });
});

describe('a returned payment named by why (T12)', () => {
  it('maps Payments’ reasons, anything else as other', () => {
    expect(returnedAs('bank_transfer_short')).toBe('short');
    expect(returnedAs('bank_transfer_excess')).toBe('excess');
    expect(returnedAs('late_payment')).toBe('late');
    expect(returnedAs('duplicate_payment')).toBe('duplicate');
    expect(returnedAs('emi_plan_mismatch')).toBe('other');
    expect(returnedAs(undefined)).toBe('other');
  });
});

describe('the check (T12)', () => {
  const returned = (status: string) => ({
    id: 'rf_late',
    kind: 'excess_payment' as const,
    amountPaise: 2_000_000n,
    contributionPaise: 0n,
    status,
    reason: 'late_payment',
    failureCode: status === 'failed' ? 'BANK_ACCOUNT_CLOSED' : null,
    createdAt: T0,
    completedAt: null,
  });
  const facts = (status: string) => ({
    now: new Date(T0.getTime() + HOUR),
    order: { id: 'mto_1', status: 'cancelled', releaseAt: null },
    paid: false,
    claimLive: false,
    returns: [],
    hold: {
      id: 'hold_1',
      status: 'void' as const,
      amountPaise: 2_000_000n,
      heldAt: null,
      releasedAt: null,
      disputes: [],
      refunds: [returned(status)],
    },
    payouts: [],
    waits: { releaseHours: 24, payoutHours: 48, refundDays: 7 },
  });

  it('finds a returned payment whose refund failed, and nothing while it is on its way', () => {
    expect(paymentCheckRules.findingsOf(facts('failed'))).toEqual([
      { code: 'payment_return_failed', since: T0, ref: 'rf_late' },
    ]);
    expect(paymentCheckRules.findingsOf(facts('instructed'))).toEqual([]);
    expect(paymentCheckRules.findingsOf(facts('completed'))).toEqual([]);
  });
});

describe('the settings (§5)', () => {
  it('ships switched off, from ₹10,000, a day’s window and the stock held', () => {
    expect(checkoutTransferSettings.map((s) => [s.key, s.default])).toEqual([
      ['commerce.checkout.bank_transfer.enabled', false],
      ['commerce.checkout.bank_transfer.min_paise', 1_000_000],
      ['commerce.checkout.bank_transfer.window_hours', 24],
      ['commerce.checkout.bank_transfer.hold_stock', true],
    ]);
    // Each is the owner's choice, so each may be set for one buying business.
    expect(checkoutTransferSettings.map((s) => s.scopes)).toEqual([
      ['default', 'party'],
      ['default', 'party'],
      ['default', 'party'],
      ['default', 'party'],
    ]);
  });
});
