// Shared trips (docs/design/shared-transport.md S11 to S14, TD-24; ops-order-operations.md,
// FS-01): every trip a buyer chose at checkout, newest first, by state, each with its pickup day,
// stops and vehicle. Staff scoped to cities see theirs only (core-api filters).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, opsCta } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, ErrorState, Select } from '../../../../components/kit';
import { TripsTable } from '../../../../components/shared-trips';
import { isTripStatus, TRIP_STATUS, TRIPS, type TripStatus } from '../../../../lib/shared-trips';
import { can, coreApi, requireStaff, type Staff } from '../../../../lib/server';

export const metadata: Metadata = { title: 'Shared trips' };

const STATUS_OPTIONS = Object.entries(TRIP_STATUS).map(([value, s]) => ({
  value,
  label: s.label,
}));

async function trips(staff: Staff, status: TripStatus | undefined) {
  const res = await coreApi(staff.token)
    .GET('/admin/shared-trips', { params: { query: status ? { status } : {} } })
    .catch(() => null);
  return res?.data?.trips ?? null;
}

export default async function SharedTripsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const query = await searchParams;
  const raw = one(query.status) ?? '';
  const status = isTripStatus(raw) ? raw : undefined;
  const listed = await trips(staff, status);
  return (
    <Page>
      <OpsHead
        back={{ href: '/marketplace', label: 'Marketplace orders' }}
        title="Shared trips"
        lede="One vehicle collecting several suppliers’ goods for one site, in turn. Each stop stays its own order with its own shipment and proof; change the pickup order while no stop has left."
        counts={
          listed
            ? [
                {
                  key: 'planned',
                  value: listed.filter((t) => t.status === 'planned').length,
                  label: 'planned',
                },
              ]
            : []
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard
        id="trips"
        title="Trips"
        toolbar={
          <form
            method="get"
            aria-label="Filter shared trips"
            className="flex w-full flex-wrap items-end gap-3"
          >
            <Select
              label="State"
              name="status"
              options={STATUS_OPTIONS}
              placeholder="Every state"
              defaultValue={status ?? ''}
              fieldClassName="w-full lg:w-64"
            />
            <Button type="submit">Filter</Button>
            {status ? (
              <Link href={TRIPS} className={opsCta('ghost')}>
                Clear
              </Link>
            ) : null}
          </form>
        }
      >
        {listed === null ? (
          <div className="p-5">
            <ErrorState title="Trips did not load" body="Refresh the page in a moment." />
          </div>
        ) : (
          <TripsTable trips={listed} filtered={Boolean(status)} />
        )}
      </ListCard>
    </Page>
  );
}
