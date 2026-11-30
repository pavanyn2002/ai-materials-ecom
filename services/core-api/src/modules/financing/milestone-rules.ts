// Milestone discounting's rules (docs/design/milestone-discounting.md §3, MD3, MD5, MD7; TP-09):
// which of a contractor's milestones may be offered to the lender, what the consent shares, and
// the milestone's state as the lender may know it. The request's machine, the KFS checks and the
// acceptance are invoice discounting's (invoice-rules.ts), unchanged. Pure.
import { AppError } from '@platform/kernel';
import type { DiscountLimits, OpenBook, ReceivableState } from './invoice-rules';

export const MILESTONE_PURPOSE = 'milestone_discounting';
export const MILESTONE_CONSENT_VERSION = 'lsp-milestone-consent-v1';
/** MD5: what the consent lets {Brand} send the lender; never the customer, site or contract. */
export const MILESTONE_CONSENT_FIELDS = [
  'phone',
  'milestone',
  'release',
  'business_tenure',
  'status_updates',
] as const;
export type MilestoneConsentField = (typeof MILESTONE_CONSENT_FIELDS)[number];

export const milestoneConsentText = (brandName: string, lender: string) =>
  `I ask ${brandName} to send ${lender}, a regulated lender, my verified mobile number, this milestone's name, amount and the day its work was completed, the day its payment held in escrow is due to be released to us, how long we have been verified on ${brandName}, and, until this consent ends or I revoke it, whether that payment is released, disputed or refunded, so the lender can assess and service an advance against it. Nothing about our customer, the site or the contract is shared. ${brandName} is the lender's lending service provider: it does not lend, decide, hold or collect money. The advance, its key fact statement, any cooling-off exit and its repayment are between my business and the lender, from and to our own bank accounts.`;

/** A contractor's project milestone as discounting reads it (MD2, MD3). */
export interface MilestoneReceivable {
  milestoneId: string;
  projectId: string;
  position: number;
  title: string;
  /** Projects' state: only `completed` (funded, proven, awaiting approval) is offered. */
  status: string;
  /** The milestone's amount with GST, as held in escrow. */
  amountPaise: bigint;
  completedAt: Date | null;
  /** When its hold is released by itself unless the customer acts first. */
  releaseAt: Date | null;
}

/** The milestone amounts offered (U5); the count, total and days are invoice discounting's. */
export interface MilestoneLimits extends Pick<
  DiscountLimits,
  'maxOpenRequests' | 'maxOpenPaise' | 'minDaysToRelease'
> {
  minMilestonePaise: bigint;
  maxMilestonePaise: bigint;
}

export const MILESTONE_PROBLEMS = {
  MILESTONE_NOT_AWAITING: [
    409,
    'Only a milestone that is paid into escrow, completed and awaiting approval may be offered.',
  ],
  MILESTONE_AMOUNT: [422, 'The milestone is outside the amounts that may be offered.'],
  MILESTONE_RELEASING: [409, 'This milestone’s payment is released too soon to be offered.'],
  FINANCING_OPEN: [409, 'This milestone already has a request open.'],
  FINANCING_LIMIT: [409, 'The business has as many requests open as it may.'],
} as const satisfies Record<string, readonly [number, string]>;
export type MilestoneProblem = keyof typeof MILESTONE_PROBLEMS;

const DAY_MS = 86_400_000;

/** MD3: every reason the milestone may not be offered now; none when it may. */
export function milestoneProblems(
  m: MilestoneReceivable,
  limits: MilestoneLimits,
  book: OpenBook,
  now: Date,
): MilestoneProblem[] {
  const problems: MilestoneProblem[] = [];
  if (m.status !== 'completed') problems.push('MILESTONE_NOT_AWAITING');
  if (m.amountPaise < limits.minMilestonePaise || m.amountPaise > limits.maxMilestonePaise) {
    problems.push('MILESTONE_AMOUNT');
  }
  if (!m.releaseAt || m.releaseAt.getTime() - now.getTime() < limits.minDaysToRelease * DAY_MS) {
    problems.push('MILESTONE_RELEASING');
  }
  if (book.orderOpen) problems.push('FINANCING_OPEN');
  // MD7: one book with the lender, invoices and milestones together.
  if (
    book.count >= limits.maxOpenRequests ||
    book.totalPaise + m.amountPaise > limits.maxOpenPaise
  ) {
    problems.push('FINANCING_LIMIT');
  }
  return problems;
}

/** Throws the first problem as the error its route answers. */
export function assertMilestoneEligible(
  m: MilestoneReceivable,
  limits: MilestoneLimits,
  book: OpenBook,
  now: Date,
): void {
  const [first] = milestoneProblems(m, limits, book, now);
  if (!first) return;
  const [status, message] = MILESTONE_PROBLEMS[first];
  throw new AppError(first, status, message);
}

/** The label the lender reads for a milestone (MD5): its place and its schedule's title. */
export const milestoneLabel = (m: Pick<MilestoneReceivable, 'position' | 'title'>) =>
  `Milestone ${m.position}: ${m.title}`.slice(0, 120);

/** §3: the milestone's payment as the lender may know it while the consent stands. */
export function milestoneState(status: string): ReceivableState {
  switch (status) {
    case 'released':
      return 'released';
    case 'issue':
      return 'claimed';
    case 'refunding':
    case 'refunded':
    case 'settling':
    case 'cancelled':
      return 'refunded';
    default:
      return 'held';
  }
}
