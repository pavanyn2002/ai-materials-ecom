// A supplier's own credit for its business buyers in Seller Hub (docs/design/supplier-credit.md §6,
// D2, D3, D7, D10; TD-17): what each account's and entry's state is called and its tone, what
// buyers owe by age, the forms read into core-api's bodies (rupees as people write them, paise as
// the API takes them; all checked again there), and what a notice or an error code says. The
// supplier is the creditor and records what it received; nothing here moves money. Pure:
// unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { paiseFromRupees } from './format';
import type { Tone } from './orders';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type CreditAccounts = Ok<'/v1/orgs/{orgId}/credit-accounts'>;
export type CreditAccount = CreditAccounts['accounts'][number];
export type CreditDetail = Ok<'/v1/orgs/{orgId}/credit-accounts/{accountId}'>;
export type CreditEntry = CreditDetail['entries'][number];
export type CreditPayment = CreditDetail['payments'][number];
export type CreditOverLimit = CreditDetail['overLimits'][number];
export type MsmeDue = Ok<'/v1/orgs/{orgId}/credit-accounts/msme-dues'>['dues'][number];
type Method = CreditPayment['method'];

const ID = '[0-9A-HJKMNP-TV-Z]{26}';
export const ACCOUNT_ID = new RegExp(`^cca_${ID}$`);
export const ENTRY_ID = new RegExp(`^cce_${ID}$`);
export const PAYMENT_ID = new RegExp(`^ccp_${ID}$`);
export const OVER_LIMIT_ID = new RegExp(`^cco_${ID}$`);
const ORG_ID = new RegExp(`^org_${ID}$`);

/** core-api's bounds: the days to pay, a reason, a payment's reference and note. */
export const TERMS_MIN = 1;
export const TERMS_MAX = 180;
export const REASON_MIN = 3;
export const REASON_MAX = 500;
export const REFERENCE_MAX = 120;

export const creditAccountHref = (accountId: string) => `/credit-accounts/${accountId}`;
/** FG-03: what buyers owe you as a registered MSME. */
export const MSME_DUES_HREF = '/credit-accounts/msme';

/** Today's date in IST, `YYYY-MM-DD`: the latest day a payment may be dated. */
export const istToday = (now = new Date()) =>
  new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);

export const ACCOUNT_STATE: Readonly<
  Record<CreditAccount['status'], { label: string; tone: Tone }>
> = {
  active: { label: 'Open', tone: 'safe' },
  paused: { label: 'Paused', tone: 'waiting' },
  closed: { label: 'Closed', tone: 'done' },
};

export const STANDING: Readonly<Record<CreditEntry['standing'], { label: string; tone: Tone }>> = {
  not_due: { label: 'Not due yet', tone: 'waiting' },
  due: { label: 'Due', tone: 'you' },
  overdue: { label: 'Overdue', tone: 'problem' },
  disputed: { label: 'Disputed: not due until settled', tone: 'waiting' },
  paid: { label: 'Paid', tone: 'done' },
  reversed: { label: 'Given back', tone: 'done' },
};

export const METHODS: readonly { value: Method; label: string }[] = [
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'upi', label: 'UPI' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'cash', label: 'Cash' },
  { value: 'other', label: 'Other' },
];

export const METHOD_TEXT: Readonly<Record<Method, string>> = Object.fromEntries(
  METHODS.map((m) => [m.value, m.label]),
) as Record<Method, string>;

export const OVER_LIMIT_TEXT: Readonly<Record<CreditOverLimit['status'], string>> = {
  asked: 'Waiting for your decision',
  approved: 'Approved',
  refused: 'Refused',
  used: 'Used',
  expired: 'Expired',
  withdrawn: 'Withdrawn by the buyer',
};

/** What the buyers owe the supplier, by age: not yet due, due, overdue and disputed. */
export function owedByAge(entries: readonly CreditEntry[]): {
  notDuePaise: bigint;
  duePaise: bigint;
  overduePaise: bigint;
  disputedPaise: bigint;
} {
  const sum = { notDuePaise: 0n, duePaise: 0n, overduePaise: 0n, disputedPaise: 0n };
  for (const e of entries) {
    const owed = BigInt(e.owedPaise);
    if (owed <= 0n) continue;
    if (e.standing === 'overdue') sum.overduePaise += owed;
    else if (e.standing === 'due') sum.duePaise += owed;
    else if (e.standing === 'disputed') sum.disputedPaise += owed;
    else if (e.standing === 'not_due') sum.notDuePaise += owed;
  }
  return sum;
}

