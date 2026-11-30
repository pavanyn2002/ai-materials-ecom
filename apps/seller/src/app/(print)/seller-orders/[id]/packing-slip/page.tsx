// The packing slip of one of the shop's orders (seller-hub.md §9 Q9), to print and pack.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PackingSlip } from '../../../../../components/packing-slip';
import { network } from '../../../../../lib/api';
import { ewayBillText, SELLER_ORDER_ID, shipTo } from '../../../../../lib/orders';
import { coreApi, requireSeller } from '../../../../../lib/session';

export const metadata: Metadata = { title: 'Packing slip' };

export default async function ShopPackingSlip({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!SELLER_ORDER_ID.test(id)) notFound();
  const seller = await requireSeller(`/seller-orders/${id}/packing-slip`);
  const [{ data: order, response }, view] = await Promise.all([
    coreApi(seller.token).GET('/v1/orgs/{orgId}/seller-orders/{id}', {
      params: { path: { orgId: seller.org.id, id } },
    }),
    network(seller).catch(() => null),
  ]);
  if (response.status === 404) notFound();
  if (!order) throw new Error(`seller order failed with HTTP ${response.status}`);
  const tracking = [
    ...(order.shipment?.awb ? [`Carrier tracking: ${order.shipment.awb}`] : []),
    ...(order.ewayBillNumber ? [`E-way bill: ${ewayBillText(order)}`] : []),
  ];
  return (
    <PackingSlip
      back={`/seller-orders/${order.id}`}
      from={{
        name: view?.party.legalName ?? seller.org.name,
        gstin: view?.party.gstin ?? null,
        place: order.location ? `${order.location.code}, ${order.location.name}` : null,
      }}
      shipTo={shipTo(order)}
      orderId={order.id}
      orderedAt={order.createdAt}
      invoiceNumber={order.invoiceNumber}
      tracking={tracking}
      lines={order.lines}
    />
  );
}
