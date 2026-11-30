// One request to approve a business's purchase (docs/design/purchasing.md §8; TD-05): what it is
// for (the goods, their sellers, units and amounts, where it is delivered and how it is paid),
// who asked and until when it stands, its decision, and the steps open to the member looking: to
// approve or reject it when core-api says they may, to withdraw it when they asked for it or
// keep the policy. Only the business's members reach it. In the site's look.
import { outsideOrderHref } from '../../../../../../lib/account/outside-purchases';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  Muted,
  Notice,
  Panel,
} from '../../../../../../components/account/ds';
import {
  ApprovalLines,
  ApprovalNote,
  ApprovalStatusBadge,
  ApprovalSteps,
  approvalSubject,
} from '../../../../../../components/account/purchase-approval';
import { BudgetImpact } from '../../../../../../components/account/budget';
import { cta } from '../../../../../../components/ds/styles';
import { tradeApprovals } from '../../../../../../i18n/messages/trade-approvals';
import { getLocale, getT } from '../../../../../../i18n/server';
import { boqErrorText } from '../../../../../../lib/account/boqs';
import { moment, rupees } from '../../../../../../lib/account/format';
import { noticeText } from '../../../../../../lib/account/messages';
import {
  APPROVAL_ID,
  approvalActions,
  approvalHref,
  approvalsHref,
  keepsPolicy,
} from '../../../../../../lib/account/purchase-approvals';
import { purchaseHref } from '../../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { boqOrgsOf } from '../../../boqs/org';
import { budgetNamesFor } from '../../budgets/names';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeApprovals);
  return { title: t('detailMetaTitle') };
}

type Search = Promise<{ for?: string; notice?: string; error?: string }>;

export default async function ApprovalPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Search;
}) {
  const [{ id }, search, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(tradeApprovals),
  ]);
  if (!APPROVAL_ID.test(id) || !search.for) notFound();
  const customer = await requireCustomer(approvalHref(search.for, id));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const { data: approval, response } = await coreApi(customer.token).GET(
    '/v1/orgs/{orgId}/purchase-approvals/{approvalId}',
    { params: { path: { orgId: acting.id, approvalId: id } } },
  );
  if (response.status === 404 || response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!approval) throw new Error(`purchase approval failed with HTTP ${response.status}`);
  // TD-14 (purchasing.md B5): what approving it leaves of its site's budgets.
  const [impact, { names }] = await Promise.all([
    coreApi(customer.token).GET('/v1/orgs/{orgId}/purchase-approvals/{approvalId}/budgets', {
      params: { path: { orgId: acting.id, approvalId: id } },
    }),
    budgetNamesFor(customer.token, acting.id),
  ]);
  const actions = approvalActions(approval, {
    userId: customer.userId,
    keepsPolicy: keepsPolicy(acting),
  });
  const told = noticeText(search.notice, locale);
  const problem = search.error ? boqErrorText(search.error, locale) : undefined;
  const place = approval.pincode
    ? t('placePin', { city: approval.city, pincode: approval.pincode })
    : t('placeCity', { city: approval.city });
  return (
    <AccountPage>
      <AccountHead
        back={{ href: approvalsHref(acting.id), label: t('title') }}
        title={approvalSubject(approval)}
        meta={
          <span className="inline-flex flex-wrap items-center gap-x-1 gap-y-1">
            {t('askedLine', {
              when: moment(approval.requestedAt),
              until: moment(approval.expiresAt),
            })}{' '}
            · <ApprovalStatusBadge status={approval.status} />
          </span>
        }
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <Muted>
        {approval.requestedBy === customer.userId ? t('askedByYou') : t('askedByOther')}
      </Muted>
      {approval.subjectKind === 'saved_purchase' ? (
        <Link
          href={purchaseHref(acting.id, approval.subjectId)}
          className={`${cta('outline', 'md')} self-start`}
        >
          {t('toPurchase')}
        </Link>
      ) : null}
      {approval.subjectKind === 'outside_po' ? (
        <Link
          href={outsideOrderHref(acting.id, approval.subjectId)}
          className={`${cta('outline', 'md')} self-start`}
        >
          {t('toOutsideOrder')}
        </Link>
      ) : null}
      <Panel id="facts" title={t('factsTitle')}>
        <ul className="flex min-w-0 list-disc flex-col gap-1 pl-5 text-sm text-ink">
          <li>{t('amountLine', { amount: rupees(approval.amountPaise) })}</li>
          <li className="break-words">{place}</li>
          <li>{t(`pay.${approval.payWith}`)}</li>
        </ul>
      </Panel>
      {approval.note ? (
        <ApprovalNote id="note" title={t('noteTitle')} text={approval.note} />
      ) : null}
      <ApprovalLines lines={approval.lines} />
      <BudgetImpact budgets={impact.data?.budgets ?? []} names={names} />
      {approval.decidedAt && approval.decidedAs ? (
        <Panel id="decision" title={t('decisionTitle')}>
          <ul className="flex min-w-0 list-disc flex-col gap-1 pl-5 text-sm text-ink">
            <li>{t('decidedLine', { when: moment(approval.decidedAt) })}</li>
            <li>{t(`decidedAs.${approval.decidedAs}`)}</li>
            {approval.usedCheckoutId ? <li>{t('usedLine')}</li> : null}
          </ul>
        </Panel>
      ) : null}
      {approval.decisionNote ? (
        <ApprovalNote
          id="decision-note"
          title={t('decisionNoteTitle')}
          text={approval.decisionNote}
        />
      ) : null}
      <ApprovalSteps orgId={acting.id} approvalId={approval.id} actions={actions} />
    </AccountPage>
  );
}
