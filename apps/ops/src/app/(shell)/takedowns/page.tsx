// Takedown orders (docs/design/intermediary-takedowns.md §8): court and government orders and
// urgent complaints under the IT Rules 2021, overdue ones first. Reading needs takedowns:read;
// recording one, takedowns:manage.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, ListCard, OpsHead, Page, ROW_LINK } from '../../../components/ds';
import { Flash, one, type SearchParams } from '../../../components/flash';
import { Badge, buttonLink, EmptyState, TableScroll } from '../../../components/kit';
import { TabLinks } from '../../../components/tab-links';
import { isTakedownView, TAKEDOWN_VIEWS, takedownRow } from '../../../lib/takedowns';
import { can, coreApi, requireStaff } from '../../../lib/server';

export const metadata: Metadata = { title: 'Takedown orders' };

const TABS = TAKEDOWN_VIEWS.map((v) => ({
  key: v.key,
  label: v.label,
  href: `/takedowns?view=${v.key}`,
}));

export default async function TakedownsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'takedowns:read')) notFound();
  const query = await searchParams;
  const raw = one(query.view) ?? '';
  const view = isTakedownView(raw) ? raw : 'active';
  const res = await coreApi(staff.token).GET('/admin/takedowns', {
    params: { query: { view } },
  });
  if (!res.data) throw new Error(`takedowns: HTTP ${res.response.status}`);
  const now = new Date();
  const rows = res.data.orders.map((o) => takedownRow(o, now));
  const overdue = res.data.orders.filter((o) => o.overdue).length;
  const caption = `Takedown orders: ${rows.length}`;
  return (
    <Page>
      <OpsHead
        title="Takedown orders"
        lede="Court and government orders are acted on within 36 hours of receipt, complaints about intimate images or impersonation within 24. Overdue ones come first."
        counts={[
          {
            key: view,
            value: rows.length,
            label: TAKEDOWN_VIEWS.find((v) => v.key === view)?.label,
          },
          ...(view === 'active' ? [{ key: 'overdue', value: overdue, label: 'Overdue' }] : []),
        ]}
        actions={
          can(staff, 'takedowns:manage') ? (
            <Link href="/takedowns/new" className={buttonLink('primary')}>
              Record an order
            </Link>
          ) : null
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard toolbar={<TabLinks label="Takedown orders by state" tabs={TABS} current={view} />}>
        {rows.length === 0 ? (
          <EmptyState
            title="Nothing here"
            body={
              view === 'active'
                ? 'No order waits. Record one as soon as it arrives: its clock runs from receipt.'
                : 'No order has been closed yet.'
            }
          />
        ) : (
          <TableScroll label={caption}>
            <table>
              <caption>{caption}</caption>
              <thead>
                <tr>
                  <th scope="col">Order</th>
                  <th scope="col">Kind</th>
                  <th scope="col">From</th>
                  <th scope="col">Received</th>
                  <th scope="col">Due</th>
                  <th scope="col">State</th>
                  <th scope="col">Waiting</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/takedowns/${r.id}`} className={ROW_LINK}>
                        <code className={CODE}>{r.id}</code>
                      </Link>
                    </td>
                    <td>{r.kind}</td>
                    <td>{r.source}</td>
                    <td className="whitespace-nowrap">{r.received}</td>
                    <td className="whitespace-nowrap">
                      {r.due} {r.flag ? <Badge tone={r.flag.tone}>{r.flag.label}</Badge> : null}
                    </td>
                    <td>
                      <Badge tone={r.tone}>{r.statusLabel}</Badge>
                    </td>
                    <td>{r.waiting}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}
