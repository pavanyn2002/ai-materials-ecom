// A marketplace order's money as Ops see it (docs/design/payment-visibility.md Y1 to Y8; plan
// TD-12): the buyer's and the supplier's state in words, what the check against Payments found
// and what each finding asks of Ops, what became of each bank transfer a checkout received
// (material-bank-transfer.md T12, TD-13), and a recovery's decision read from its form. An order
// placed with a deposit: its balance in a line and the payments that funded its hold
// (partial-payments.md D11, TD-16). The supplier's payouts with the bank's UTR, the accepted goods
// paid out in parts while a shortage kept the rest, and a recovery set off against the supplier's
// payouts (money-edges.md M1 to M3, FG-12). Pure: tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { rupees } from './money';
import { noteOf } from './network';
import { moment } from './orders';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type OrderPayments = Json<'/admin/seller-orders/{id}/payments'>;
type Finding = NonNullable<OrderPayments['check']>['findings'][number];
type TransferCredit = NonNullable<OrderPayments['transfer']>['credits'][number];
type Balance = NonNullable<OrderPayments['buyer']['balance']>;
type HoldPayment = OrderPayments['holdPayments'][number];
type SupplierPayout = OrderPayments['supplier']['payouts'][number];
type PartRelease = OrderPayments['supplier']['partReleases'][number];
type Recovery = OrderPayments['recoveries'][number];

export const BUYER_STATE: Record<OrderPayments['buyer']['state'], string> = {
  initiated: 'Waiting for the buyer’s payment',
  failed: 'Not paid: the time to pay ran out',
  confirmed: 'Paid',
  refund_pending: 'Paid; a refund is asked and not yet settled',
  refunded: 'Paid; refunds settled',
};

export const SUPPLIER_STATE: Record<OrderPayments['supplier']['state'], string> = {
  held: 'Held until delivery and the return window',
  disputed: 'Disputed: no release until it is settled',
  payable: 'Payable on its release day',
  payout_pending: 'Released; a payout is not yet settled',
  paid: 'Paid out',
  none: 'Nothing to pay',
};

/** Each finding: what disagrees, and what Ops do about it. */
export const FINDING_TEXT: Record<Finding['code'], string> = {
  capture_missing:
    'The checkout is paid but Payments holds no money for this order. Ask Finance to trace the capture.',
  release_missed:
    'Payments released the hold but the order is not released here. Check the release event with engineering.',
  release_overdue:
    'Due for release, undisputed, and still held. Check the release error on the hold with Finance.',
  payout_failed: 'A payout failed. Finance retries it (two people) from the payouts queue.',
  payout_waiting:
    'A payout has waited too long, often for the seller’s bank account. Call the seller.',
  refund_failed:
    'Payments failed a refund this order still waits for. A return’s is asked again by itself; a cancellation’s goes to Finance.',
  refund_overdue:
    'A refund is not settled at the aggregator after its days. Ask Finance to chase it.',
  refund_missed:
    'Payments settled a refund the order still waits for. Check the refund event with engineering.',
  dispute_missing:
    'A claim or return should hold the money but the hold is not disputed. Freeze it at Payments now.',
  dispute_stale:
    'The order’s own dispute is still open at Payments with nothing to settle. Ask Finance to clear it.',
  balance_unapplied:
    'Payments holds more or less for this order than its deposit and balance say. Ask Finance to trace the balance payment against the hold.',
  payment_return_failed:
    'Payments returned a bank transfer or a second payment, and the aggregator failed the refund: the money sits with us. Ask Finance to send it again to the buyer’s account.',
};

/** What became of a bank transfer the checkout’s account received (TD-13 T12). */
export const CREDIT_OUTCOME: Record<TransferCredit['outcome'], string> = {
  funded: 'Paid the order',
  excess: 'Paid the order; the excess returned to the buyer',
  short: 'Short of the amount; returned to the buyer',
  late: 'Arrived after the order closed; returned to the buyer',
  duplicate: 'A second payment; returned to the buyer',
  returned: 'Returned to the buyer',
};

