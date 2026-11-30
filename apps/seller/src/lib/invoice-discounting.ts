// Invoice discounting in Seller Hub (docs/design/lender-financing.md §3 to §6, L1 to L8; TX-05
// screens): what a request's and a consent's state is called and its tone, whose decision it was
// (the lender's, never ours: we are its lending service provider), why an invoice may not be
// offered, the fields a consent shares in words, what an owner may do on a request, the key fact
// statement's charges, and the forms read into core-api's bodies (the consent ticked to the version
// shown, the KFS accepted by its version). Nothing here lends or moves money: the advance and its
// repayment are between the supplier's and the lender's own bank accounts. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { day, rupees } from './format';
import type { Tone } from './orders';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type Overview = Ok<'/v1/orgs/{orgId}/invoice-discounting'>;
export type Invoice = Overview['invoices'][number];
export type DiscountRequest = Overview['requests'][number];
export type RequestDetail = Ok<'/v1/orgs/{orgId}/invoice-discounting/requests/{requestId}'>;
export type Kfs = NonNullable<RequestDetail['kfs']>;
export type ConsentState = DiscountRequest['consent']['state'];
type Status = DiscountRequest['status'];
type Problem = Invoice['problems'][number];
type Field = Overview['consent']['fields'][number];

const ID = '[0-9A-HJKMNP-TV-Z]{26}';
export const REQUEST_ID = new RegExp(`^fir_${ID}$`);
export const CONSENT_ID = new RegExp(`^fcn_${ID}$`);
export const ORDER_ID = new RegExp(`^mto_${ID}$`);

export const HOME = '/invoice-discounting';
export const requestHref = (requestId: string) => `${HOME}/${requestId}`;
export const askHref = (orderId: string) => `${HOME}/ask/${orderId}`;

/** A request's state in words; the lender's moves are named as the lender's (RBI's Directions). */
export const STATUS: Readonly<Record<Status, { label: string; tone: Tone }>> = {
  submitted: { label: 'Sent: the lender is deciding', tone: 'waiting' },
  approved: { label: 'Offer from the lender: read and decide', tone: 'you' },
  accepted: { label: 'Accepted: the lender pays next', tone: 'waiting' },
  disbursed: { label: 'Paid by the lender: repay it by the day in its terms', tone: 'safe' },
  closed: { label: 'Settled with the lender', tone: 'done' },
  declined: { label: 'Declined', tone: 'problem' },
  withdrawn: { label: 'Withdrawn', tone: 'done' },
  expired: { label: 'Offer expired', tone: 'done' },
};

export const CONSENT_STATE: Readonly<Record<ConsentState, { label: string; tone: Tone }>> = {
  standing: { label: 'Consent in force', tone: 'safe' },
  revoked: { label: 'Consent revoked', tone: 'done' },
  ended: { label: 'Consent ended', tone: 'done' },
};

/** What each consented field sends, in the owner's words (§4). */
export const FIELD_TEXT: Readonly<Record<Field, string>> = {
  phone: 'Your verified mobile number',
  invoice: 'This invoice’s number, date and amount with GST',
  release: 'The day the payment held for it is due to be paid out to you',
  business_tenure: 'How long your business has been verified with us',
  status_updates:
    'While the consent stands: when that payment is paid out, refunded, claimed or returned',
};

/** E2 to E9: why an invoice may not be offered now. */
export const PROBLEM_TEXT: Readonly<Record<Problem, string>> = {
  INVOICE_NOT_DELIVERED: 'Not delivered yet, or claimed or returned',
  INVOICE_NOT_ISSUED: 'Its invoice is not issued yet',
  INVOICE_NOT_ESCROWED: 'Its payment is not held at the payment aggregator',
  INVOICE_BALANCE_DUE: 'The buyer still owes a balance on it',
  INVOICE_MATCH_HOLD: 'Matching holds its payout',
  INVOICE_AMOUNT: 'Its amount is outside what may be offered',
  INVOICE_RELEASING: 'Its payment is paid out too soon',
  FINANCING_OPEN: 'A request is already open on it',
  FINANCING_LIMIT: 'Your open requests are at their limit',
};

const OPEN: readonly Status[] = ['submitted', 'approved', 'accepted', 'disbursed'];
export const isOpen = (status: Status) => OPEN.includes(status);

/** The lender's name: its KFS's, else the configured one's, else its key. */
export const lenderOf = (
  request: { lender: string; kfs?: Kfs | null },
  configured: string | null | undefined,
): string => request.kfs?.lender ?? configured ?? request.lender;

/** The decision in a line, always as the lender's (L4: a KFS we could not show is ours). */
export function decisionLine(
  request: Pick<DiscountRequest, 'status' | 'declineReason'>,
  lender: string,
): string | null {
  if (request.status !== 'declined') return null;
  return request.declineReason
    ? `${lender} declined: ${request.declineReason}`
    : `${lender} declined the request.`;
}

/** What an owner may do on a request: accept an offer, withdraw before the lender pays, revoke. */
export function ownerMoves(
  request: Pick<RequestDetail, 'status' | 'kfs' | 'offerExpiresAt'> & {
    consent: { state: ConsentState };
  },
  isOwner: boolean,
  now = new Date(),
): { accept: boolean; withdraw: boolean; revoke: boolean } {
  if (!isOwner) return { accept: false, withdraw: false, revoke: false };
  const live =
    request.offerExpiresAt === null || Date.parse(request.offerExpiresAt) > now.getTime();
  return {
    accept: request.status === 'approved' && request.kfs !== null && live,
    withdraw: ['submitted', 'approved', 'accepted'].includes(request.status),
    revoke: request.consent.state === 'standing',
  };
}

