// One purchase order of a business (docs/design/purchasing.md §9; TD-06): its number, the
// revision in force (or an earlier one, by `revision`), both parties, the delivery, the goods and
// their totals, how it was paid and the buyer's terms; every revision with the supplier's
// acknowledgment of it; what it maps to (the fulfilment order, its shipment, the supplier's
// invoice); and, for a member who places the business's orders while nothing is dispatched, the
// forms that amend or cancel it; links to what arrived and to its invoices' match (TD-15). Only the
// business's members reach it. In the site's look.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AccountHead, AccountPage, Muted, Notice } from '../../../../../../components/account/ds';
import {
  AcknowledgmentBadge,
  PurchaseOrderDocument,
  PurchaseOrderMapping,
  PurchaseOrderRevisions,
  PurchaseOrderStatusBadge,
  PurchaseOrderSteps,
} from '../../../../../../components/account/purchase-order';
import { cta } from '../../../../../../components/ds/styles';
import { tradePurchaseOrders } from '../../../../../../i18n/messages/trade-purchase-orders';
import { getLocale, getT } from '../../../../../../i18n/server';
import { day } from '../../../../../../lib/account/format';
import { errorText, noticeText } from '../../../../../../lib/account/messages';
import {
  PURCHASE_ORDER_ID,
  purchaseOrderActions,
  purchaseOrderHref,
  purchaseOrderPrintHref,
  purchaseOrdersHref,
  revisionOf,
} from '../../../../../../lib/account/purchase-orders';
import { mayPlace } from '../../../../../../lib/account/saved-purchases';
import { businessReceivingHref } from '../../../../../../lib/account/receiving';
import { accountReceiving } from '../../../../../../i18n/messages/account-receiving';
import { accountMatching } from '../../../../../../i18n/messages/account-matching';
import { matchingHref } from '../../../../../../lib/account/matching';
import { accountSupplierPerformance } from '../../../../../../i18n/messages/account-supplier-performance';
import { supplierPerformanceHref } from '../../../../../../lib/account/supplier-performance';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { boqOrgsOf } from '../../../boqs/org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradePurchaseOrders);
  return { title: t('detailMetaTitle') };
}

type Search = Promise<{ for?: string; revision?: string; notice?: string; error?: string }>;

export default async function PurchaseOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Search;
}) {
  const [{ id }, search, locale, t, r, mt, pt] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(tradePurchaseOrders),
    getT(accountReceiving),
    getT(accountMatching),
    getT(accountSupplierPerformance),
  ]);
  if (!PURCHASE_ORDER_ID.test(id) || !search.for) notFound();
  const revision = revisionOf(search.revision);
  const customer = await requireCustomer(purchaseOrderHref(search.for, id, revision));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const { data: order, response } = await coreApi(customer.token).GET(
    '/v1/orgs/{orgId}/purchase-orders/{purchaseOrderId}',
    {
      params: {
        path: { orgId: acting.id, purchaseOrderId: id },
        query: revision ? { revision } : {},
      },
    },
  );
  if (response.status === 404 || response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!order) throw new Error(`purchase order failed with HTTP ${response.status}`);
  const canPlace = mayPlace(acting);
  const current = order.terms.revision === order.revision;
  // The forms act on the revision in force, so they show only beside it.
  const actions = current
    ? purchaseOrderActions(order, { canPlace })
    : { amend: false, cancel: false };
  const told = noticeText(search.notice, locale);
  const problem = errorText(search.error, locale);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchaseOrdersHref(acting.id), label: t('title') }}
        title={t('headTitle', { number: order.number })}
        meta={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            {t('revisionLine', { revision: order.terms.revision, when: day(order.issuedAt) })} ·{' '}
            <PurchaseOrderStatusBadge status={order.status} />
            {order.status === 'issued' ? (
              <AcknowledgmentBadge waiting={order.awaitsAcknowledgment} />
            ) : null}
          </span>
        }
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {current ? null : (
        <Notice tone="warning">
          {t('olderRevision', { revision: order.terms.revision, current: order.revision })}{' '}
          <Link href={purchaseOrderHref(acting.id, order.id)} className="font-semibold underline">
            {t('toCurrent')}
          </Link>
        </Notice>
      )}
      <Link
        href={purchaseOrderPrintHref(acting.id, order.id, order.terms.revision)}
        className={`${cta('outline', 'md')} self-start`}
      >
        {t('print')}
      </Link>
      <PurchaseOrderDocument terms={order.terms} />
      <PurchaseOrderRevisions orgId={acting.id} order={order} />
      <PurchaseOrderMapping orgId={acting.id} order={order} />
      <Link
        href={businessReceivingHref(acting.id, order.orderId)}
        className={`${cta('outline', 'md')} self-start`}
      >
        {r('receivingLink')}
      </Link>
      {order.status === 'issued' ? (
        <Link
          href={matchingHref(acting.id, order.orderId)}
          className={`${cta('outline', 'md')} self-start`}
        >
          {mt('matchingLink')}
        </Link>
      ) : null}
      {/* TD-18 (supplier-statements.md S9): the supplier's figures over this business's orders. */}
      <Link
        href={supplierPerformanceHref(acting.id, order.supplier.orgId)}
        className={`${cta('outline', 'md')} self-start`}
      >
        {pt('link')}
      </Link>
      <PurchaseOrderSteps orgId={acting.id} order={order} actions={actions} />
      {current && order.status === 'issued' && !actions.amend ? (
        <Muted>{t(order.outstanding ? 'placeOnly' : 'notOutstanding')}</Muted>
      ) : null}
    </AccountPage>
  );
}
