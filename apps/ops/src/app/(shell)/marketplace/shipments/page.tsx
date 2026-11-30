// The shipment queue (docs/design/logistics.md §4, §10; ops-logistics-finance.md, FS-04): every
// shipment newest first, by state or by its order's ID, a carrier serviceability check between two
// PIN codes, and for staff who manage logistics the dialog that quotes a new shipment. Staff
// scoped to cities see their cities' shipments only (core-api filters).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, opsCta } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Button, Card, ErrorState, Input, Select } from '../../../../components/kit';
import { DialogLink } from '../../../../components/route-dialog';
import { CREATE_DIALOG, CreateDialog, ShipmentsTable } from '../../../../components/shipments';
import { dialogHref, openDialog } from '../../../../lib/dialog';
import {
  isShipmentStatus,
  LOGISTICS_SETTINGS,
  readPincodes,
  SHIPMENTS,
  type ShipmentStatus,
} from '../../../../lib/logistics';
import { SHIPMENT_STATUS } from '../../../../lib/marketplace';
import { can, coreApi, requireStaff, type Staff } from '../../../../lib/server';
import { createShipment } from './actions';

export const metadata: Metadata = { title: 'Shipments' };

const STATUS_OPTIONS = Object.entries(SHIPMENT_STATUS).map(([value, s]) => ({
  value,
  label: s.label,
}));
const REFERENCE = /^[a-z]{2,4}_[0-9A-HJKMNP-TV-Z]{26}$/;

async function shipments(staff: Staff, status: ShipmentStatus | undefined, referenceId: string) {
  const res = await coreApi(staff.token)
    .GET('/admin/logistics/shipments', {
      params: {
        query: { ...(status ? { status } : {}), ...(referenceId ? { referenceId } : {}) },
      },
    })
    .catch(() => null);
  return res?.data?.shipments ?? null;
}

async function serviceability(staff: Staff, pins: ReturnType<typeof readPincodes>) {
  if (!pins) return undefined;
  const res = await coreApi(staff.token)
    .GET('/admin/logistics/serviceability', { params: { query: pins } })
    .catch(() => null);
  return res?.data ?? null;
}

function Serviceability({
  pickup,
  delivery,
  answer,
}: {
  pickup: string;
  delivery: string;
  answer: Awaited<ReturnType<typeof serviceability>>;
}) {
  return (
    <Card
      title="Does the carrier serve it?"
      description="The carrier’s answer for a pickup and a delivery PIN code, and its transit days. Nothing is quoted or booked."
    >
      <form
        method="get"
        action={SHIPMENTS}
        aria-label="Check serviceability"
        className="flex flex-wrap items-end gap-3"
      >
        <Input
          label="Pickup PIN code"
          name="pickup"
          defaultValue={pickup}
          inputMode="numeric"
          pattern="[1-9][0-9]{5}"
          maxLength={6}
          required
        />
        <Input
          label="Delivery PIN code"
          name="delivery"
          defaultValue={delivery}
          inputMode="numeric"
          pattern="[1-9][0-9]{5}"
          maxLength={6}
          required
        />
        <Button type="submit" variant="secondary">
          Check
        </Button>
      </form>
      {answer === null ? (
        <p role="status">The carrier did not answer. Try again in a moment.</p>
      ) : answer ? (
        <p role="status" data-slot="serviceability">
          {answer.serviceable ? (
            <Badge tone="success">Served</Badge>
          ) : (
            <Badge tone="danger">Not served</Badge>
          )}{' '}
          {answer.serviceable
            ? `${pickup} to ${delivery}${answer.transitDays === null ? '' : ` in ${answer.transitDays} working days in transit`}.`
            : `The carrier does not carry from ${pickup} to ${delivery}.`}
        </p>
      ) : null}
    </Card>
  );
}

export default async function ShipmentsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'logistics:read')) notFound();
  const query = await searchParams;
  const raw = one(query.status) ?? '';
  const status = isShipmentStatus(raw) ? raw : undefined;
  const ref = (one(query.ref) ?? '').trim();
  const referenceId = REFERENCE.test(ref) ? ref : '';
  const pickup = one(query.pickup) ?? '';
  const delivery = one(query.delivery) ?? '';
  const pins = readPincodes(pickup, delivery);
  const [listed, answer] = await Promise.all([
    shipments(staff, status, referenceId),
    serviceability(staff, pins),
  ]);
  const canManage = can(staff, 'logistics:manage');
  const open = canManage ? openDialog(query) : undefined;
  const closeHref = dialogHref(SHIPMENTS, query);
  const filtered = Boolean(status || referenceId);
  return (
    <Page>
      <OpsHead
        title="Shipments"
        lede="Goods the platform’s carrier moves from a seller to a site, from the quote to the proof of delivery. Commerce books them when a seller accepts; here Ops quote, book, cancel and chase one by hand."
        actions={
          <>
            <Link href={LOGISTICS_SETTINGS} className={opsCta('ghost')}>
              Holidays and parcel sizes
            </Link>
            {canManage ? (
              <DialogLink href={dialogHref(SHIPMENTS, query, CREATE_DIALOG)} dialog={CREATE_DIALOG}>
                New shipment
              </DialogLink>
            ) : null}
          </>
        }
        counts={
          listed
            ? [
                {
                  key: 'failed',
                  value: listed.filter((s) => s.status === 'failed').length,
                  label: 'failed deliveries',
                },
              ]
            : []
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard
        id="shipments"
        title="Queue"
        toolbar={
          <form
            method="get"
            aria-label="Filter shipments"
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
            <Input
              label="Order ID"
              name="ref"
              defaultValue={referenceId}
              maxLength={40}
              fieldClassName="w-full lg:w-80"
            />
            <Button type="submit">Filter</Button>
            {filtered ? (
              <Link href={SHIPMENTS} className={opsCta('ghost')}>
                Clear
              </Link>
            ) : null}
          </form>
        }
      >
        {listed === null ? (
          <div className="p-5">
            <ErrorState title="Shipments did not load" body="Refresh the page in a moment." />
          </div>
        ) : (
          <ShipmentsTable shipments={listed} filtered={filtered} />
        )}
      </ListCard>
      <Serviceability pickup={pickup} delivery={delivery} answer={answer} />
      {open === CREATE_DIALOG && <CreateDialog action={createShipment} closeHref={closeHref} />}
    </Page>
  );
}
