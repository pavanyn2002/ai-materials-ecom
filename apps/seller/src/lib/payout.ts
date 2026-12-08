// An order's payout as its supplier's owners see it (docs/design/payment-visibility.md Y2, Y3,
// Y8; plan TD-12): where the money stands, why it waits, each payout and its bank reference,
// and what is owed back. core-api works it all out; these only choose the words. Pure: tested.
// An order placed with a deposit says what the buyer still owes, by when, and what waits for it
// (docs/design/partial-payments.md D11, TD-16).
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { day, moment, rupees } from './format';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type PayoutView = Ok<'/v1/orgs/{orgId}/seller-orders/{id}/payout', 'get'>;
type PayoutState = PayoutView['state'];
type Reason = PayoutView['reasons'][number]['reason'];
type PayoutLine = PayoutView['payouts'][number];

export const PAYOUT_STATE_TEXT: Record<PayoutState, string> = {
  held: 'Held safely until the goods are delivered and the buyer’s window ends',
  disputed: 'On hold: something about this order is being settled first',
  payable: 'Due to you',
  payout_pending: 'Released to you; the bank transfer is on its way',
  paid: 'Paid to your bank account',
  none: 'Nothing to pay: the order was cancelled and refunded',
};

export const REASON_TEXT: Record<Reason, string> = {
  claim: 'the buyer’s damage claim',
  return: 'a return the buyer asked for',
  receiving: 'goods the site has held or not received',
  platform: 'a check by our team',
};

/** The state in a sentence, with the day it is due when known. */
export function payoutSentence(view: Pick<PayoutView, 'state' | 'releaseAt'>): string {
  const text = PAYOUT_STATE_TEXT[view.state];
  return view.state === 'payable' && view.releaseAt ? `${text} on ${day(view.releaseAt)}` : text;
}

/**
 * supplier-credit.md §4 (TD-17): an order on your own credit is never paid out: the buyer pays you
 * directly. What it still owes you and by when, in place of the payout's state.
 */
export function creditSentence(credit: PayoutView['supplierCredit']): string | null {
  if (!credit) return null;
  const owed = rupees(credit.owedPaise);
  const due = credit.dueOn ? day(`${credit.dueOn}T00:00:00+05:30`) : null;
  switch (credit.standing) {
    case 'paid':
      return 'On your credit: paid to you by the buyer.';
    case 'reversed':
      return 'On your credit: given back; nothing is owed.';
    case 'disputed':
      return `On your credit: ${owed} owed, not due while it is disputed.`;
    case 'overdue':
      return `On your credit: ${owed} owed, overdue since ${due ?? 'its due day'}.`;
    default:
      return due
        ? `On your credit: ${owed} owed to you, due on ${due}. The buyer pays you directly.`
        : `On your credit: ${owed} owed to you; due its days after delivery. The buyer pays you directly.`;
  }
}

/** Why the money waits, in words; only "on hold" when the buyer keeps the reason to itself. */
export function waitingText(view: Pick<PayoutView, 'reasons' | 'reasonsShown' | 'state'>) {
  if (view.state !== 'disputed') return null;
  if (!view.reasonsShown || view.reasons.length === 0) return null;
  return `Waiting for ${view.reasons
    .map((r) => `${REASON_TEXT[r.reason]} (since ${day(r.since)})`)
    .join(', ')}.`;
}

/** A line's quantities that hold the money (goods-receiving.md R10). */
export function disputedLineText(line: PayoutView['disputedLines'][number], item: string) {
  const parts = [
    line.held > 0 ? `${line.held} held` : null,
    line.short > 0 ? `${line.short} short` : null,
    line.damaged > 0 ? `${line.damaged} damaged` : null,
    line.rejected > 0 ? `${line.rejected} rejected` : null,
  ].filter((p): p is string => p !== null);
  return `${item}: ${parts.join(', ')}`;
}

/**
 * TD-16 (partial-payments.md D3, D11): the buyer's balance while it is due, with what waits for it
 * (the dispatch, or under "on delivery" the payout), and that it is paid; nothing otherwise.
 */
