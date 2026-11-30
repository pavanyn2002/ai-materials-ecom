// The buyer's purchase order beside the seller's order (docs/design/purchasing.md P17; plan
// TD-06): its number and revision, the buyer as its documents name it, the date wanted and the
// buyer's terms, whether the revision in force is acknowledged, and the form that acknowledges
// it. The goods, the money and the tax invoice stay the order's own. Server rendered.
import { acknowledgePurchaseOrder } from '../app/(hub)/purchase-order-actions';
import { day } from '../lib/format';
import {
  acknowledgmentText,
  changedText,
  mayAcknowledge,
  type SellerPurchaseOrder,
} from '../lib/purchase-order';
import { Facts, HINT, Muted, Panel, hubCta } from './ds';

export function PurchaseOrderPanel({
  orderId,
  order,
  isOwner,
}: {
  orderId: string;
  order: SellerPurchaseOrder;
  isOwner: boolean;
}) {
  const { terms } = order;
  const changed = changedText(order);
  const facts = [
    { key: 'number', label: 'Number', value: `${order.number}, revision ${order.revision}` },
    {
      key: 'buyer',
      label: 'Buyer',
      value: terms.buyer.gstin
        ? `${terms.buyer.legalName}, GSTIN ${terms.buyer.gstin}`
        : terms.buyer.legalName,
    },
    {
      key: 'wanted',
      label: 'Wanted by',
      value: terms.wantedBy ? day(`${terms.wantedBy}T00:00:00+05:30`) : 'No date given',
    },
    { key: 'ack', label: 'Acknowledgment', value: acknowledgmentText(order) },
  ];
  return (
    <Panel id="purchase-order" title="Buyer’s purchase order">
      <Facts items={facts} className="xl:grid-cols-1" />
      {terms.termsNote ? (
        <Muted className="break-words whitespace-pre-line">
          Buyer’s terms and instructions: {terms.termsNote}
        </Muted>
      ) : null}
      {changed ? <Muted>{changed}</Muted> : null}
      {mayAcknowledge(order, isOwner) ? (
        <form action={acknowledgePurchaseOrder} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="revision" value={order.revision} />
          <button type="submit" className={hubCta('outline')}>
            Acknowledge revision {order.revision}
          </button>
          <span className={HINT}>
            Says you have read these terms. Accepting the order acknowledges them too.
          </span>
        </form>
      ) : null}
    </Panel>
  );
}
