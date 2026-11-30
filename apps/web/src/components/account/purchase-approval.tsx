// A business's purchase approvals as its members read them (docs/design/purchasing.md §8; TD-05),
// in the site's look: a request's state in words, the panel on a saved purchase that says where its
// approval stands and asks for one, what a request is for line by line, and the forms that decide
// or withdraw it. Server rendered; the forms post to the approvals' actions, and core-api decides
// again who may do what.
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  askApproval,
  decideApproval,
  withdrawApproval,
} from '../../app/account/(signed-in)/purchases/approvals/actions';
import { tradeApprovals } from '../../i18n/messages/trade-approvals';
import { serverT } from '../../i18n/server';
import { rupees } from '../../lib/account/format';
import {
  APPROVAL_TONE,
  approvalHref,
  MAX_APPROVAL_NOTE,
  mayAskAgain,
  type ApprovalActions,
  type ApprovalStatus,
} from '../../lib/account/purchase-approvals';
import type { ApprovalSummaryView, ApprovalView } from '../../lib/account/types';
import { CONTROL, cta, FIELD, HINT } from '../ds/styles';
import { FORM, INLINE_LINK, Muted, Panel, StatusBadge } from './ds';

/** A request's state in words, with its tone. */
export function ApprovalStatusBadge({ status }: { status: ApprovalStatus }) {
  const t = serverT(tradeApprovals);
  return <StatusBadge label={t(`status.${status}`)} tone={APPROVAL_TONE[status]} />;
}

/** What a request is about, in words. */
export function approvalSubject(
  approval: Pick<ApprovalSummaryView, 'subjectKind' | 'subjectRevision'>,
): string {
  const t = serverT(tradeApprovals);
  if (approval.subjectKind === 'call_off') return t('subject.call_off');
  // FG-23 (off-platform-purchases.md O-P4): an order to a supplier outside the platform.
  if (approval.subjectKind === 'outside_po') return t('subject.outside_po');
  return approval.subjectKind === 'rfq'
    ? t('subject.rfq')
    : t('subject.saved_purchase', { revision: approval.subjectRevision ?? 1 });
}

/**
 * On a saved purchase, while the business's policy asks for approval: where the approval of the
 * revision shown stands, and the form that asks for one when none is in play.
 */
export function PurchaseApprovalPanel({
  orgId,
  purchase,
  approval,
  canAsk,
}: {
  orgId: string;
  purchase: { id: string; revision: number };
  /** The latest request for this revision, if any. */
  approval: ApprovalSummaryView | undefined;
  /** The member prepared it or places the business's purchases, and it is still worked on. */
  canAsk: boolean;
}) {
  const t = serverT(tradeApprovals);
  return (
    <Panel id="approval" title={t('panelTitle')} lede={t('panelNeeded')}>
      {approval ? (
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink">
          <span>{t('panelStatus')}</span>
          <ApprovalStatusBadge status={approval.status} />
          <Link href={approvalHref(orgId, approval.id)} className={INLINE_LINK}>
            {t('openApproval')}
          </Link>
        </p>
      ) : null}
      {canAsk && mayAskAgain(approval) ? (
        <form action={askApproval} className={FORM}>
          <input type="hidden" name="orgId" value={orgId} />
          <input type="hidden" name="purchaseId" value={purchase.id} />
          <input type="hidden" name="revision" value={purchase.revision} />
          <label className={FIELD}>
            <span>{t('payLabel')}</span>
            <select className={CONTROL} name="payWith" defaultValue="checkout">
              <option value="checkout">{t('pay.checkout')}</option>
              <option value="trade_credit">{t('pay.trade_credit')}</option>
            </select>
          </label>
          <label className={FIELD}>
            <span>{t('askNoteLabel')}</span>
            <textarea className={CONTROL} name="note" rows={2} maxLength={MAX_APPROVAL_NOTE} />
          </label>
          <p className={HINT}>{t('askHint')}</p>
          <button type="submit" className={`${cta('signal', 'md')} self-start`}>
            {t('ask')}
          </button>
        </form>
      ) : null}
    </Panel>
  );
}

/** What the request is for: each product, its seller, its units and its amount before GST. */
export function ApprovalLines({ lines }: { lines: ApprovalView['lines'] }) {
  const t = serverT(tradeApprovals);
  return (
    <Panel id="lines" title={t('linesTitle')} lede={t('linesHint')}>
      <ul aria-label={t('linesTitle')} className="flex min-w-0 flex-col divide-y divide-border">
        {lines.map((line) => (
          <li
            key={`${line.variantId}:${line.sellerOrgId}:${line.sample}`}
            className="flex min-w-0 flex-col gap-0.5 py-3"
          >
            <span className="min-w-0 font-medium break-words text-ink">
              {t('line', {
                item: line.title ?? t('unknownItem'),
                n: line.quantity,
                amount: rupees(line.amountPaise),
              })}
            </span>
            <span className="text-sm text-ink-muted">
              {t('lineSeller', { seller: line.sellerName ?? t('unknownSeller') })}
              {line.sample ? ` · ${t('sample')}` : null}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** The steps open to the member looking at a request: decide it, or withdraw it. */
export function ApprovalSteps({
  orgId,
  approvalId,
  actions,
}: {
  orgId: string;
  approvalId: string;
  actions: ApprovalActions;
}) {
  const t = serverT(tradeApprovals);
  const fields: ReactNode = (
    <>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="approvalId" value={approvalId} />
    </>
  );
  return (
    <>
      {actions.decide ? (
        <Panel id="decide" title={t('decideTitle')} lede={t('decideHint')} tone="raised">
          <form action={decideApproval} className={FORM}>
            {fields}
            <label className={FIELD}>
              <span>{t('decideNoteLabel')}</span>
              <textarea className={CONTROL} name="note" rows={2} maxLength={MAX_APPROVAL_NOTE} />
            </label>
            <span className="flex flex-wrap gap-3">
              <button type="submit" name="decision" value="approve" className={cta('signal', 'lg')}>
                {t('approve')}
              </button>
              <button type="submit" name="decision" value="reject" className={cta('outline', 'lg')}>
                {t('reject')}
              </button>
            </span>
          </form>
        </Panel>
      ) : null}
      {actions.withdraw ? (
        <form action={withdrawApproval}>
          {fields}
          <button type="submit" className={cta('ghost', 'md')}>
            {t('withdraw')}
          </button>
        </form>
      ) : null}
    </>
  );
}

/** A line of text in a member's own words (a note with a request or a decision). */
export function ApprovalNote({ id, title, text }: { id: string; title: string; text: string }) {
  return (
    <Panel id={id} title={title}>
      <Muted className="break-words whitespace-pre-line text-ink">{text}</Muted>
    </Panel>
  );
}
