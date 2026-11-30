// A material order paid by bank transfer (docs/design/material-bank-transfer.md §6; plan
// TD-13): whether the checkout page offers it, and the order's transfer page built from core-api's
// verified view. The account is shown only as core-api answered it, only while the order waits,
// and never from the URL or a cache; details that are not well formed show nothing, as the
// milestone's transfer does (bank-transfer.ts).
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { moment } from './format';
import type { TransferView } from './bank-transfer';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type CheckoutTransferView = Ok<'/v1/checkouts/{id}/bank-transfer'>;
export type CartTransferView = Ok<'/v1/cart/bank-transfer'>;
type Credit = CheckoutTransferView['credits'][number];

/** The checkout form's choice that pays the order by bank transfer (T1). */
export const TRANSFER_CHOICE = 'bank_transfer';

/** Whether the checkout form chose a bank transfer. */
export const isTransferChoice = (form: FormData) => form.get('emi') === TRANSFER_CHOICE;

/** The order's transfer page. */
export const transferPath = (checkoutId: string) => `/account/orders/${checkoutId}/transfer`;

/** T2: offered when core-api says it is ready for this cart and the order reaches its minimum. */
export function offerTransfer(
  cart: Pick<CartTransferView, 'status' | 'minPaise'> | null,
  payPaise: string | undefined,
): boolean {
  if (!cart || cart.status !== 'ready' || payPaise === undefined) return false;
  try {
    return BigInt(payPaise) >= BigInt(cart.minPaise);
  } catch {
    return false;
  }
}

/** The message key of what became of each transfer received (T12). */
export const CREDIT_OUTCOME_KEYS = {
  funded: 'creditFunded',
  excess: 'creditExcess',
  short: 'creditShort',
  late: 'creditLate',
  duplicate: 'creditDuplicate',
  returned: 'creditReturned',
} as const satisfies Record<Credit['outcome'], string>;

/** The message key of why no account is shown while the order waits (T5). */
export const PROBLEM_KEYS = {
  unverified: 'unverified',
} as const satisfies Record<NonNullable<CheckoutTransferView['problem']>, string>;

const ACCOUNT = /^[0-9A-Z]{6,40}$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const UPI = /^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/;

const paise = (value: string): bigint | null => {
  try {
    const n = BigInt(value);
    return n > 0n ? n : null;
  } catch {
    return null;
  }
};

/**
 * T5: the milestone's transfer panel for an order waiting for its transfer, from core-api's
 * verified account; null once paid or lapsed, without verified details, or with details that are
 * not well formed.
 */
export function transferPanelOf(view: CheckoutTransferView): TransferView | null {
  const { account } = view;
  const amount = paise(view.payPaise);
  if (view.status !== 'waiting' || !account || amount === null) return null;
  const name = account.beneficiaryName.trim();
  if (!name || name.length > 140 || !ACCOUNT.test(account.accountNumber)) return null;
  if (!IFSC.test(account.ifsc)) return null;
  const upi =
    account.upiId &&
    account.upiQr &&
    UPI.test(account.upiId) &&
    account.upiQr.startsWith('upi://pay?')
      ? { upiId: account.upiId, upiQr: account.upiQr }
      : {};
  return {
    details: {
      beneficiaryName: name,
      accountNumber: account.accountNumber,
      ifsc: account.ifsc,
      ...upi,
    },
    escrow: false,
    state: 'waiting',
    amountPaise: amount,
    paidPaise: 0n,
    duePaise: amount,
    closesAt: view.closesAt,
    closesAtText: moment(view.closesAt),
  };
}
