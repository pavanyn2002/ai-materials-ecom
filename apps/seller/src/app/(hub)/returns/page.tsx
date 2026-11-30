// Returns and claims on the seller's orders (seller-hub.md §9 Q9; marketplace-orders.md §3, Q8):
// what each buyer asked, where it stands and what it refunds; the order's own page has the photos
// and, when the seller collects itself, the step to confirm the goods are back. Returns within the
// window go ahead without the seller's approval; a disagreement goes to our support team. In
// the app's look (TF-UI-40): one white list card, its table flush with the card's edges.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CELL_SUB,
  EmptyState,
  HubHead,
  ListCard,
  NotDone,
  Page,
  ROW_LINK,
  TABLE,
  TEXT_LINK,
  TableBox,
  cn,
} from '../../../components/ds';
import { CoreApiUnavailable, hubSettings, troubledOrders } from '../../../lib/api';
import { moment, rupees } from '../../../lib/format';
import { RETURN_REASON_TEXT, RETURN_TEXT } from '../../../lib/orders';
import { requireSeller } from '../../../lib/session';
import { runtimeBrand } from '../../../lib/brand';

export const metadata: Metadata = { title: 'Returns and claims' };

const CLAIM_TEXT: Record<string, string> = {
  open: 'Under review by our team',
  rejected: 'Not accepted',
  accepted: 'Accepted',
  refunded: 'Refunded to the buyer',
  settled: 'Settled',
};

type Troubled = NonNullable<Awaited<ReturnType<typeof troubledOrders>>>[number];

function ReturnsTable({ orders }: { orders: readonly Troubled[] }) {
  return (
    <ListCard>
      <TableBox label="Returns and claims" className="border-0">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>Returns and claims</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Order
              </th>
              <th scope="col" className={TABLE.th}>
                Asked
              </th>
              <th scope="col" className={TABLE.th}>
                State
              </th>
              <th scope="col" className={cn(TABLE.th, 'text-right')}>
                Refund
              </th>
            </tr>
          </thead>
          <tbody>
            {orders.map((order) => {
              const r = order.return;
              const c = order.claim;
              return (
                <tr key={order.id}>
                  <td className={TABLE.td}>
                    <Link href={`/seller-orders/${order.id}`} className={ROW_LINK}>
                      {moment(order.createdAt)}
                    </Link>
                    <span className={CELL_SUB}>{order.lines[0]?.description ?? '—'}</span>
                  </td>
                  <td className={TABLE.td}>
                    <span className="block font-medium">
                      {r
                        ? `Return: ${RETURN_REASON_TEXT[r.reason] ?? r.reason}`
                        : 'Damage or shortage claim'}
                    </span>
                    {r ? (
                      <span className={CELL_SUB}>
                        {r.outcome === 'replace' ? 'Wants a replacement' : 'Wants a refund'}
                      </span>
                    ) : null}
                  </td>
                  <td className={TABLE.td}>
                    {r
                      ? (RETURN_TEXT[r.status] ?? r.status)
                      : c
                        ? (CLAIM_TEXT[c.status] ?? c.status)
                        : '—'}
                  </td>
                  <td className={cn(TABLE.td, TABLE.num)}>
                    {r ? rupees(r.refundPaise) : c?.refundPaise ? rupees(c.refundPaise) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

export default async function ReturnsPage() {
  const brand = await runtimeBrand();
  const seller = await requireSeller('/returns');
  const [orders, settings] = await Promise.all([
    troubledOrders(seller).catch((error: unknown) => {
      if (error instanceof CoreApiUnavailable) return null;
      throw error;
    }),
    hubSettings(),
  ]);
  return (
    <Page>
      <HubHead
        title="Returns and claims"
        lede={
          <>
            A buyer may return goods within {settings.releaseDays} days of delivery, or report
            damage at the doorstep. The money for that part stays held until it is settled; the rest
            of the order is paid as usual. If you disagree with one, call our seller support on{' '}
            <a href={`tel:${brand.support.phone}`} className={TEXT_LINK}>
              {brand.support.phone}
            </a>
            .
          </>
        }
      />
      {orders === null ? (
        <NotDone text="Returns are unavailable for a moment; refresh to try again." />
      ) : orders.length === 0 ? (
        <EmptyState title="No returns or claims">
          When a buyer returns something or reports damage, it shows here.
        </EmptyState>
      ) : (
        <ReturnsTable orders={orders} />
      )}
    </Page>
  );
}
