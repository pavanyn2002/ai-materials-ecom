// The packing slip of one project materials order (materials-orders.md §4), to print and pack.
// The seller delivers project orders itself, so the slip carries the site and who to ask for.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PackingSlip } from '../../../../../components/packing-slip';
import { network } from '../../../../../lib/api';
import { ewayBillText, SELLER_ORDER_ID } from '../../../../../lib/orders';
import { coreApi, requireSeller } from '../../../../../lib/session';

export const metadata: Metadata = { title: 'Packing slip' };

export default async function ProjectPackingSlip({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!SELLER_ORDER_ID.test(id)) notFound();
  const seller = await requireSeller(`/orders/${id}/packing-slip`);
  const [{ data: order, response }, view] = await Promise.all([
    coreApi(seller.token).GET('/v1/orgs/{orgId}/materials-orders/{id}', {
      params: { path: { orgId: seller.org.id, id } },
    }),
    network(seller).catch(() => null),
  ]);
  if (response.status === 404) notFound();
  if (!order) throw new Error(`project order failed with HTTP ${response.status}`);
  const s = order.site;
  return (
    <PackingSlip
      back={`/orders/${order.id}`}
      from={{
        name: view?.party.legalName ?? seller.org.name,
        gstin: view?.party.gstin ?? null,
        place: null,
      }}
      shipTo={{
        lines: [s.line1, s.line2, s.landmark, `${s.city} ${s.pincode}`].filter((l): l is string =>
          Boolean(l),
        ),
        contact: s.contactName ? `Ask for ${s.contactName}` : null,
      }}
      orderId={order.id}
      orderedAt={order.createdAt}
      invoiceNumber={order.invoiceNumber}
      tracking={order.ewayBillNumber ? [`E-way bill: ${ewayBillText(order)}`] : []}
      lines={order.lines}
    />
  );
}
