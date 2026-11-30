// Every marketplace order in the chosen state (marketplace-orders.md §4), as core-api sorts them:
// paid and waiting first, then claims and returns.
// In the admin's look (TF-UI-40): a plain table in the list card, the lines under the order.
import Link from 'next/link';
import { CODE, HINT, ROW_LINK, cn } from '../../../components/ds';
import { Badge, EmptyState, TableScroll } from '../../../components/kit';
import type { OrderRow } from '../../../lib/marketplace';

export function OrdersTable({ rows, filtered }: { rows: OrderRow[]; filtered: boolean }) {
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No orders here"
        body={
          filtered
            ? 'No marketplace order matches the filter. Clear it or choose another state.'
            : 'Marketplace orders appear here once a customer checks out.'
        }
      />
    );
  }
  return (
    <TableScroll label={`Marketplace orders: ${rows.length}`}>
      <table>
        <caption>Marketplace orders: {rows.length}</caption>
        <thead>
          <tr>
            <th scope="col">Order</th>
            <th scope="col">Seller</th>
            <th scope="col">Delivers to</th>
            <th scope="col">State</th>
            <th scope="col">Promised</th>
            <th scope="col" data-align="end">
              Amount
            </th>
            <th scope="col" data-align="end">
              Placed (IST)
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.id}>
              <td>
                <span className="flex flex-wrap items-center gap-2">
                  <Link href={`/marketplace/orders/${o.id}`} className={ROW_LINK}>
                    <code className={CODE}>{o.id}</code>
                  </Link>
                  {o.sample ? <Badge tone="info">Samples</Badge> : null}
                </span>
                <p className={cn(HINT, 'mt-1')}>{o.lines}</p>
              </td>
              <td>{o.seller}</td>
              <td>{o.place}</td>
              <td>
                <Badge tone={o.tone}>{o.statusLabel}</Badge>
              </td>
              <td className="whitespace-nowrap">{o.promised}</td>
              <td data-align="end">{o.amount}</td>
              <td data-align="end">{o.placed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
