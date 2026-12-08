// Invoice discounting's rules (docs/design/lender-financing.md §3 to §5, TX-05): which invoice may
// be offered to a lender (E2 to E9), the request's state machine, whether a consent stands (L3),
// the checks a lender's key fact statement must pass before it is shown (L4), what an acceptance
// needs, and when the lender is owed a status update under the consent. Pure.
import { AppError, istDate, stateMachine } from '@platform/kernel';

export const INVOICE_REQUEST_STATUSES = [
  'submitted',
  'approved',
  'accepted',
  'disbursed',
  'closed',
  'declined',
  'withdrawn',
  'expired',
] as const;
export type InvoiceRequestStatus = (typeof INVOICE_REQUEST_STATUSES)[number];

/** §3: the lender decides, an owner accepts or withdraws, the lender pays and settles. */
export const INVOICE_REQUEST = stateMachine<InvoiceRequestStatus>('invoice discounting request', {
  submitted: ['approved', 'declined', 'withdrawn'],
  approved: ['accepted', 'declined', 'withdrawn', 'expired'],
  // Before the lender pays: it may cancel, or an owner may withdraw.
  accepted: ['disbursed', 'declined', 'withdrawn'],
  // After it paid, only the lender's settlement ends it; a cooling-off exit is the lender's.
  disbursed: ['closed'],
  closed: [],
  declined: [],
  withdrawn: [],
  expired: [],
});

/** Requests in play: one per invoice at a time (E8), counted against the business's limits. */
export const OPEN_INVOICE_STATUSES: readonly InvoiceRequestStatus[] = [
  'submitted',
  'approved',
  'accepted',
  'disbursed',
];
export const FINAL_INVOICE_STATUSES: readonly InvoiceRequestStatus[] = [
  'closed',
  'declined',
  'withdrawn',
  'expired',
];
/** Requests the lender has not paid against: an owner may withdraw them, a revocation ends them. */
export const UNDISBURSED: readonly InvoiceRequestStatus[] = ['submitted', 'approved', 'accepted'];

/** §4: the consent's version and what it lets {Brand} send the lender. */
export const INVOICE_CONSENT_VERSION = 'lsp-invoice-consent-v1';
export const INVOICE_CONSENT_FIELDS = [
  'phone',
  'invoice',
  'release',
  'business_tenure',
  'status_updates',
] as const;
export type InvoiceConsentField = (typeof INVOICE_CONSENT_FIELDS)[number];
export const INVOICE_PURPOSE = 'invoice_discounting';

export const invoiceConsentText = (brandName: string, lender: string) =>
  `I ask ${brandName} to send ${lender}, a regulated lender, my verified mobile number, this invoice's number, date and amount, the day its payment held at the payment aggregator is due to be paid out to us, how long we have been verified on ${brandName}, and, until this consent ends or I revoke it, when that payment is paid out, refunded or disputed, so the lender can assess and service an advance against it. ${brandName} is the lender's lending service provider: it does not lend, decide, hold or collect money. The advance, its key fact statement, any cooling-off exit and its repayment are between my business and the lender, from and to our own bank accounts.`;

/**
 * E4: the ways a checkout puts the buyer's money in escrow before the goods go. An allow-list, so
 * a method that holds no money (TD-17's supplier credit) or any later one is never eligible.
 */
export const ESCROW_METHODS: readonly string[] = ['checkout', 'bank_transfer', 'trade_credit'];

/** A seller order as discounting reads it (§3). */
export interface Receivable {
  orderId: string;
  status: string;
  invoiceNumber: string | null;
  invoicedAt: Date | null;
  /** The goods with GST and levies, as invoiced to the buyer. */
  amountPaise: bigint;
  /** How its checkout was paid. */
  payWith: string;
  /** TD-16: a balance still owed on it. */
  balanceDue: boolean;
  /** TD-15: a blocking finding holds its payout. */
  matchHold: boolean;
  /** When its held payment is due to be paid out. */
  releaseAt: Date | null;
}

/** The business's limits (§7), as in force. */
export interface DiscountLimits {
  minInvoicePaise: bigint;
  maxInvoicePaise: bigint;
  maxOpenRequests: number;
  maxOpenPaise: bigint;
  minDaysToRelease: number;
}

