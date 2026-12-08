// One of the shop's orders to this seller (seller-hub.md §9 Q9; marketplace-orders.md §3, §4):
// its state and the step to take now, what to pick, the shipment, where it goes, a return or claim
// with what the buyer sent, the papers, and the money; for a business's order, the buyer's
// purchase order and its acknowledgment (purchasing.md P17) and its invoices' match
// (invoice-matching.md §6). Comms' `seller_marketplace_order` link
// opens it. Another seller's order is not found. In the app's look (TF-UI-40): a record page, the
// step, the pick list and a return in the main column, the shipment and the money beside them.
import { hubSettings, tdsSection } from '../../../../lib/api';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LINE, LINES, PhotoStrip } from '../../../../components/desk';
import {
  Done,
  FIELD,
  Facts,
  HUB_CONTROL,
  HubHead,
  Muted,
  NotDone,
  Page,
  Panel,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  SUB_TITLE,
  StateBadge,
  TEXT_LINK,
  cn,
  hubCta,
} from '../../../../components/ds';
import { FulfilmentPanel } from '../../../../components/fulfilment-panel';
import { MatchingPanel } from '../../../../components/matching-panel';
import { PartsPanel } from '../../../../components/parts-panel';
import { CertificatesPanel } from '../../../../components/certificates-panel';
import { DebitNotesPanel } from '../../../../components/debit-notes-panel';
import { OrderMoney, OrderSteps, PickList } from '../../../../components/order-panels';
import { PayoutStatus } from '../../../../components/payout-status';
import { PurchaseOrderPanel } from '../../../../components/purchase-order-panel';
import { ReturnsPanel } from '../../../../components/returns-panel';
import { orderFulfilment } from '../../../../lib/fulfilment-api';
import { day, moment, rupees } from '../../../../lib/format';
import { errorText, noticeText } from '../../../../lib/messages';
import {
  allowedSteps,
  DELIVERY_TEXT,
  ewayBillText,
  orderStatus,
  RETURN_REASON_TEXT,
  returnText,
  returnTitle,
  SELLER_ORDER_ID,
  SHIPMENT_TEXT,
  shipTo,
  type SellerOrder,
} from '../../../../lib/orders';
import { counterPanel, pickupPanel, VEHICLE_TEXT } from '../../../../lib/pickup-code';
import { coreApi, requireSeller } from '../../../../lib/session';
import { confirmCounterPickup, confirmPickup, renewPickupCode } from '../../pickup-actions';
import { CollectorFields, HandoverPanel } from '../../../../components/handover-panel';
import { SharedTripPanel } from '../../../../components/shared-trip-panel';
import { TransportPanel } from '../../../../components/transport-panel';
import { vehicleFrom } from '../../../../lib/handover';
import { runtimeBrand } from '../../../../lib/brand';

export const metadata: Metadata = { title: 'Order' };

type Params = Promise<{ id: string }>;
type Search = Promise<Record<string, string | undefined>>;
type Fact = { key: string; label: string; value: string };

/** A code's box: its state in its border, the words saying it too. */
// i18n-ignore: class names
const CODE_BOX =
  'border-border bg-surface-sunken data-[tone=problem]:border-danger-border data-[tone=you]:border-signal flex min-w-0 flex-col gap-3 rounded-xl border p-4';

/** A code box's line: muted, or in red when something went wrong. */
// i18n-ignore: class names
const codeLine = (tone: string) =>
  tone === 'problem' ? 'text-danger-fg text-sm font-medium' : 'text-ink-muted text-sm';

/** Six digits typed at the door or the counter: a driver's (pickup-otp.md) or a buyer's (E4). */
function CodeForm(props: {
  action: (form: FormData) => Promise<void>;
  orderId: string;
  shipmentId?: string;
  label: string;
  hint: string;
  submit: string;
  /** More fields before the button (handover.md P3: who collects at the counter). */
  children?: ReactNode;
}) {
  return (
    <form action={props.action} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="orderId" value={props.orderId} />
      {props.shipmentId ? <input type="hidden" name="shipmentId" value={props.shipmentId} /> : null}
      <label className={cn(FIELD, 'w-full sm:w-56')}>
        <span>{props.label}</span>
        <input
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 \-]{6,7}"
          maxLength={7}
          required
          aria-describedby={props.hint}
          className={HUB_CONTROL}
        />
      </label>
      {props.children}
      <button type="submit" className={hubCta('brand')}>
        {props.submit}
      </button>
    </form>
  );
}

const PAPER: Record<string, string> = {
  supply: 'Tax invoice',
  credit_note: 'Credit note',
  debit_note: 'Debit note',
};

