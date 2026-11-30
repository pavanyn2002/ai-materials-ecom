// A business's purchase order as its members read it (docs/design/purchasing.md §9; TD-06), in
// the site's look: its state in words, the document itself (both parties as their documents name
// them, the delivery, the goods, the totals, how it was paid, the buyer's terms), its revisions
// with the supplier's acknowledgment of each, what it maps to (the fulfilment order, its shipment,
// the supplier's invoice), and the forms that amend or cancel it. Server rendered; the forms post
// to the purchase orders' actions, and core-api decides again who may do what.
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  amendPurchaseOrder,
  cancelPurchaseOrder,
} from '../../app/account/(signed-in)/purchases/orders/actions';
import { tradePurchaseOrders } from '../../i18n/messages/trade-purchase-orders';
import { serverT } from '../../i18n/server';
import { calendarDay, day, moment, rupees } from '../../lib/account/format';
import { approvalHref } from '../../lib/account/purchase-approvals';
import {
  MAX_PO_REASON,
  MAX_PO_TERMS_NOTE,
  percentOf,
  PURCHASE_ORDER_TONE,
  purchaseOrderHref,
  type PurchaseOrderActions,
  type PurchaseOrderStatus,
} from '../../lib/account/purchase-orders';
import type { PurchaseOrderView } from '../../lib/account/types';
import { CONTROL, cta, FIELD, HINT } from '../ds/styles';
import { Facts, FORM, INLINE_LINK, Muted, Panel, StatusBadge, TABLE, TableBox } from './ds';

type Terms = PurchaseOrderView['terms'];
type Party = Terms['buyer'];

const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;
/** The goods table's columns, by their catalogue keys; the amounts from the third on. */
// i18n-ignore: catalogue keys
const HEADS = [
  'colItem',
  'colHsn',
  'colQty',
  'colRate',
  'colTaxable',
  'colGst',
  'colTotal',
] as const;
// i18n-ignore: class names
const NUM = `${TABLE.td} ${TABLE.num}`;
// i18n-ignore: class names
const LIST = 'flex min-w-0 list-disc flex-col gap-1 pl-5 text-sm text-ink';

/** A purchase order's state in words, with its tone. */
export function PurchaseOrderStatusBadge({ status }: { status: PurchaseOrderStatus }) {
  const t = serverT(tradePurchaseOrders);
  return <StatusBadge label={t(`status.${status}`)} tone={PURCHASE_ORDER_TONE[status]} />;
}

/** Whether the supplier acknowledged the revision in force, in words. */
export function AcknowledgmentBadge({ waiting }: { waiting: boolean }) {
  const t = serverT(tradePurchaseOrders);
  return (
    <StatusBadge
      label={t(waiting ? 'ackWaiting' : 'ackDone')}
      tone={waiting ? 'waiting' : 'safe'}
    />
  );
}

function PartyBlock({ id, title, party }: { id: string; title: string; party: Party }) {
  const t = serverT(tradePurchaseOrders);
  return (
    <Panel id={id} title={title} level={3} tone="plain">
      <p className="flex min-w-0 flex-col gap-0.5 text-sm text-ink">
        <span className="font-semibold break-words">{party.legalName}</span>
        <span>{party.gstin ? t('gstin', { gstin: party.gstin }) : t('gstinNone')}</span>
        <span className="break-words">{party.address ?? t('addressNone')}</span>
      </p>
    </Panel>
  );
}

