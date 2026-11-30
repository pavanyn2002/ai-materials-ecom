// A deposit at checkout and the balance later (docs/design/partial-payments.md §6, D1, D3, D11;
// plan TD-16): whether the checkout page offers a deposit and on what terms, what is paid now
// once an order is placed with one, and an order's balance on its payment panel. core-api works
// out every amount, day and state; these only choose the words and the rows. Pure: tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { someMoney, type OrderPaymentView } from './payment';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type CartDepositView = Ok<'/v1/cart/deposit'>;
export type BalanceView = NonNullable<OrderPaymentView['balance']>;

/** The checkout form's choice that pays a deposit now and each balance later (D1). */
export const DEPOSIT_CHOICE = 'deposit';

/** Whether the checkout form chose a deposit: one way to pay among the others. */
export const isDepositChoice = (form: FormData) => form.get('emi') === DEPOSIT_CHOICE;

/** D1: offered only when core-api says it is ready for this cart. */
export const offerDeposit = <T extends Pick<CartDepositView, 'status'>>(
  cart: T | null,
): cart is T => cart !== null && cart.status === 'ready';

/** Basis points as a percentage in figures: 2000 is "20", 1250 is "12.5". */
export const percentOf = (bps: number) => String(bps / 100);

/** The message key of when each balance falls due, by the rule (D3). */
export const DUE_RULE_KEYS = {
  before_dispatch: 'depositDueBeforeDispatch',
  on_delivery: 'depositDueOnDelivery',
} as const satisfies Record<CartDepositView['balanceDue'], string>;

/** What an open checkout asks for now: its deposit when placed with one, else the whole price. */
export const payNow = (checkout: {
  totals: { payPaise: string };
  deposit?: { payNowPaise: string } | null;
}): string => checkout.deposit?.payNowPaise ?? checkout.totals.payPaise;

/** The message key of each state of a balance (D11). */
export const BALANCE_STATE_KEYS = {
  waiting: 'balanceWaiting',
  due: 'balanceDue',
  overdue: 'balanceOverdue',
  paid: 'balancePaid',
  cancelled: 'balanceCancelled',
} as const satisfies Record<BalanceView['state'], string>;

/** The message key of what a balance's rule means for the goods, while it is owed (D3). */
export const BALANCE_RULE_KEYS = {
  before_dispatch: 'balanceBeforeDispatch',
  on_delivery: 'balanceOnDelivery',
} as const satisfies Record<BalanceView['dueRule'], string>;

/** Whether a balance is still to be paid: not yet paid and not cancelled. */
export const balanceOwed = (balance: Pick<BalanceView, 'state'>) =>
  balance.state !== 'paid' && balance.state !== 'cancelled';

/**
 * The day an owed balance is due: core-api's day, or "after delivery" while the delivery it
 * counts from has not happened; nothing once it is paid or cancelled.
 */
export function balanceDay(
  balance: Pick<BalanceView, 'state' | 'dueRule' | 'dueAt'>,
): { key: 'balanceDueBy'; at: string } | { key: 'balanceDueAfterDelivery' } | null {
  if (!balanceOwed(balance)) return null;
  if (balance.dueAt) return { key: 'balanceDueBy', at: balance.dueAt };
  return balance.dueRule === 'on_delivery' ? { key: 'balanceDueAfterDelivery' } : null;
}

/** A figure's row: its label's message key and its amount. */
export interface FigureRow {
  key: 'paid' | 'allocated' | 'unapplied' | 'refundable' | 'outstanding';
  label: `${FigureRow['key']}Label`;
  paise: string;
}

/**
 * P-I5: paid, held for the order, being returned, refundable and still to pay, each its own row;
 * an amount being returned or still to pay shows only when there is one.
 */
export function figureRows(
  view: Pick<
    OrderPaymentView,
    'paidPaise' | 'allocatedPaise' | 'unappliedPaise' | 'refundablePaise' | 'outstandingPaise'
  >,
): FigureRow[] {
  const rows: FigureRow[] = [
    { key: 'paid', label: 'paidLabel', paise: view.paidPaise },
    { key: 'allocated', label: 'allocatedLabel', paise: view.allocatedPaise },
    { key: 'unapplied', label: 'unappliedLabel', paise: view.unappliedPaise },
    { key: 'refundable', label: 'refundableLabel', paise: view.refundablePaise },
    { key: 'outstanding', label: 'outstandingLabel', paise: view.outstandingPaise },
  ];
  return rows.filter(
    (row) => (row.key !== 'unapplied' && row.key !== 'outstanding') || someMoney(row.paise),
  );
}
