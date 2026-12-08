// The seller's orders (seller-hub.md §9 Q9; marketplace-orders.md §4): the shop's orders in
// groups, those to accept first with the time left, then project materials orders (R1-11), each a
// row that opens the order. In the app's look (TF-UI-40): each group a white list card, its table
// flush with the card's edges.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CELL_LATE,
  CELL_SUB,
  EmptyState,
  HubHead,
  HINT,
  ListCard,
  NotDone,
  Page,
  ROW_LINK,
  StateBadge,
  TABLE,
  TEXT_LINK,
  TableBox,
  cn,
} from '../../../components/ds';
import {
  CoreApiUnavailable,
  edition,
  hubSettings,
  projectOrders,
  sellerOrders,
} from '../../../lib/api';
import { moment, plural, rupees } from '../../../lib/format';
import {
  acceptWindow,
  cappedNote,
  DELIVERY_TEXT,
  groupOrders,
  orderStatus,
} from '../../../lib/orders';
import { requireSeller } from '../../../lib/session';

export const metadata: Metadata = { title: 'Orders' };

/** R1-11's project order states, in the seller's words. */
const PROJECT_STATUS: Record<string, string> = {
  pending_payment: 'Waiting for the buyer to pay',
  paid: 'New: confirm with a date',
  confirmed: 'Confirmed: to deliver',
  dispatched: 'On the way',
  delivered: 'Delivered',
  claimed: 'Damage claim under review',
  released: 'Paid to you',
  refunding: 'Being refunded to the buyer',
  refunded: 'Refunded to the buyer',
  cancelled: 'Cancelled',
};

type ShopOrder = NonNullable<Awaited<ReturnType<typeof sellerOrders>>>[number];
type ProjectRow = Awaited<ReturnType<typeof projectOrders>>[number];
type Group = { key: string; label: string; orders: readonly ShopOrder[] };

/** A list card's title with its count beside it. */
const counted = (label: string, n: number) => (
  <>
    {label} <span className="font-normal text-ink-muted">({n})</span>
  </>
);

/** The goods of an order: the first line, and how many more. */
function Goods({ lines }: { lines: ShopOrder['lines'] | ProjectRow['lines'] }) {
  return (
    <>
      <span className="block font-medium">{lines[0]?.description ?? '—'}</span>
      <span className={CELL_SUB}>
        {lines.length > 1 ? `and ${plural(lines.length - 1, 'more item')}` : lines[0]?.sku}
      </span>
    </>
  );
}

/** The columns every orders table has. */
function Head() {
  return (
    <thead>
      <tr>
        <th scope="col" className={TABLE.th}>
          Order
        </th>
        <th scope="col" className={TABLE.th}>
          Goods
        </th>
        <th scope="col" className={TABLE.th}>
          State
        </th>
        <th scope="col" className={cn(TABLE.th, 'text-right')}>
          Paid
        </th>
      </tr>
    </thead>
  );
}

function ShopGroup({ group, now }: { group: Group; now: Date }) {
  return (
    <ListCard id={`group-${group.key}`} title={counted(group.label, group.orders.length)}>
      <TableBox label={group.label} className="border-0">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>{group.label}</caption>
          <Head />
          <tbody>
            {group.orders.map((order) => {
              const window = order.status === 'paid' ? acceptWindow(order.acceptBy, now) : null;
              const status = orderStatus(order);
              return (
                <tr key={order.id}>
                  <td className={TABLE.td}>
                    <Link href={`/seller-orders/${order.id}`} className={ROW_LINK}>
                      {moment(order.createdAt)}
                    </Link>
                    <span className={CELL_SUB}>
                      {order.city} {order.pincode} · {DELIVERY_TEXT[order.deliveryMode]}
                    </span>
                  </td>
                  <td className={TABLE.td}>
                    <Goods lines={order.lines} />
                  </td>
                  <td className={TABLE.td}>
                    <StateBadge tone={status.tone}>{status.label}</StateBadge>
                    {window ? (
                      <span className={window.state === 'open' ? CELL_SUB : CELL_LATE}>
                        {window.text}
                      </span>
                    ) : null}
                  </td>
                  <td className={cn(TABLE.td, TABLE.num)}>{rupees(order.money.goodsPaise)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

function ProjectOrders({ orders }: { orders: readonly ProjectRow[] }) {
  return (
    <ListCard
      id="projects"
      title={counted('Project orders', orders.length)}
      lede="Ordered from a customer’s renovation project; you deliver to the site yourself."
    >
      <TableBox label="Project orders" className="border-0">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>Project orders</caption>
          <Head />
          <tbody>
            {orders.map((order) => (
              <tr key={order.id}>
                <td className={TABLE.td}>
                  <Link href={`/orders/${order.id}`} className={ROW_LINK}>
                    {moment(order.createdAt)}
                  </Link>
                  <span className={CELL_SUB}>
                    {order.city} {order.pincode}
                  </span>
                </td>
                <td className={TABLE.td}>
                  <Goods lines={order.lines} />
                </td>
                <td className={TABLE.td}>
                  <StateBadge>{PROJECT_STATUS[order.status] ?? order.status}</StateBadge>
                </td>
                <td className={cn(TABLE.td, TABLE.num)}>{rupees(order.money.amountPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

export default async function OrdersPage() {
  const seller = await requireSeller('/orders');
  // Project orders come from a customer's project (editions.md §5 L11): Combined only.
  const { parts } = await edition();
  const [shop, projectRead, settings] = await Promise.all([
    sellerOrders(seller).catch((error: unknown) => {
      if (error instanceof CoreApiUnavailable) return null;
      throw error;
    }),
    // An unreadable project-order list is said on the page, not shown as no orders.
    parts['link.projectMaterials']
      ? projectOrders(seller).catch((error: unknown) => {
          if (error instanceof CoreApiUnavailable) return null;
          throw error;
        })
      : [],
    hubSettings(),
  ]);
  const projects = projectRead ?? [];
  const now = new Date();
  const groups = shop ? groupOrders(shop) : [];
  return (
    <Page>
      <HubHead
        title="Orders"
        lede={`Accept each order within ${settings.acceptHours} hours of payment. You are paid ${settings.releaseDays} days after delivery, once the buyer’s return window ends.`}
      />
      {shop === null ? (
        <NotDone text="Orders are unavailable for a moment; refresh to try again." />
      ) : null}
      {projectRead === null ? (
        <NotDone text="Project orders are unavailable for a moment; refresh to try again." />
      ) : null}
      {shop && shop.length === 0 && projectRead !== null && projects.length === 0 ? (
        <EmptyState title="No orders yet">
          Orders appear here once a buyer pays. Keep your{' '}
          <Link href="/offers" className={TEXT_LINK}>
            offers
          </Link>{' '}
          in stock and your{' '}
          <Link href="/locations" className={TEXT_LINK}>
            pickup addresses
          </Link>{' '}
          open.
        </EmptyState>
      ) : null}
      {groups.map((group) => (
        <ShopGroup key={group.key} group={group} now={now} />
      ))}
      {projects.length > 0 ? <ProjectOrders orders={projects} /> : null}
      {[cappedNote(shop?.length ?? 0, 'shop orders'), cappedNote(projects.length, 'project orders')]
        .filter((note) => note !== null)
        .map((note) => (
          <p key={note} className={HINT} role="note">
            {note}
          </p>
        ))}
    </Page>
  );
}
