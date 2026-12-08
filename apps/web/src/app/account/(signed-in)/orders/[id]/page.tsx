// A shop order's page (docs/design/marketplace-orders.md §3, §4, §10): the payment while it is
// open, then each seller's part on its own, where to get help, and buying the same again. Comms'
// `checkout` link opens it (packages/contracts links). Amounts are what the customer pays, after
// any promotion (promotions.md §6); the totals show the discount and who paid it. In the site's
// look (TF-UI-40). An order whose suppliers share one vehicle shows the trip and each one's stop
// (shared-transport.md S14, TD-24).
import type { BrandConfig } from '@brand/config';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Fragment } from 'react';
import { AutoRefresh } from '../../../../../components/account/auto-refresh';
import { OrderFulfilment } from '../../../../../components/account/order-fulfilment';
import { OrderHandover } from '../../../../../components/account/order-handover';
import { OrderDeliveryCodes } from '../../../../../components/account/order-delivery-codes';
import { deliveryCodeNotice } from '../../../../../lib/account/delivery-codes';
import { OrderPayment } from '../../../../../components/account/order-payment';
import { OrderDebitNotes } from '../../../../../components/account/order-debit-notes';
import { OrderReceiving } from '../../../../../components/account/order-receiving';
import { OrderCertificates } from '../../../../../components/account/order-certificates';
import { certificateNotice } from '../../../../../lib/account/material-proof';
import { OrderReturns } from '../../../../../components/account/order-returns';
import { ChangeOrder, PaymentReceipt } from '../../../../../components/account/order-changes';
import { receiptPdf } from '../../../../../lib/account/buyer-extras';
import { OrderSharedTrip } from '../../../../../components/account/order-shared-trip';
import { OrderTransport } from '../../../../../components/account/order-transport';
import { transportNotice } from '../../../../../lib/account/transport';
import {
  AccountHead,
  AccountPage,
  Actions,
  Facts,
  Notice,
  Panel,
  QUOTE,
} from '../../../../../components/account/ds';
import {
  BilledTo,
  CheckoutPayment,
  CheckoutTotals,
  OrderInstallations,
  OrderLabels,
  Reorder,
  SellerOrderSection,
} from '../../../../../components/account/shop-order-view';
import { cta } from '../../../../../components/ds/styles';
import { COLUMN_STACK, MAIN_SIDE } from '../../../../../components/storefront/shop-ds';
import type { TranslatorOf } from '../../../../../i18n/catalogue';
import { ordersPages } from '../../../../../i18n/messages/orders-pages';
import { getLocale, getT } from '../../../../../i18n/server';
import { moment, rupees } from '../../../../../lib/account/format';
import { fulfilmentNotice } from '../../../../../lib/account/fulfilment';
import { handoverNotice } from '../../../../../lib/account/handover';
import { receivingNotice } from '../../../../../lib/account/receiving';
import { returnsNotice } from '../../../../../lib/account/returns';
import { errorText, noticeText } from '../../../../../lib/account/messages';
import { restStands } from '../../../../../lib/account/order-recovery';
import { CHECKOUT_ID, shopSettling, type Checkout } from '../../../../../lib/account/orders';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { newRequestPath } from '../../../../../lib/account/support';
import { labelText, statementMediaId } from '../../../../../lib/account/trade-extras';
import { mockPaymentsEnabled } from '../../../../../lib/mock-providers';
import { runtimeBrand } from '../../../../../lib/brand';
import { partOn } from '../../../../../lib/edition';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(ordersPages);
  return { title: t('orderMetaTitle') };
}

/** How long an unpaid order's page looks for the aggregator's confirmation by itself. */
const UNPAID_REFRESH_SECONDS = 120;

type Params = Promise<{ id: string }>;
type Search = Promise<{
  notice?: string;
  error?: string;
  fulfilment?: string;
  receiving?: string;
  certificate?: string;
  returns?: string;
  handover?: string;
  /** buyer-transport.md T14 (TD-30): the outcome of an ask to change how a part comes. */
  transport?: string;
  /** own-delivery.md D3 (FG-14): the outcome of asking a new delivery code. */
  deliveryCode?: string;
  /** buyer-extras.md DL6 (FG-13): the payment receipt's PDF asked for. */
  receipt?: string;
}>;

