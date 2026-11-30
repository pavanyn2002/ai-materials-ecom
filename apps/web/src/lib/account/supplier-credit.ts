// A supplier's own credit on the web (docs/design/supplier-credit.md §6; TD-17): what the
// checkout offers of it for this cart (buy on credit, accept the terms, ask the supplier to approve
// an order above the limit, or why not), the links of the business's credit pages, each entry's
// standing as a tone and words, and the forms read into core-api's bodies. The supplier is the
// creditor: nothing here is collected or lent by the platform. core-api decides again, under the
// account's lock, everything the page offers. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { tradeSupplierCredit } from '../../i18n/messages/trade-supplier-credit';
import type { Tone } from './format';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type CartSupplierCredit = Ok<'/v1/cart/supplier-credit'>;
export type CreditAccount = Ok<'/v1/orgs/{orgId}/supplier-credit'>['accounts'][number];
export type CreditDetail = Ok<'/v1/orgs/{orgId}/supplier-credit/{accountId}'>;
export type CreditEntry = CreditDetail['entries'][number];
export type CreditPayment = CreditDetail['payments'][number];
export type CreditOverLimit = CreditDetail['overLimits'][number];
export type Standing = CreditEntry['standing'];
/** A message of the supplier-credit catalogue. */
type MessageKey = Extract<keyof (typeof tradeSupplierCredit)['en'], string>;

const ID = '[0-9A-HJKMNP-TV-Z]{26}';
export const ACCOUNT_ID = new RegExp(`^cca_${ID}$`);
export const OVER_LIMIT_ID = new RegExp(`^cco_${ID}$`);
export const PAYMENT_ID = new RegExp(`^ccp_${ID}$`);

/** core-api's bounds on a buyer's note to the supplier and on a flag's reason. */
export const NOTE_MIN = 3;
export const NOTE_MAX = 500;

/** The checkout form's choice that places the order on the supplier's credit (D4). */
export const SUPPLIER_CREDIT_CHOICE = 'supplier_credit';

/** Whether the checkout form chose the supplier's credit. */
export const isSupplierCreditChoice = (form: FormData) =>
  form.get('emi') === SUPPLIER_CREDIT_CHOICE;

const forOrg = (orgId: string) => new URLSearchParams({ for: orgId }).toString();
/** The business's credit accounts with its suppliers, and one of them. */
export const supplierCreditHref = (orgId: string) => `/account/purchases/credit?${forOrg(orgId)}`;
export const supplierCreditAccountHref = (orgId: string, accountId: string) =>
  `/account/purchases/credit/${accountId}?${forOrg(orgId)}`;

/** What the checkout shows of the supplier's credit for this cart. */
export type CreditOffer =
  | { kind: 'none' }
  /** The session is not the business's, or its role does not place its purchases. */
  | { kind: 'act' }
  | { kind: 'paused' | 'overdue'; accountId: string; supplierOrgId: string }
  /** Q7: the terms in force wait for the buyer's acceptance. */
  | {
      kind: 'terms';
      accountId: string;
      supplierOrgId: string;
      limitPaise: string;
      termsDays: number;
    }
  /** Ready: the order fits what is available, or a usable approval covers it. */
  | {
      kind: 'offer';
      accountId: string;
      supplierOrgId: string;
      availablePaise: string;
      termsDays: number;
      overLimitId: string | null;
    }
  /** Over the limit, with what may be done about it (D7). */
  | {
      kind: 'over';
      accountId: string;
      supplierOrgId: string;
      availablePaise: string;
      payPaise: string;
      /** The supplier decides orders over the limit at all. */
      mayAsk: boolean;
      /** A request already waiting for the supplier's answer. */
      asked: CreditOverLimit | null;
    };

const paise = (value: string | null | undefined): bigint | null => {
  if (!value) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
};

/** D7: an approval this checkout may use: approved, not expired, for at least what it costs. */
export function usableApproval(
  approvals: readonly CreditOverLimit[],
  payPaise: bigint,
  now: Date,
): CreditOverLimit | null {
  return (
    approvals.find(
      (o) =>
        o.status === 'approved' &&
        o.expiresAt !== null &&
        Date.parse(o.expiresAt) > now.getTime() &&
        (paise(o.amountPaise) ?? 0n) >= payPaise,
    ) ?? null
  );
}

