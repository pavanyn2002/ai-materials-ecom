// A materials order as its customer places and follows it (materials-orders.md §3, §4; ui-direction
// §2 "calm and certain"): the priced preview before paying, then one next step first, the steps to
// the site, the money held until the return window ends, the goods, the papers, and what the
// customer may do: cancel before the seller's invoice, confirm the goods arrived (SVC-5), and
// claim damage until the window closes, with photos uploaded as they are picked (APP-16). In
// the site's look (TF-UI-40); `data-slot="next-action"`, `order-money` and `money-facts` (the
// invoices) are its stable hooks.
import { randomUUID } from 'node:crypto';
import type { BrandConfig } from '@brand/config';
import { cn } from '@brand/site-ui';
import {
  cancelOrder,
  claimOrder,
  confirmReceived,
  payOrder,
} from '../../app/actions/materials-orders';
import { placeOrder } from '../../app/actions/project-materials';
import { hasKey } from '../../i18n/catalogue';
import { ordersMaterialsOrderView } from '../../i18n/messages/orders-materials-order-view';
import { requestLocale, serverT } from '../../i18n/server';
import { calendarDay, moment, rupees } from '../../lib/account/format';
import { PLAIN_ROWS } from '../storefront/shop-ds';
import { CONTROL, cta, FIELD, FIELDSET, HINT, LEGEND, TEXT_LINK } from '../ds/styles';
import {
  Breakdown,
  Disclosure,
  Facts,
  Muted,
  NEXT_TEXT,
  NEXT_TITLE,
  NextStep,
  Panel,
  PhotoGrid,
  QUOTE,
  Steps,
  TABLE,
  TableBox,
} from './ds';
import { PhotoPicker } from './photo-picker';
import { SellerCard, type SellerFacts } from './seller-card';
import {
  canCancel,
  canClaim,
  canConfirmReceipt,
  MAX_PHOTOS,
  orderDates,
  orderMoneySentence,
  orderNext,
  orderStatus,
  orderStep,
  orderSteps,
  quantityText,
  type Order,
  type Preview,
} from '../../lib/account/materials';

type Line = Pick<
  Preview['lines'][number],
  | 'lineNo'
  | 'description'
  | 'sku'
  | 'hsn'
  | 'quantity'
  | 'unit'
  | 'taxablePaise'
  | 'gstPaise'
  | 'gstRateBps'
  | 'totalPaise'
>;