/** Where the goods go and who takes them, then what the checkout came to. */
function OrderDetails({
  checkout,
  brand,
  t,
}: {
  checkout: Checkout;
  brand: BrandConfig;
  t: TranslatorOf<typeof ordersPages>;
}) {
  return (
    <aside className={COLUMN_STACK} aria-label={t('deliveryDetails')}>
      <Panel id="delivery" title={t('delivery')}>
        <Facts
          className="sm:grid-cols-1"
          items={[
            { key: 'to', label: t('to'), value: `${checkout.city} ${checkout.pincode}` },
            {
              key: 'who',
              label: t('whoTakes'),
              value: `${checkout.delivery.contactName}, ${checkout.delivery.contactPhone}`,
            },
            ...(checkout.delivery.floor
              ? [{ key: 'floor', label: t('floor'), value: checkout.delivery.floor }]
              : []),
          ]}
        />
        {checkout.delivery.note ? <p className={QUOTE}>“{checkout.delivery.note}”</p> : null}
      </Panel>
      <Panel id="paid" title={t('paid')}>
        <CheckoutTotals brand={brand} checkout={checkout} />
      </Panel>
    </aside>
  );
}

export default async function ShopOrderPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [locale, t] = await Promise.all([getLocale(), getT(ordersPages)]);
  const brand = await runtimeBrand();
  const [
    { id },
    {
      notice,
      error,
      fulfilment,
      receiving,
      returns,
      handover,
      transport,
      certificate,
      deliveryCode,
      receipt,
    },
  ] = await Promise.all([params, searchParams]);
  if (!CHECKOUT_ID.test(id)) notFound();
  const customer = await requireCustomer(`/account/orders/${id}`);
  const { data: checkout, response } = await coreApi(customer.token).GET('/v1/checkouts/{id}', {
    params: { path: { id } },
  });
  if (response.status === 404) notFound();
  if (!checkout) throw new Error(`checkout failed with HTTP ${response.status}`);
  const now = new Date();
  // supplier-fulfilment.md F6, F7: each part's delays, failed attempts and extra charges; a part
  // whose updates cannot be read shows without them.
  const updates = new Map(
    await Promise.all(
      checkout.orders.map(async (order) => {
        const res = await coreApi(customer.token)
          .GET('/v1/checkouts/{id}/orders/{orderId}/fulfilment', {
            params: { path: { id, orderId: order.id } },
          })
          .catch(() => null);
        return [order.id, res?.data ?? null] as const;
      }),
    ),
  );
  // goods-receiving.md R3: what arrived of each part once it left; a business's order is received
  // on the business's own page, so none shows here.
  const received = new Map(
    checkout.buyer
      ? []
      : await Promise.all(
          checkout.orders.map(async (order) => {
            const res = await coreApi(customer.token)
              .GET('/v1/checkouts/{id}/orders/{orderId}/receiving', {
                params: { path: { id, orderId: order.id } },
              })
              .catch(() => null);
            return [order.id, res?.data ?? null] as const;
          }),
        ),
  );
  // material-proof.md P5 (TP-06): each part's test certificates and the person's checks; a
  // business's order is checked on the business's own page, so none shows here.
  const certified = new Map(
    checkout.buyer
      ? []
      : await Promise.all(
          checkout.orders.map(async (order) => {
            const res = await coreApi(customer.token)
              .GET('/v1/materials-orders/{id}/certificates', {
                params: { path: { id: order.id } },
              })
              .catch(() => null);
            return [order.id, res?.data ?? null] as const;
          }),
        ),
  );
  // returns.md (TD-11): each delivered part's returns and credits, and what is left of them.
  const returned = new Map(
    await Promise.all(
      checkout.orders
        .filter((order) =>
          ['delivered', 'returning', 'refunded', 'released'].includes(order.status),
        )
        .map(async (order) => {
          const res = await coreApi(customer.token)
            .GET('/v1/checkouts/{id}/orders/{orderId}/returns', {
              params: { path: { id, orderId: order.id } },
            })
            .catch(() => null);
          return [order.id, res?.data ?? null] as const;
        }),
    ),
  );
  // handover.md P1, H5 (TD-19): each part's handovers, and a store pickup's booking; a part
  // whose handovers cannot be read shows without them.
  const handed = new Map(
    await Promise.all(
      checkout.orders.map(async (order) => {
        const path = { params: { path: { id, orderId: order.id } } };
        const [list, booked] = await Promise.all([
          coreApi(customer.token)
            .GET('/v1/checkouts/{id}/orders/{orderId}/handovers', path)
            .catch(() => null),
          order.deliveryMode === 'pickup'
            ? coreApi(customer.token)
                .GET('/v1/checkouts/{id}/orders/{orderId}/pickup-booking', path)
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        return [
          order.id,
          { handovers: list?.data?.handovers ?? [], booking: booked?.data?.booking ?? null },
        ] as const;
      }),
    ),
  );
  // own-delivery.md D1, D5 (FG-14): the buyer's codes for a part the seller delivers itself while
  // it is on the road; a part whose codes cannot be read shows without them.
  const codes = new Map(
    await Promise.all(
      checkout.orders
        .filter((order) => order.deliveryMode === 'seller' && order.status === 'dispatched')
        .map(async (order) => {
          const res = await coreApi(customer.token)
            .GET('/v1/checkouts/{id}/orders/{orderId}/delivery-codes', {
              params: { path: { id, orderId: order.id } },
            })
            .catch(() => null);
          return [order.id, res?.data ?? null] as const;
        }),
    ),
  );
  // payment-visibility.md Y1 (TD-12): each part's payment and refunds; one that cannot be read
  // says so.
  const paid = new Map(
    await Promise.all(
      checkout.orders.map(async (order) => {
        const res = await coreApi(customer.token)
          .GET('/v1/checkouts/{id}/orders/{orderId}/payment', {
            params: { path: { id, orderId: order.id } },
          })
          .catch(() => null);
        return [order.id, res?.data ?? null] as const;
      }),
    ),
  );
  // gst-documents.md §3 (FG-05): a seller's price increase on a part once it was invoiced; a
  // part whose increases cannot be read shows without them.
  const raised = new Map(
    await Promise.all(
      checkout.orders
        .filter((order) =>
          ['dispatched', 'delivered', 'returning', 'released', 'refunding', 'refunded'].includes(
            order.status,
          ),
        )
        .map(async (order) => {
          const res = await coreApi(customer.token)
            .GET('/v1/checkouts/{id}/orders/{orderId}/debit-notes', {
              params: { path: { id, orderId: order.id } },
            })
            .catch(() => null);
          return [order.id, res?.data ?? null] as const;
        }),
    ),
  );
  // buyer-transport.md T15 (TD-30): how each part comes, as chosen at checkout, and its asks; a
  // part placed without a choice, or whose way cannot be read, shows without it.
  const ways = new Map(
    await Promise.all(
      checkout.orders.map(async (order) => {
        const res = await coreApi(customer.token)
          .GET('/v1/checkouts/{id}/orders/{orderId}/transport', {
            params: { path: { id, orderId: order.id } },
          })
          .catch(() => null);
        return [order.id, res?.data?.transport ?? null] as const;
      }),
    ),
  );
  // shared-transport.md S14 (TD-24): the shared vehicle, when its suppliers share one; an order
  // whose trip cannot be read shows without it.
  const shared = await coreApi(customer.token)
    .GET('/v1/checkouts/{id}/shared-trip', { params: { path: { id } } })
    .then((res) => res.data?.trip ?? null)
    .catch(() => null);
  // buyer-extras.md DL2 (FG-13): an order waiting for payment may be changed, or says why not.
  const changes =
    checkout.status === 'pending_payment'
      ? await coreApi(customer.token)
          .GET('/v1/checkouts/{id}/edit', { params: { path: { id } } })
          .then((res) => res.data ?? null)
          .catch(() => null)
      : null;
  // DL6: the receipt asked for, as Media answers for it.
  const receiptMedia = statementMediaId(receipt);
  const receiptFile =
    checkout.status === 'paid' && receiptMedia
      ? await coreApi(customer.token)
          .GET('/v1/media/{mediaId}', { params: { path: { mediaId: receiptMedia } } })
          .then(receiptPdf)
      : null;
  const labels = labelText(checkout, locale);
  const told = noticeText(notice, locale);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: '/account/orders', label: t('orderEyebrow') }}
        title={t('orderTitle', { date: moment(checkout.createdAt) })}
        meta={`${t('orderMeta', {
          amount: rupees(checkout.totals.payPaise),
          n: checkout.orders.length,
          city: checkout.city,
          pincode: checkout.pincode,
        })}${labels ? ` · ${labels}` : ''}`}
      >
        <Actions>
          <Link
            href={newRequestPath({ orderId: checkout.orders[0]?.id ?? '' })}
            className={cta('outline', 'md')}
          >
            {t('getHelp')}
          </Link>
          <Reorder checkout={checkout} />
          {checkout.status === 'paid' ? (
            <Link
              href={`/account/reorders/new?from=${checkout.id}`}
              className={cta('outline', 'md')}
            >
              {t('reorderSchedule')}
            </Link>
          ) : null}
        </Actions>
      </AccountHead>
      {told ? <Notice tone="success">{told}</Notice> : null}
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      <CheckoutPayment checkout={checkout} standIn={mockPaymentsEnabled()} />
      {changes ? <ChangeOrder checkoutId={checkout.id} view={changes} /> : null}
      <BilledTo checkout={checkout} />
      <OrderLabels checkout={checkout} />
      {shopSettling(checkout) && error !== 'payment_unavailable' ? (
        <AutoRefresh
          stopAfterSeconds={
            checkout.status === 'pending_payment' ? UNPAID_REFRESH_SECONDS : undefined
          }
        />
      ) : null}
      <div className={MAIN_SIDE}>
        <div className={COLUMN_STACK}>
          <OrderSharedTrip trip={shared} />
          {checkout.orders.map((order) => {
            const update = updates.get(order.id);
            return (
              <Fragment key={order.id}>
                <SellerOrderSection
                  brand={brand}
                  order={order}
                  now={now}
                  rest={restStands(checkout, order.id)}
                />
                <OrderPayment view={paid.get(order.id) ?? null} />
                <OrderDebitNotes
                  checkoutId={checkout.id}
                  orderId={order.id}
                  view={raised.get(order.id) ?? null}
                />
                {update ? (
                  <OrderFulfilment
                    checkoutId={checkout.id}
                    fulfilment={update}
                    notice={fulfilmentNotice(fulfilment)}
                  />
                ) : null}
                <OrderTransport
                  checkoutId={checkout.id}
                  orderId={order.id}
                  view={ways.get(order.id) ?? null}
                  open={['paid', 'confirmed'].includes(order.status)}
                  notice={transportNotice(transport)}
                />
                <OrderDeliveryCodes
                  checkoutId={checkout.id}
                  orderId={order.id}
                  view={codes.get(order.id) ?? null}
                  notice={deliveryCodeNotice(deliveryCode)}
                />
                <OrderHandover
                  checkoutId={checkout.id}
                  orderId={order.id}
                  pickup={
                    order.deliveryMode === 'pickup' &&
                    ['paid', 'confirmed', 'dispatched'].includes(order.status)
                  }
                  booking={handed.get(order.id)?.booking ?? null}
                  handovers={handed.get(order.id)?.handovers ?? []}
                  notice={handoverNotice(handover)}
                />
                {received.get(order.id) ? (
                  <OrderReceiving
                    view={received.get(order.id)!}
                    place={{ checkoutId: checkout.id }}
                    canReceive
                    canInspect
                    notice={receivingNotice(receiving)}
                  />
                ) : null}
                {certified.get(order.id) ? (
                  <OrderCertificates
                    view={certified.get(order.id)!}
                    place={{ checkoutId: checkout.id }}
                    canCheck
                    notice={certificateNotice(certificate)}
                  />
                ) : null}
                {returned.get(order.id) ? (
                  <OrderReturns
                    view={returned.get(order.id)!}
                    checkoutId={checkout.id}
                    lines={order.lines}
                    notice={returnsNotice(returns)}
                  />
                ) : null}
              </Fragment>
            );
          })}
          {/* Installations are a link to Projects' quick jobs (editions.md §5 L1). */}
          {(await partOn('link.installations')) ? <OrderInstallations checkout={checkout} /> : null}
          {checkout.status === 'paid' ? (
            <PaymentReceipt
              checkoutId={checkout.id}
              pdf={receiptFile}
              href={`/account/orders/${checkout.id}/receipt?${new URLSearchParams({ media: receiptMedia ?? '' }).toString()}`}
            />
          ) : null}
        </div>
        <OrderDetails checkout={checkout} brand={brand} t={t} />
      </div>
    </AccountPage>
  );
}
