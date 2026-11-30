// A payment receipt (docs/design/buyer-extras.md DL6; FG-13) as the `receipt.payment` document
// kind (adaptability.md §6.4, R3-30): today's frame is its shipped template; the company may restyle
// it or write it in another language on the definition register. A receipt acknowledges money the
// buyer paid; it is not a tax document (each seller's invoice is its own), so nothing is locked
// and one person activates. Pure.
import { formatInr, Money } from '@platform/kernel';
import {
  escapeNumeric,
  renderWithFallback,
  type DocumentKind,
  type Scope,
  type TemplateItem,
} from '@platform/templating/documents';

const inr = (paise: bigint) => formatInr(Money.ofPaise(paise));
/** India's calendar day and time of an instant, as `2026-11-27 14:05`. */
const istMoment = (at: Date) =>
  new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ');

export const RECEIPT_METHODS = ['checkout', 'bank_transfer', 'trade_credit'] as const;
export type ReceiptMethod = (typeof RECEIPT_METHODS)[number];

/** One payment the receipt acknowledges: an order's share at checkout, or a balance paid later. */
export interface ReceiptEntry {
  orderId: string;
  sellerName: string;
  kind: 'checkout' | 'balance';
  amountPaise: bigint;
  paidAt: Date;
}

export interface ReceiptFacts {
  checkoutId: string;
  /** The payment reference the buyer quotes (the checkout's intent). */
  paymentRef: string;
  method: ReceiptMethod;
  issuer: { name: string; legalName: string; gstin: string; address: string };
  payer: string;
  city: string;
  issuedAt: Date;
  entries: readonly ReceiptEntry[];
}

/** The receipt's variables (v1): amounts formatted once, times in India's time. */
export interface ReceiptVariables {
  number: string;
  checkoutId: string;
  paymentRef: string;
  method: string;
  issuerName: string;
  issuerLegalName: string;
  issuerGstin: string;
  issuerAddress: string;
  payer: string;
  city: string;
  issuedAt: string;
  total: string;
  entries: { orderId: string; seller: string; balance: boolean; paidAt: string; amount: string }[];
}

const METHOD_WORDS: Record<ReceiptMethod, string> = {
  checkout: 'Online payment',
  bank_transfer: 'Bank transfer',
  trade_credit: 'Trade credit line',
};

/** DL6: what was paid, in order of payment; the receipt's number is the checkout's. */
export function receiptVariables(f: ReceiptFacts): ReceiptVariables {
  const entries = [...f.entries].sort(
    (a, b) => a.paidAt.getTime() - b.paidAt.getTime() || a.orderId.localeCompare(b.orderId),
  );
  const total = entries.reduce((sum, e) => sum + e.amountPaise, 0n);
  return {
    number: `R-${f.checkoutId.slice(4)}`,
    checkoutId: f.checkoutId,
    paymentRef: f.paymentRef,
    method: METHOD_WORDS[f.method],
    issuerName: f.issuer.name,
    issuerLegalName: f.issuer.legalName,
    issuerGstin: f.issuer.gstin,
    issuerAddress: f.issuer.address,
    payer: f.payer,
    city: f.city,
    issuedAt: istMoment(f.issuedAt),
    total: inr(total),
    entries: entries.map((e) => ({
      orderId: e.orderId,
      seller: e.sellerName,
      balance: e.kind === 'balance',
      paidAt: istMoment(e.paidAt),
      amount: inr(e.amountPaise),
    })),
  };
}

const RECEIPT_VARIABLES: Scope = {
  scalars: [
    'number',
    'checkoutId',
    'paymentRef',
    'method',
    'issuerName',
    'issuerLegalName',
    'issuerGstin',
    'issuerAddress',
    'payer',
    'city',
    'issuedAt',
    'total',
  ],
  lists: {
    entries: { scalars: ['orderId', 'seller', 'paidAt', 'amount'], blocks: ['balance'] },
  },
};

export const RECEIPT_SHIPPED = `<!doctype html><html><head><meta charset="utf-8"><title>Payment receipt {{number}}</title>
<style>body{font:12px/1.5 system-ui,sans-serif;color:#222}h1{font-size:18px;margin:0 0 4px}
table{width:100%;border-collapse:collapse;margin-top:16px}td,th{border:1px solid #ccc;padding:6px;text-align:left}
.n{text-align:right}.muted{color:#666}</style></head><body>
<h1>Payment receipt</h1>
<p><strong>{{issuerLegalName}}</strong> ({{issuerName}}) · GSTIN {{issuerGstin}}<br>{{issuerAddress}}</p>
<p>Receipt {{number}} · issued {{issuedAt}}<br>Received from {{payer}}, {{city}} · {{method}} · reference {{paymentRef}}</p>
<table><thead><tr><th>Paid on</th><th>Order</th><th>Seller</th><th>For</th><th class="n">Amount</th></tr></thead><tbody>{{#each entries}}<tr><td>{{paidAt}}</td><td>{{orderId}}</td><td>{{seller}}</td><td>{{#if balance}}Balance{{else}}At checkout{{/if}}</td><td class="n">{{amount}}</td></tr>{{/each}}
<tr><th colspan="4">Total received</th><th class="n">{{total}}</th></tr>
</tbody></table>
<p class="muted">This receipt acknowledges payment for order {{checkoutId}}. It is not a tax invoice: each seller issues its own invoice for its goods.</p>
</body></html>`;

const SAMPLE: ReceiptVariables = {
  number: 'R-01SAMPLE',
  checkoutId: 'chk_01SAMPLE',
  paymentRef: 'pin_01SAMPLE',
  method: 'Online payment',
  issuerName: 'Brand',
  issuerLegalName: 'Sample Marketplace Private Limited',
  issuerGstin: '29AAACS1234A1Z5',
  issuerAddress: '1 Sample Road, Bengaluru 560001',
  payer: 'Asha',
  city: 'Bengaluru',
  issuedAt: '2026-11-27 14:05',
  total: '₹1,180.00',
  entries: [
    {
      orderId: 'mto_01SAMPLE',
      seller: 'Sample Tiles',
      balance: false,
      paidAt: '2026-11-27 14:00',
      amount: '₹1,180.00',
    },
  ],
};

export const PAYMENT_RECEIPT_DOCUMENT: DocumentKind = {
  kind: 'receipt.payment',
  label: 'Payment receipt',
  statutory: false,
  version: 1,
  variables: RECEIPT_VARIABLES,
  escape: escapeNumeric,
  shipped: RECEIPT_SHIPPED,
  samples: [SAMPLE, { ...SAMPLE, entries: [] }] as unknown as Readonly<Record<string, unknown>>[],
};

/** The receipt as a self-contained page for the PDF, with `template` or the shipped one. */
export function receiptDocument(f: ReceiptFacts, template: TemplateItem<unknown> | null) {
  return renderWithFallback(PAYMENT_RECEIPT_DOCUMENT, template, { ...receiptVariables(f) });
}
