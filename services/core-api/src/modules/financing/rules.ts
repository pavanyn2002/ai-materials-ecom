// Financing's rules (docs/design/financing.md §3, §10): the application and disbursal state
// machines, the consent customers give before anything reaches a lender (F4), and what is left of
// a sanction to use (F5). Pure.
import { AppError, stateMachine } from '@platform/kernel';
import type { ContractorHistory } from './lending';

/**
 * R2-70 (PAY-1): each application reaches the lender with the applicant's details and may start
 * a bureau check there, so a project or a business makes at most 5 a day, however often one is
 * withdrawn in between.
 */
export const APPLICATIONS_A_DAY = 5;
const DAY_MS = 86_400_000;

/** Refuses a sixth application of a subject within a day (429 FINANCING_TOO_MANY). */
export function assertApplicationAllowance(
  applications: readonly { createdAt: Date }[],
  now: Date,
): void {
  const since = now.getTime() - DAY_MS;
  if (applications.filter((a) => a.createdAt.getTime() > since).length >= APPLICATIONS_A_DAY) {
    throw new AppError(
      'FINANCING_TOO_MANY',
      429,
      `At most ${APPLICATIONS_A_DAY} applications a day; try again tomorrow.`,
    );
  }
}

export const APPLICATION_STATUSES = [
  'submitted',
  'approved',
  'declined',
  'accepted',
  'withdrawn',
  'expired',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** §3: the lender decides; the customer accepts the KFS or withdraws; an approval lapses. */
export const APPLICATION = stateMachine<ApplicationStatus>('financing application', {
  submitted: ['approved', 'declined', 'withdrawn'],
  approved: ['accepted', 'withdrawn', 'expired', 'declined'],
  // The lender may cancel an accepted loan (LOW): it ends; what it paid stays paid.
  accepted: ['withdrawn', 'declined'],
  declined: [],
  withdrawn: [],
  expired: [],
});

/** Applications still in play: one per subject at a time. */
export const OPEN: readonly ApplicationStatus[] = ['submitted', 'approved', 'accepted'];

export const DISBURSAL_STATUSES = ['requested', 'paid', 'lapsed', 'failed'] as const;
export type DisbursalStatus = (typeof DISBURSAL_STATUSES)[number];

/** §3: the hold is funded, the window closed unpaid, or the lender could not pay. */
export const DISBURSAL = stateMachine<DisbursalStatus>('financing disbursal', {
  requested: ['paid', 'lapsed', 'failed'],
  paid: [],
  lapsed: [],
  failed: [],
});

/** Disbursals that use the sanction: asked for and not lapsed or failed. */
export const IN_USE: readonly DisbursalStatus[] = ['requested', 'paid'];

/** What the customer agrees to send to the lender (§2), by name; the values are read at the call. */
export const CONSENT_FIELDS = [
  'phone',
  'project_city',
  'contract_value',
  'amount',
  'tenure',
] as const;
/**
 * What a trade account's owner agrees to send for a credit line (trade-credit.md TC1): their
 * phone, the business's purchases on {Brand} over the history window, the limit and its term.
 */
export const TRADE_CONSENT_FIELDS = ['phone', 'trade_history', 'amount', 'tenure'] as const;
/**
 * What a contractor's owner agrees to send for a working-capital line (working-capital-credit.md
 * WC1): the applicant's phone, the business's record (jobs, payouts, ratings, tenure), the limit
 * and its term.
 */
export const WC_CONSENT_FIELDS = [
  'phone',
  'job_history',
  'payouts',
  'ratings',
  'platform_tenure',
  'amount',
  'tenure',
] as const;
export type ConsentField =
  | (typeof CONSENT_FIELDS)[number]
  | (typeof TRADE_CONSENT_FIELDS)[number]
  | (typeof WC_CONSENT_FIELDS)[number];

/** What an application finances: a project (R2-18) or a trade account's purchases (R2-20). */
export const SUBJECT_KINDS = ['project', 'trade_account'] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

/** The consent's version and words (§10, Q4); counsel reviews them with the LSP terms. */
export const CONSENT_VERSION = 'lsp-consent-v1';
export const consentText = (brandName: string, lender: string) =>
  `I ask ${brandName} to send my verified mobile number, my project's city and contract value, and the amount and term I choose to ${lender}, a regulated lender, so it can assess my loan application. ${brandName} is the lender's lending service provider: it does not lend, decide or collect repayments. The loan, its key fact statement, any cooling-off period and its repayments are between me and the lender.`;

/**
 * A loan's term in months: the lender's range for project loans, the defaults of
 * `financing.tenure.min_months` and `…max_months`.
 */
export const TENURE_MIN = 3;
export const TENURE_MAX = 60;
/** The settings' and the database's hard bounds on a term (adaptability.md §7): 1 to 30 years. */
export const TENURE_FLOOR = 1;
export const TENURE_CEILING = 360;

/** F5: what is left of a sanction once the disbursals in use are taken off; never negative. */
export function leftToUse(
  sanctionedPaise: bigint | null,
  disbursals: readonly { amountPaise: bigint; status: DisbursalStatus }[],
): bigint {
  if (sanctionedPaise === null) return 0n;
  const used = disbursals
    .filter((d) => IN_USE.includes(d.status))
    .reduce((sum, d) => sum + d.amountPaise, 0n);
  return sanctionedPaise > used ? sanctionedPaise - used : 0n;
}

/** The trade credit consent's version and words (trade-credit.md §10); counsel reviews them. */
export const TRADE_CONSENT_VERSION = 'lsp-trade-consent-v1';
export const tradeConsentText = (brandName: string, lender: string) =>
  `I ask ${brandName} to send my verified mobile number, my business's purchases on ${brandName} over the last ${HISTORY_MONTHS} months (what it bought and what was delivered and paid out), and the credit limit and term I ask for to ${lender}, a regulated lender, so it can assess a credit line for my business. ${brandName} is the lender's lending service provider: it does not lend, set the limit, decide or collect repayments. The credit line, its key fact statement, any cooling-off period and its repayments are between my business and the lender.`;

/** The months of purchases a credit line application shares (TC1). */
export const HISTORY_MONTHS = 12;
/** A credit line's term: the lender reviews it after this many months (trade-credit.md Q3). */
export const CREDIT_LINE_MONTHS = 12;
/** The most limit one may ask for (₹1 crore); the lender decides what it grants. */
export const CREDIT_LINE_MAX_PAISE = 1_00_00_000_00n;

/**
 * TC5: what a credit line can pay now: the lender's available limit (never above what it
 * sanctioned), less the drawdowns on their way that the lender may not count yet. Never negative.
 */
export function creditLeft(
  sanctionedPaise: bigint | null,
  lenderAvailablePaise: bigint,
  disbursals: readonly { amountPaise: bigint; status: DisbursalStatus }[],
): bigint {
  if (sanctionedPaise === null) return 0n;
  const cap = lenderAvailablePaise < sanctionedPaise ? lenderAvailablePaise : sanctionedPaise;
  const onTheWay = disbursals
    .filter((d) => d.status === 'requested')
    .reduce((sum, d) => sum + d.amountPaise, 0n);
  return cap > onTheWay ? cap - onTheWay : 0n;
}

// ── Working capital (R3-08, docs/design/working-capital-credit.md) ─────────────────────────────

/** The working-capital consent's version and words (§10); counsel reviews them. */
export const WC_CONSENT_VERSION = 'lsp-wc-consent-v1';
/** WC2: the summary is sent again at most this often while the line is open. */
export const WC_SHARE_EVERY_DAYS = 30;
export const wcConsentText = (brandName: string, lender: string) =>
  `I ask ${brandName} to send my verified mobile number, a summary of my business's record on ${brandName} (the projects and quick jobs it completed, what ${brandName} paid out to it over the last ${HISTORY_MONTHS} months, its review ratings and how long it has been verified), and the limit and term I ask for to ${lender}, a regulated lender, so it can assess a working-capital line for materials; and to send the same summary again once every ${WC_SHARE_EVERY_DAYS} days while the line is open, until an owner of my business withdraws this consent. ${brandName} is the lender's lending service provider: it does not lend, set the limit, decide or collect repayments, and never takes repayments from my payouts. The line, its key fact statement, any cooling-off period and its repayments are between my business and the lender.`;

/** What the ports read of a contractor; the summary keeps only what the consent names (WC1). */
export interface ContractorFacts {
  projectsCompleted: number;
  quickJobsCompleted: number;
  payoutsPaise: bigint;
  reviews: { count: number; average: number | null };
  verifiedAt: Date | null;
}

/** India Standard Time, UTC+05:30, with no daylight saving. */
const IST_OFFSET_MS = 330 * 60_000;

/** Whole calendar months from `since` to `now` by India's days, a month counted once its day is reached. */
export function tenureMonths(since: Date | null, now: Date): number {
  if (!since || since.getTime() >= now.getTime()) return 0;
  const from = new Date(since.getTime() + IST_OFFSET_MS);
  const to = new Date(now.getTime() + IST_OFFSET_MS);
  let months =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth();
  if (to.getUTCDate() < from.getUTCDate()) months -= 1;
  return Math.max(months, 0);
}

/** WC1: the summary sent, built field by field so nothing else a port returns can leave. */
export function contractorSummary(facts: ContractorFacts, now: Date): ContractorHistory {
  const count = Math.max(Math.trunc(facts.reviews.count), 0);
  return {
    windowMonths: HISTORY_MONTHS,
    projectsCompleted: Math.max(Math.trunc(facts.projectsCompleted), 0),
    quickJobsCompleted: Math.max(Math.trunc(facts.quickJobsCompleted), 0),
    payoutsPaise: facts.payoutsPaise > 0n ? facts.payoutsPaise : 0n,
    ratingCount: count,
    ratingAverage:
      count > 0 && facts.reviews.average !== null
        ? Math.round(facts.reviews.average * 10) / 10
        : null,
    tenureMonths: tenureMonths(facts.verifiedAt, now),
  };
}

/** The `count` IST months ending with the one holding `now`, oldest first (`YYYY-MM`). */
export function payoutMonths(now: Date, count = HISTORY_MONTHS): string[] {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  return Array.from({ length: count }, (_, i) => {
    const at = new Date(Date.UTC(year, month - (count - 1 - i), 1));
    return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

/** WC2: a working-capital line's summary is due again: accepted, consent standing, 30 days on. */
export function historyShareDue(
  app: {
    product: string;
    status: ApplicationStatus;
    consentWithdrawnAt: Date | null;
    sharedAt: Date | null;
  },
  now: Date,
): boolean {
  if (app.product !== 'working_capital' || app.status !== 'accepted') return false;
  if (app.consentWithdrawnAt !== null) return false;
  if (app.sharedAt === null) return true;
  return now.getTime() - app.sharedAt.getTime() >= WC_SHARE_EVERY_DAYS * DAY_MS;
}
