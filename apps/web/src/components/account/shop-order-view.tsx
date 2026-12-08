// A shop order as the customer follows it (docs/design/marketplace-orders.md §3, §4, M6–M9;
// ui-direction §2 "calm and certain"): one payment for the checkout, then each seller's part on
// its own: where it is, the shipment, the goods and money held, refunds with their dates, the
// papers, and what the customer may do there: cancel before dispatch, confirm it arrived, claim
// doorstep damage, return within the window with photos, or withdraw the return before pickup.
// With a promotion (promotions.md §6), what the customer paid and what the platform paid. A store
// pickup (trade-extras.md E4) says where to collect and where its code stands, and offers a new
// code; a trade buyer keeps the order's client and project labels here (E1). In the site's look
// (TF-UI-40); the stable hooks are `data-slot` names: `shop-order` (with `data-sample`),
// `shop-order-status`, `shop-order-sample-fees`, `order-installation`, `order-totals`,
// `order-money` and `next-action`.
import type { BrandConfig } from '@brand/config';
import { Badge, cn } from '@brand/site-ui';
import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import {
  cancelSellerOrder,
  claimShopOrder,
  confirmShopReceived,
  mockLenderPaysCheckout,
  payCheckout,
  reorder,
  returnShopOrder,
  setCheckoutLabels,
  withdrawShopReturn,
} from '../../app/account/(signed-in)/orders/actions';
import { hasKey } from '../../i18n/catalogue';
import { ordersShopOrderView } from '../../i18n/messages/orders-shop-order-view';
import { requestLocale, serverT } from '../../i18n/server';
import { transferPath } from '../../lib/account/checkout-transfer';
import { payNow } from '../../lib/account/deposit';
import { calendarDay, moment, rupees, TONE_BADGE } from '../../lib/account/format';
import { installationStatusText, installedText } from '../../lib/storefront/installation';
import { MAX_PHOTOS, quantityText } from '../../lib/account/materials';
import {
  canCancel,
  canClaim,
  canConfirmReceipt,
  canReturn,
  canWithdraw,
  customerPaise,
  refundCause,
  refundText,
  returnReasons,
  returnReasonText,
  returnStatusText,
  shipmentText,
  shopOrderStatus,
  shopOrderSteps,
  shopMoneySentence,
  shopOrderStep,
  type Checkout,
  type ShopOrder,
} from '../../lib/account/orders';
import { sampleRefundText } from '../../lib/storefront/samples';
import {
  canAskPickupCode,
  counterPickupText,
  LABEL_MAX,
  labelText,
} from '../../lib/account/trade-extras';
import { DiscountRows } from '../storefront/discount-rows';
import { PLAIN_ROWS } from '../storefront/shop-ds';
import {
  CHECK,
  CHECK_BOX,
  CONTROL,
  cta,
  FIELD,
  FIELDSET,
  HINT,
  LEGEND,
  TEXT_LINK,
} from '../ds/styles';
import {
  Breakdown,
  Disclosure,
  Facts,
  figures,
  Muted,
  NEXT_TEXT,
  NEXT_TITLE,
  NextStep,
  Panel,
  PhotoGrid,
  QUOTE,
  Steps,
} from './ds';
import { LinesTable } from './materials-order-view';
import { PhotoPicker } from './photo-picker';
import { PickupCode } from './pickup-code';
import { SellerCard } from './seller-card';
import { CancelCheckout, PartEnding } from './shop-order-ending';

const Ids = ({ checkoutId, orderId }: { checkoutId: string; orderId?: string }) => (
  <>
    <input type="hidden" name="checkoutId" value={checkoutId} />
    {orderId ? <input type="hidden" name="orderId" value={orderId} /> : null}
  </>
);

/** A form under a disclosure: its fields one under the other, the button last. */
// i18n-ignore: class names
const FORM = 'flex flex-col items-start gap-4';