/**
 * D4, D5, D7, D9, Q7: what the checkout offers of the cart's one supplier's credit, from core-api's
 * answer for the cart, what the order costs and the account's approvals (read only when it is over
 * the limit). A cart for oneself, of several suppliers, or with no account offers nothing.
 */
export function creditOffer(
  cart: CartSupplierCredit | null | undefined,
  payPaise: string | null | undefined,
  approvals: readonly CreditOverLimit[],
  now: Date,
): CreditOffer {
  if (!cart) return { kind: 'none' };
  if (cart.status === 'not_allowed') return { kind: 'act' };
  const { accountId, supplierOrgId } = cart;
  if (!accountId || !supplierOrgId) return { kind: 'none' };
  const at = { accountId, supplierOrgId };
  switch (cart.status) {
    case 'paused':
    case 'overdue':
      return { kind: cart.status, ...at };
    case 'terms':
      return cart.limitPaise !== null && cart.termsDays !== null
        ? { kind: 'terms', ...at, limitPaise: cart.limitPaise, termsDays: cart.termsDays }
        : { kind: 'none' };
    case 'ready':
      break;
    default:
      return { kind: 'none' };
  }
  const pay = paise(payPaise);
  const available = paise(cart.availablePaise);
  if (pay === null || available === null || cart.termsDays === null) return { kind: 'none' };
  const termsDays = cart.termsDays;
  if (available >= pay) {
    return {
      kind: 'offer',
      ...at,
      availablePaise: String(available),
      termsDays,
      overLimitId: null,
    };
  }
  const approval = usableApproval(approvals, pay, now);
  if (approval) {
    return {
      kind: 'offer',
      ...at,
      availablePaise: String(available),
      termsDays,
      overLimitId: approval.id,
    };
  }
  return {
    kind: 'over',
    ...at,
    availablePaise: String(available),
    payPaise: String(pay),
    mayAsk: cart.mayAsk,
    asked: approvals.find((o) => o.status === 'asked') ?? null,
  };
}

/** Whether the checkout must read the account's approvals: ready, and over what is available. */
export function needsApprovals(
  cart: CartSupplierCredit | null | undefined,
  payPaise: string | null | undefined,
): boolean {
  if (!cart || cart.status !== 'ready' || !cart.accountId) return false;
  const pay = paise(payPaise);
  const available = paise(cart.availablePaise);
  return pay !== null && available !== null && available < pay;
}

/** The message key and tone of an entry's standing on the day core-api read it. */
export const STANDING = {
  not_due: { key: 'standing.not_due', tone: 'neutral' },
  due: { key: 'standing.due', tone: 'waiting' },
  overdue: { key: 'standing.overdue', tone: 'problem' },
  disputed: { key: 'standing.disputed', tone: 'waiting' },
  paid: { key: 'standing.paid', tone: 'done' },
  reversed: { key: 'standing.reversed', tone: 'done' },
} as const satisfies Record<Standing, { key: MessageKey; tone: Tone }>;

/** The message key and tone of an account's status. */
export const ACCOUNT_STATUS = {
  active: { key: 'status.active', tone: 'safe' },
  paused: { key: 'status.paused', tone: 'waiting' },
  closed: { key: 'status.closed', tone: 'done' },
} as const satisfies Record<CreditAccount['status'], { key: MessageKey; tone: Tone }>;

/** The message key of each way the supplier says it was paid. */
export const METHOD_KEYS = {
  bank_transfer: 'method.bank_transfer',
  upi: 'method.upi',
  cheque: 'method.cheque',
  cash: 'method.cash',
  other: 'method.other',
} as const satisfies Record<CreditPayment['method'], MessageKey>;

/** The message key of an over-limit request's state. */
export const OVER_LIMIT_KEYS = {
  asked: 'overLimit.asked',
  approved: 'overLimit.approved',
  refused: 'overLimit.refused',
  used: 'overLimit.used',
  expired: 'overLimit.expired',
  withdrawn: 'overLimit.withdrawn',
} as const satisfies Record<CreditOverLimit['status'], MessageKey>;

/** Whether an entry is still open: something is owed on it. */
export const isOpenEntry = (e: Pick<CreditEntry, 'owedPaise'>) => (paise(e.owedPaise) ?? 0n) > 0n;

/** A buyer may say a recorded payment is not theirs, once (D10). */
export const mayFlag = (p: Pick<CreditPayment, 'status' | 'flaggedAt'>) =>
  p.status === 'recorded' && p.flaggedAt === null;

