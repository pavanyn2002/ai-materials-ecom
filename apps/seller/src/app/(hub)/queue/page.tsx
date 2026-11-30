// The seller's work queue (supplier-fulfilment.md F4; plan TD-09): its open shop orders by
// the work each waits for (to accept, a purchase order to acknowledge, to pack, to dispatch, on
// the way), each with when it falls due, whether it is late, what the site says of itself and
// anything open with our team. Each row opens the order, where the step is taken. In the app's
// look (TF-UI-40): each group a white list card, its table flush with the card's edges.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CELL_LATE,
  CELL_SUB,
  EmptyState,
  Figures,
  HubHead,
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
import { CoreApiUnavailable } from '../../../lib/api';
import {
  dueText,
  EXCEPTION_TEXT,
  floorText,
  groupQueue,
  STEP_TEXT,
  type QueueItem,
  type WorkQueue,
} from '../../../lib/fulfilment';
import { workQueue } from '../../../lib/fulfilment-api';
import { plural, rupees } from '../../../lib/format';
import { DELIVERY_TEXT } from '../../../lib/orders';
import { requireSeller } from '../../../lib/session';
import { queueTransportLine } from '../../../lib/transport';

export const metadata: Metadata = { title: 'Work queue' };

/** A list card's title with its count beside it. */
const counted = (label: string, n: number) => (
  <>
    {label} <span className="font-normal text-ink-muted">({n})</span>
  </>
);

/** What the site says of itself, in a line; nothing when the buyer has not said. */
function siteLine(item: QueueItem): string | null {
  const site = item.site;
  if (!site) return null;
  const hours = site.hoursFrom && site.hoursTo ? `, ${site.hoursFrom} to ${site.hoursTo}` : '';
  return `${floorText(site.floor)}${site.lift === 'goods' ? ', goods lift' : ''}; ${
    site.unloadingBy === 'buyer' ? 'the buyer unloads' : 'whoever delivers unloads'
  }${hours}`;
}

function Row({ item }: { item: QueueItem }) {
  const due = dueText(item);
  const site = siteLine(item);
  const po = item.purchaseOrder;
  // TD-30 (buyer-transport.md T13): the way the buyer chose, and a change it asks.
  const way = queueTransportLine(item.transport);
  return (
    <tr>
      <td className={TABLE.td}>
        <Link href={`/seller-orders/${item.orderId}`} className={ROW_LINK}>
          {plural(item.lines, 'item')}, {rupees(item.amountPaise)}
        </Link>
        <span className={CELL_SUB}>{DELIVERY_TEXT[item.deliveryMode]}</span>
        {way ? <span className={CELL_SUB}>{way}</span> : null}
        {po?.number ? (
          <span className={CELL_SUB}>
            Purchase order {po.number}
            {po.awaits ? `: revision ${po.revision} waits for your acknowledgment` : ''}
          </span>
        ) : null}
      </td>
      <td className={TABLE.td}>
        {item.steps.map((step) => (
          <span key={step} className="block">
            {STEP_TEXT[step]}
          </span>
        ))}
      </td>
      <td className={TABLE.td}>
        <span className={due.late ? CELL_LATE : CELL_SUB}>{due.text}</span>
        {item.wantedBy ? (
          <span className={CELL_SUB}>The buyer wants it by {item.wantedBy}</span>
        ) : null}
        {site ? <span className={CELL_SUB}>{site}</span> : null}
      </td>
      <td className={TABLE.td}>
        {item.exceptions.length === 0 ? (
          <span className={CELL_SUB}>Nothing open</span>
        ) : (
          item.exceptions.map((e) => (
            <StateBadge key={e.id} tone="problem">
              {EXCEPTION_TEXT[e.kind]}
            </StateBadge>
          ))
        )}
      </td>
    </tr>
  );
}

function Group({ label, items }: { label: string; items: readonly QueueItem[] }) {
  return (
    <ListCard title={counted(label, items.length)}>
      <TableBox label={label} className="border-0">
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>{label}</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                Order
              </th>
              <th scope="col" className={TABLE.th}>
                To do
              </th>
              <th scope="col" className={TABLE.th}>
                Due and site
              </th>
              <th scope="col" className={cn(TABLE.th)}>
                Open with our team
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <Row key={item.orderId} item={item} />
            ))}
          </tbody>
        </table>
      </TableBox>
    </ListCard>
  );
}

export default async function QueuePage() {
  const seller = await requireSeller('/queue');
  const queue: WorkQueue | null = await workQueue(seller).catch((error: unknown) => {
    if (error instanceof CoreApiUnavailable) return null;
    throw error;
  });
  const groups = queue ? groupQueue(queue.items) : [];
  return (
    <Page>
      <HubHead
        title="Work queue"
        lede="Every open order by what it waits for. Open an order to take its step, report a delay or ask the buyer for an extra charge."
      />
      {queue === null ? (
        <NotDone text="The work queue is unavailable for a moment; refresh to try again." />
      ) : (
        <Figures
          label="The queue in numbers"
          items={[
            { key: 'accept', label: 'To accept', value: String(queue.counts.accept) },
            { key: 'pack', label: 'To pack', value: String(queue.counts.pack) },
            { key: 'dispatch', label: 'To dispatch', value: String(queue.counts.dispatch) },
            { key: 'late', label: 'Late', value: String(queue.counts.late) },
            {
              key: 'exceptions',
              label: 'Open with our team',
              value: String(queue.counts.exceptions),
            },
          ]}
        />
      )}
      {queue && queue.items.length === 0 ? (
        <EmptyState title="Nothing waits for you">
          New orders appear here once a buyer pays. See every order, finished ones too, under{' '}
          <Link href="/orders" className={TEXT_LINK}>
            Orders
          </Link>
          .
        </EmptyState>
      ) : null}
      {groups.map((group) => (
        <Group key={group.key} label={group.label} items={group.items} />
      ))}
    </Page>
  );
}