/** The business's open requests, and whether this invoice already has one. */
export interface OpenBook {
  count: number;
  totalPaise: bigint;
  orderOpen: boolean;
}

export const RECEIVABLE_PROBLEMS = {
  INVOICE_NOT_DELIVERED: [
    409,
    'Only a delivered order that is not claimed or returned may be offered.',
  ],
  INVOICE_NOT_ISSUED: [409, 'The order’s invoice has not been issued yet.'],
  INVOICE_NOT_ESCROWED: [
    409,
    'Only an order whose payment is held at the payment aggregator may be offered.',
  ],
  INVOICE_BALANCE_DUE: [409, 'The buyer still owes a balance on this order.'],
  INVOICE_MATCH_HOLD: [409, 'Matching holds this order’s payout.'],
  INVOICE_AMOUNT: [422, 'The invoice is outside the amounts that may be offered.'],
  INVOICE_RELEASING: [409, 'This order’s payment is paid out too soon to be offered.'],
  FINANCING_OPEN: [409, 'This invoice already has a request open.'],
  FINANCING_LIMIT: [409, 'The business has as many requests open as it may.'],
} as const satisfies Record<string, readonly [number, string]>;
export type ReceivableProblem = keyof typeof RECEIVABLE_PROBLEMS;

const DAY_MS = 86_400_000;

/** E2 to E9: every reason the invoice may not be offered now, none when it may. */
export function receivableProblems(
  r: Receivable,
  limits: DiscountLimits,
  book: OpenBook,
  now: Date,
): ReceivableProblem[] {
  const problems: ReceivableProblem[] = [];
  if (r.status !== 'delivered') problems.push('INVOICE_NOT_DELIVERED');
  if (!r.invoiceNumber) problems.push('INVOICE_NOT_ISSUED');
  if (!ESCROW_METHODS.includes(r.payWith)) problems.push('INVOICE_NOT_ESCROWED');
  if (r.balanceDue) problems.push('INVOICE_BALANCE_DUE');
  if (r.matchHold) problems.push('INVOICE_MATCH_HOLD');
  if (r.amountPaise < limits.minInvoicePaise || r.amountPaise > limits.maxInvoicePaise) {
    problems.push('INVOICE_AMOUNT');
  }
  if (!r.releaseAt || r.releaseAt.getTime() - now.getTime() < limits.minDaysToRelease * DAY_MS) {
    problems.push('INVOICE_RELEASING');
  }
  if (book.orderOpen) problems.push('FINANCING_OPEN');
  if (
    book.count >= limits.maxOpenRequests ||
    book.totalPaise + r.amountPaise > limits.maxOpenPaise
  ) {
    problems.push('FINANCING_LIMIT');
  }
  return problems;
}

/** Throws the first problem as the error its route answers. */
export function assertEligible(
  r: Receivable,
  limits: DiscountLimits,
  book: OpenBook,
  now: Date,
): void {
  const [first] = receivableProblems(r, limits, book, now);
  if (!first) return;
  const [status, message] = RECEIVABLE_PROBLEMS[first];
  throw new AppError(first, status, message);
}

export type ConsentState = 'standing' | 'revoked' | 'ended';

/** L3: a consent stands until it is revoked or its day comes. */
export function consentState(
  consent: { revokedAt: Date | null; expiresAt: Date },
  now: Date,
): ConsentState {
  if (consent.revokedAt) return 'revoked';
  return now.getTime() >= consent.expiresAt.getTime() ? 'ended' : 'standing';
}

export const consentEndsAt = (givenAt: Date, days: number) =>
  new Date(givenAt.getTime() + days * DAY_MS);

/** A lender's key fact statement for one invoice (§5), as {Brand} reads it. */
export interface InvoiceKfsTerms {
  version: string;
  lender: string;
  invoicePaise: string;
  advancePaise: string;
  discountChargePaise: string;
  processingFeePaise: string;
  processingFeeGstPaise: string;
  aprBps: number;
  /** YYYY-MM-DD: the day the advance is to be repaid. */
  repayOn: string;
  /** The supplier repays even if the buyer's payment is refunded. */
  withRecourse: boolean;
  coolingOffDays: number;
  grievanceOfficer: string;
}