/** Days past an entry's due day on `today` (YYYY-MM-DD); 0 while it is not past. */
export function daysPast(dueOn: string | null, today: string): number {
  if (!dueOn) return 0;
  const days = Math.round((Date.parse(today) - Date.parse(dueOn)) / 86_400_000);
  return days > 0 ? days : 0;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** D2: an account opened or changed: the limit in rupees and the days, each optional on a change. */
export function parseTerms(
  form: FormData,
  opening: boolean,
): Parsed<{ limitPaise?: string; termsDays?: number }> {
  const limitText = text(form, 'limit');
  const daysText = text(form, 'days');
  const limitPaise = limitText ? paiseFromRupees(limitText) : null;
  if (limitText && limitPaise === null) return { ok: false, error: 'limit' };
  const days = daysText ? Number(daysText) : null;
  if (days !== null && (!Number.isInteger(days) || days < TERMS_MIN || days > TERMS_MAX)) {
    return { ok: false, error: 'days' };
  }
  if (opening && limitPaise === null) return { ok: false, error: 'limit' };
  if (!opening && limitPaise === null && days === null) return { ok: false, error: 'nothing' };
  return {
    ok: true,
    value: {
      ...(limitPaise ? { limitPaise } : {}),
      ...(days !== null ? { termsDays: days } : {}),
    },
  };
}

/**
 * FG-03 (msme-payments.md MP1): the "agreed in writing" box. Opening says it either way; a change
 * says it only when the box differs from what the account holds (`currentWritten`), so a pause of
 * an account is not taken for new terms.
 */
export function parseWritten(form: FormData, opening: boolean): boolean | undefined {
  const ticked = text(form, 'written') === 'yes';
  if (opening) return ticked;
  return ticked === (text(form, 'currentWritten') === 'yes') ? undefined : ticked;
}

/** MP1: what the days to pay may be for this account, in words; nothing when not capped. */
export function msmeHint(account: Pick<CreditAccount, 'msmeMaxDays' | 'writtenAgreement'>) {
  if (account.msmeMaxDays === null) return undefined;
  return account.writtenAgreement
    ? `You are a registered MSME: at most ${account.msmeMaxDays} days, as agreed in writing.`
    : `You are a registered MSME: at most ${account.msmeMaxDays} days without a written agreement.`;
}

/** MP6: a buyer's MSME order in words: when it falls due, or how long past the Act's day it is. */
export function msmeDueLine(due: Pick<MsmeDue, 'standing' | 'daysPastDue'>): string {
  switch (due.standing) {
    case 'overdue':
      return `${due.daysPastDue} ${due.daysPastDue === 1 ? 'day' : 'days'} past the day the law allows`;
    case 'due':
      return 'Due today';
    case 'disputed':
      return 'Disputed: not due until settled';
    default:
      return 'Not due yet';
  }
}

/** The business an account is opened for: one of the linked buyers, or its id typed in. */
export function parseBuyer(form: FormData): Parsed<string> {
  const typed = text(form, 'buyerOrgId');
  const chosen = typed || text(form, 'buyer');
  return ORG_ID.test(chosen) ? { ok: true, value: chosen } : { ok: false, error: 'buyer' };
}

/** A reason of core-api's length, or the error to show. */
export function parseReason(form: FormData, name = 'reason'): Parsed<string> {
  const value = text(form, name);
  return value.length >= REASON_MIN && value.length <= REASON_MAX
    ? { ok: true, value }
    : { ok: false, error: 'reason' };
}

/** D10: a payment the supplier received: amount, day, how, its reference and note. */
export function parsePayment(
  form: FormData,
  today: string,
): Parsed<{
  amountPaise: string;
  receivedOn: string;
  method: Method;
  reference?: string;
  note?: string;
}> {
  const amountPaise = paiseFromRupees(text(form, 'amount'));
  if (!amountPaise) return { ok: false, error: 'amount' };
  const receivedOn = text(form, 'receivedOn');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn) || receivedOn > today) {
    return { ok: false, error: 'SUPPLIER_CREDIT_PAYMENT_DAY' };
  }
  const method = text(form, 'method');
  if (!METHODS.some((m) => m.value === method)) return { ok: false, error: 'form' };
  const reference = text(form, 'reference');
  const note = text(form, 'note');
  if (reference.length > REFERENCE_MAX || note.length > REASON_MAX) {
    return { ok: false, error: 'form' };
  }
  return {
    ok: true,
    value: {
      amountPaise,
      receivedOn,
      method: method as Method,
      ...(reference ? { reference } : {}),
      ...(note ? { note } : {}),
    },
  };
}