/** A buyer may withdraw a request still waiting or approved and unused. */
export const mayWithdraw = (o: Pick<CreditOverLimit, 'status'>) =>
  o.status === 'asked' || o.status === 'approved';

/** A note typed by the buyer: trimmed, within core-api's bounds, or none when empty. */
export function noteOf(
  form: FormData,
  name = 'note',
): { ok: true; value: string | null } | { ok: false } {
  const value = String(form.get(name) ?? '').trim();
  if (!value) return { ok: true, value: null };
  return value.length >= NOTE_MIN && value.length <= NOTE_MAX ? { ok: true, value } : { ok: false };
}

/** The supplier's name as the cart's lines carry it; null when none does. */
export const supplierNameOf = (
  lines: readonly { sellerOrgId: string | null; sellerName: string | null }[],
  supplierOrgId: string,
): string | null => lines.find((l) => l.sellerOrgId === supplierOrgId)?.sellerName ?? null;

/** A notice a credit form wrote (`notice.*`), in words; nothing for any other code. */
export function creditNoticeOf(code: string | undefined, locale: Locale): string | undefined {
  const key = `notice.${code}`;
  return code && hasKey(tradeSupplierCredit, key)
    ? translator(locale, tradeSupplierCredit)(key)
    : undefined;
}

/** An order on the supplier's credit, as its payment view carries it (TD-12). */
export interface OrderCredit {
  standing: Standing;
  owedPaise: string;
  dueOn: string | null;
}

/**
 * TD-12: the message key of an order on credit in its payment panel, in place of "paid": owed
 * and due on its day, overdue, not yet delivered, disputed, paid to the supplier or given back.
 */
export function orderCreditKey(credit: OrderCredit): MessageKey {
  switch (credit.standing) {
    case 'paid':
      return 'payment.paid';
    case 'reversed':
      return 'payment.reversed';
    case 'disputed':
      return 'payment.disputed';
    case 'overdue':
      return credit.dueOn ? 'payment.overdue' : 'payment.owed';
    default:
      return credit.dueOn ? 'payment.owed' : 'payment.notDelivered';
  }
}

// ---------------------------------------------------------------------------------------------
// The account's statement (§12): what the business owed the supplier month by month.

export type CreditBook = Ok<'/v1/orgs/{orgId}/supplier-credit/{accountId}/statement'>;
export type BookKind = CreditBook['lines'][number]['kind'];

/** The kinds in the order the summary lists them: what adds, then what takes away. */
export const BOOK_KINDS: readonly BookKind[] = ['drawn', 'payment_reversed', 'given_back', 'paid'];

/** The message key of each kind's total in the summary. */
export const BOOK_KIND_KEYS = {
  drawn: 'book.kind.drawn',
  payment_reversed: 'book.kind.payment_reversed',
  given_back: 'book.kind.given_back',
  paid: 'book.kind.paid',
} as const satisfies Record<BookKind, MessageKey>;

/** The message key of one movement on its line. */
export const BOOK_LINE_KEYS = {
  drawn: 'book.line.drawn',
  payment_reversed: 'book.line.payment_reversed',
  given_back: 'book.line.given_back',
  paid: 'book.line.paid',
} as const satisfies Record<BookKind, MessageKey>;

/**
 * A balance as words: what the business owes the supplier, what the supplier owes it (paid
 * ahead), or nothing; the amount always as a positive figure.
 */
export function bookBalance(balancePaise: string): {
  key: 'book.youOwe' | 'book.paidAhead' | 'book.nothingOwed';
  amountPaise: string;
} {
  const value = BigInt(balancePaise);
  if (value === 0n) return { key: 'book.nothingOwed', amountPaise: '0' };
  return value > 0n
    ? { key: 'book.youOwe', amountPaise: String(value) }
    : { key: 'book.paidAhead', amountPaise: String(-value) };
}

/** The sum a reader can check: the opening and each kind's total make the closing balance. */
export function bookReconciles(
  s: Pick<CreditBook, 'openingPaise' | 'totals' | 'closingPaise'>,
): boolean {
  const moved = BOOK_KINDS.reduce((acc, k) => acc + BigInt(s.totals[k]), 0n);
  return BigInt(s.openingPaise) + moved === BigInt(s.closingPaise);
}
