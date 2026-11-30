// The customer's statement in words (TF-UI-11): each line's date, what it paid for (in the reader's
// language, from core-api's parts), where it leads, the amount, and its state with a tone that only
// repeats the words. Pure, so the page and the tests read the same.
import type { TranslatorOf } from '../../i18n/catalogue';
import type { accountStatement } from '../../i18n/messages/account-statement';
import { enquiryPath } from './paths';
import { day, rupees, SERVICE_FALLBACK } from './format';
import type { StatementLineView } from './types';

type T = TranslatorOf<typeof accountStatement>;
type Subject = StatementLineView['subject'];

export type StatementTone = 'neutral' | 'brand' | 'info' | 'success' | 'warning';

export interface StatementRow {
  key: string;
  date: string;
  title: string;
  /** The page of what it paid for, when the customer has one. */
  href: string | null;
  kind: string;
  isRefund: boolean;
  amount: string;
  status: { label: string; tone: StatementTone };
  /** Short facts beside the title: where the money sits, what kind of refund. */
  notes: string[];
  /** The transaction's reference, for a call to support. */
  reference: string;
}

/** Each state's tone (ui-direction.md §4: colour never alone). */
const TONE: Readonly<Record<StatementLineView['status'], StatementTone>> = {
  held: 'brand',
  releasing: 'info',
  released: 'success',
  refunding: 'warning',
  refunded: 'neutral',
  awaiting_approval: 'warning',
  requested: 'info',
  instructed: 'info',
  completed: 'success',
};

/** A service's name from the catalogue, else its code made readable. */
const serviceName = (names: ReadonlyMap<string, string>, code: string) =>
  names.get(code) ?? SERVICE_FALLBACK(code);

/** What a line paid for, in words. */
export function subjectTitle(subject: Subject, names: ReadonlyMap<string, string>, t: T): string {
  switch (subject.kind) {
    case 'milestone':
      return t('milestone', {
        service: serviceName(names, subject.serviceCode),
        milestone: subject.milestone,
      });
    case 'inspection':
      return t('inspection', { service: serviceName(names, subject.serviceCode) });
    case 'quick_job':
      return t('quickJob', {
        job: subject.packageName,
        service: serviceName(names, subject.serviceCode),
      });
    case 'order':
      if (subject.serviceCode) {
        return t('projectOrder', { service: serviceName(names, subject.serviceCode) });
      }
      return t(subject.checkoutId ? 'shopOrder' : 'other_order');
    case 'enquiry_booking':
      return t('enquiryBooking', { service: serviceName(names, subject.serviceCode) });
    case 'design_fee':
      // TP-03 (design-fees-escrow.md): a designer's fee, named by its title.
      return t('designFee', { fee: subject.fee });
    default:
      return t(subject.purpose ? `other_${subject.purpose}` : 'other_unknown');
  }
}

/** Where a line leads: the project, job, order or enquiry it paid for; none for the rest. */
export function subjectHref(subject: Subject): string | null {
  switch (subject.kind) {
    case 'milestone':
    case 'inspection':
      return `/account/projects/${encodeURIComponent(subject.projectId)}`;
    case 'quick_job':
      return `/account/jobs/${encodeURIComponent(subject.jobId)}`;
    case 'order':
      if (subject.checkoutId) return `/account/orders/${encodeURIComponent(subject.checkoutId)}`;
      return subject.projectId
        ? `/account/materials-orders/${encodeURIComponent(subject.orderId)}`
        : null;
    case 'enquiry_booking':
      return enquiryPath(encodeURIComponent(subject.enquiryId));
    case 'design_fee':
      return `/account/design/${encodeURIComponent(subject.engagementId)}`;
    default:
      return null;
  }
}

/**
 * The statement's rows. A line whose page belongs to a product this edition leaves out (its
 * `isOn` says no) is named without a link (editions.md §5 L18).
 */
export function statementRows(
  lines: readonly StatementLineView[],
  names: ReadonlyMap<string, string>,
  t: T,
  isOn: (path: string) => boolean = () => true,
): StatementRow[] {
  return lines.map((line) => {
    const href = subjectHref(line.subject);
    const isRefund = line.kind === 'refund';
    const notes = [
      ...(line.custody === 'escrow_bank' ? [t('escrow')] : []),
      ...(line.refundKind === 'excess_payment' ? [t('refund_excess_payment')] : []),
      ...(line.refundKind === 'platform' ? [t('refund_platform')] : []),
    ];
    return {
      key: `${line.kind}:${line.id}`,
      date: day(line.at),
      title: subjectTitle(line.subject, names, t),
      href: href !== null && isOn(href) ? href : null,
      kind: t(isRefund ? 'kind_refund' : 'kind_payment'),
      isRefund,
      amount: rupees(line.amount.amountPaise),
      status: { label: t(`status_${line.status}`), tone: TONE[line.status] },
      notes,
      reference: line.id,
    };
  });
}
