// A seller's part's payment for the buyer (docs/design/payment-visibility.md Y1, Y3; plan
// TD-12): the view core-api answers and what the page chooses to show of it. core-api works out
// every state and amount; these only pick the words and the documents to list. TD-13
// (material-bank-transfer.md T12): an order waiting for a bank transfer says so, and a payment
// Payments returned is named by why.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type OrderPaymentView = Ok<'/v1/checkouts/{id}/orders/{orderId}/payment', 'get'>;
export type PaymentState = OrderPaymentView['state'];
export type RefundView = OrderPaymentView['refunds'][number];

/** The message key of each state, in the order a payment goes through them. */
export const PAYMENT_STATE_KEYS = {
  initiated: 'stateInitiated',
  failed: 'stateFailed',
  confirmed: 'stateConfirmed',
  refund_pending: 'stateRefundPending',
  refunded: 'stateRefunded',
} as const satisfies Record<PaymentState, string>;

/** The message key of the payment's state: a waiting bank transfer has its own (TD-13). */
export const paymentStateKey = (view: Pick<OrderPaymentView, 'state' | 'method'>) =>
  view.state === 'initiated' && view.method === 'bank_transfer'
    ? ('stateTransferWaiting' as const)
    : PAYMENT_STATE_KEYS[view.state];

/** A payment Payments returned, by why (TD-13): a second payment keeps its TD-12 words. */
export const RETURNED_KEYS = {
  short: 'returnedShort',
  excess: 'returnedExcess',
  late: 'returnedLate',
  duplicate: 'duplicateItem',
  other: 'duplicateItem',
} as const satisfies Record<NonNullable<RefundView['returnedAs']>, string>;

/** The message key of a refund's state: asked, settled, or failed and being sent again. */
export const REFUND_STATE_KEYS = {
  requested: 'refundRequested',
  settled: 'refundSettled',
  failed: 'refundFailed',
} as const satisfies Record<RefundView['status'], string>;

/** The message key of each document the buyer may download. */
export const DOCUMENT_KEYS: Readonly<
  Record<string, 'docInvoice' | 'docCreditNote' | 'docDebitNote' | 'docFreight'>
> = {
  supply: 'docInvoice',
  credit_note: 'docCreditNote',
  // FG-05 (gst-documents.md §3): the seller's debit note for a price increase.
  debit_note: 'docDebitNote',
  platform_fee: 'docFreight',
};

/** The buyer's documents the page lists, those it has words for, oldest first. */
export const listedDocuments = (view: Pick<OrderPaymentView, 'documents'>) =>
  view.documents
    .filter((d) => DOCUMENT_KEYS[d.kind] !== undefined)
    .sort((a, b) => Date.parse(a.issuedAt) - Date.parse(b.issuedAt));

/** Whether an amount is worth a line of its own: more than nothing. */
export const someMoney = (paise: string) => BigInt(paise) > 0n;
