// Price watches and an order's transport in a person's data rights (docs/design/data-rights.md
// §6; price-watch.md §2, buyer-transport.md §2, shared-transport.md §2).
// Export: the prices they watch (variant, city, threshold, their label) and the alerts written
// for them; and, with their orders, the way each was carried (mode, vehicle, freight, the options
// shown), the changes of it they asked for with the supplier's answer, and the shared trips their
// checkouts chose. Never who at the supplier decided a change, nor who at Ops sequenced a trip.
// Erasure: watches and alerts are deleted (only the person uses them; a watch's label may be
// their own words). An order's transport, its changes and a shared trip are kept with the order
// they belong to, as its other terms are: modes, dates and amounts, no words of the person's (a
// change's note is the supplier's), and they name the person only by id. The order's own hold
// (8 years, tax) covers them; they add no blocker.
import { safeRows, type PersonalRecords } from '@platform/contracts/data-rights';
import type { Db, Tx } from '@platform/outbox';
import { asc, eq, getTableColumns, inArray, or } from 'drizzle-orm';
import { commercePriceAlerts, commercePriceWatches } from './schema-price-watch';
import { commerceSharedTrips } from './schema-shared-transport';
import { commerceOrderTransport, commerceTransportChanges } from './schema-transport';

const { version: _transportVersion, ...transportColumns } = getTableColumns(commerceOrderTransport);
const { decidedBy: _changeDecidedBy, ...changeColumns } = getTableColumns(commerceTransportChanges);
const {
  version: _tripVersion,
  sequencedBy: _tripSequencedBy,
  ...tripColumns
} = getTableColumns(commerceSharedTrips);

/** The person's watches and alerts, and the transport of their orders, oldest first. */
export async function watchesAndTransportOf(db: Db | Tx, userId: string): Promise<PersonalRecords> {
  const [watches, alerts, transport, changes, trips] = await Promise.all([
    db
      .select()
      .from(commercePriceWatches)
      .where(eq(commercePriceWatches.userId, userId))
      .orderBy(asc(commercePriceWatches.createdAt), asc(commercePriceWatches.id)),
    db
      .select()
      .from(commercePriceAlerts)
      .where(eq(commercePriceAlerts.userId, userId))
      .orderBy(asc(commercePriceAlerts.createdAt), asc(commercePriceAlerts.id)),
    db
      .select(transportColumns)
      .from(commerceOrderTransport)
      .where(eq(commerceOrderTransport.customerId, userId))
      .orderBy(asc(commerceOrderTransport.createdAt), asc(commerceOrderTransport.orderId)),
    db
      .select(changeColumns)
      .from(commerceTransportChanges)
      .where(eq(commerceTransportChanges.customerId, userId))
      .orderBy(asc(commerceTransportChanges.askedAt), asc(commerceTransportChanges.id)),
    db
      .select(tripColumns)
      .from(commerceSharedTrips)
      .where(eq(commerceSharedTrips.customerId, userId))
      .orderBy(asc(commerceSharedTrips.createdAt), asc(commerceSharedTrips.id)),
  ]);
  return {
    price_watches: safeRows(watches),
    price_alerts: safeRows(alerts),
    order_transport: safeRows(transport),
    transport_changes: safeRows(changes),
    shared_trips: safeRows(trips),
  };
}

/** Erasure: their alerts, then the watches the alerts rest on; how many of each there were. */
export async function deletePriceWatches(tx: Tx, userId: string): Promise<Record<string, number>> {
  const alerts = await tx
    .delete(commercePriceAlerts)
    .where(
      or(
        eq(commercePriceAlerts.userId, userId),
        inArray(
          commercePriceAlerts.watchId,
          tx
            .select({ id: commercePriceWatches.id })
            .from(commercePriceWatches)
            .where(eq(commercePriceWatches.userId, userId)),
        ),
      ),
    )
    .returning({ id: commercePriceAlerts.id });
  const watches = await tx
    .delete(commercePriceWatches)
    .where(eq(commercePriceWatches.userId, userId))
    .returning({ id: commercePriceWatches.id });
  return { 'price watches': watches.length, 'price alerts': alerts.length };
}
