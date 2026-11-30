// The bank's UTR on a bank-transfer checkout's credits (docs/design/money-edges.md M3, §6; FG-12):
// each transfer received shows the reference the buyer's own bank statement carries, where Payments
// has one, beside what became of it and of its return; the words exist in English, Hindi and
// Kannada.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TransferCredits } from '../src/components/account/checkout-transfer';
import { ordersCheckoutTransfer } from '../src/i18n/messages/orders-checkout-transfer';
import type { CheckoutTransferView } from '../src/lib/account/checkout-transfer';

type Credit = CheckoutTransferView['credits'][number];

const credit = (over: Partial<Credit> = {}): Credit => ({
  id: 'btc_1',
  amountPaise: '2652024',
  appliedPaise: '2652024',
  outcome: 'funded',
  receivedAt: '2026-11-17T06:00:00.000Z',
  utr: null,
  refund: null,
  ...over,
});

const view = (credits: Credit[]): CheckoutTransferView =>
  ({
    checkoutId: 'chk_01M4T0000000000000000CHK01',
    status: 'paid',
    payPaise: '2652024',
    closesAt: '2026-11-18T06:00:00.000Z',
    holdsStock: true,
    account: null,
    problem: null,
    parts: [],
    credits,
  }) as CheckoutTransferView;

describe('a transfer’s UTR (FG-12 M3)', () => {
  it('has the words in each language, with the UTR in them', () => {
    for (const language of ['en', 'hi', 'kn'] as const) {
      expect(ordersCheckoutTransfer[language].utr, language).toContain('{utr}');
      expect(ordersCheckoutTransfer[language].utr, language).toContain('UTR');
    }
  });

  it('shows the bank’s reference beside the credit, before its return', () => {
    const html = renderToStaticMarkup(
      <TransferCredits
        view={view([
          credit({ utr: 'SBIN0000123456' }),
          credit({
            id: 'btc_2',
            outcome: 'duplicate',
            utr: 'HDFC0000654321',
            refund: {
              id: 'rfd_1',
              status: 'completed',
              amountPaise: '100000',
              failureCode: null,
              completedAt: '2026-11-18T06:00:00.000Z',
            },
          }),
        ])}
      />,
    );
    expect(html).toContain('paid your order · Bank reference (UTR) SBIN0000123456');
    expect(html).toMatch(
      /a second payment, returned · Bank reference \(UTR\) HDFC0000654321 · Returned .+: back with you/,
    );
  });

  it('shows no reference when the bank reported none', () => {
    const html = renderToStaticMarkup(<TransferCredits view={view([credit()])} />);
    expect(html).toContain('paid your order');
    expect(html).not.toContain('UTR');
  });
});