/** The lender's charges in all: discount, processing fee and its GST (the KFS's own figures). */
export const kfsCharges = (kfs: Kfs): bigint =>
  BigInt(kfs.discountChargePaise) +
  BigInt(kfs.processingFeePaise) +
  BigInt(kfs.processingFeeGstPaise);

/** An APR in basis points as a percentage: 1800 → "18%", 1250 → "12.5%". */
export const aprText = (bps: number): string => `${Number((bps / 100).toFixed(2))}%`;

/** The KFS's lines, in the order a person reads them before accepting. */
export function kfsLines(kfs: Kfs): { key: string; label: string; value: string }[] {
  return [
    { key: 'lender', label: 'Lender', value: kfs.lender },
    { key: 'invoice', label: 'Invoice amount', value: rupees(kfs.invoicePaise) },
    { key: 'advance', label: 'Advance the lender pays you', value: rupees(kfs.advancePaise) },
    { key: 'discount', label: 'Discount charge', value: rupees(kfs.discountChargePaise) },
    { key: 'fee', label: 'Processing fee', value: rupees(kfs.processingFeePaise) },
    { key: 'gst', label: 'GST on the fee', value: rupees(kfs.processingFeeGstPaise) },
    { key: 'charges', label: 'Charges in all', value: rupees(kfsCharges(kfs)) },
    { key: 'apr', label: 'Annual percentage rate (APR)', value: aprText(kfs.aprBps) },
    { key: 'repay', label: 'Repay the lender by', value: day(`${kfs.repayOn}T00:00:00+05:30`) },
    {
      key: 'recourse',
      label: 'If the buyer’s payment is refunded',
      value: kfs.withRecourse
        ? 'With recourse: you still repay the lender'
        : 'Without recourse: the lender bears it',
    },
    {
      key: 'cooling',
      label: 'Cooling-off',
      value: `${kfs.coolingOffDays} ${kfs.coolingOffDays === 1 ? 'day' : 'days'} after it pays, to exit with the lender`,
    },
    { key: 'grievance', label: 'Grievance officer', value: kfs.grievanceOfficer },
  ];
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const VERSION = /^[A-Za-z0-9._:-]{1,40}$/;

/** L1: an ask for one invoice, the consent ticked to the version shown. */
export function parseAsk(
  form: FormData,
): Parsed<{ orderId: string; consent: { accepted: true; version: string } }> {
  const orderId = text(form, 'orderId');
  const version = text(form, 'consentVersion');
  if (!ORDER_ID.test(orderId) || !VERSION.test(version)) return { ok: false, error: 'form' };
  if (text(form, 'consent') !== 'yes') return { ok: false, error: 'consent_required' };
  return { ok: true, value: { orderId, consent: { accepted: true, version } } };
}

/** L4: an offer accepted by the KFS version shown, its reading confirmed. */
export function parseAccept(form: FormData): Parsed<{ requestId: string; kfsVersion: string }> {
  const requestId = text(form, 'requestId');
  const kfsVersion = text(form, 'kfsVersion');
  if (!REQUEST_ID.test(requestId) || !VERSION.test(kfsVersion)) return { ok: false, error: 'form' };
  if (text(form, 'read') !== 'yes') return { ok: false, error: 'kfs_unread' };
  return { ok: true, value: { requestId, kfsVersion } };
}

const NOTICES: Readonly<Record<string, string>> = {
  asked: 'Sent to the lender with your consent. It decides; its answer shows here.',
  accepted: 'Accepted. The lender is told and pays the advance into your own bank account.',
  withdrawn: 'Withdrawn. The lender is told; nothing more is sent about this invoice.',
  revoked:
    'Consent revoked. Nothing more is sent to the lender, and a request it has not paid is withdrawn.',
};

const ERRORS: Readonly<Record<string, string>> = {
  form: 'That did not work. Open the page again.',
  owners_only: 'Only an owner of your business may do this.',
  consent_required: 'Tick the consent to send this invoice to the lender.',
  kfs_unread: 'Tick that you have read the key fact statement to accept it.',
  FINANCING_OFF: 'Invoice discounting is not on offer for your business yet.',
  CONSENT_REQUIRED: 'Your consent is needed, to the text shown. Open the page again.',
  FINANCING_UNAVAILABLE:
    'The lender could not be reached. Your consent and request are kept; ask again in a while.',
  RATE_LIMITED: 'Too many changes this hour. Try again later.',
  KFS_NOT_SHOWN: 'Open the offer and read its key fact statement before accepting it.',
  KFS_CHANGED: 'The lender changed its terms. Read the new key fact statement, then decide.',
  FINANCING_EXPIRED: 'The lender’s offer has expired.',
  INVALID_TRANSITION: 'That cannot be done in the request’s present state.',
  NOT_FOUND: 'That request is not one of your business’s.',
  FORBIDDEN: 'Only an owner of your business may do this.',
  ...Object.fromEntries(Object.entries(PROBLEM_TEXT).map(([code, words]) => [code, `${words}.`])),
};

/** A notice's words; undefined for a code we did not write. */
export const noticeOf = (code: string | undefined): string | undefined =>
  code && Object.hasOwn(NOTICES, code) ? NOTICES[code] : undefined;

/** An error's words; an unknown code gets the generic text, no code nothing. */
export const errorOf = (code: string | undefined): string | undefined =>
  code ? (Object.hasOwn(ERRORS, code) ? ERRORS[code] : 'That did not work. Try again.') : undefined;
