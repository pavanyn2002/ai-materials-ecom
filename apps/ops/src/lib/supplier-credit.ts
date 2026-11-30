// A supplier's own credit as Ops read it beside an order's money (docs/design/supplier-credit.md
// §6, D15; TD-17): the account's and the order's entry's state in words with a badge's tone, and
// the line that says what the order owes the supplier and by when. Ops only read the book: it is
// the supplier's; they never record a payment or change a limit. Pure: tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { rupees } from './money';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type CreditDetail = Json<'/admin/supplier-credit/{accountId}'>;
type Entry = CreditDetail['entries'][number];
type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export const ACCOUNT_STATE: Record<
  CreditDetail['account']['status'],
  { text: string; tone: Tone }
> = {
  active: { text: 'Open', tone: 'success' },
  paused: { text: 'Paused: no new orders', tone: 'warning' },
  closed: { text: 'Closed', tone: 'neutral' },
};

export const STANDING: Record<Entry['standing'], { text: string; tone: Tone }> = {
  not_due: { text: 'Not due yet', tone: 'neutral' },
  due: { text: 'Due', tone: 'info' },
  overdue: { text: 'Overdue', tone: 'danger' },
  disputed: { text: 'Disputed: not due until settled', tone: 'warning' },
  paid: { text: 'Paid to the supplier', tone: 'success' },
  reversed: { text: 'Given back', tone: 'neutral' },
};

/** The order's entry in a line: what it came to, what was paid and given back, and its due day. */
export function entryLine(
  entry: Pick<
    Entry,
    'amountPaise' | 'paidPaise' | 'reversedPaise' | 'owedPaise' | 'dueOn' | 'deliveredOn'
  >,
): string {
  const parts = [
    `${rupees(entry.amountPaise)} on credit`,
    BigInt(entry.paidPaise) > 0n ? `${rupees(entry.paidPaise)} paid` : null,
    BigInt(entry.reversedPaise) > 0n ? `${rupees(entry.reversedPaise)} given back` : null,
    `${rupees(entry.owedPaise)} owed`,
    entry.dueOn
      ? `due ${entry.dueOn}`
      : entry.deliveredOn
        ? `delivered ${entry.deliveredOn}`
        : 'due day set at delivery',
  ].filter((p): p is string => p !== null);
  return parts.join(' · ');
}

/** The account's figures in a line: limit, owed, available and overdue. */
export function accountLine(account: CreditDetail['account']): string {
  return [
    `Limit ${rupees(account.limitPaise)}`,
    `owed ${rupees(account.exposurePaise)}`,
    `available ${rupees(account.availablePaise)}`,
    `overdue ${rupees(account.overduePaise)}`,
    `${account.termsDays} days`,
    account.accepted ? 'terms accepted' : 'terms not accepted',
  ].join(' · ');
}
