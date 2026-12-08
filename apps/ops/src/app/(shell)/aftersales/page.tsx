// The aftersales queue (docs/design/warranties.md §4; R2-41): warranty claims on vendors' work
// and sellers' goods, and paid service requests, live ones by default. Filtered by status, route
// and missed deadlines through core-api; each row opens the request.
// In the admin's look (TF-UI-40): the requests in a list card, its filters in the toolbar.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, opsCta } from '../../../components/ds';
import { Flash, one, type SearchParams } from '../../../components/flash';
import { Button, EmptyState, Select } from '../../../components/kit';
import {
  filterQuery,
  isFiltered,
  parseFilter,
  QUEUE,
  ROUTE_OPTIONS,
  STATUS_OPTIONS,
  type QueueFilter,
} from '../../../lib/aftersales';
import { can, coreApi, requireStaff } from '../../../lib/server';
import { peopleNames } from '../../../lib/staff-names';
import { RequestsTable } from './requests-table';

export const metadata: Metadata = { title: 'Aftersales' };

/** A toolbar's select: the full width on a phone, a fixed width from a wide screen. */
// i18n-ignore: class names
const FILTER_FIELD = 'w-full lg:w-56';

function Filters({ filter, filtered }: { filter: QueueFilter; filtered: boolean }) {
  return (
    <form
      method="get"
      action={QUEUE}
      aria-label="Filter requests"
      className="grid w-full grid-cols-1 items-end gap-3 sm:grid-cols-3 lg:flex lg:flex-wrap"
    >
      <Select
        label="Status"
        name="status"
        defaultValue={filter.status ?? ''}
        placeholder="Every live status"
        options={STATUS_OPTIONS}
        fieldClassName={FILTER_FIELD}
      />
      <Select
        label="Route"
        name="route"
        defaultValue={filter.route ?? ''}
        placeholder="Every route"
        options={ROUTE_OPTIONS}
        fieldClassName={FILTER_FIELD}
      />
      <Select
        label="Deadlines"
        name="breached"
        defaultValue={filter.breached ? 'true' : ''}
        placeholder="Any"
        options={[{ value: 'true', label: 'Missed a deadline' }]}
        fieldClassName={FILTER_FIELD}
      />
      <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
        <Button type="submit" variant="secondary">
          Show
        </Button>
        {filtered && (
          <Link href={QUEUE} className={opsCta('ghost')}>
            Clear filters
          </Link>
        )}
      </div>
    </form>
  );
}

export default async function AftersalesPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'aftersales:read')) notFound();
  const query = await searchParams;
  const filter = parseFilter({
    status: one(query.status),
    route: one(query.route),
    breached: one(query.breached),
  });
  const res = await coreApi(staff.token).GET('/admin/aftersales/requests', {
    params: { query: filterQuery(filter) },
  });
  if (!res.data) throw new Error(`aftersales requests: HTTP ${res.response.status}`);
  const requests = res.data.requests;
  // Customers and assignees by name where the viewer may read names (FI-15); it never rejects.
  const names = await peopleNames(
    staff,
    requests.flatMap((r) => [r.assigneeId, r.customerId]),
  );
  const breached = requests.filter((r) => r.breached).length;
  const mine = requests.filter((r) => r.assigneeId === staff.userId).length;
  const filtered = isFiltered(filter);
  return (
    <Page>
      <OpsHead
        title="Aftersales"
        lede="Warranty claims and paid service requests, the soonest resolve deadline first. A vendor books a revisit within 24 hours and fixes it within 7 days; a seller answers within 48 hours and replaces within 14. A missed deadline raises the level and emails Support."
        counts={[
          { key: 'breached', value: breached, label: 'missed a deadline' },
          { key: 'mine', value: mine, label: 'yours' },
        ]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard toolbar={<Filters filter={filter} filtered={filtered} />}>
        {requests.length === 0 ? (
          <EmptyState
            title={filtered ? 'No request matches these filters' : 'No live requests'}
            body={
              filtered
                ? 'Choose another status or route, or clear the filters.'
                : 'Customers file claims from their warranty wallet; they appear here at once.'
            }
          />
        ) : (
          <RequestsTable
            requests={requests}
            now={new Date()}
            me={staff.userId}
            names={names}
            caption={`${requests.length} service requests`}
          />
        )}
      </ListCard>
    </Page>
  );
}
