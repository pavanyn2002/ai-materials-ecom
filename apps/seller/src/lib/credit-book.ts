// The credit book in Seller Hub (docs/design/supplier-credit.md §12; TD-17): what a business owes
// you on your credit, month by month, each movement in words with its running balance, and the
// book's section of your statement by buyer. core-api works out every figure; these choose the
// words and check the sum a reader can check. Nothing here moves money. Pure: tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { rupees } from './format';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type CreditBookStatement = Ok<'/v1/orgs/{orgId}/credit-accounts/{accountId}/statement'>;
export type BookKind = CreditBookStatement['lines'][number]['kind'];
export type BookLine = CreditBookStatement['lines'][number];
type SupplierStatement = Ok<'/v1/orgs/{orgId}/supplier-account/statement'>;
export type SupplierCreditBook = NonNullable<SupplierStatement['credit']>;

/** The kinds in the order a statement lists them: what adds, then what takes away. */
export const BOOK_KINDS: readonly BookKind[] = ['drawn', 'payment_reversed', 'given_back', 'paid'];

export const BOOK_KIND_TEXT: Record<BookKind, string> = {
  drawn: 'Ordered on your credit',
  payment_reversed: 'Payments you reversed',
  given_back: 'Given back (refunds and cancellations)',
  paid: 'Paid to you',
};

/** One movement in the lines' list. */
export const BOOK_LINE_TEXT: Record<BookKind, string> = {
  drawn: 'Order placed on credit',
  payment_reversed: 'Payment reversed',
  given_back: 'Given back on the order',
  paid: 'Payment received',
};

/** A balance in a sentence: owed to you, or paid ahead (you owe the business). */
export function balanceText(paise: string, buyer: string): string {
  const value = BigInt(paise);
  if (value === 0n) return `${buyer} owes you nothing`;
  return value > 0n
    ? `${buyer} owes you ${rupees(value)}`
    : `You owe ${buyer} ${rupees(-value)} (paid ahead)`;
}

/** The sum the book must keep: the opening and each kind's total make the closing balance. */
export function bookReconciles(
  s: Pick<CreditBookStatement, 'openingPaise' | 'totals' | 'closingPaise'>,
): boolean {
  const moved = BOOK_KINDS.reduce((acc, k) => acc + BigInt(s.totals[k]), 0n);
  return BigInt(s.openingPaise) + moved === BigInt(s.closingPaise);
}

/** Whether a period's book has anything to show: a balance or a movement. */
export const bookHasAnything = (
  s: Pick<CreditBookStatement, 'openingPaise' | 'totals' | 'closingPaise'>,
): boolean =>
  BigInt(s.openingPaise) !== 0n ||
  BigInt(s.closingPaise) !== 0n ||
  BOOK_KINDS.some((k) => BigInt(s.totals[k]) !== 0n);
