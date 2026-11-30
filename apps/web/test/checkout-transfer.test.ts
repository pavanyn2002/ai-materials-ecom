// A material order paid by bank transfer (docs/design/material-bank-transfer.md §6; plan
// TD-13): the choice offered only when core-api says it is ready and the order reaches its
// minimum, the transfer panel shown only for verified details while the order waits, every
// credit's outcome and every problem worded in English, Hindi and Kannada, and the order's payment
// panel naming a transfer and a returned payment.
import { describe, expect, it } from 'vitest';
import { accountPayment } from '../src/i18n/messages/account-payment';
import { ordersCheckoutTransfer } from '../src/i18n/messages/orders-checkout-transfer';
import {
  CREDIT_OUTCOME_KEYS,
  isTransferChoice,
  offerTransfer,
  PROBLEM_KEYS,
  transferPanelOf,
  TRANSFER_CHOICE,
  transferPath,
} from '../src/lib/account/checkout-transfer';
import { paymentStateKey, RETURNED_KEYS } from '../src/lib/account/payment';

const LANGUAGES = ['en', 'hi', 'kn'] as const;
const CHK = 'chk_01M4T0000000000000000CHK01';

const view = (over: Record<string, unknown> = {}) => ({
  checkoutId: CHK,
  status: 'waiting' as const,
  payPaise: '2652024',
  closesAt: '2026-11-18T06:00:00.000Z',
  holdsStock: true,
  account: {
    beneficiaryName: 'Brand Escrow (mock)',
    accountNumber: '2223330000000001',
    ifsc: 'MOCK0000001',
    upiId: 'brand.0000000001@mock',
    upiQr: 'upi://pay?pa=brand.0000000001@mock&pn=Brand&cu=INR',
  },
  problem: null,
  parts: [],
  credits: [],
  ...over,
});

describe('offering a bank transfer at checkout (T2)', () => {
  it('offers it only when ready and the order reaches the minimum', () => {
    const ready = {
      status: 'ready' as const,
      minPaise: '1000000',
      windowHours: 24,
      holdsStock: true,
    };
    expect(offerTransfer(ready, '1000000')).toBe(true);
    expect(offerTransfer(ready, '999999')).toBe(false);
    expect(offerTransfer({ ...ready, status: 'off' as const }, '5000000')).toBe(false);
    expect(offerTransfer(null, '5000000')).toBe(false);
    expect(offerTransfer(ready, undefined)).toBe(false);
    expect(offerTransfer(ready, 'not money')).toBe(false);
  });

  it('reads the choice from the form, and goes to the order’s transfer page', () => {
    const form = new FormData();
    form.set('emi', TRANSFER_CHOICE);
    expect(isTransferChoice(form)).toBe(true);
    form.set('emi', '');
    expect(isTransferChoice(form)).toBe(false);
    expect(transferPath(CHK)).toBe(`/account/orders/${CHK}/transfer`);
  });
});

describe('the transfer panel (T5)', () => {
  it('shows verified details while the order waits, with the whole amount to send', () => {
    const panel = transferPanelOf(view());
    expect(panel).toMatchObject({
      state: 'waiting',
      escrow: false,
      amountPaise: 2_652_024n,
      paidPaise: 0n,
      duePaise: 2_652_024n,
      closesAt: '2026-11-18T06:00:00.000Z',
      details: { accountNumber: '2223330000000001', ifsc: 'MOCK0000001' },
    });
  });

  it('shows nothing without verified details, once paid or lapsed, or with malformed ones', () => {
    expect(transferPanelOf(view({ account: null, problem: 'unverified' }))).toBeNull();
    expect(transferPanelOf(view({ status: 'paid' }))).toBeNull();
    expect(transferPanelOf(view({ status: 'lapsed' }))).toBeNull();
    expect(
      transferPanelOf(
        view({ account: { ...view().account, ifsc: 'bad', upiId: null, upiQr: null } }),
      ),
    ).toBeNull();
    // A bank account without UPI is still shown, without the QR.
    const bankOnly = transferPanelOf(
      view({ account: { ...view().account, upiId: null, upiQr: null } }),
    );
    expect(bankOnly?.details.upiQr).toBeUndefined();
  });
});

describe('the words (T8, T12)', () => {
  it('names every credit’s outcome and every problem in each language', () => {
    expect(Object.keys(CREDIT_OUTCOME_KEYS).sort()).toEqual(
      ['duplicate', 'excess', 'funded', 'late', 'returned', 'short'].sort(),
    );
    for (const key of [...Object.values(CREDIT_OUTCOME_KEYS), ...Object.values(PROBLEM_KEYS)]) {
      for (const language of LANGUAGES) {
        expect(ordersCheckoutTransfer[language][key], `${language} ${key}`).toBeTruthy();
      }
    }
  });

  it('states the exact-amount policy, the price kept, and the warning before cancelling', () => {
    for (const language of LANGUAGES) {
      for (const key of [
        'ruleShort',
        'ruleExcess',
        'ruleLate',
        'priceKept',
        'cancelWarning',
      ] as const) {
        expect(ordersCheckoutTransfer[language][key], `${language} ${key}`).toBeTruthy();
      }
    }
    expect(ordersCheckoutTransfer.en.priceKept).toContain('{when}');
    expect(ordersCheckoutTransfer.en.unverified).toContain('Do not send');
  });

  it('says an order waits for a transfer, and why a payment came back', () => {
    expect(paymentStateKey({ state: 'initiated', method: 'bank_transfer' })).toBe(
      'stateTransferWaiting',
    );
    expect(paymentStateKey({ state: 'initiated', method: 'checkout' })).toBe('stateInitiated');
    expect(paymentStateKey({ state: 'confirmed', method: 'bank_transfer' })).toBe('stateConfirmed');
    for (const key of ['stateTransferWaiting', ...Object.values(RETURNED_KEYS)]) {
      for (const language of LANGUAGES) {
        expect(
          accountPayment[language][key as keyof typeof accountPayment.en],
          `${language} ${key}`,
        ).toBeTruthy();
      }
    }
  });
});
