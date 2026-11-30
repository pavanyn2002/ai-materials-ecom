// One shared trip (docs/design/shared-transport.md S7 to S14, TD-24; ops-order-operations.md,
// FS-01): its day, vehicle, freight and the rule it was shared by, its stops in pickup order, and
// for staff who manage orders the dialog that changes the order and windows while no stop has
// left. Another city's trip is not found.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ListCard, OpsHead, Page, RECORD_COLUMN } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Card } from '../../../../../components/kit';
import { Facts } from '../../../../../components/order-parts';
import { DialogLink } from '../../../../../components/route-dialog';
import { SEQUENCE_DIALOG, SequenceDialog, TripStops } from '../../../../../components/shared-trips';
import { dialogHref, openDialog } from '../../../../../lib/dialog';
import { VEHICLE } from '../../../../../lib/marketplace';
import { rupees } from '../../../../../lib/money';
import { calendarDay } from '../../../../../lib/orders';
import {
  ALLOCATION,
  mayResequence,
  TRIP_ID,
  TRIP_STATUS,
  TRIPS,
  tripHref,
} from '../../../../../lib/shared-trips';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { sequenceTrip } from './actions';

export const metadata: Metadata = { title: 'Shared trip' };

export default async function SharedTripPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const { id } = await params;
  if (!TRIP_ID.test(id)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/shared-trips/{id}', {
    params: { path: { id } },
  });
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`shared trip: HTTP ${res.response.status}`);
  const trip = res.data;
  const status = TRIP_STATUS[trip.status];
  const canChange = can(staff, 'commerce:manage') && mayResequence(trip);
  const path = tripHref(trip.id);
  const open = canChange ? openDialog(query) : undefined;
  const closeHref = dialogHref(path, query);
  return (
    <Page>
      <OpsHead
        back={{ href: TRIPS, label: 'Shared trips' }}
        title={
          <>
            Trip <code className="font-mono">{trip.id}</code>
          </>
        }
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        meta={
          <>
            {trip.city} · pickup {calendarDay(trip.pickupDate)} · {VEHICLE[trip.vehicleClass]}
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_COLUMN}>
        <Card title="The trip">
          <Facts
            rows={[
              ['Pickup day', calendarDay(trip.pickupDate)],
              ['Promised to the site', calendarDay(trip.promisedDate)],
              ['Vehicle', VEHICLE[trip.vehicleClass]],
              ['Freight shared', ALLOCATION[trip.allocation]],
              ['Trip’s freight', `${rupees(trip.freightPaise)} before GST`],
              ['GST on the shares', rupees(trip.gstPaise)],
              ['The stops on their own', rupees(trip.ownFreightPaise)],
              ['Charge per further stop', rupees(trip.stopChargePaise)],
              ['Checkout', <code key="c">{trip.checkoutId}</code>],
            ]}
          />
        </Card>
        <ListCard
          id="stops"
          title="Stops in pickup order"
          action={
            canChange ? (
              <DialogLink href={dialogHref(path, query, SEQUENCE_DIALOG)} dialog={SEQUENCE_DIALOG}>
                Change the order
              </DialogLink>
            ) : undefined
          }
        >
          <TripStops trip={trip} />
        </ListCard>
        {!mayResequence(trip) && trip.status !== 'cancelled' ? (
          <p className="text-sm text-ink-muted">
            A stop has left, so the order and windows can no longer change.
          </p>
        ) : null}
      </div>
      {open === SEQUENCE_DIALOG && (
        <SequenceDialog trip={trip} action={sequenceTrip} closeHref={closeHref} />
      )}
    </Page>
  );
}