export function balanceText(balance: PayoutView['balance']): string | null {
  if (!balance) return null;
  if (balance.state === 'paid') {
    return `Balance paid${balance.paidAt ? ` on ${moment(balance.paidAt)}` : ''}`;
  }
  if (balance.state !== 'due' && balance.state !== 'overdue') return null;
  const by = !balance.dueAt
    ? 'is due after delivery'
    : balance.state === 'overdue'
      ? `was due by ${day(balance.dueAt)} and is overdue`
      : `is due by ${day(balance.dueAt)}`;
  const waits =
    balance.dueRule === 'before_dispatch'
      ? 'Dispatch after it is paid.'
      : 'Your payout waits for it.';
  return `The buyer paid a deposit; the balance of ${rupees(balance.balancePaise)} ${by}. ${waits}`;
}

/** A payout in a line: its amount, where it is, and the bank's reference once sent. */
export function payoutLine(p: PayoutLine): string {
  const where =
    p.status === 'paid'
      ? `paid${p.paidAt ? ` on ${moment(p.paidAt)}` : ''}`
      : p.status === 'sent'
        ? `sent${p.sentAt ? ` on ${moment(p.sentAt)}` : ''}`
        : p.status === 'failed'
          ? 'the transfer failed; our finance team is sending it again'
          : p.waiting
            ? 'waiting for your bank account to be ready (see Settings)'
            : 'about to be sent';
  // FG-12 (money-edges.md M3): the bank's own reference (UTR), what the bank statement shows.
  const utr = p.utr ? ` · UTR ${p.utr}` : '';
  return `${rupees(p.amountPaise)}: ${where}${p.bankRef ? ` · bank reference ${p.bankRef}` : ''}${utr}`;
}

/**
 * FG-12 (money-edges.md M1): the accepted goods paid out while a shortage kept the rest of the
 * order's money waiting, one part a line.
 */
export function partReleaseLine(
  part: PayoutView['partReleases'][number],
  item: (lineNo: number) => string,
): string {
  const goods = part.lines.map((l) => `${l.quantity} × ${item(l.lineNo)}`).join(', ');
  return part.status === 'released'
    ? `Part ${part.seq}: ${rupees(part.releasedPaise)} released for ${goods}${part.releasedAt ? ` on ${moment(part.releasedAt)}` : ''}`
    : `Part ${part.seq}: ${rupees(part.releasedPaise)} for ${goods}, being released`;
}

/** What is owed back for a return refunded after the order was paid (Y8). */
export function recoveryLine(r: PayoutView['recoveries'][number]): string {
  // FG-12 (M2): set off against your next payouts at Payments; it appears on your statement.
  if (r.status === 'open' && r.setOffId) {
    return `${rupees(r.amountPaise)} owed back for a return refunded after you were paid: it comes off your next payouts and shows on your statement`;
  }
  return r.status === 'open'
    ? `${rupees(r.amountPaise)} owed back for a return refunded after you were paid; our team will call you`
    : r.status === 'recovered'
      ? `${rupees(r.amountPaise)} owed back for a return: settled${r.reference ? ` (${r.reference})` : ''}`
      : `${rupees(r.amountPaise)} owed back for a return: waived`;
}

/**
 * Where a released payout's row leads: the shop order it paid, or the project order, whose page
 * only an install with both products has (editions.md §5 L11; `projectIds` null where it has
 * none). The order lists Seller Hub reads hold the newest orders only, so an order in neither is
 * not guessed at: with project orders in the install it may be either, and the wrong page is not
 * found. Without them every order's release is a shop order's. Null where there is no page: the
 * row is then read, not opened.
 */
export const releaseHref = (
  release: { purpose: string; purposeRef: string },
  shopIds: ReadonlySet<string>,
  projectIds: ReadonlySet<string> | null,
): string | null => {
  const ref = release.purposeRef;
  if (shopIds.has(ref)) return `/seller-orders/${ref}`;
  if (projectIds?.has(ref)) return `/orders/${ref}`;
  return projectIds === null && release.purpose === 'order' ? `/seller-orders/${ref}` : null;
};