/** §5: why a KFS may not be shown; none when it may (its shape is checked when it arrives). */
export function kfsProblems(
  kfs: InvoiceKfsTerms,
  invoicePaise: bigint,
  now: Date,
  minCoolingOffDays: number,
): string[] {
  const problems: string[] = [];
  if (BigInt(kfs.invoicePaise) !== invoicePaise) {
    problems.push('the invoice amount is not the one sent');
  }
  const advance = BigInt(kfs.advancePaise);
  if (advance <= 0n || advance > invoicePaise)
    problems.push('the advance is not within the invoice');
  if (kfs.repayOn <= istDate(now)) {
    problems.push('the repayment day is not after today');
  }
  if (kfs.coolingOffDays < minCoolingOffDays) problems.push('the cooling-off period is too short');
  if (!kfs.grievanceOfficer.trim()) problems.push('no grievance officer is named');
  return problems;
}

/**
 * §4: the invoice's date and its payout's day as the lender is told them: India's dates, as the
 * invoice prints its own (an invoice issued before 05:30 IST is not the day before's).
 */
export const lenderDays = (invoicedAt: Date, releaseAt: Date) => ({
  invoicedOn: istDate(invoicedAt),
  releaseOn: istDate(releaseAt),
});

export const coolingOffEndsAt = (disbursedAt: Date, days: number) =>
  new Date(disbursedAt.getTime() + days * DAY_MS);

/** L4: why an owner may not accept the offer now, or null when they may. */
export function acceptanceProblem(
  request: {
    status: InvoiceRequestStatus;
    kfs: { version: string } | null;
    kfsShownAt: Date | null;
    offerExpiresAt: Date | null;
  },
  kfsVersion: string,
  now: Date,
): AppError | null {
  if (request.status === 'expired') {
    return new AppError('FINANCING_EXPIRED', 409, 'The lender’s offer has ended.');
  }
  if (request.status !== 'approved' || !request.kfs || !request.offerExpiresAt) {
    return new AppError(
      'INVALID_TRANSITION',
      409,
      `Cannot accept an invoice discounting request that is ${request.status}.`,
    );
  }
  if (now.getTime() >= request.offerExpiresAt.getTime()) {
    return new AppError('FINANCING_EXPIRED', 409, 'The lender’s offer has ended.');
  }
  if (!request.kfsShownAt) {
    return new AppError('KFS_NOT_SHOWN', 409, 'Read the key fact statement before accepting it.');
  }
  if (request.kfs.version !== kfsVersion) {
    return new AppError('KFS_CHANGED', 409, 'The key fact statement changed; read it again.');
  }
  return null;
}

/** What the lender may know of the invoice's payment (§4 status_updates). */
export type ReceivableState = 'held' | 'released' | 'claimed' | 'returning' | 'refunded';

export function receivableState(orderStatus: string): ReceivableState {
  switch (orderStatus) {
    case 'released':
      return 'released';
    case 'claimed':
      return 'claimed';
    case 'returning':
      return 'returning';
    case 'refunding':
    case 'refunded':
    case 'cancelled':
      return 'refunded';
    default:
      return 'held';
  }
}

/** §4: an update is owed while the request is open and its consent stands, on a change only. */
export function updateOwed(
  request: { status: InvoiceRequestStatus; sharedState: string | null },
  consent: { revokedAt: Date | null; expiresAt: Date },
  current: ReceivableState,
  now: Date,
): boolean {
  return (
    OPEN_INVOICE_STATUSES.includes(request.status) &&
    consentState(consent, now) === 'standing' &&
    request.sharedState !== current
  );
}

/** The longest link to the lender's own journey kept and shown. */
export const CONTINUE_URL_MAX = 500;

/** The lender's journey link, kept only when it is an https URL of a sane length (review). */
export function safeContinueUrl(url: string | undefined | null): string | null {
  if (!url || url.length > CONTINUE_URL_MAX) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname ? url : null;
  } catch {
    return null;
  }
}
