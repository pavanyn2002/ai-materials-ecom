// A purchase order's copy for paper (docs/design/purchasing.md §9.5; TD-06): the document at
// one revision, with both parties as their documents name them, laid out as the spec sheet is,
// outside the account's frame. "Print or save as PDF" opens the browser's print dialog. It says
// it is neither a tax invoice nor a receipt. Only the business's members reach it.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PurchaseOrderDocument } from '../../../../components/account/purchase-order';
import { TEXT_LINK } from '../../../../components/ds/styles';
import { TileMark } from '../../../../components/site-chrome';
import { PrintButton } from '../../../../components/storefront/client-bits';
import { tradePurchaseOrders } from '../../../../i18n/messages/trade-purchase-orders';
import { getT } from '../../../../i18n/server';
import { day } from '../../../../lib/account/format';
import {
  PURCHASE_ORDER_ID,
  purchaseOrderHref,
  purchaseOrderPrintHref,
  revisionOf,
} from '../../../../lib/account/purchase-orders';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { runtimeBrand } from '../../../../lib/brand';
import { boqOrgsOf } from '../../(signed-in)/boqs/org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradePurchaseOrders);
  return { title: t('printMetaTitle'), robots: { index: false } };
}

type Search = Promise<{ for?: string; revision?: string }>;

export default async function PurchaseOrderPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Search;
}) {
  const [{ id }, search, t, brand] = await Promise.all([
    params,
    searchParams,
    getT(tradePurchaseOrders),
    runtimeBrand(),
  ]);
  if (!PURCHASE_ORDER_ID.test(id) || !search.for) notFound();
  const revision = revisionOf(search.revision);
  const customer = await requireCustomer(purchaseOrderPrintHref(search.for, id, revision));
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
  const written = order.revisions.find((r) => r.revision === order.terms.revision);
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-6 px-4 py-6 sm:px-6 sm:py-10 print:max-w-none print:p-0 print:text-black"
    >
      <header className="flex flex-wrap items-center justify-between gap-4">
        <p className="m-0 flex items-center gap-2 font-heading text-lg font-bold text-ink print:text-black">
          <TileMark />
          {brand.names.product}
        </p>
        <div data-ds className="flex flex-wrap items-center gap-4 print:hidden">
          <PrintButton />
          <Link
            href={purchaseOrderHref(acting.id, order.id, order.terms.revision)}
            className={TEXT_LINK}
          >
            {t('backToOrder')}
          </Link>
        </div>
      </header>
      <div data-ds className="flex min-w-0 flex-col gap-1">
        <h1 className="font-heading text-3xl leading-tight font-bold tracking-tight text-ink print:text-black">
          {t('documentTitle')}
        </h1>
        <p className="text-base font-semibold text-ink">
          {t('numberLine', {
            number: order.number,
            revision: order.terms.revision,
            when: day(written?.createdAt ?? order.issuedAt),
          })}
        </p>
        <p className="text-sm text-ink-muted">{t('documentNote')}</p>
      </div>
      <PurchaseOrderDocument terms={order.terms} />
    </main>
  );
}
