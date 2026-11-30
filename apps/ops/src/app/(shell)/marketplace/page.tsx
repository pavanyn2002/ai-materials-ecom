// The marketplace's orders (marketplace-operations.md §4.1, marketplace-orders.md §4): the
// exceptions board first, then every order with its filters. Each part loads on its own.
// In the admin's look (TF-UI-40): the board's kinds in cards, the orders in a list card with
// its filters in the toolbar.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  Alert,
  CHECK,
  CHECK_BOX,
  ListCard,
  OpsHead,
  Page,
  SECTION_TITLE,
  opsCta,
} from '../../../components/ds';
import { Flash, one, type SearchParams } from '../../../components/flash';
import { Button, ErrorState, Select } from '../../../components/kit';
import {
  exceptionSections,
  isMarketplaceStatus,
  MARKETPLACE_STATUS,
  sellerOrderRow,
  type MarketplaceStatus,
} from '../../../lib/marketplace';
import { can, coreApi, requireStaff, type Staff } from '../../../lib/server';
import { ExceptionBoard } from './board';
import { OrdersTable } from './orders-table';

export const metadata: Metadata = { title: 'Marketplace orders' };

const PAGE = '/marketplace';
const STATUS_OPTIONS = Object.entries(MARKETPLACE_STATUS).map(([value, s]) => ({
  value,
  label: s.label,
}));

/** A toolbar's select: the full width on a phone, a fixed width from a wide screen. */
// i18n-ignore: class names
const FILTER_FIELD = 'w-full lg:w-64';

/** Each part loads on its own: one failing shows its error without hiding the other (§7). */
async function exceptions(staff: Staff) {
  const res = await coreApi(staff.token)
    .GET('/admin/seller-orders/exceptions')
    .catch(() => null);
  return res?.data ?? null;
}

async function orders(
  staff: Staff,
  status: MarketplaceStatus | undefined,
  late: boolean,
  samples: boolean,
) {
  const res = await coreApi(staff.token)
    .GET('/admin/seller-orders', {
      params: {
        query: {
          ...(status ? { status } : {}),
          ...(late ? { late: 'true' } : {}),
          // samples.md §4: sample orders only.
          ...(samples ? { sample: 'true' } : {}),
        },
      },
    })
    .catch(() => null);
  return res?.data ? res.data.orders.map(sellerOrderRow) : null;
}

function Filters({
  status,
  late,
  samples,
  filtered,
}: {
  status: MarketplaceStatus | undefined;
  late: boolean;
  samples: boolean;
  filtered: boolean;
}) {
  return (
    <form
      method="get"
      aria-label="Filter marketplace orders"
      className="grid w-full grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap"
    >
      <Select
        label="State"
        name="status"
        options={STATUS_OPTIONS}
        placeholder="Every state"
        defaultValue={status ?? ''}
        fieldClassName={FILTER_FIELD}
      />
      <div className="flex flex-col gap-2 lg:pb-1">
        <label className={CHECK}>
          <input
            type="checkbox"
            name="late"
            value="true"
            defaultChecked={late}
            className={CHECK_BOX}
          />
          <span>Past the promised date only</span>
        </label>
        <label className={CHECK}>
          <input
            type="checkbox"
            name="sample"
            value="true"
            defaultChecked={samples}
            className={CHECK_BOX}
          />
          <span>Sample orders only</span>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit">Filter</Button>
        {filtered && (
          <Link href={PAGE} className={opsCta('ghost')}>
            Clear
          </Link>
        )}
      </div>
    </form>
  );
}

export default async function MarketplacePage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const query = await searchParams;
  const raw = one(query.status) ?? '';
  const status = isMarketplaceStatus(raw) ? raw : undefined;
  const late = one(query.late) === 'true';
  const samples = one(query.sample) === 'true';
  const [board, rows] = await Promise.all([
    exceptions(staff),
    orders(staff, status, late, samples),
  ]);
  const sections = board ? exceptionSections(board.exceptions, new Date()) : null;
  const filtered = Boolean(status) || late || samples;
  return (
    <Page>
      <OpsHead
        title="Marketplace orders"
        lede="Exceptions first: orders that need a person, by kind, oldest first. Below, every marketplace order. Ops act for the seller and keep working notes on each order."
        counts={
          board
            ? [{ key: 'exceptions', value: board.exceptions.length, label: 'orders need a person' }]
            : []
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <p>
        {/* FS-01: the exception workspace and shared trips. */}
        <Link href="/marketplace/exceptions" className={opsCta('ghost')}>
          Exception workspace
        </Link>
        <Link href="/marketplace/trips" className={opsCta('ghost')}>
          Shared trips
        </Link>
        <Link href="/marketplace/recoveries" className={opsCta('ghost')}>
          Payment recoveries
        </Link>
        {/* TD-18 (supplier-statements.md S10). */}
        <Link href="/marketplace/corrections" className={opsCta('ghost')}>
          Performance corrections
        </Link>
        {/* TX-06 (equipment-rental.md §4). */}
        <Link href="/marketplace/rentals" className={opsCta('ghost')}>
          Equipment hire
        </Link>
      </p>
      <section aria-labelledby="exceptions-title" className="flex min-w-0 flex-col gap-4">
        <h2 id="exceptions-title" className={SECTION_TITLE}>
          Exceptions
        </h2>
        {board?.partial && (
          <Alert tone="danger">
            <strong>Partly shown.</strong> The carrier’s shipments could not be read, so failed
            deliveries and pending proofs are missing; the other kinds are complete. Refresh in a
            moment.
          </Alert>
        )}
        {sections ? (
          <ExceptionBoard sections={sections} />
        ) : (
          <ErrorState title="Exceptions did not load" body="Refresh the page in a moment." />
        )}
      </section>
      <ListCard
        id="orders"
        title="All marketplace orders"
        toolbar={<Filters status={status} late={late} samples={samples} filtered={filtered} />}
      >
        {rows ? (
          <OrdersTable rows={rows} filtered={filtered} />
        ) : (
          <div className="p-5">
            <ErrorState title="Orders did not load" body="Refresh the page in a moment." />
          </div>
        )}
      </ListCard>
    </Page>
  );
}
