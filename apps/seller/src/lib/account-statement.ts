// The supplier's account statement in Seller Hub (docs/design/supplier-statements.md S1 to S7;
// plan TD-18): what is kept for the supplier's orders at the start and end of a period, each
// kind of entry in words with its sign, what the closing balance is made of, what is owed back
// (shown, never deducted), the breaks, and the CSV. core-api works it all out; these only choose
// the words. Pure: tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { istDateTime, rupeesPlain, text, toCsv } from './csv';
import { day, rupees } from './format';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type AccountStatement = Ok<'/v1/orgs/{orgId}/supplier-account/statement'>;
export type EntryKind = AccountStatement['lines'][number]['kind'];
type Break = AccountStatement['breaks'][number];

/** The kinds in the order a statement lists them: what adds, then what takes away. */
export const ENTRY_KINDS: readonly EntryKind[] = [
  'sale',
  'refund',
  'freight',
  'commission',
  'tds',
  'tcs',
  'withholding',
  'payout',
];

export const KIND_TEXT: Record<EntryKind, string> = {
  sale: 'Orders paid',
  refund: 'Refunds to buyers',
  freight: 'Delivery charges (ours, paid by the buyer)',
  commission: 'Commission with GST',
  tds: 'TDS',
  tcs: 'TCS',
  withholding: 'Other deductions',
  payout: 'Paid to your bank',
};

/** One entry's kind in the entries' list. */
export const LINE_TEXT: Record<EntryKind, string> = {
  sale: 'Order paid',
  refund: 'Refund to the buyer',
  freight: 'Delivery charge kept by us',
  commission: 'Commission with GST',
  tds: 'TDS deducted',
  tcs: 'TCS collected',
  withholding: 'Deduction',
  payout: 'Paid to your bank',
};

export const BREAK_TEXT: Record<Break['kind'], string> = {
  unexplained_balance: 'An order is settled, yet a balance is left on it',
  release_mismatch: 'A payout does not add up to what the order’s release left you',
  refund_total: 'The refunds recorded on an order differ from the refunds paid',
  payment_check: 'Our check of this order’s money found something to settle',
};

/** A break in a sentence, with its amount when it has one. */
export function breakLine(b: Break): string {
  const amount = b.amountPaise === null ? '' : `: ${rupees(b.amountPaise)}`;
  const since = b.since ? ` (since ${day(b.since)})` : '';
  return `${BREAK_TEXT[b.kind]}${amount}${since}`;
}

/** How fresh the account is: the oldest reading among open orders, and orders not read yet. */
export function freshnessText(s: Pick<AccountStatement, 'asOf' | 'unposted'>): string {
  const read = s.asOf
    ? `Read from our payment records up to ${istDateTime(s.asOf)} IST.`
    : 'Every order on it is settled.';
  return s.unposted > 0
    ? `${read} ${s.unposted} paid ${s.unposted === 1 ? 'order is' : 'orders are'} not on it yet; they appear within the hour.`
    : read;
}

/** The sum the statement must keep: opening and every kind's total make the closing balance. */
export function reconciles(s: Pick<AccountStatement, 'openingPaise' | 'totals' | 'closingPaise'>) {
  const moved = ENTRY_KINDS.reduce((acc, k) => acc + BigInt(s.totals[k]), 0n);
  return BigInt(s.openingPaise) + moved === BigInt(s.closingPaise);
}

/** The statement as CSV in rupees: the summary, the origins, then every entry listed. */
export function accountStatementCsv(s: AccountStatement): string {
  return toCsv([
    ['Statement', 'From', 'To'].map(text),
    [text('What we keep for your orders'), text(s.from), text(s.to)],
    [],
    ['Summary', 'Rupees'].map(text),
    [text('Opening balance'), rupeesPlain(s.openingPaise)],
    ...ENTRY_KINDS.map((k) => [text(KIND_TEXT[k]), rupeesPlain(s.totals[k])]),
    [text('Closing balance'), rupeesPlain(s.closingPaise)],
    [text('of which held for orders not yet released'), rupeesPlain(s.closing.heldPaise)],
    [text('of which released, waiting for a payout'), rupeesPlain(s.closing.awaitingPayoutPaise)],
    [text('of which unexplained'), rupeesPlain(s.closing.unexplainedPaise)],
    [text('You owe back (not deducted)'), rupeesPlain(s.owedBack.closingPaise)],
    [text('Net position'), rupeesPlain(s.netPositionPaise)],
    [],
    ['Pickup address', 'Opening', ...ENTRY_KINDS.map((k) => KIND_TEXT[k]), 'Closing'].map(text),
    ...s.byOrigin.map((o) => [
      text(o.name ?? 'No pickup address'),
      rupeesPlain(o.openingPaise),
      ...ENTRY_KINDS.map((k) => rupeesPlain(o.totals[k])),
      rupeesPlain(o.closingPaise),
    ]),
    [],
    ['When (IST)', 'Entry', 'Order', 'Record', 'Rupees'].map(text),
    ...s.lines.map((l) => [
      text(istDateTime(l.occurredAt)),
      text(LINE_TEXT[l.kind]),
      text(l.orderId),
      text(l.ref),
      rupeesPlain(l.amountPaise),
    ]),
    ...(s.linesOmitted > 0
      ? [[text(`${s.linesOmitted} more entries are in the totals; ask for a shorter period.`)]]
      : []),
  ]);
}
