// Shared trips' parts (docs/design/shared-transport.md S7, S11 to S14, TD-24;
// ops-order-operations.md, FS-01): the list's table, one trip's stops in their pickup order with
// each supplier's window, load and share, and the dialog that changes the order and windows. The
// form posts to the action the page passes in. Server components.
import Link from 'next/link';
import { calendarDay } from '../lib/orders';
import { rupees } from '../lib/money';
import {
  inOrder,
  kilograms,
  STOP_STATUS,
  stopFields,
  stopsWords,
  TRIP_STATUS,
  tripHref,
  type SharedTrip,
} from '../lib/shared-trips';
import { VEHICLE } from '../lib/marketplace';
import { CODE, HINT, ROW_LINK, cn } from './ds';
import { Badge, Button, EmptyState, Input, Select, TableScroll } from './kit';
import { DIALOG_FORM, DialogActions, RouteDialog } from './route-dialog';

type Action = (form: FormData) => void | Promise<void>;

export const SEQUENCE_DIALOG = 'sequence';

export function TripsTable({
  trips,
  filtered,
}: {
  trips: readonly SharedTrip[];
  filtered: boolean;
}) {
  if (trips.length === 0) {
    return (
      <EmptyState
        title={filtered ? 'None in this state' : 'No shared trips yet'}
        body={
          filtered
            ? 'No trip is in this state. Clear the filter to see them all.'
            : 'A trip appears when a buyer chooses one vehicle for several suppliers at checkout.'
        }
      />
    );
  }
  return (
    <TableScroll label={`Shared trips: ${trips.length}`}>
      <table>
        <caption>Shared trips: {trips.length}</caption>
        <thead>
          <tr>
            <th scope="col">Trip</th>
            <th scope="col">Pickup day</th>
            <th scope="col">Stops</th>
            <th scope="col">Vehicle</th>
            <th scope="col" data-align="end">
              Freight
            </th>
          </tr>
        </thead>
        <tbody>
          {trips.map((t) => (
            <tr key={t.id} data-slot="shared-trip">
              <td>
                <Link href={tripHref(t.id)} className={ROW_LINK}>
                  <code className={CODE}>{t.id}</code>
                </Link>
                <p className="mt-1">
                  <Badge tone={TRIP_STATUS[t.status].tone}>{TRIP_STATUS[t.status].label}</Badge>
                </p>
                <p className={cn(HINT, 'mt-1')}>{t.city}</p>
              </td>
              <td>
                {calendarDay(t.pickupDate)}
                <p className={cn(HINT, 'mt-1')}>Promised {calendarDay(t.promisedDate)}</p>
              </td>
              <td>{stopsWords(t.stops)}</td>
              <td>{VEHICLE[t.vehicleClass]}</td>
              <td data-align="end">{rupees(t.freightPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** The stops in their pickup order: each supplier's window, load, share and own freight. */
export function TripStops({ trip }: { trip: SharedTrip }) {
  const stops = inOrder(trip.stops);
  return (
    <TableScroll label={`Stops in pickup order: ${stops.length}`}>
      <table>
        <caption>Stops in pickup order: {stops.length}</caption>
        <thead>
          <tr>
            <th scope="col">Stop</th>
            <th scope="col">Supplier and order</th>
            <th scope="col">Window (IST)</th>
            <th scope="col">Load</th>
            <th scope="col" data-align="end">
              Share
            </th>
            <th scope="col" data-align="end">
              On its own
            </th>
          </tr>
        </thead>
        <tbody>
          {stops.map((s) => (
            <tr key={s.orderId} data-slot="trip-stop">
              <td>{s.seq}</td>
              <td>
                {s.sellerName ?? 'A supplier'}
                <p className="mt-1">
                  <Link href={`/marketplace/orders/${s.orderId}`} className={ROW_LINK}>
                    <code className={CODE}>{s.orderId}</code>
                  </Link>
                </p>
                <p className="mt-1">
                  <Badge tone={STOP_STATUS[s.status].tone}>{STOP_STATUS[s.status].label}</Badge>
                </p>
              </td>
              <td>
                {s.windowFrom} to {s.windowTo}
              </td>
              <td>
                {kilograms(s.weightGrams)}
                <p className={cn(HINT, 'mt-1')}>{s.volumeLitres} litres</p>
              </td>
              <td data-align="end">
                {rupees(s.sharePaise)}
                <p className={cn(HINT, 'mt-1')}>GST {rupees(s.shareGstPaise)}</p>
              </td>
              <td data-align="end">{rupees(s.ownFreightPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/**
 * S12: the stops' new places and windows in one form: each stop's place (1 to n, each once) and
 * its window, each after the one before. The version read goes with it.
 */
export function SequenceDialog({
  trip,
  action,
  closeHref,
}: {
  trip: SharedTrip;
  action: Action;
  closeHref: string;
}) {
  const stops = inOrder(trip.stops);
  const places = stops.map((_, i) => ({ value: String(i + 1), label: `Stop ${i + 1}` }));
  return (
    <RouteDialog
      dialog={SEQUENCE_DIALOG}
      size="lg"
      title="Change the pickup order"
      description="Give each stop its place and window. Each window must start once the one before it has ended. Bookings already made keep their note: tell the carrier."
      closeHref={closeHref}
    >
      <form action={action} className={DIALOG_FORM}>
        <input type="hidden" name="tripId" value={trip.id} />
        <input type="hidden" name="version" value={trip.version} />
        {stops.map((s) => {
          const f = stopFields(s.orderId);
          const who = s.sellerName ?? s.orderId;
          return (
            <fieldset
              key={s.orderId}
              className="grid grid-cols-1 gap-3 border-t border-border pt-3 sm:grid-cols-3"
            >
              <legend className="text-sm font-semibold text-ink">{who}</legend>
              <Select
                label={`Place of ${who}`}
                name={f.position}
                options={places}
                defaultValue={String(s.seq)}
              />
              <Input
                label={`${who}: window from`}
                name={f.from}
                type="time"
                required
                defaultValue={s.windowFrom}
              />
              <Input
                label={`${who}: window to`}
                name={f.to}
                type="time"
                required
                defaultValue={s.windowTo}
              />
            </fieldset>
          );
        })}
        <DialogActions closeHref={closeHref}>
          <Button type="submit">Save the order</Button>
        </DialogActions>
      </form>
    </RouteDialog>
  );
}