/** Where the goods go and how: the facts of the shipment, the delivery or the counter. */
function shipmentFacts(order: SellerOrder): Fact[] {
  const atCounter = order.deliveryMode === 'pickup';
  const to = shipTo(order);
  const s = order.shipment;
  const eway = ewayBillText(order, order.deliveryMode);
  const facts: (Fact | null)[] = [
    atCounter
      ? null
      : {
          key: 'to',
          label: 'Goes to',
          value: `${to.lines.join(', ')}${to.contact ? ` · ${to.contact}` : ''}`,
        },
    order.location
      ? {
          key: 'from',
          label: atCounter ? 'The buyer collects from' : 'Collected from',
          value: `${order.location.code}, ${order.location.name}`,
        }
      : null,
    s
      ? {
          key: 'carrier',
          label: 'Carrier',
          value: `${SHIPMENT_TEXT[s.status] ?? s.status}${s.awb ? ` · tracking ${s.awb}` : ''}`,
        }
      : null,
    s ? { key: 'pickup-day', label: 'Pickup day', value: day(s.pickupDate) } : null,
    s?.vehicleClass
      ? { key: 'vehicle', label: 'The carrier sends', value: VEHICLE_TEXT[s.vehicleClass] }
      : null,
    order.promisedDate
      ? { key: 'promised', label: 'Promised to the buyer', value: day(order.promisedDate) }
      : null,
    // A contractor buying for a job wants it by its milestone's start (procurement.md V4).
    order.wantedBy
      ? { key: 'wanted', label: 'The buyer wants it by', value: day(order.wantedBy) }
      : null,
    eway ? { key: 'eway', label: 'E-way bill', value: eway } : null,
    order.deliveredAt
      ? {
          key: 'delivered',
          label: 'Delivered',
          value: `${moment(order.deliveredAt)}${order.receivedBy ? ` to ${order.receivedBy}` : ''}`,
        }
      : null,
    order.cancelReason ? { key: 'cancelled', label: 'Cancelled', value: order.cancelReason } : null,
  ];
  return facts.filter((f): f is Fact => f !== null);
}