/** A balance's state (partial-payments.md D11, TD-16). */
export const BALANCE_STATE: Record<Balance['state'], string> = {
  waiting: 'waiting for the deposit',
  due: 'due',
  overdue: 'overdue',
  paid: 'paid',
  cancelled: 'cancelled',
};

/** When a balance falls due, by its rule (D3). */
export const BALANCE_RULE: Record<Balance['dueRule'], string> = {
  before_dispatch: 'owed before dispatch',
  on_delivery: 'owed after delivery',
};

/** Which payment of the hold: the checkout's, or a balance's top-up (D4). */
export const HOLD_PAYMENT_KIND: Record<HoldPayment['kind'], string> = {
  first: 'First payment',
  top_up: 'Top-up (the balance)',
};

/** The balance in a line: owed, its rule and state, its day and when it was paid. */
export const balanceLine = (b: Balance): string =>
  `Balance ${rupees(b.balancePaise)} after a deposit of ${rupees(b.depositPaise)} (${b.percentBps / 100}%), ${BALANCE_RULE[b.dueRule]}: ${BALANCE_STATE[b.state]}${
    b.dueAt ? `, due ${moment(b.dueAt)}` : ''
  }${b.paidAt ? `, paid ${moment(b.paidAt)}` : ''}`;

/** A payment of the hold in a line: which, how much, when captured and what went back to it. */
export const holdPaymentLine = (p: HoldPayment): string =>
  `${HOLD_PAYMENT_KIND[p.kind]}: ${rupees(p.amountPaise)}, ${
    p.capturedAt ? `captured ${moment(p.capturedAt)}` : 'not captured'
  }${p.refundedPaise !== '0' ? `, ${rupees(p.refundedPaise)} refunded to it` : ''}`;

/** A supplier payout's state in words (Y5). */
export const PAYOUT_STATE: Record<SupplierPayout['status'], string> = {
  pending: 'waiting to be sent',
  sent: 'sent to the bank',
  paid: 'paid',
  failed: 'failed',
};

/** A supplier payout in a line: amount, state, when, and the bank's references (M3: the UTR). */
export const supplierPayoutLine = (p: SupplierPayout): string =>
  `Payout ${rupees(p.amountPaise)}: ${PAYOUT_STATE[p.status]}${
    p.status === 'pending' && p.waiting ? ' (waiting for the seller’s bank account)' : ''
  }${p.paidAt ? ` ${moment(p.paidAt)}` : p.sentAt ? ` ${moment(p.sentAt)}` : ''}${
    p.bankRef ? ` · bank reference ${p.bankRef}` : ''
  }${p.utr ? ` · UTR ${p.utr}` : ''}`;

/** A part of the accepted goods paid out while the rest waited (M1), in a line. */
export function partReleaseLine(p: PartRelease): string {
  const goods = p.lines.map((l) => `line ${l.lineNo} × ${l.quantity}`).join(', ');
  const state =
    p.status === 'released'
      ? `released${p.releasedAt ? ` ${moment(p.releasedAt)}` : ''}`
      : p.status === 'asked'
        ? 'being released'
        : 'refused by Payments; priced again on the next turn';
  return `Part ${p.seq}: ${rupees(p.releasedPaise)} for ${goods}, ${state}`;
}

/** A recovery set off against the seller's payouts (M2) is Finance's, not decided here. */
export const isSetOff = (r: Pick<Recovery, 'setOffId'>): boolean => r.setOffId !== null;

/** A recovery's decision as the form gives it; null when it is not one core-api takes. */
export function readRecoveryDecision(form: FormData): {
  decision: 'recovered' | 'waived';
  reference: string | null;
  note: string;
} | null {
  const decision = String(form.get('decision') ?? '');
  if (decision !== 'recovered' && decision !== 'waived') return null;
  const note = noteOf(String(form.get('note') ?? '').trim(), 500);
  if (!note) return null;
  const reference = String(form.get('reference') ?? '').trim();
  if (decision === 'recovered' && (reference.length < 3 || reference.length > 100)) return null;
  return { decision, reference: reference || null, note };
}
