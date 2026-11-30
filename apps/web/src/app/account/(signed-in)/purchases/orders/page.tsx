// A business's purchase orders (docs/design/purchasing.md §9; TD-06): one for each supplier's
// part of a paid purchase, the latest issued first, each with its number, its supplier, what it
// comes to, where it stands and whether the supplier acknowledged the revision in force. The
// business is the one in the link (`for`), made the session's as its purchases page does. Only
// its members reach it. In the site's look.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { AccountHead, AccountPage, EmptyState, Notice } from '../../../../../components/account/ds';
import {
  AcknowledgmentBadge,
  PurchaseOrderStatusBadge,
} from '../../../../../components/account/purchase-order';
import { cta } from '../../../../../components/ds/styles';
import { tradePurchaseOrders } from '../../../../../i18n/messages/trade-purchase-orders';
import { getLocale, getT } from '../../../../../i18n/server';
import { day, rupees } from '../../../../../lib/account/format';
import { errorText } from '../../../../../lib/account/messages';
import { purchaseOrderHref, purchaseOrdersHref } from '../../../../../lib/account/purchase-orders';
import { purchasesHref } from '../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradePurchaseOrders);
  return { title: t('metaTitle') };
}

type Search = Promise<{ for?: string; error?: string }>;

const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;

export default async function PurchaseOrdersPage({ searchParams }: { searchParams: Search }) {
  const [search, locale, t] = await Promise.all([
    searchParams,
    getLocale(),
    getT(tradePurchaseOrders),
  ]);
  if (!search.for) notFound();
  const customer = await requireCustomer(purchaseOrdersHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const { data, response } = await coreApi(customer.token).GET('/v1/orgs/{orgId}/purchase-orders', {
    params: { path: { orgId: acting.id } },
  });
  if (response.status === 404 || response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!data) throw new Error(`purchase orders failed with HTTP ${response.status}`);
  const problem = errorText(search.error, locale);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('backToPurchases') }}
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede', { business: acting.displayName })}
      />
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {data.purchaseOrders.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <ul
          data-ds
          aria-label={t('listLabel')}
          className="flex min-w-0 flex-col divide-y divide-border rounded-container border border-border bg-surface"
        >
          {data.purchaseOrders.map((po) => (
            <li
              key={po.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-5 py-4"
            >
              <span className="flex min-w-0 flex-col gap-1">
                <span className="min-w-0 font-semibold break-words text-ink">{po.number}</span>
                <span className="text-sm break-words text-ink-muted">
                  {t('rowMeta', {
                    supplier: po.supplier.legalName,
                    amount: rupees(po.totalPaise),
                    when: day(po.issuedAt),
                  })}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <PurchaseOrderStatusBadge status={po.status} />
                {po.status === 'issued' ? (
                  <AcknowledgmentBadge waiting={po.awaitsAcknowledgment} />
                ) : null}
                <Link href={purchaseOrderHref(acting.id, po.id)} className={cta('outline', 'sm')}>
                  {t.rich('open', { number: po.number, hidden })}
                </Link>
              </span>
            </li>
          ))}
        </ul>
      )}
    </AccountPage>
  );
}