function LinesTable({ terms }: { terms: Terms }) {
  const t = serverT(tradePurchaseOrders);
  return (
    <TableBox label={t('linesTitle')}>
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>{t('linesTitle')}</caption>
        <thead>
          <tr>
            {HEADS.map((key, i) => (
              <th key={key} scope="col" className={i > 1 ? `${TABLE.th} text-right` : TABLE.th}>
                {t(key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {terms.lines.map((line) => (
            <tr key={line.lineNo}>
              <th scope="row" className={`${TABLE.rowHead} min-w-56`}>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="break-words">{line.description}</span>
                  <span className="text-xs font-normal text-ink-muted">
                    {t('sku', { sku: line.sku })}
                    {line.sample ? ` · ${t('sample')}` : null}
                  </span>
                  {line.pack ? (
                    <span className="text-xs font-normal text-ink-muted">
                      {t('pack', {
                        quantity: line.pack.netQuantity,
                        unit: line.pack.netQuantityUnit,
                      })}
                    </span>
                  ) : null}
                </span>
              </th>
              <td className={TABLE.td}>{line.hsn}</td>
              <td className={NUM}>{t('qty', { n: line.quantity, unit: line.unit })}</td>
              <td className={NUM}>{rupees(line.unitPricePaise)}</td>
              <td className={NUM}>{rupees(line.taxablePaise)}</td>
              <td className={NUM}>
                {t('gstRate', {
                  amount: rupees(line.gstPaise),
                  percent: percentOf(line.gstRateBps),
                })}
              </td>
              <td className={NUM}>{rupees(line.totalPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

/** The purchase order itself, at one revision: what a printed copy carries. */
export function PurchaseOrderDocument({ terms }: { terms: Terms }) {
  const t = serverT(tradePurchaseOrders);
  const { totals, freight, site, origin, cancellation } = terms;
  const money = [
    { key: 'goods', label: t('totalGoods'), value: rupees(totals.taxablePaise) },
    { key: 'gst', label: t('totalGst'), value: rupees(totals.gstPaise) },
    ...(BigInt(totals.levyPaise) > 0n
      ? [{ key: 'levy', label: t('totalLevy'), value: rupees(totals.levyPaise) }]
      : []),
    { key: 'freight', label: t('totalFreight'), value: rupees(freight.paise) },
    { key: 'freight-gst', label: t('totalFreightGst'), value: rupees(freight.gstPaise) },
    { key: 'total', label: t('totalAll'), value: rupees(totals.totalPaise) },
  ];
  return (
    <>
      {cancellation ? (
        <Panel id="cancelled" title={t(`cancelledBy.${cancellation.by}`)} tone="raised">
          {cancellation.reason ? (
            <Muted className="break-words text-ink">
              {t('cancelReason', { reason: cancellation.reason })}
            </Muted>
          ) : null}
        </Panel>
      ) : null}
      <div className="grid min-w-0 grid-cols-1 gap-6 sm:grid-cols-2">
        <PartyBlock id="buyer" title={t('buyerTitle')} party={terms.buyer} />
        <PartyBlock id="supplier" title={t('supplierTitle')} party={terms.supplier} />
      </div>
      <Panel id="delivery" title={t('deliveryTitle')}>
        <ul className={LIST}>
          <li>{t('siteLine', { city: site.city, pincode: site.pincode })}</li>
          {site.address ? (
            <li className="break-words">{t('siteAddress', { address: site.address })}</li>
          ) : null}
          {origin.deliveryMode ? <li>{t(`mode.${origin.deliveryMode}`)}</li> : null}
          <li>
            {terms.wantedBy
              ? t('wantedBy', { date: calendarDay(terms.wantedBy) })
              : t('wantedByNone')}
          </li>
          {terms.promisedDate ? (
            <li>{t('promised', { date: calendarDay(terms.promisedDate) })}</li>
          ) : null}
        </ul>
      </Panel>
      <Panel id="lines" title={t('linesTitle')}>
        <LinesTable terms={terms} />
      </Panel>
      <Panel id="totals" title={t('totalsTitle')}>
        <Facts items={money} />
      </Panel>
      <Panel id="payment" title={t('paymentTitle')}>
        <ul className={LIST}>
          <li>{t(`pay.${terms.payment.payWith}`, { when: day(terms.payment.paidAt) })}</li>
          {terms.payment.emi ? <li>{t('payEmi')}</li> : null}
        </ul>
      </Panel>
      <Panel id="terms" title={t('termsTitle')}>
        <Muted className="break-words whitespace-pre-line text-ink">
          {terms.termsNote ?? t('termsNone')}
        </Muted>
      </Panel>
    </>
  );
}

/** Every revision, the latest first, each with the supplier's acknowledgment of it. */
export function PurchaseOrderRevisions({
  orgId,
  order,
}: {
  orgId: string;
  order: Pick<PurchaseOrderView, 'id' | 'revision' | 'revisions'>;
}) {
  const t = serverT(tradePurchaseOrders);
  return (
    <Panel id="revisions" title={t('revisionsTitle')} lede={t('revisionsHint')}>
      <ol aria-label={t('revisionsTitle')} className="flex min-w-0 flex-col divide-y divide-border">
        {[...order.revisions].reverse().map((r) => (
          <li key={r.revision} className="flex min-w-0 flex-col gap-1 py-3 text-sm text-ink">
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-medium">
              {t('revisionRow', {
                revision: r.revision,
                kind: t(`kind.${r.kind}`),
                when: moment(r.createdAt),
              })}
              {r.revision === order.revision ? (
                <StatusBadge label={t('inForce')} tone="neutral" />
              ) : null}
              <Link href={purchaseOrderHref(orgId, order.id, r.revision)} className={INLINE_LINK}>
                {t.rich('readRevision', { revision: r.revision, hidden })}
              </Link>
            </span>
            {r.changed.includes('wantedBy') ? <span>{t('changed.wantedBy')}</span> : null}
            {r.changed.includes('termsNote') ? <span>{t('changed.termsNote')}</span> : null}
            <span className="text-ink-muted">
              {r.acknowledgment
                ? t(`ackVia.${r.acknowledgment.via}`, { when: moment(r.acknowledgment.at) })
                : t('ackNone')}
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

/** What the purchase order maps to, each named as what it is. */
export function PurchaseOrderMapping({
  orgId,
  order,
}: {
  orgId: string;
  order: Pick<PurchaseOrderView, 'fulfilment' | 'approvalId'>;
}) {
  const t = serverT(tradePurchaseOrders);
  const f = order.fulfilment;
  const items = [
    { key: 'order', label: t('mapOrder'), value: t(`orderStatus.${f.status}`) },
    {
      key: 'shipment',
      label: t('mapShipment'),
      value: f.shipmentId ? t('mapShipmentBooked') : t('mapShipmentNone'),
    },
    {
      key: 'dispatched',
      label: t('mapDispatched'),
      value: f.dispatchedAt ? moment(f.dispatchedAt) : t('mapDispatchedNone'),
    },
    {
      key: 'delivered',
      label: t('mapDelivered'),
      value: f.deliveredAt ? moment(f.deliveredAt) : t('mapDeliveredNone'),
    },
    { key: 'invoice', label: t('mapInvoice'), value: f.invoiceNumber ?? t('mapInvoiceNone') },
    ...(f.creditNoteId
      ? [{ key: 'credit', label: t('mapCredit'), value: t('mapCreditIssued') }]
      : []),
  ];
  return (
    <Panel id="mapping" title={t('mapTitle')} lede={t('mapHint')}>
      <Facts items={items} />
      {order.approvalId ? (
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink">
          <span>{t('approvalLine')}</span>
          <Link href={approvalHref(orgId, order.approvalId)} className={INLINE_LINK}>
            {t('openApproval')}
          </Link>
        </p>
      ) : null}
    </Panel>
  );
}

/** The forms open to a member who places the business's orders: amend it, or cancel it. */
export function PurchaseOrderSteps({
  orgId,
  order,
  actions,
}: {
  orgId: string;
  order: Pick<PurchaseOrderView, 'id' | 'revision' | 'wantedBy' | 'terms'>;
  actions: PurchaseOrderActions;
}) {
  const t = serverT(tradePurchaseOrders);
  const fields: ReactNode = (
    <>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="purchaseOrderId" value={order.id} />
      <input type="hidden" name="revision" value={order.revision} />
    </>
  );
  return (
    <>
      {actions.amend ? (
        <Panel id="amend" title={t('amendTitle')} lede={t('amendHint')}>
          <form action={amendPurchaseOrder} className={FORM}>
            {fields}
            <label className={FIELD}>
              <span>{t('wantedLabel')}</span>
              <input
                className={CONTROL}
                type="date"
                name="wantedBy"
                defaultValue={order.wantedBy ?? ''}
              />
            </label>
            <label className={FIELD}>
              <span>{t('termsLabel')}</span>
              <textarea
                className={CONTROL}
                name="termsNote"
                rows={4}
                maxLength={MAX_PO_TERMS_NOTE}
                defaultValue={order.terms.termsNote ?? ''}
              />
            </label>
            <button type="submit" className={`${cta('signal', 'md')} self-start`}>
              {t('amend')}
            </button>
          </form>
        </Panel>
      ) : null}
      {actions.cancel ? (
        <Panel id="cancel" title={t('cancelTitle')}>
          <form action={cancelPurchaseOrder} className={FORM}>
            {fields}
            <label className={FIELD}>
              <span>{t('reasonLabel')}</span>
              <textarea
                className={CONTROL}
                name="reason"
                rows={2}
                required
                minLength={3}
                maxLength={MAX_PO_REASON}
                aria-describedby="cancel-hint"
              />
            </label>
            <p id="cancel-hint" className={HINT}>
              {t('cancelHint')}
            </p>
            <button type="submit" className={`${cta('outline', 'md')} self-start`}>
              {t('cancel')}
            </button>
          </form>
        </Panel>
      ) : null}
    </>
  );
}