/** The codes typed when the goods leave: the driver's, or the buyer's at the counter. */
function PickupCodes({ order, now }: { order: SellerOrder; now: Date }) {
  const pickup = order.deliveryMode === 'seller' ? null : pickupPanel(order.pickupCode, now);
  const counter = counterPanel(order.counterPickup, order.status);
  return (
    <>
      {pickup && order.pickupCode ? (
        <div className={CODE_BOX} data-tone={pickup.tone}>
          <h3 id="pickup-code-title" className={SUB_TITLE}>
            Pickup code
          </h3>
          <p className={codeLine(pickup.tone)} id="pickup-code-hint">
            {pickup.text}
          </p>
          {pickup.canEnter ? (
            <CodeForm
              action={confirmPickup}
              orderId={order.id}
              shipmentId={order.pickupCode.shipmentId}
              label="The driver’s pickup code"
              hint="pickup-code-hint"
              submit="Confirm the pickup"
            />
          ) : null}
          {pickup.canRenew ? (
            <form action={renewPickupCode}>
              <input type="hidden" name="orderId" value={order.id} />
              <input type="hidden" name="shipmentId" value={order.pickupCode.shipmentId} />
              <button type="submit" className={hubCta(pickup.canEnter ? 'outline' : 'brand')}>
                Send the driver a new code
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
      {counter ? (
        <div className={CODE_BOX} data-tone={counter.tone}>
          <h3 className={SUB_TITLE}>The buyer’s pickup code</h3>
          <p className={codeLine(counter.tone)} id="counter-code-hint">
            {counter.text}
          </p>
          {counter.canEnter ? (
            <CodeForm
              action={confirmCounterPickup}
              orderId={order.id}
              label="The buyer’s pickup code"
              hint="counter-code-hint"
              submit="Hand over the goods"
            >
              <CollectorFields />
            </CodeForm>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** What the buyer asked: a return or a damage claim, what they wrote and sent. */
function IssuePanel({
  order,
  releaseDays,
  supportPhone,
}: {
  order: SellerOrder;
  releaseDays: number;
  supportPhone: string;
}) {
  const r = order.return;
  const c = order.claim;
  const asked: Fact[] = r
    ? [
        { key: 'state', label: 'State', value: returnText(r) },
        {
          key: 'reason',
          label: 'Reason',
          value: `${RETURN_REASON_TEXT[r.reason] ?? r.reason}; ${
            r.outcome === 'replace' ? 'the buyer wants a replacement' : 'refund'
          }`,
        },
        { key: 'refund', label: 'Refund', value: rupees(r.refundPaise) },
      ]
    : c
      ? [
          {
            key: 'state',
            label: 'State',
            value:
              c.status === 'open'
                ? 'Under review by our team'
                : c.status === 'rejected'
                  ? 'Not accepted'
                  : `Accepted${c.refundPaise ? `: ${rupees(c.refundPaise)} refunded` : ''}`,
          },
        ]
      : [];
  const wrote: Fact[] = order.evidence
    ? [{ key: 'wrote', label: 'The buyer wrote', value: `“${order.evidence.description}”` }]
    : [];
  const photos = (order.evidence?.photos ?? []).flatMap((p) =>
    p.url ? [{ id: p.id, url: p.url }] : [],
  );
  return (
    <Panel id="issue" title={r ? returnTitle(r) : 'Damage claim'}>
      <Facts items={[...asked, ...wrote]} />
      {photos.length > 0 ? (
        <PhotoStrip
          label="Photos the buyer sent"
          photos={photos}
          alt={(i) => `The buyer’s photo ${i + 1}`}
        />
      ) : null}
      <Muted>
        Returns within the {releaseDays} days go ahead unless you are asked to agree to them below.
        If you disagree with one, call our seller support on{' '}
        <a href={`tel:${supportPhone}`} className={TEXT_LINK}>
          {supportPhone}
        </a>
        .
      </Muted>
    </Panel>
  );
}

export default async function SellerOrderPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const brand = await runtimeBrand();
  const { id } = await params;
  if (!SELLER_ORDER_ID.test(id)) notFound();
  const query = await searchParams;
  const seller = await requireSeller(`/seller-orders/${id}`);
  const { data: order, response } = await coreApi(seller.token).GET(
    '/v1/orgs/{orgId}/seller-orders/{id}',
    { params: { path: { orgId: seller.org.id, id } } },
  );
  if (response.status === 404) notFound();
  if (!order) throw new Error(`seller order failed with HTTP ${response.status}`);
  const now = new Date();
  const at = { params: { path: { orgId: seller.org.id, id } } };
  const checkable =
    order.deliveryMode !== 'platform' && ['paid', 'confirmed'].includes(order.status);
  const [
    settings,
    section,
    purchase,
    fulfilment,
    receiving,
    returned,
    handed,
    booked,
    vehicle,
    payout,
    matching,
    shared,
    way,
    certificates,
    debitNotes,
  ] = await Promise.all([
    hubSettings(),
    tdsSection(),
    // TD-06: the buyer's purchase order, when a business bought it; the page stands without it.
    coreApi(seller.token)
      .GET('/v1/orgs/{orgId}/seller-orders/{id}/purchase-order', at)
      .catch(() => null),
    orderFulfilment(seller, id),
    // TD-10: parts sent and what the buyer received; the page stands without it.
    coreApi(seller.token)
      .GET('/v1/orgs/{orgId}/seller-orders/{id}/receiving', at)
      .catch(() => null),
    // TD-11: the order's returns and credits; the page stands without them.
    coreApi(seller.token)
      .GET('/v1/orgs/{orgId}/seller-orders/{id}/returns', at)
      .catch(() => null),
    // TD-19: the handovers, the buyer's pickup booking and the vehicle check of the order; each
    // is left out when it cannot be read.
    coreApi(seller.token)
      .GET('/v1/orgs/{orgId}/seller-orders/{id}/handovers', at)
      .catch(() => null),
    order.deliveryMode === 'pickup'
      ? coreApi(seller.token)
          .GET('/v1/orgs/{orgId}/seller-orders/{id}/pickup-booking', at)
          .catch(() => null)
      : Promise.resolve(null),
    // Only when asked (the panel's form): each check counts against the hourly limit.
    checkable && query.vehicleCheck === '1'
      ? coreApi(seller.token)
          .POST('/v1/orgs/{orgId}/seller-orders/{id}/vehicle-check', {
            ...at,
            body: vehicleFrom(query.vehicleClass, null),
          })
          .catch(() => null)
      : Promise.resolve(null),
    // TD-12: where the order's money stands, for the owners (org:money:read); left out else.
    seller.isOwner
      ? coreApi(seller.token)
          .GET('/v1/orgs/{orgId}/seller-orders/{id}/payout', at)
          .catch(() => null)
      : Promise.resolve(null),
    // TD-15: its invoices and the buyer's match, for an order bought under a purchase order.
    coreApi(seller.token)
      .GET('/v1/orgs/{orgId}/seller-orders/{id}/matching', at)
      .catch(() => null),
    // TD-24: its own stop on a shared trip, when the carrier delivers it; left out unread.
    order.deliveryMode === 'platform'
      ? coreApi(seller.token)
          .GET('/v1/orgs/{orgId}/seller-orders/{id}/shared-trip', at)
          .catch(() => null)
      : Promise.resolve(null),
    // TD-30: how the buyer chose it to come, and an ask to change it; left out unread.
    coreApi(seller.token)
      .GET('/v1/orgs/{orgId}/seller-orders/{id}/transport', at)
      .catch(() => null),
    // TP-06: the order's test certificates and the buyer's checks; left out unread.
    coreApi(seller.token)
      .GET('/v1/orgs/{orgId}/seller-orders/{id}/certificates', at)
      .then((r) => r.data ?? null)
      .catch(() => null),
    // FG-05: its price increases and their debit notes; left out unread.
    coreApi(seller.token)
      .GET('/v1/orgs/{orgId}/seller-orders/{id}/debit-notes', at)
      .then((r) => r.data?.debitNotes ?? null)
      .catch(() => null),
  ]);
  const purchaseOrder = purchase?.data?.purchaseOrder ?? null;
  const status = orderStatus(order);
  const own = order.deliveryMode === 'seller';
  const atCounter = order.deliveryMode === 'pickup';

  return (
    <Page>
      <HubHead
        back={{ href: '/orders', label: 'Orders' }}
        title={`Order of ${moment(order.createdAt)}`}
        meta={
          <>
            <StateBadge tone={status.tone}>{status.label}</StateBadge>{' '}
            {rupees(order.money.goodsPaise)} of goods · {DELIVERY_TEXT[order.deliveryMode]}
          </>
        }
      >
        <Link href={`/seller-orders/${order.id}/packing-slip`} className={hubCta('outline')}>
          Packing slip
        </Link>
      </HubHead>
      <Done text={noticeText(query.notice)} />
      <NotDone text={errorText(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <OrderSteps
            kind="shop"
            id={order.id}
            allowed={allowedSteps(order, now, seller.isOwner)}
            ownDelivery={own}
            storePickup={atCounter}
            acceptBy={order.acceptBy}
            ewayBillRequired={order.ewayBillRequired}
            now={now}
          />
          <Panel id="pick" title="What to pack">
            <PickList lines={order.lines} />
          </Panel>
          {fulfilment ? (
            <FulfilmentPanel
              order={order}
              fulfilment={fulfilment}
              isOwner={seller.isOwner}
              now={now}
            />
          ) : null}
          <TransportPanel orderId={order.id} view={way?.data?.transport ?? null} />
          <SharedTripPanel trip={shared?.data?.trip ?? null} />
          <HandoverPanel
            orderId={order.id}
            check={vehicle?.data?.check ?? null}
            canCheckVehicle={checkable}
            booking={booked?.data?.booking ?? null}
            handovers={handed?.data?.handovers ?? []}
            canReportPickup={atCounter && order.status === 'dispatched'}
          />
          {certificates ? <CertificatesPanel view={certificates} isOwner={seller.isOwner} /> : null}
          {debitNotes ? (
            <DebitNotesPanel
              orderId={order.id}
              orderStatus={order.status}
              lines={order.lines}
              notes={debitNotes}
              isOwner={seller.isOwner}
            />
          ) : null}
          {receiving?.data && own && order.status !== 'paid' ? (
            <PartsPanel view={receiving.data} status={order.status} isOwner={seller.isOwner} />
          ) : null}
          {order.return || order.claim ? (
            <IssuePanel
              order={order}
              releaseDays={settings.releaseDays}
              supportPhone={brand.support.phone}
            />
          ) : null}
          {returned?.data ? (
            <ReturnsPanel view={returned.data} lines={order.lines} isOwner={seller.isOwner} />
          ) : null}
          {purchaseOrder && matching?.data ? (
            <MatchingPanel view={matching.data} isOwner={seller.isOwner} />
          ) : null}
        </div>
        <aside className={RECORD_COLUMN} aria-label="Shipment and payout">
          {purchaseOrder ? (
            <PurchaseOrderPanel orderId={order.id} order={purchaseOrder} isOwner={seller.isOwner} />
          ) : null}
          <Panel id="ship" title={own ? 'Delivery' : atCounter ? 'Store pickup' : 'Shipment'}>
            <Facts items={shipmentFacts(order)} className="xl:grid-cols-1" />
            <PickupCodes order={order} now={now} />
          </Panel>
          <Panel id="money" title="Your payout">
            {payout?.data ? <PayoutStatus view={payout.data} lines={order.lines} /> : null}
            <OrderMoney
              releaseDays={settings.releaseDays}
              tdsSection={section}
              release={order.release}
              releaseState={order.releaseState}
              goodsPaise={order.money.goodsPaise}
              releaseAt={order.releaseAt}
              payouts={order.payouts}
            />
            {order.invoices.length > 0 ? (
              <ul className={LINES} aria-label="Invoices">
                {order.invoices.map((i) => (
                  <li key={i.id} className={LINE}>
                    {PAPER[i.kind] ?? 'Invoice'} {i.number}, {rupees(i.totalPaise)},{' '}
                    {day(i.issuedAt)}
                  </li>
                ))}
              </ul>
            ) : null}
          </Panel>
        </aside>
      </div>
    </Page>
  );
}
