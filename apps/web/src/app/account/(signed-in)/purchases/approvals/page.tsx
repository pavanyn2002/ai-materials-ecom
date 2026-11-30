// A business's requests for approval (docs/design/purchasing.md §8; TD-05): each with what it is
// about, its amount and where it stands, the latest asked first, and which are the member's to
// decide. The business is the one in the link (`for`), made the session's as its purchases page
// does. Only its members reach it. In the site's look.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Notice,
  StatusBadge,
} from '../../../../../components/account/ds';
import {
  ApprovalStatusBadge,
  approvalSubject,
} from '../../../../../components/account/purchase-approval';
import { cta } from '../../../../../components/ds/styles';
import { tradeApprovals } from '../../../../../i18n/messages/trade-approvals';
import { getLocale, getT } from '../../../../../i18n/server';
import { boqErrorText } from '../../../../../lib/account/boqs';
import { moment, rupees } from '../../../../../lib/account/format';
import { noticeText } from '../../../../../lib/account/messages';
import {
  approvalHref,
  approvalsHref,
  policyHref,
} from '../../../../../lib/account/purchase-approvals';
import { purchasesHref } from '../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeApprovals);
  return { title: t('metaTitle') };
}

type Search = Promise<{ for?: string; notice?: string; error?: string }>;

const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;

export default async function ApprovalsPage({ searchParams }: { searchParams: Search }) {
  const [search, locale, t] = await Promise.all([searchParams, getLocale(), getT(tradeApprovals)]);
  if (!search.for) notFound();
  const customer = await requireCustomer(approvalsHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const { data, response } = await coreApi(customer.token).GET(
    '/v1/orgs/{orgId}/purchase-approvals',
    { params: { path: { orgId: acting.id } } },
  );
  if (response.status === 404 || response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!data) throw new Error(`purchase approvals failed with HTTP ${response.status}`);
  const told = noticeText(search.notice, locale);
  const problem = search.error ? boqErrorText(search.error, locale) : undefined;
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('backToPurchases') }}
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede', { business: acting.displayName })}
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <Link href={policyHref(acting.id)} className={`${cta('outline', 'md')} self-start`}>
        {t('policyLink')}
      </Link>
      {data.approvals.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <ul
          data-ds
          aria-label={t('listLabel')}
          className="flex min-w-0 flex-col divide-y divide-border rounded-container border border-border bg-surface"
        >
          {data.approvals.map((a) => {
            const subject = approvalSubject(a);
            return (
              <li
                key={a.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-5 py-4"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="min-w-0 font-semibold break-words text-ink">{subject}</span>
                  <span className="text-sm text-ink-muted">
                    {t('rowMeta', { amount: rupees(a.amountPaise), when: moment(a.requestedAt) })}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-3">
                  {a.mayDecide ? <StatusBadge label={t('yours')} tone="waiting" /> : null}
                  <ApprovalStatusBadge status={a.status} />
                  <Link href={approvalHref(acting.id, a.id)} className={cta('outline', 'sm')}>
                    {t.rich('open', { subject, hidden })}
                  </Link>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </AccountPage>
  );
}