const NOTICES: Readonly<Record<string, string>> = {
  offered: 'Credit is on offer. Open an account for each business you give credit to.',
  withdrawn_offer:
    'Credit is off. No new order is placed on it; what buyers owe stays owed and shows here.',
  opened: 'Account opened. The business accepts its terms before its first order on credit.',
  changed: 'Saved. A new limit or days waits for the business to accept it again.',
  recorded: 'Payment recorded and applied to the oldest orders due first.',
  reversed: 'Payment reversed. What it paid is owed again.',
  approved: 'Approved. The business may place this one order above the limit for a while.',
  refused: 'Refused. The business pays another way, or within the limit.',
};

const ERRORS: Readonly<Record<string, string>> = {
  form: 'That did not work. Open the page again.',
  owners_only: 'Only an owner of your business may do this.',
  limit: 'Type the limit in rupees, above zero.',
  days: `The days to pay are ${TERMS_MIN} to ${TERMS_MAX}.`,
  nothing: 'Change the limit, the days or the state.',
  buyer: 'Choose a business you supply, or type its business ID (org_…).',
  reason: `Give a reason of ${REASON_MIN} to ${REASON_MAX} characters.`,
  amount: 'Type the amount received in rupees, above zero.',
  SUPPLIER_CREDIT_UNAVAILABLE: 'Supplier credit is not on offer yet. Ask us to switch it on.',
  SUPPLIER_CREDIT_BUYER_UNVERIFIED: 'Credit is opened for a verified business only.',
  SUPPLIER_CREDIT_LIMIT: 'That limit is above what one account may be given.',
  SUPPLIER_CREDIT_TERMS_DAYS: `The days to pay are ${TERMS_MIN} to ${TERMS_MAX}.`,
  SUPPLIER_CREDIT_MSME_DAYS:
    'As a registered MSME you may give buyers only the days the law allows: fewer without a written agreement. Lower the days, or tick that they are agreed in writing.',
  SUPPLIER_CREDIT_EXISTS: 'This business already has an account with you.',
  SUPPLIER_CREDIT_CLOSED: 'This account is closed.',
  SUPPLIER_CREDIT_OPS_HOLD:
    'Our team paused this account. Contact us to lift the pause; you cannot lift it here.',
  SUPPLIER_CREDIT_PAUSE_REASON: 'Say why you pause the account.',
  SUPPLIER_CREDIT_PAYMENT_DAY: 'A payment is dated today or a day in the past year, never ahead.',
  SUPPLIER_CREDIT_PAYMENT_AMOUNT: 'Type the amount received in rupees, above zero.',
  SUPPLIER_CREDIT_ALLOCATION: 'The payment cannot be applied as named.',
  SUPPLIER_CREDIT_DECIDER: 'Another member of your business decides orders over the limit.',
  SUPPLIER_CREDIT_APPROVAL_STATE: 'That request was already answered or withdrawn.',
  SUPPLIER_CREDIT_BUYER: 'That is not a business you can give credit to.',
  IDEMPOTENCY_KEY_REQUIRED: 'That did not work. Open the page again.',
  FORBIDDEN: 'Only members who manage your business’s money may do this.',
};

/** A notice's words; undefined for a code we did not write. */
export const noticeOf = (code: string | undefined): string | undefined =>
  code && Object.hasOwn(NOTICES, code) ? NOTICES[code] : undefined;

/** An error's words; an unknown code gets the generic text, no code nothing. */
export const errorOf = (code: string | undefined): string | undefined =>
  code ? (Object.hasOwn(ERRORS, code) ? ERRORS[code] : 'That did not work. Try again.') : undefined;
