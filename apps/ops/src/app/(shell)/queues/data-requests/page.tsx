// Customers' data requests (docs/design/data-rights.md §4.1): the ones that need a person first,
// then every other state. Customers open them from their account; Ops never open one for them.
// In the admin's look (TF-UI-40): the head with the state's count, the requests in a list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { NameOrId } from '../../../../components/person';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../components/kit';
import { TabLinks } from '../../../../components/tab-links';
import {
  DATA_REQUEST_VIEWS,
  dataRequestRow,
  isDataRequestStatus,
  type DataRequestStatus,
} from '../../../../lib/data-requests';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { peopleNames } from '../../../../lib/staff-names';

export const metadata: Metadata = { title: 'Data requests' };

const TABS = DATA_REQUEST_VIEWS.map((view) => ({
  key: view.key,
  label: view.label,
  href: `/queues/data-requests?status=${view.key}`,
}));

const EMPTY: Partial<Record<DataRequestStatus, string>> = {
  needs_person:
    'Nothing waits for a person. A request lands here when open business blocks an erasure, or a part of the platform keeps failing.',
  cooling_off: 'Erasures wait here until their cooling-off ends; the customer can still cancel.',
};

export default async function DataRequestsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'privacy:requests:read')) notFound();
  const query = await searchParams;
  const raw = one(query.status) ?? '';
  const status = isDataRequestStatus(raw) ? raw : 'needs_person';
  const res = await coreApi(staff.token).GET('/admin/data-requests', {
    params: { query: { status } },
  });
  if (!res.data) throw new Error(`data requests: HTTP ${res.response.status}`);
  const rows = res.data.requests.map(dataRequestRow);
  // Customers by name where the viewer may read names (FI-15); it never rejects.
  const names = await peopleNames(
    staff,
    rows.map((r) => r.customerId),
  );
  const caption = `Data requests: ${rows.length}`;
  return (
    <Page>
      <OpsHead
        title="Data requests"
        lede="Customers’ downloads and erasures. Most finish by themselves; these are the ones a person looks at, and the record of the rest."
        counts={[
          {
            key: status,
            value: rows.length,
            label: DATA_REQUEST_VIEWS.find((v) => v.key === status)?.label,
          },
        ]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard toolbar={<TabLinks label="Data requests by state" tabs={TABS} current={status} />}>
        {rows.length === 0 ? (
          <EmptyState title="Nothing here" body={EMPTY[status] ?? 'No requests in this state.'} />
        ) : (
          <TableScroll label={caption}>
            <table>
              <caption>{caption}</caption>
              <thead>
                <tr>
                  <th scope="col">Request</th>
                  <th scope="col">Kind</th>
                  <th scope="col">State</th>
                  <th scope="col">Why</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Opened</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/queues/data-requests/${r.id}`} className={ROW_LINK}>
                        <code className={CODE}>{r.id}</code>
                      </Link>
                    </td>
                    <td>{r.kind}</td>
                    <td>
                      <Badge tone={r.tone}>{r.statusLabel}</Badge>
                    </td>
                    <td>{r.why}</td>
                    <td>
                      <NameOrId id={r.customerId} name={names.get(r.customerId)} />
                    </td>
                    <td className="whitespace-nowrap">{r.opened}</td>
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
