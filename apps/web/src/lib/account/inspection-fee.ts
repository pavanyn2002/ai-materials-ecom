// A paid site inspection's terms in words (docs/design/inspection-fees.md IF1; TF-13): the amount
// with its GST, what it covers, the refund rule and the credit, as the request form and the project
// home both show them before anything is paid. Pure: server and client components share it.
import type { TranslatorOf } from '../../i18n/catalogue';
import type { projectsInspectionFee } from '../../i18n/messages/projects-inspection-fee';
import { rupees } from './format';

type T = TranslatorOf<typeof projectsInspectionFee>;

/** The terms as core-api serves them (a request's, or a project's pinned ones). */
export interface FeeTerms {
  amountPaise: string;
  gstPaise: string;
  gstRateBps: number;
  covers: string;
  rule: { freeUntilHours: number; refundBps: number; credit: 'none' | 'milestones' };
}

/** A basis-points share as a percentage, without trailing zeros: 1800 → "18", 1250 → "12.5". */
export const percentOf = (bps: number): string => String(bps / 100);

/** All of it, in basis points: a late cancellation that refunds this has no charge (FG-01). */
const FULL_REFUND_BPS = 10_000;

/** Each term as a sentence, in the order the customer reads them. */
export function termsLines(t: T, terms: FeeTerms): string[] {
  const { rule } = terms;
  return [
    t('amount', {
      amount: rupees(terms.amountPaise),
      gst: rupees(terms.gstPaise),
      rate: percentOf(terms.gstRateBps),
    }),
    t('covers', { covers: terms.covers }),
    // FG-01: a rule that refunds all of it late too has no window to state, and no charge.
    ...(rule.refundBps >= FULL_REFUND_BPS
      ? [t('refundUntilStart')]
      : [
          t('refundFree', { hours: rule.freeUntilHours }),
          ...(rule.refundBps > 0 ? [t('refundLate', { share: percentOf(rule.refundBps) })] : []),
        ]),
    t('refundStarted'),
    t('refundOurs'),
    rule.credit === 'milestones' ? t('creditMilestones') : t('creditNone'),
  ];
}

/** What the customer may still do: pay while it is unpaid, or reopen a checkout left open. */
export const payable = (status: string): boolean => status === 'unpaid' || status === 'paying';

/** Where the fee's money is, in words. */
export function statusLine(
  t: T,
  fee: { status: string; refundPaise: string | null; refundedPaise: string },
): string | null {
  switch (fee.status) {
    case 'unpaid':
    case 'paying':
    case 'held':
    case 'earned':
    case 'credited':
    case 'waived':
    case 'void':
      return t(`status.${fee.status}`);
    case 'refund_due':
    case 'refunding':
      return t(`status.${fee.status}`, { amount: rupees(fee.refundPaise ?? '0') });
    case 'refunded':
      return t('status.refunded', { amount: rupees(fee.refundedPaise) });
    default:
      return null;
  }
}