/** The goods line by line, with GST; the shop's orders use it too. */
export function LinesTable({ lines, caption }: { lines: readonly Line[]; caption: string }) {
  const t = serverT(ordersMaterialsOrderView);
  const locale = requestLocale();
  return (
    <TableBox label={caption}>
      <table className={TABLE.table}>
        <caption className="border-b border-border px-4 py-3 text-left text-sm font-semibold text-ink">
          {caption}
        </caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              {t('item')}
            </th>
            <th scope="col" className={TABLE.th}>
              {t('quantity')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('beforeGst')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('gst')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('amount')}
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.lineNo}>
              <th scope="row" className={cn(TABLE.rowHead, 'min-w-48')}>
                {l.description}
                <span className="block text-xs font-normal break-all text-ink-muted">
                  {t('skuHsn', { sku: l.sku, hsn: l.hsn })}
                </span>
              </th>
              <td className={cn(TABLE.td, 'whitespace-nowrap')}>
                {quantityText(l.quantity, l.unit, locale)}
              </td>
              <td className={cn(TABLE.td, TABLE.num)}>{rupees(l.taxablePaise)}</td>
              <td className={cn(TABLE.td, TABLE.num)}>
                {rupees(l.gstPaise)}{' '}
                <span className="text-xs text-ink-muted">({l.gstRateBps / 100}%)</span>
              </td>
              <td className={cn(TABLE.td, TABLE.num, 'font-semibold')}>{rupees(l.totalPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

function Totals({ money }: { money: Preview['money'] }) {
  const t = serverT(ordersMaterialsOrderView);
  return (
    <Breakdown slot="order-money" className="max-w-md">
      <div>
        <dt>{t('goods')}</dt>
        <dd>{rupees(money.taxablePaise)}</dd>
      </div>
      <div>
        <dt>{money.interstate ? t('igst') : t('cgstSgst')}</dt>
        <dd>{rupees(money.gstPaise)}</dd>
      </div>
      <div data-total="">
        <dt>{t('toPayDelivery')}</dt>
        <dd>{rupees(money.amountPaise)}</dd>
      </div>
    </Breakdown>
  );
}

/** The priced order before paying: nothing is saved until the customer pays. */
export function OrderPreview({
  projectId,
  sellerName,
  seller,
  preview,
  quantities,
  today,
  brand,
}: {
  projectId: string;
  sellerName: string;
  /** Who sells it, shown before paying (compliance.md K3). */
  seller: SellerFacts | undefined;
  preview: Preview;
  /** The list lines and quantities priced, sent again when placing. */
  quantities: { itemId: string; quantity: number }[];
  today: string;
  /** The brand in force (R2-75), for the seller's customer-care line. */
  brand: BrandConfig;
}) {
  const t = serverT(ordersMaterialsOrderView);
  return (
    <Panel id="preview" title={t('yourOrderFrom', { seller: sellerName })}>
      {seller ? <SellerCard seller={seller} brand={brand} /> : null}
      <LinesTable lines={preview.lines} caption={t('whatSellerDelivers')} />
      <Totals money={preview.money} />
      {preview.ewayBillRequired ? <Muted>{t('ewayHint')}</Muted> : null}
      <form action={placeOrder} className="flex flex-col items-start gap-4">
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="sellerOrgId" value={preview.sellerOrgId} />
        <input type="hidden" name="attempt" value={randomUUID()} />
        {quantities.map((q) => (
          <input key={q.itemId} type="hidden" name={`line_${q.itemId}`} value={q.quantity} />
        ))}
        <label className={cn(FIELD, 'w-full max-w-xs')}>
          <span>{t('deliverBy')}</span>
          <input className={CONTROL} type="date" name="wantedBy" min={today} />
        </label>
        <label className={cn(FIELD, 'w-full')}>
          <span>{t('deliveryNote')}</span>
          <textarea
            className={CONTROL}
            name="siteNote"
            rows={2}
            maxLength={500}
            placeholder={t('notePlaceholder')}
          />
        </label>
        <p className={HINT}>{t('holdHint', { seller: sellerName })}</p>
        <button type="submit" className={cta('signal', 'lg')}>
          {t('pay', { amount: rupees(preview.money.amountPaise) })}
        </button>
      </form>
    </Panel>
  );
}

const OrderId = ({ id }: { id: string }) => <input type="hidden" name="orderId" value={id} />;

/**
 * SVC-5: the customer's own word that the goods arrived. Until they give it, damage can be
 * reported until the seller is paid; once given, for 48 hours.
 */
function ConfirmReceipt({ order }: { order: Order }) {
  const t = serverT(ordersMaterialsOrderView);
  return (
    <form action={confirmReceived} className="flex flex-wrap items-center gap-3">
      <OrderId id={order.id} />
      <button type="submit" className={cta('signal', 'md')}>
        {t('confirmDelivery')}
      </button>
      <span className={HINT}>{t('confirmHint')}</span>
    </form>
  );
}

/** The next step's heading and its words. */
function Said({ title, children }: { title: string; children?: string }) {
  return (
    <>
      <h2 className={NEXT_TITLE}>{title}</h2>
      {children ? <p className={NEXT_TEXT}>{children}</p> : null}
    </>
  );
}

function NextBody({ order, now }: { order: Order; now: Date }) {
  const t = serverT(ordersMaterialsOrderView);
  const locale = requestLocale();
  const next = orderNext(order, now);
  switch (next.kind) {
    case 'pay':
      return (
        <>
          <Said title={t('payToPlace', { amount: next.amount })}>{t('payBody')}</Said>
          <form action={payOrder}>
            <OrderId id={order.id} />
            <button type="submit" className={cta('signal', 'lg')}>
              {t('pay', { amount: next.amount })}
            </button>
          </form>
        </>
      );
    case 'waiting_seller':
      return (
        <Said title={t('waitingSellerTitle', { seller: order.seller.name })}>
          {t('waitingSellerBody')}
        </Said>
      );
    case 'confirmed':
      return (
        <Said
          title={next.date ? t('confirmedFor', { date: calendarDay(next.date) }) : t('confirmed')}
        >
          {t('confirmedBody', { seller: order.seller.name })}
        </Said>
      );
    case 'on_its_way':
      return (
        <Said title={t('onItsWayTitle')}>
          {next.ewayBill ? t('onItsWayBodyEway', { ewayBill: next.ewayBill }) : t('onItsWayBody')}
        </Said>
      );
    case 'check':
      return (
        <>
          <Said title={t('checkTitle')}>
            {next.claimBy ? t('checkBodyBy', { when: moment(next.claimBy) }) : t('checkBody')}
          </Said>
          {canConfirmReceipt(order, now) ? <ConfirmReceipt order={order} /> : null}
        </>
      );
    case 'claim_review':
      return <Said title={t('claimReviewTitle')}>{t('claimReviewBody')}</Said>;
    case 'complete':
      return <Said title={t('deliveredTitle')}>{orderMoneySentence(order, locale)}</Said>;
    case 'refund':
      return <Said title={next.done ? t('refunded') : t('refundOnWay')}>{t('refundBody')}</Said>;
    case 'cancelled':
      return (
        <Said title={t('cancelledTitle')}>
          {`${next.reason ? `${next.reason}. ` : ''}${orderMoneySentence(order, locale)}`}
        </Said>
      );
  }
}

export function OrderNextCard({ order, now }: { order: Order; now: Date }) {
  const t = serverT(ordersMaterialsOrderView);
  const kind = orderNext(order, now).kind;
  const tone = kind === 'pay' || kind === 'check' ? 'waiting' : 'safe';
  return (
    <NextStep
      tone={tone}
      labelledBy="order-next-label"
      labelId="order-next-label"
      label={tone === 'waiting' ? t('waitingYou') : t('nothingNeeded')}
    >
      <NextBody order={order} now={now} />
    </NextStep>
  );
}

export function OrderSteps({ order }: { order: Order }) {
  const reached = orderStep(order.status);
  if (reached === null) return null;
  const t = serverT(ordersMaterialsOrderView);
  return (
    <Steps
      label={t('stepsLabel')}
      steps={orderSteps(requestLocale()).map((step, index) => ({
        key: step,
        label: step,
        // Reached steps are ticked; the one reached last is also the current one.
        done: index <= reached,
        current: index === reached,
      }))}
    />
  );
}

export function OrderGoods({
  order,
  brand,
}: {
  order: Order;
  /** The brand in force (R2-75), for the seller's customer-care line. */
  brand: BrandConfig;
}) {
  const t = serverT(ordersMaterialsOrderView);
  return (
    <Panel id="order-goods" title={t('theGoods')}>
      {order.sellerCard ? <SellerCard seller={order.sellerCard} brand={brand} /> : null}
      <LinesTable lines={order.lines} caption={t('fromSeller', { seller: order.seller.name })} />
      <Totals money={order.money} />
      <Muted>{orderMoneySentence(order, requestLocale())}</Muted>
    </Panel>
  );
}

export function OrderFacts({ order }: { order: Order }) {
  const t = serverT(ordersMaterialsOrderView);
  const locale = requestLocale();
  const items = [
    { key: 'state', label: t('state'), value: orderStatus(order.status, locale).label },
    ...orderDates(order, locale).map((d) => ({ key: d.label, label: d.label, value: d.value })),
    { key: 'to', label: t('deliveredTo'), value: `${order.city} ${order.pincode}` },
    ...(order.receivedBy ? [{ key: 'by', label: t('receivedBy'), value: order.receivedBy }] : []),
    ...(order.ewayBillNumber
      ? [{ key: 'eway', label: t('ewayBill'), value: order.ewayBillNumber }]
      : []),
  ];
  return (
    <Panel id="order-facts" title={t('details')}>
      <Facts items={items} className="sm:grid-cols-1" />
      {order.siteNote ? <p className={QUOTE}>“{order.siteNote}”</p> : null}
    </Panel>
  );
}

export function OrderPapers({ order }: { order: Order }) {
  const photos = order.proofPhotos.flatMap((p) => (p.url ? [{ id: p.id, url: p.url }] : []));
  if (order.invoices.length === 0 && photos.length === 0) return null;
  const t = serverT(ordersMaterialsOrderView);
  const paper = (kind: string) => {
    const key = `paper.${kind}`;
    return hasKey(ordersMaterialsOrderView, key) ? t(key) : t('invoice');
  };
  return (
    <Panel id="order-papers" title={t('invoicesAndProof')}>
      {order.invoices.length > 0 ? (
        <ul data-slot="money-facts" className={PLAIN_ROWS}>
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
    </Panel>
  );
}

/** A decided or open claim in words. */
function claimText(claim: NonNullable<Order['claim']>): string {
  const t = serverT(ordersMaterialsOrderView);
  if (claim.status === 'open') return t('claimOpen');
  const note = claim.decisionNote;
  if (claim.status === 'rejected') {
    return note ? t('claimRejectedNote', { note }) : t('claimRejected');
  }
  if (claim.refundPaise) {
    const amount = rupees(claim.refundPaise);
    return note
      ? t('claimAcceptedRefundNote', { amount, note })
      : t('claimAcceptedRefund', { amount });
  }
  return note ? t('claimAcceptedNote', { note }) : t('claimAccepted');
}

export function OrderClaim({ order, now }: { order: Order; now: Date }) {
  const t = serverT(ordersMaterialsOrderView);
  if (order.claim) {
    return (
      <Panel id="order-claim" title={t('yourClaim')}>
        <p className={QUOTE}>“{order.claim.description}”</p>
        <p className="text-sm text-ink">{claimText(order.claim)}</p>
      </Panel>
    );
  }
  if (!canClaim(order, now)) return null;
  const locale = requestLocale();
  return (
    <Panel id="order-claim" title={t('somethingDamaged')}>
      <form action={claimOrder} className="flex flex-col items-start gap-4">
        <OrderId id={order.id} />
        <fieldset className={cn(FIELDSET, 'w-full')}>
          <legend className={LEGEND}>{t('howManyDamaged')}</legend>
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
                  name={`qty_${l.lineNo}`}
                  min={1}
                  max={l.quantity}
                  step={1}
                  inputMode="numeric"
                />
              </label>
            ))}
          </div>
        </fieldset>
        <label className={cn(FIELD, 'w-full')}>
          <span>{t('whatWrong')}</span>
          <textarea
            className={CONTROL}
            name="description"
            rows={3}
            minLength={10}
            maxLength={2000}
            required
          />
        </label>
        <PhotoPicker label={t('photosDamage', { max: MAX_PHOTOS })} max={MAX_PHOTOS} />
        <button type="submit" className={cta('brand', 'md')}>
          {t('reportDamage')}
        </button>
      </form>
    </Panel>
  );
}

export function OrderCancel({ order }: { order: Order }) {
  if (!canCancel(order)) return null;
  const t = serverT(ordersMaterialsOrderView);
  return (
    <Disclosure summary={t('cancelOrder')}>
      <form action={cancelOrder} className="flex flex-col items-start gap-4">
        <OrderId id={order.id} />
        <label className={cn(FIELD, 'w-full')}>
          <span>{t('whyCancel')}</span>
          <input className={CONTROL} name="reason" minLength={3} maxLength={500} required />
        </label>
        <button type="submit" className={cta('danger', 'md')}>
          {t('cancelRefund', { amount: rupees(order.money.amountPaise) })}
        </button>
      </form>
    </Disclosure>
  );
}
