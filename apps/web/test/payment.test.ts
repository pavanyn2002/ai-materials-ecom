// A seller's part's payment on the buyer's order page (docs/design/payment-visibility.md Y1, Y3;
// plan TD-12): every state and refund state core-api answers has its words in English, Hindi
// and Kannada, a refund asked never reads as one back with the buyer, and only the buyer's own
// documents are listed, oldest first.
import { describe, expect, it } from 'vitest';
import { accountPayment } from '../src/i18n/messages/account-payment';
import {
  DOCUMENT_KEYS,
  listedDocuments,
  PAYMENT_STATE_KEYS,
  REFUND_STATE_KEYS,
  someMoney,
} from '../src/lib/account/payment';

const LANGUAGES = ['en', 'hi', 'kn'] as const;

describe('the payment’s words (Y1)', () => {
  it('has a message for every state and refund state in each language', () => {
    for (const key of [
      ...Object.values(PAYMENT_STATE_KEYS),
      ...Object.values(REFUND_STATE_KEYS),
      ...Object.values(DOCUMENT_KEYS),
    ]) {
      for (const language of LANGUAGES) {
        expect(accountPayment[language][key], `${language} ${key}`).toBeTruthy();
      }
    }
    expect(Object.keys(PAYMENT_STATE_KEYS)).toEqual([
      'initiated',
      'failed',
      'confirmed',
      'refund_pending',
      'refunded',
    ]);
  });

  it('tells a refund asked from one back with the buyer (I2)', () => {
    expect(REFUND_STATE_KEYS.requested).not.toBe(REFUND_STATE_KEYS.settled);
    expect(accountPayment.en.refundRequested).toContain('on its way');
    expect(accountPayment.en.refundSettled).toContain('back with you');
    // TD-12 review 4: a duplicate payment returned is told apart from the order's refunds.
    for (const language of LANGUAGES) {
      expect(accountPayment[language].duplicateLabel).toBeTruthy();
      expect(accountPayment[language].duplicateItem).toContain('{state}');
    }
  });
});

describe('the documents (Y3, I3)', () => {
  const doc = (kind: string, issuedAt: string) => ({
    id: `inv_${kind}`,
    number: kind.toUpperCase(),
    kind,
    totalPaise: '100',
    issuedAt,
    documentMediaId: null,
  });

  it('lists the buyer’s invoice, credit notes and freight invoice, oldest first, and nothing else', () => {
    const listed = listedDocuments({
      documents: [
        doc('credit_note', '2026-10-20T10:00:00.000Z'),
        doc('commission', '2026-10-19T10:00:00.000Z'),
        doc('supply', '2026-10-15T10:00:00.000Z'),
        doc('platform_fee', '2026-10-16T10:00:00.000Z'),
      ],
    });
    expect(listed.map((d) => d.kind)).toEqual(['supply', 'platform_fee', 'credit_note']);
  });

  it('shows an amount only when there is one', () => {
    expect(someMoney('0')).toBe(false);
    expect(someMoney('1')).toBe(true);
  });
});