/** A business purchase (trade-accounts.md T3): whom the sellers' tax invoices are made out to. */
export function BilledTo({ checkout }: { checkout: Checkout }) {
  const buyer = checkout.buyer;
  if (!buyer) return null;
  const t = serverT(ordersShopOrderView);
  return (
    <Panel id="billed-to" title={t('billedTo')}>
      <p className="text-sm leading-relaxed break-words text-ink">
        <strong>{buyer.legalName}</strong>
        {buyer.gstin ? (
          <>
            <br />
            {t('gstin', { gstin: buyer.gstin })}
          </>
        ) : null}
        {buyer.address ? (
          <>
            <br />
            {buyer.address}
          </>
        ) : null}
      </p>
      <Muted>{buyer.gstin ? t('invoiceNamesBusinessGstin') : t('invoiceNamesBusiness')}</Muted>
    </Panel>
  );
}

/**
 * What the checkout cost and what the customer paid of it: the goods, delivery, and with a
 * promotion the total, each promotion's amount and the customer's part (promotions.md §6).
 */
export function CheckoutTotals({
  checkout,
  brand,
}: {
  checkout: Checkout;
  /** The brand in force (R2-75). */
  brand: BrandConfig;
}) {
  const t = serverT(ordersShopOrderView);
  const totals = checkout.totals;
  const discounted = BigInt(totals.discountPaise) > 0n;
  return (
    <>
      <Breakdown slot="order-totals">
        <div>
          <dt>{t('goodsWithGst')}</dt>
          <dd>{figures(rupees(totals.goodsPaise))}</dd>
        </div>
        <div>
          <dt>{t('deliveryWithGst')}</dt>
          <dd>{figures(rupees(BigInt(totals.freightPaise) + BigInt(totals.freightGstPaise)))}</dd>
        </div>
        <div>
          <dt>{t('total')}</dt>
          <dd>{figures(rupees(totals.totalPaise))}</dd>
        </div>
        <DiscountRows promotions={checkout.promotions} discountPaise={totals.discountPaise} />
        {BigInt(totals.installationPaise) > 0n ? (
          <div>
            <dt>{t('installationWithGst')}</dt>
            <dd>{figures(rupees(totals.installationPaise))}</dd>
          </div>
        ) : null}
        {checkout.deposit || discounted || BigInt(totals.installationPaise) > 0n ? (
          <div data-total="">
            <dt>{checkout.status === 'paid' ? t('youPaid') : t('toPay')}</dt>
            <dd>{figures(rupees(payNow(checkout)))}</dd>
          </div>
        ) : null}
        {checkout.deposit ? (
          // TD-16 (partial-payments.md §6): what the sellers' parts owed after the deposit.
          <div>
            <dt>{t('balanceLater')}</dt>
            <dd>{figures(rupees(checkout.deposit.balancePaise))}</dd>
          </div>
        ) : null}
      </Breakdown>
      {discounted ? (
        <Muted>
          {t('platformPaid', {
            brand: brand.names.product,
            amount: rupees(totals.discountPaise),
          })}
        </Muted>
      ) : null}
    </>
  );
}

