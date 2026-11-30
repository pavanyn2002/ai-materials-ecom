// A deposit at checkout and the balance later (docs/design/partial-payments.md §6, §7; plan
// TD-16): the choice offered only when core-api says it is ready, the sentence of each due rule,
// what is paid now, every state of a balance worded in English, Hindi and Kannada, the day it is
// due, the buyer's separate figures with nothing being returned hidden, and every refusal's words.
import { describe, expect, it } from 'vitest';
import { accountPayment } from '../src/i18n/messages/account-payment';
import { errors } from '../src/i18n/messages/errors';
import { ordersCheckout } from '../src/i18n/messages/orders-checkout';
import { ordersShopOrderView } from '../src/i18n/messages/orders-shop-order-view';
import {
  BALANCE_RULE_KEYS,
  BALANCE_STATE_KEYS,
  balanceDay,
  balanceOwed,
  DEPOSIT_CHOICE,
  DUE_RULE_KEYS,
  figureRows,
  isDepositChoice,
  offerDeposit,
  payNow,
  percentOf,
} from '../src/lib/account/deposit';

const LANGUAGES = ['en', 'hi', 'kn'] as const;

const figures = (over: Record<string, string> = {}) => ({
  paidPaise: '3600000',
  allocatedPaise: '3600000',
  unappliedPaise: '0',
  refundablePaise: '3600000',
  outstandingPaise: '14400000',
  ...over,
});

describe('offering a deposit at checkout (D1)', () => {
  it('offers it only when core-api says it is ready', () => {
    expect(offerDeposit({ status: 'ready' as const })).toBe(true);
    expect(offerDeposit({ status: 'off' as const })).toBe(false);
    expect(offerDeposit(null)).toBe(false);
  });

  it('reads the choice from the form, as one way to pay among the others', () => {
    const form = new FormData();
    form.set('emi', DEPOSIT_CHOICE);
    expect(isDepositChoice(form)).toBe(true);
    form.set('emi', 'bank_transfer');
    expect(isDepositChoice(form)).toBe(false);
    form.set('emi', '');
    expect(isDepositChoice(form)).toBe(false);
  });

  it('says the percentage, the minimum and when the balance falls due, in each language', () => {
    expect(percentOf(2000)).toBe('20');
    expect(percentOf(1250)).toBe('12.5');
    expect(Object.keys(DUE_RULE_KEYS).sort()).toEqual(['before_dispatch', 'on_delivery']);
    expect(ordersCheckout.en[DUE_RULE_KEYS.before_dispatch]).toContain('before the seller');
    expect(ordersCheckout.en[DUE_RULE_KEYS.on_delivery]).toContain('of delivery');
    for (const language of LANGUAGES) {
      expect(ordersCheckout[language].depositChoice).toContain('{percent}');
      expect(ordersCheckout[language].depositHint).toContain('{min}');
      for (const key of Object.values(DUE_RULE_KEYS)) {
        expect(ordersCheckout[language][key], `${language} ${key}`).toContain('{days}');
      }
    }
  });

  it('asks for the deposit now once placed with one, else the whole price', () => {
    const totals = { payPaise: '22000000' };
    expect(payNow({ totals, deposit: { payNowPaise: '7600000' } })).toBe('7600000');
    expect(payNow({ totals, deposit: null })).toBe('22000000');
    expect(payNow({ totals })).toBe('22000000');
    for (const language of LANGUAGES) {
      expect(ordersShopOrderView[language].balanceLater).toBeTruthy();
    }
  });

  it('has words for every refusal in each language', () => {
    for (const code of [
      'DEPOSIT_UNAVAILABLE',
      'DEPOSIT_PERCENT',
      'DEPOSIT_EMI',
      'DEPOSIT_TRADE_CREDIT',
      'DEPOSIT_BANK_TRANSFER',
      'DEPOSIT_NOTHING',
      'BALANCE_NOT_DUE',
      'BALANCE_PROCESSING',
    ] as const) {
      for (const language of LANGUAGES) {
        expect(errors[language][code], `${language} ${code}`).toBeTruthy();
      }
    }
  });
});

describe('an order’s balance on its payment panel (D11)', () => {
  it('has words for every state and rule in each language', () => {
    expect(Object.keys(BALANCE_STATE_KEYS)).toEqual([
      'waiting',
      'due',
      'overdue',
      'paid',
      'cancelled',
    ]);
    for (const key of [
      ...Object.values(BALANCE_STATE_KEYS),
      ...Object.values(BALANCE_RULE_KEYS),
      'balanceTitle',
      'depositLabel',
      'balanceLabel',
      'balanceDueLabel',
      'balanceDueBy',
      'balanceDueAfterDelivery',
      'payBalance',
    ] as const) {
      for (const language of LANGUAGES) {
        expect(accountPayment[language][key], `${language} ${key}`).toBeTruthy();
      }
    }
    expect(new Set(Object.values(BALANCE_STATE_KEYS)).size).toBe(5);
    expect(accountPayment.en.balanceOverdue).toContain('overdue');
    expect(accountPayment.en.balancePaid).toContain('{when}');
    expect(accountPayment.en.payBalance).toContain('{amount}');
  });

  it('gives the day an owed balance is due, or that it counts from delivery', () => {
    const at = '2026-11-25T06:30:00.000Z';
    expect(balanceDay({ state: 'due', dueRule: 'before_dispatch', dueAt: at })).toEqual({
      key: 'balanceDueBy',
      at,
    });
    expect(balanceDay({ state: 'overdue', dueRule: 'on_delivery', dueAt: at })).toEqual({
      key: 'balanceDueBy',
      at,
    });
    expect(balanceDay({ state: 'due', dueRule: 'on_delivery', dueAt: null })).toEqual({
      key: 'balanceDueAfterDelivery',
    });
    expect(balanceDay({ state: 'waiting', dueRule: 'before_dispatch', dueAt: null })).toBeNull();
    expect(balanceDay({ state: 'paid', dueRule: 'before_dispatch', dueAt: at })).toBeNull();
    expect(balanceDay({ state: 'cancelled', dueRule: 'on_delivery', dueAt: null })).toBeNull();
  });

  it('calls a balance owed until it is paid or cancelled', () => {
    expect(
      (['waiting', 'due', 'overdue', 'paid', 'cancelled'] as const).filter((state) =>
        balanceOwed({ state }),
      ),
    ).toEqual(['waiting', 'due', 'overdue']);
  });
});

describe('the buyer’s separate figures (P-I5)', () => {
  it('lists paid, held, refundable and still to pay, each its own row', () => {
    expect(figureRows(figures()).map((r) => [r.key, r.paise])).toEqual([
      ['paid', '3600000'],
      ['allocated', '3600000'],
      ['refundable', '3600000'],
      ['outstanding', '14400000'],
    ]);
  });

  it('shows what is being returned only when there is some, and nothing to pay as no row', () => {
    const rows = figureRows(figures({ unappliedPaise: '500000', outstandingPaise: '0' }));
    expect(rows.map((r) => r.key)).toEqual(['paid', 'allocated', 'unapplied', 'refundable']);
    expect(rows.find((r) => r.key === 'unapplied')?.paise).toBe('500000');
  });

  it('has a label for every row in each language', () => {
    const rows = figureRows(figures({ unappliedPaise: '1' }));
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      for (const language of LANGUAGES) {
        expect(accountPayment[language][row.label], `${language} ${row.label}`).toBeTruthy();
      }
    }
  });
});