/** The installations bought with the order, each with its next step (installation.md §3). */
export function OrderInstallations({ checkout }: { checkout: Checkout }) {
  if (checkout.installations.length === 0) return null;
  const t = serverT(ordersShopOrderView);
  const locale = requestLocale();
  const delivered = new Set(checkout.orders.filter((o) => o.deliveredAt !== null).map((o) => o.id));
  return (
    <Panel id="installations" title={t('installation')}>
      <ul className="flex flex-col divide-y divide-border">
        {checkout.installations.map((i) => (
          <li
            key={i.jobId}
            data-slot="order-installation"
            data-status={i.status}
            className="flex flex-col items-start gap-2 py-4 text-sm first:pt-0 last:pb-0"
          >
            <p className="break-words text-ink">
              <strong>{i.packageName}</strong> · {installedText(i, locale)} ·{' '}
              {rupees(i.amountPaise)}
            </p>
            <p className="text-ink-muted">
              {installationStatusText(i, delivered.has(i.orderId), moment, locale)}
            </p>
            <Link href={`/account/jobs/${i.jobId}`} className={cta('outline', 'md')}>
              {i.status === 'unscheduled' && delivered.has(i.orderId)
                ? t('chooseTime')
                : t('openInstallation')}
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/**
 * The order's payment while it is open, or that it lapsed. `standIn` offers the development
 * stand-in for a lender's transfer (the page passes whether the mock aggregator is on).
 */
export function CheckoutPayment({
  checkout,
  standIn = false,
}: {
  checkout: Checkout;
  standIn?: boolean;
}) {
  if (checkout.status === 'paid') return null;
  const t = serverT(ordersShopOrderView);
  // TD-16: an order placed with a deposit asks for the deposit now, not the whole price.
  const total = rupees(payNow(checkout));
  if (checkout.status === 'lapsed') {
    return (
      <NextStep tone="neutral" labelledBy="pay-title">
        <h2 id="pay-title" className={NEXT_TITLE}>
          {t('notPaidTitle')}
        </h2>
        <p className={NEXT_TEXT}>{t('notPaidBody')}</p>
        <a href="/cart" className={cta('outline', 'md')}>
          {t('goToCart')}
        </a>
      </NextStep>
    );
  }
  if (checkout.payWith === 'trade_credit') {
    // trade-credit.md TC4: the business's lender pays it; nothing is asked of the customer.
    return (
      <NextStep tone="waiting" labelledBy="pay-title" label={t('waitingLender')}>
        <h2 id="pay-title" className={NEXT_TITLE}>
          {t('lenderPaying', { total })}
        </h2>
        <p className={NEXT_TEXT}>{t('lenderBody', { when: moment(checkout.expiresAt) })}</p>
        {standIn ? (
          <form action={mockLenderPaysCheckout}>
            <Ids checkoutId={checkout.id} />
            <button type="submit" className={cta('outline', 'md')}>
              {t('standIn')}
            </button>
          </form>
        ) : null}
        <CancelCheckout checkout={checkout} />
      </NextStep>
    );
  }
  if (checkout.payWith === 'supplier_credit') {
    // supplier-credit (D4, SC1): placed on the supplier's own credit and paid to the supplier
    // directly, so nothing is collected here and no payment is offered while it is confirmed.
    return (
      <NextStep tone="safe" labelledBy="pay-title" label={t('supplierCreditLabel')}>
        <h2 id="pay-title" className={NEXT_TITLE}>
          {t('supplierCreditTitle')}
        </h2>
        <p className={NEXT_TEXT}>{t('supplierCreditBody')}</p>
        <CancelCheckout checkout={checkout} />
      </NextStep>
    );
  }
  if (checkout.payWith === 'bank_transfer') {
    // material-bank-transfer.md §6 (TD-13): the account and its rules are on the transfer page,
    // read from core-api each time it is opened.
    return (
      <NextStep tone="waiting" labelledBy="pay-title" label={t('waitingYou')}>
        <h2 id="pay-title" className={NEXT_TITLE}>
          {t('transferTitle', { total, when: moment(checkout.expiresAt) })}
        </h2>
        <p className={NEXT_TEXT}>{t('transferBody')}</p>
        <Link href={transferPath(checkout.id)} className={cta('signal', 'lg')}>
          {t('transferOpen')}
        </Link>
        <CancelCheckout checkout={checkout} />
      </NextStep>
    );
  }
  return (
    <NextStep tone="waiting" labelledBy="pay-title" label={t('waitingYou')}>
      <h2 id="pay-title" className={NEXT_TITLE}>
        {t('payBy', { total, when: moment(checkout.expiresAt) })}
      </h2>
      <p className={NEXT_TEXT}>{t('payBody')}</p>
      <form action={payCheckout}>
        <Ids checkoutId={checkout.id} />
        <button type="submit" className={cta('signal', 'lg')}>
          {t('pay', { total })}
        </button>
      </form>
      <CancelCheckout checkout={checkout} />
    </NextStep>
  );
}

function OrderSteps({ order }: { order: ShopOrder }) {
  const reached = shopOrderStep(order.status);
  if (reached === null) return null;
  const t = serverT(ordersShopOrderView);
  return (
    <Steps
      label={t('stepsLabel', { seller: order.seller.name })}
      steps={shopOrderSteps(requestLocale()).map((step, index) => ({
        key: step,
        label: step,
        // Reached steps are ticked; the one reached last is also the current one.
        done: index <= reached,
        current: index === reached,
      }))}
    />
  );
}

function Tracking({ order }: { order: ShopOrder }) {
  const t = serverT(ordersShopOrderView);
  const locale = requestLocale();
  const s = order.shipment;
  const facts: [string, string][] = [];
  if (order.deliveryMode === 'seller') {
    facts.push([t('delivery'), t('deliveryBySeller', { seller: order.seller.name })]);
  }
  if (order.pickupAt) {
    const at = order.pickupAt;
    facts.push([
      t('collectFrom'),
      `${at.name}, ${[at.line1, at.line2].filter(Boolean).join(', ')}, ${at.city} ${at.pincode}`,
    ]);
  }
  if (s) {
    facts.push([t('shipment'), shipmentText(s.status, locale) ?? s.status]);
    if (s.awb) facts.push([t('trackingNumber'), s.awb]);
    if (!s.deliveredAt) facts.push([t('expectedBy'), calendarDay(s.promisedDate)]);
  } else if (order.promisedDate && !order.deliveredAt) {
    facts.push([t('expectedBy'), calendarDay(order.promisedDate)]);
  }
  if (order.ewayBillNumber) facts.push([t('ewayBill'), order.ewayBillNumber]);
  if (order.deliveredAt) facts.push([t('delivered'), moment(order.deliveredAt)]);
  if (order.acknowledgedAt) facts.push([t('youConfirmed'), moment(order.acknowledgedAt)]);
  if (order.releasedAt) facts.push([t('paidToSeller'), moment(order.releasedAt)]);
  if (facts.length === 0) return null;
  return <Facts items={facts.map(([label, value]) => ({ key: label, label, value }))} />;
}

function Money({ order, brand }: { order: ShopOrder; brand: BrandConfig }) {
  const t = serverT(ordersShopOrderView);
  const freight = BigInt(order.money.freightPaise) + BigInt(order.money.freightGstPaise);
  // R2-03: the platform's part for a promotion; the customer paid the rest (promotions.md P2).
  const promotion = BigInt(order.money.promotionPaise);
  return (
    <>
      <Breakdown slot="order-money" className="max-w-md">
        <div>
          <dt>{t('goodsWithGst')}</dt>
          <dd>{figures(rupees(order.money.goodsPaise))}</dd>
        </div>
        {freight > 0n ? (
          <div>
            <dt>{t('deliveryWithGst')}</dt>
            <dd>{figures(rupees(freight))}</dd>
          </div>
        ) : null}
        {promotion > 0n ? (
          <div data-slot="discount">
            <dt>{t('discountPaidBy', { brand: brand.names.product })}</dt>
            <dd>{figures(rupees(-promotion))}</dd>
          </div>
        ) : null}
        <div data-total="">
          <dt>{promotion > 0n ? t('youPaidPart') : t('paidPart')}</dt>
          <dd>{figures(rupees(customerPaise(order.money)))}</dd>
        </div>
      </Breakdown>
      <Muted>{shopMoneySentence(order, requestLocale())}</Muted>
    </>
  );
}

function Papers({ order }: { order: ShopOrder }) {
  const photos = order.proofPhotos.flatMap((p) => (p.url ? [{ id: p.id, url: p.url }] : []));
  if (order.invoices.length === 0 && photos.length === 0 && order.refunds.length === 0) return null;
  const t = serverT(ordersShopOrderView);
  const locale = requestLocale();
  const paper = (kind: string) => {
    const key = `paper.${kind}`;
    return hasKey(ordersShopOrderView, key) ? t(key) : t('invoice');
  };
  return (
    <>
      {order.refunds.length > 0 ? (
        <ul data-slot="order-refunds" className={PLAIN_ROWS} aria-label={t('refunds')}>
          {order.refunds.map((r, i) => (
            <li key={`${r.cause}-${i}`}>
              {refundCause(r, locale)}: {refundText(r, locale)}
            </li>
          ))}
        </ul>
      ) : null}
      {order.invoices.length > 0 ? (
        <ul data-slot="order-invoices" className={PLAIN_ROWS} aria-label={t('invoices')}>
          {order.invoices.map((i) => (
            <li key={i.id}>
              {paper(i.kind)} {i.number}, {rupees(i.totalPaise)}
              {i.document?.url ? (
                <>
                  {' · '}
                  <a
                    href={i.document.url}
                    rel="noopener noreferrer"
                    target="_blank"
                    className={TEXT_LINK}
                  >
                    {t('pdf')}
                  </a>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {photos.length > 0 ? (
        <PhotoGrid
          label={t('photosAtDelivery')}
          photos={photos.map((p) => ({ key: p.id, src: p.url, alt: t('goodsAtDelivery') }))}
        />
      ) : null}
    </>
  );
}

function LineQuantities({
  order,
  prefix,
  legend,
}: {
  order: ShopOrder;
  prefix: string;
  legend: string;
}) {
  const t = serverT(ordersShopOrderView);
  const locale = requestLocale();
  return (
    <fieldset className={cn(FIELDSET, 'w-full')}>
      <legend className={LEGEND}>{legend}</legend>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {order.lines.map((l) => (
          <label key={l.lineNo} className={FIELD}>
            <span className="break-words">
              {t('lineOf', {
                item: l.description,
                quantity: quantityText(l.quantity, l.unit, locale),
              })}
            </span>
            <input
              className={CONTROL}
              type="number"
              name={`${prefix}_${l.lineNo}`}
              min={1}
              max={l.quantity}
              step={1}
              inputMode="numeric"
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What the customer writes about what is wrong. */
function WhatWrong({ label }: { label: string }) {
  return (
    <label className={cn(FIELD, 'w-full')}>
      <span>{label}</span>
      <textarea
        className={CONTROL}
        name="description"
        rows={3}
        minLength={10}
        maxLength={2000}
        required
      />
    </label>
  );
}

function claimStatus(claim: NonNullable<ShopOrder['claim']>): string {
  const t = serverT(ordersShopOrderView);
  if (claim.status === 'open') return t('claimOpen');
  if (claim.status === 'rejected') {
    return claim.decisionNote
      ? t('claimRejectedNote', { note: claim.decisionNote })
      : t('claimRejected');
  }
  return claim.refundPaise
    ? t('claimAcceptedRefund', { amount: rupees(claim.refundPaise) })
    : t('claimAccepted');
}

function OpenCase({ order }: { order: ShopOrder }) {
  const t = serverT(ordersShopOrderView);
  const locale = requestLocale();
  if (order.claim) {
    const c = order.claim;
    return (
      <p className={QUOTE}>
        {t('claimLine', { description: c.description, status: claimStatus(c) })}
      </p>
    );
  }
  if (!order.return) return null;
  const r = order.return;
  const reason = returnReasonText(r.reason, locale);
  return (
    <div className={cn(QUOTE, 'flex flex-col items-start gap-2')}>
      <p>
        {t('returnLine', {
          reason: reason.toLowerCase(),
          outcome: r.outcome,
          status: returnStatusText(r.status, locale),
        })}
      </p>
      {r.pickup && r.status === 'requested' ? (
        <p>
          {t('pickupLine', {
            status: shipmentText(r.pickup.status, locale) ?? r.pickup.status,
            date: calendarDay(r.pickup.pickupDate),
          })}
        </p>
      ) : null}
      {canWithdraw(order) ? (
        <form action={withdrawShopReturn} className="not-italic">
          <Ids checkoutId={order.checkoutId} orderId={order.id} />
          <button type="submit" className={cta('outline', 'md')}>
            {t('withdrawReturn')}
          </button>
        </form>
      ) : null}
    </div>
  );
}

/** Returning goods within the window, with photos, for money back or the same again. */
function ReturnForm({ order }: { order: ShopOrder }) {
  const t = serverT(ordersShopOrderView);
  return (
    <form action={returnShopOrder} className={FORM}>
      <Ids checkoutId={order.checkoutId} orderId={order.id} />
      <label className={cn(FIELD, 'w-full')}>
        <span>{t('whyReturn')}</span>
        <select className={CONTROL} name="reason" defaultValue="" required>
          <option value="" disabled>
            {t('chooseReason')}
          </option>
          {returnReasons(requestLocale()).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <LineQuantities order={order} prefix="ret" legend={t('howManyReturn')} />
      <WhatWrong label={t('whatWrong')} />
      <PhotoPicker label={t('photosGoods', { max: MAX_PHOTOS })} max={MAX_PHOTOS} />
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>{t('whatLike')}</legend>
        <label className={CHECK}>
          <input className={CHECK_BOX} type="radio" name="outcome" value="refund" defaultChecked />
          <span>{t('moneyBack')}</span>
        </label>
        <label className={CHECK}>
          <input className={CHECK_BOX} type="radio" name="outcome" value="replace" />
          <span>{t('sameAgain')}</span>
        </label>
      </fieldset>
      <p className={HINT}>{t('returnHint')}</p>
      <button type="submit" className={cta('brand', 'md')}>
        {t('askReturn')}
      </button>
    </form>
  );
}

function Actions({ order, now }: { order: ShopOrder; now: Date }) {
  const t = serverT(ordersShopOrderView);
  const ids = <Ids checkoutId={order.checkoutId} orderId={order.id} />;
  return (
    <>
      {canConfirmReceipt(order, now) ? (
        <form action={confirmShopReceived} className="flex flex-wrap items-center gap-3">
          {ids}
          <button type="submit" className={cta('brand', 'md')}>
            {t('confirmDelivery')}
          </button>
          <span className={HINT}>{t('confirmHint')}</span>
        </form>
      ) : null}
      {canReturn(order, now) ? (
        <Disclosure
          summary={
            order.returnBy
              ? t('returnSomethingUntil', { when: moment(order.returnBy) })
              : t('returnSomething')
          }
        >
          <ReturnForm order={order} />
        </Disclosure>
      ) : null}
      {canClaim(order, now) ? (
        <Disclosure summary={t('claimSummary')}>
          <form action={claimShopOrder} className={FORM}>
            {ids}
            <LineQuantities order={order} prefix="qty" legend={t('howManyDamaged')} />
            <WhatWrong label={t('whatWrong')} />
            <PhotoPicker label={t('photosDamage', { max: MAX_PHOTOS })} max={MAX_PHOTOS} />
            <button type="submit" className={cta('brand', 'md')}>
              {t('reportDamage')}
            </button>
          </form>
        </Disclosure>
      ) : null}
      {canCancel(order) ? (
        <Disclosure summary={t('cancelSummary')}>
          <form action={cancelSellerOrder} className={FORM}>
            {ids}
            <label className={cn(FIELD, 'w-full')}>
              <span>{t('whyCancel')}</span>
              <input className={CONTROL} name="reason" minLength={3} maxLength={500} required />
            </label>
            <button type="submit" className={cta('danger', 'md')}>
              {t('cancelRefund', { amount: rupees(customerPaise(order.money)) })}
            </button>
          </form>
        </Disclosure>
      ) : null}
    </>
  );
}

/**
 * A sample order's fees (samples.md S5, S6): each sample's, waiting for the product's order, on
 * its way back to the payment method, or refunded. Never a balance (D12).
 */
function SampleFees({ order }: { order: ShopOrder }) {
  if (!order.sample) return null;
  const t = serverT(ordersShopOrderView);
  const locale = requestLocale();
  const titleOf = (lineNo: number) =>
    order.lines.find((l) => l.lineNo === lineNo)?.description ?? t('thisSample');
  return (
    <div className="flex flex-col gap-2">
      <Muted>{t('samplesNote')}</Muted>
      {order.sampleRefunds.length > 0 ? (
        <ul data-slot="shop-order-sample-fees" className={PLAIN_ROWS}>
          {order.sampleRefunds.map((r) => (
            <li key={r.lineNo} data-status={r.status}>
              <strong>{titleOf(r.lineNo)}:</strong> {sampleRefundText(r, moment, locale)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** E4: a store pickup's code in words, and a new code while it waits at the counter. */
function CounterPickupState({ order }: { order: ShopOrder }) {
  const pickup = order.counterPickup;
  if (!pickup || order.status === 'cancelled' || order.status === 'refunded') return null;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-sunken p-4 text-sm text-ink">
      <p>{counterPickupText(pickup, order.status, requestLocale())}</p>
      {canAskPickupCode(order) ? (
        <PickupCode
          checkoutId={order.checkoutId}
          orderId={order.id}
          issuesLeft={pickup.issuesLeft}
        />
      ) : null}
    </div>
  );
}

/** E1: whom and what the order was bought for, in the buyer's words; never its money. */
export function OrderLabels({ checkout }: { checkout: Checkout }) {
  if (checkout.status !== 'paid') return null;
  const t = serverT(ordersShopOrderView);
  const text = labelText(checkout, requestLocale());
  return (
    <Panel id="labels" title={t('clientAndProject')}>
      <Muted>{t('labelsLine', { labels: text ?? t('notLabelled') })}</Muted>
      <Disclosure summary={text ? t('changeLabels') : t('labelOrder')}>
        <form action={setCheckoutLabels} className={FORM}>
          <Ids checkoutId={checkout.id} />
          <div className="grid w-full grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={FIELD}>
              <span>{t('client')}</span>
              <input
                className={CONTROL}
                name="clientLabel"
                maxLength={LABEL_MAX}
                defaultValue={checkout.clientLabel ?? ''}
              />
            </label>
            <label className={FIELD}>
              <span>{t('project')}</span>
              <input
                className={CONTROL}
                name="projectLabel"
                maxLength={LABEL_MAX}
                defaultValue={checkout.projectLabel ?? ''}
              />
            </label>
          </div>
          <button type="submit" className={cta('brand', 'md')}>
            {t('saveLabels')}
          </button>
        </form>
      </Disclosure>
    </Panel>
  );
}

/** One seller's part of the checkout, with its own anchor for the action notices. */
export function SellerOrderSection({
  order,
  now,
  brand,
  rest = false,
}: {
  order: ShopOrder;
  now: Date;
  /** The brand in force (R2-75). */
  brand: BrandConfig;
  /** Whether another part of the checkout still goes on (marketplace-orders.md §11). */
  rest?: boolean;
}) {
  const t = serverT(ordersShopOrderView);
  // E4: a pickup's `dispatched` is the seller's "ready", waiting for the buyer at the counter.
  const status =
    order.counterPickup && order.status === 'dispatched'
      ? { label: t('readyToCollect'), tone: 'waiting' as const }
      : shopOrderStatus(order.status, requestLocale());
  return (
    <Panel
      id={order.id}
      data-slot="shop-order"
      data-sample={order.sample ? '' : undefined}
      title={
        order.sample
          ? t('samplesFrom', { seller: order.seller.name })
          : t('fromSeller', { seller: order.seller.name })
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        {order.sample ? <Badge tone="info">{t('samplesBadge')}</Badge> : null}
        <Badge
          data-slot="shop-order-status"
          data-tone={status.tone}
          tone={TONE_BADGE[status.tone]}
          className="whitespace-normal"
        >
          {status.label}
        </Badge>
      </div>
      <PartEnding order={order} rest={rest} />
      <SampleFees order={order} />
      <OrderSteps order={order} />
      <Tracking order={order} />
      <CounterPickupState order={order} />
      <OpenCase order={order} />
      <Actions order={order} now={now} />
      {order.sellerCard ? <SellerCard seller={order.sellerCard} brand={brand} /> : null}
      <LinesTable lines={order.lines} caption={t('whatSends', { seller: order.seller.name })} />
      <Money order={order} brand={brand} />
      <Papers order={order} />
    </Panel>
  );
}

/** "Buy these again": the items back in the cart at today's offers. */
export function Reorder({ checkout }: { checkout: Checkout }) {
  if (checkout.status !== 'paid') return null;
  const t = serverT(ordersShopOrderView);
  return (
    <form action={reorder}>
      <Ids checkoutId={checkout.id} />
      <input type="hidden" name="attempt" value={randomUUID()} />
      <button type="submit" className={cta('outline', 'md')}>
        {t('buyAgain')}
      </button>
    </form>
  );
}
