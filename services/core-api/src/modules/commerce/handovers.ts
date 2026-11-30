// Store pickup bookings and proof of handover (docs/design/handover.md P1–P6, H1–H6; plan
// TD-19). The buyer books a pickup slot and names who collects; the counter hands over only to
// whoever brings the buyer's code and, when someone else was named, shows the document the buyer
// gave. Every handover (a delivery or a pickup, an order or a part) is recorded in the delivering
// transaction with who handed over, who took the goods, when, where and its proof; a photo or a
// signature proves one handover only. The buyer may dispute one within a window, and a failed
// pickup is reported: both go to Ops' exception workspace (supplier-fulfilment.md F7). A receipt
// stays the buyer's acceptance (goods-receiving.md R3): a handover accepts nothing.
import { SellerOrderHandoverDisputedV1, SellerOrderPickupBookedV1 } from '@platform/contracts';
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import {
  bookingOf,
  counterCheck,
  disputeOpen,
  disputeReasonOf,
  methodOf,
  PICKUP_NOTE,
  whereOf,
  type BookingInput,
  type CollectorShown,
  type CounterCheck,
  type HandedByType,
  type HandoverKind,
  type PickupFailure,
  type ReceiverRole,
  type WhereInput,
} from './handover-rules';
import type { OrderExceptions } from './order-exceptions';
import type { CommercePorts } from './ports';
import type { MaterialsOrder } from './schema';
import {
  commerceHandoverDisputes,
  commerceHandoverMedia,
  commerceHandovers,
  commercePickupBookings,
  type Handover,
  type HandoverDispute,
  type PickupBooking,
} from './schema-handovers';
import { commerceCheckouts } from './schema-marketplace';
import { wrongState, type Actor, type OrderStore } from './store';
import {
  COUNTER_CLOSES,
  COUNTER_OPENS,
  DISPUTE_HOURS,
  PICKUP_BOOKING_REQUIRED,
  PICKUP_ID_CHECK,
  PICKUP_REBOOKINGS,
  PICKUP_SLOT_DAYS,
  SIGNATURE_REQUIRED,
} from './vehicle-settings';

const DAY_MS = 86_400_000;
const refused = (code: string, status: number, message: string, details?: object) =>
  new AppError(code, status, message, details as Record<string, unknown> | undefined);
const notPickup = () =>
  refused('NOT_A_PICKUP', 409, 'This order is delivered, not collected from the store.');
const notFound = () => refused('NOT_FOUND', 404, 'No such handover.');
const BOOKING_FIELDS = [
  'slotDate',
  'slotFrom',
  'slotTo',
  'collector',
  'collectorName',
  'collectorPhone',
  'collectorIdKind',
  'collectorIdLast4',
  'vehicleClass',
  'vehicleNumber',
] as const;
type BookingFields = Pick<PickupBooking, (typeof BOOKING_FIELDS)[number]>;
const sameBooking = (a: PickupBooking, b: BookingFields) =>
  BOOKING_FIELDS.every((k) => (a[k] ?? null) === (b[k] ?? null));
/** A pickup can be booked or changed until it is collected. */
const BOOKABLE = ['paid', 'confirmed', 'dispatched'];

/** The proof a supplier adds to its own delivery (H3), read before the delivery. */
export interface ProofExtras {
  /** The delivery's photos: the signature is never one of them. */
  proofPhotoIds?: readonly string[] | undefined;
  signatureMediaId?: string | undefined;
  receiverRole?: ReceiverRole | undefined;
  where?: WhereInput | undefined;
}

/** A handover to record in the delivering transaction (H1). */
export interface HandoverRecord {
  order: Pick<MaterialsOrder, 'id' | 'sellerOrgId' | 'customerId' | 'addressId' | 'locationId'>;
  dispatchId: string | null;
  kind: HandoverKind;
  handedByType: HandedByType;
  handedBy: string | null;
  receivedBy: string;
  receiverRole: ReceiverRole;
  idKind?: CounterCheck['idKind'] | undefined;
  idLast4?: string | null | undefined;
  where?: WhereInput | null | undefined;
  photoIds: readonly string[];
  signatureMediaId?: string | null | undefined;
  codeVerified: boolean;
  /**
   * The supplier's own proof: a photo or signature already proving another handover refuses the
   * whole delivery. A carrier's proof of delivery is recorded as it comes (never refused).
   */
  strict: boolean;
}

export function createHandovers(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  ports: Pick<CommercePorts, 'proofPhotos'>;
  exceptions: Pick<OrderExceptions, 'open'>;
}) {
  const { db, clock, settings, store } = deps;
  const target = (id: string) => ({ type: 'materials_order', id });
  const party = (orgId: string | null | undefined) => (orgId ? `party:${orgId}` : undefined);

  /** The business an order was bought for (trade-accounts.md T3); null for a person. */
  async function buyerOrgOf(order: Pick<MaterialsOrder, 'checkoutId'>, exec: Db | Tx = db) {
    if (!order.checkoutId) return null;
    const [row] = await exec
      .select({ buyerOrgId: commerceCheckouts.buyerOrgId })
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, order.checkoutId));
    return row?.buyerOrgId ?? null;
  }

  async function bookingOfOrder(orderId: string, exec: Db | Tx = db) {
    const [row] = await exec
      .select()
      .from(commercePickupBookings)
      .where(eq(commercePickupBookings.orderId, orderId));
    return row;
  }

  const changesLeft = (row: PickupBooking | undefined) =>
    Math.max(0, settings.at(PICKUP_REBOOKINGS) - (row?.changes ?? 0));

  const assertPickup = (order: MaterialsOrder) => {
    if (order.kind !== 'marketplace' || order.deliveryMode !== 'pickup') throw notPickup();
  };

  return {
    booking: (orderId: string) => bookingOfOrder(orderId),
    changesLeft,

    /**
     * P1, P2, P6: the buyer books (or moves) the slot and names who collects, under the order's
     * lock (TD-10's order lock) and the version they read: a change of a booking (a cancelled one
     * too) names it, else 409 `BOOKING_CHANGED`. A booking is changed at most
     * `commerce.pickup.rebookings` times; a cancelled one may be booked again within that.
     */
    async book(
      order: MaterialsOrder,
      input: BookingInput & {
        vehicleClass?: string | null | undefined;
        version?: number | undefined;
      },
      actor: Actor,
    ): Promise<PickupBooking> {
      assertPickup(order);
      const now = clock.now();
      const buyerOrgId = await buyerOrgOf(order);
      const seller = party(order.sellerOrgId);
      const booking = bookingOf(input, {
        today: istDate(now),
        lastDay: istDate(new Date(now.getTime() + settings.at(PICKUP_SLOT_DAYS) * DAY_MS)),
        opensHour: settings.at(COUNTER_OPENS, now, seller),
        closesHour: settings.at(COUNTER_CLOSES, now, seller),
        idCheck: settings.at(PICKUP_ID_CHECK, now, party(buyerOrgId)),
      });
      return db.transaction(async (tx) => {
        const current = await store.lock(tx, order.id);
        if (!BOOKABLE.includes(current.status) || current.pickedUpAt) {
          throw wrongState(current, 'booked for pickup');
        }
        const before = await bookingOfOrder(order.id, tx);
        const vehicleClass = (input.vehicleClass ?? null) as PickupBooking['vehicleClass'];
        // The same booking sent again (a double submit) is a replay: no change is used up.
        if (before && !before.cancelledAt && sameBooking(before, { ...booking, vehicleClass })) {
          return before;
        }
        if (before && input.version !== before.version) {
          throw refused(
            'BOOKING_CHANGED',
            409,
            input.version === undefined
              ? 'This pickup is booked already: read the booking, then change it.'
              : 'The booking changed since you read it.',
          );
        }
        if (before && changesLeft(before) === 0) {
          throw refused('BOOKING_CHANGES_USED', 409, 'This booking cannot be changed again.');
        }
        const values = {
          ...booking,
          vehicleClass,
          cancelledAt: null,
          updatedBy: actor.id,
          updatedAt: now,
        };
        const [row] = before
          ? await tx
              .update(commercePickupBookings)
              .set({ ...values, changes: before.changes + 1, version: before.version + 1 })
              .where(eq(commercePickupBookings.orderId, order.id))
              .returning()
          : await tx
              .insert(commercePickupBookings)
              .values({
                ...values,
                orderId: order.id,
                customerId: order.customerId,
                sellerOrgId: order.sellerOrgId,
                changes: 0,
                version: 1,
                createdAt: now,
              })
              .returning();
        // Never the collector's name, number or document in the audit: who, when and what kind.
        await store.audit(tx, actor, 'commerce.seller_order.pickup_booked', target(order.id), {
          slotDate: row!.slotDate,
          slotFrom: row!.slotFrom,
          slotTo: row!.slotTo,
          collector: row!.collector,
          idGiven: row!.collectorIdKind !== null,
          version: row!.version,
        });
        // FG-10 H6 (handover.md §7 item 6): the supplier hears of the day and window, never who.
        if (current.checkoutId) {
          await store.publish(tx, SellerOrderPickupBookedV1, {
            orderId: order.id,
            checkoutId: current.checkoutId,
            customerId: order.customerId,
            sellerOrgId: order.sellerOrgId,
            slotDate: row!.slotDate,
            slotFrom: row!.slotFrom,
            slotTo: row!.slotTo,
            changed: before !== undefined && before !== null,
          });
        }
        return row!;
      });
    },

    /** P6: the buyer cancels the booking; the goods wait at the counter. */
    async cancelBooking(order: MaterialsOrder, actor: Actor): Promise<PickupBooking> {
      assertPickup(order);
      return db.transaction(async (tx) => {
        const current = await store.lock(tx, order.id);
        const before = await bookingOfOrder(order.id, tx);
        if (!before) throw refused('NOT_FOUND', 404, 'This pickup is not booked.');
        if (before.cancelledAt) return before;
        if (current.pickedUpAt) throw wrongState(current, 'unbooked');
        const [row] = await tx
          .update(commercePickupBookings)
          .set({ cancelledAt: clock.now(), version: before.version + 1, updatedBy: actor.id })
          .where(eq(commercePickupBookings.orderId, order.id))
          .returning();
        await store.audit(tx, actor, 'commerce.seller_order.pickup_unbooked', target(order.id), {
          version: row!.version,
        });
        return row!;
      });
    },

    /**
     * P3, P4: at the counter, under the order's lock: who may take the goods. A supplier that
     * asks for bookings refuses an unbooked pickup (409 `PICKUP_NOT_BOOKED`); a named collector
     * must show the document the buyer gave while the business checks identity.
     */
    async authorize(
      tx: Tx,
      order: MaterialsOrder,
      shown: CollectorShown | null | undefined,
    ): Promise<{ authorized: true; check: CounterCheck } | { authorized: false }> {
      const now = clock.now();
      const row = await bookingOfOrder(order.id, tx);
      const live = row && !row.cancelledAt ? row : null;
      if (!live && settings.at(PICKUP_BOOKING_REQUIRED, now, party(order.sellerOrgId))) {
        throw refused('PICKUP_NOT_BOOKED', 409, 'The buyer books a slot and names who collects.');
      }
      const idCheck = settings.at(PICKUP_ID_CHECK, now, party(await buyerOrgOf(order, tx)));
      return counterCheck(live, shown, idCheck, 'The buyer');
    },

    /**
     * H3: what a supplier adds to its own delivery, checked before the delivery: a signature it
     * uploaded itself, required when the buying business asks for one; a position on the globe.
     */
    async proofExtras(order: MaterialsOrder, extras: ProofExtras, orgId: string) {
      const signature = extras.signatureMediaId ?? null;
      if (signature && extras.proofPhotoIds?.includes(signature)) {
        throw refused(
          'SIGNATURE_INVALID',
          422,
          'The signature is an image of its own, not one of the delivery’s photos.',
        );
      }
      if (signature) {
        const owned = await deps.ports.proofPhotos({ kind: 'org', id: orgId }, [signature]);
        if (!owned.has(signature)) {
          throw refused('SIGNATURE_INVALID', 422, 'Upload the receiver’s signature yourself.');
        }
      } else if (settings.at(SIGNATURE_REQUIRED, clock.now(), party(await buyerOrgOf(order)))) {
        throw refused('SIGNATURE_REQUIRED', 422, 'This buyer asks for the receiver’s signature.');
      }
      return {
        signatureMediaId: signature,
        receiverRole: extras.receiverRole ?? 'site_staff',
        where: whereOf(extras.where),
      };
    },

    /**
     * H1, H2: one handover, in the delivering transaction. Once per order sent whole and once per
     * part: a replay returns the first. Each photo and the signature prove this handover only.
     */
    async record(tx: Tx, input: HandoverRecord): Promise<Handover> {
      const [same] = await tx
        .select()
        .from(commerceHandovers)
        .where(
          input.dispatchId
            ? eq(commerceHandovers.dispatchId, input.dispatchId)
            : and(
                eq(commerceHandovers.orderId, input.order.id),
                isNull(commerceHandovers.dispatchId),
              ),
        );
      if (same) return same;
      const photoIds = [...new Set(input.photoIds)];
      const signature = input.signatureMediaId ?? null;
      const where = whereOf(input.where);
      const now = clock.now();
      const pickup = input.kind === 'pickup';
      const [row] = await tx
        .insert(commerceHandovers)
        .values({
          id: newId('hov'),
          orderId: input.order.id,
          dispatchId: input.dispatchId,
          sellerOrgId: input.order.sellerOrgId,
          customerId: input.order.customerId,
          kind: input.kind,
          method: methodOf({
            codeVerified: input.codeVerified,
            signatureMediaId: signature,
            photoIds,
          }),
          handedByType: input.handedByType,
          handedBy: input.handedByType === 'carrier' ? null : input.handedBy,
          receivedBy: input.receivedBy.trim().slice(0, 120) || 'Not stated',
          receiverRole: input.receiverRole,
          collectorIdKind: input.idKind ?? null,
          collectorIdLast4: input.idKind ? (input.idLast4 ?? null) : null,
          place: pickup ? 'counter' : 'site',
          placeRef: pickup ? input.order.locationId : input.order.addressId,
          lat: where?.lat ?? null,
          lng: where?.lng ?? null,
          photoIds,
          signatureMediaId: signature,
          codeVerified: input.codeVerified,
          at: now,
          createdAt: now,
        })
        .returning();
      const media = [...new Set([...photoIds, ...(signature ? [signature] : [])])];
      if (media.length > 0) {
        const kept = await tx
          .insert(commerceHandoverMedia)
          .values(media.map((mediaId) => ({ mediaId, handoverId: row!.id })))
          .onConflictDoNothing()
          .returning({ mediaId: commerceHandoverMedia.mediaId });
        if (input.strict && kept.length !== media.length) {
          throw refused(
            'PROOF_PHOTOS_INVALID',
            422,
            'These photos prove another handover already.',
          );
        }
      }
      await store.audit(tx, null, 'commerce.seller_order.handed_over', target(input.order.id), {
        handoverId: row!.id,
        dispatchId: input.dispatchId,
        kind: row!.kind,
        method: row!.method,
        handedByType: row!.handedByType,
        photos: photoIds.length,
        signed: signature !== null,
        located: where !== null,
      });
      return row!;
    },

    /** H5: an order's handovers in time order, with any dispute. */
    async of(orderId: string): Promise<{ handover: Handover; dispute?: HandoverDispute }[]> {
      const rows = await db
        .select()
        .from(commerceHandovers)
        .where(eq(commerceHandovers.orderId, orderId))
        .orderBy(asc(commerceHandovers.at), asc(commerceHandovers.id));
      if (rows.length === 0) return [];
      const disputes = await db
        .select()
        .from(commerceHandoverDisputes)
        .where(
          inArray(
            commerceHandoverDisputes.handoverId,
            rows.map((r) => r.id),
          ),
        );
      const byHandover = new Map(disputes.map((d) => [d.handoverId, d]));
      return rows.map((handover) => {
        const dispute = byHandover.get(handover.id);
        return dispute ? { handover, dispute } : { handover };
      });
    },

    /**
     * H6: the buyer says a handover is not theirs or not right, within the window. Ops own it as
     * a `handover_disputed` exception (supplier-fulfilment.md F7, F8); once per handover.
     */
    async dispute(
      order: MaterialsOrder,
      handoverId: string,
      reason: string,
      actor: Actor,
    ): Promise<HandoverDispute> {
      const why = disputeReasonOf(reason);
      const [handover] = await db
        .select()
        .from(commerceHandovers)
        .where(and(eq(commerceHandovers.id, handoverId), eq(commerceHandovers.orderId, order.id)));
      if (!handover) throw notFound();
      const now = clock.now();
      return db.transaction(async (tx) => {
        await store.lock(tx, order.id);
        const [before] = await tx
          .select()
          .from(commerceHandoverDisputes)
          .where(eq(commerceHandoverDisputes.handoverId, handoverId));
        if (before) return before;
        if (!disputeOpen(handover.at, now, settings.at(DISPUTE_HOURS))) {
          throw refused(
            'DISPUTE_WINDOW_CLOSED',
            409,
            'The time to dispute this handover has passed; contact support.',
          );
        }
        const { row } = await deps.exceptions.open(tx, {
          order,
          kind: 'handover_disputed',
          source: 'reported',
          since: now,
          // Ops read the buyer's words on the order's handovers; no person's words here.
          note: `The buyer disputes the ${handover.kind} of ${handover.at.toISOString()}.`,
          actor,
        });
        const [made] = await tx
          .insert(commerceHandoverDisputes)
          .values({
            handoverId,
            orderId: order.id,
            customerId: order.customerId,
            reason: why,
            exceptionId: row.id,
            disputedBy: actor.id,
            disputedAt: now,
          })
          .returning();
        await store.audit(tx, actor, 'commerce.seller_order.handover_disputed', target(order.id), {
          handoverId,
          exceptionId: row.id,
        });
        // FG-10 H6: the supplier hears that Ops look into it; never the buyer's words.
        if (order.checkoutId) {
          await store.publish(tx, SellerOrderHandoverDisputedV1, {
            orderId: order.id,
            checkoutId: order.checkoutId,
            customerId: order.customerId,
            sellerOrgId: order.sellerOrgId,
            handoverId,
          });
        }
        return made!;
      });
    },

    /**
     * P5: the counter reports a pickup that did not happen: nobody came (`recipient_unavailable`)
     * or the goods could not be handed over (`delivery_failed`). The buyer is told once and Ops
     * own it until the goods are collected (supplier-fulfilment.md F7).
     */
    async pickupFailed(
      order: MaterialsOrder,
      input: { outcome: PickupFailure; note: string },
      actor: Actor,
    ): Promise<MaterialsOrder> {
      assertPickup(order);
      const note = input.note.trim();
      if (note.length < 3 || note.length > 500) {
        throw refused('REASON_INVALID', 422, 'Say what happened, in 3 to 500 characters.');
      }
      return db.transaction(async (tx) => {
        const current = await store.lock(tx, order.id);
        if (current.status !== 'dispatched') throw wrongState(current, 'reported as not collected');
        await deps.exceptions.open(tx, {
          order: current,
          kind: input.outcome === 'collector_absent' ? 'recipient_unavailable' : 'delivery_failed',
          source: 'reported',
          since: clock.now(),
          note: `${PICKUP_NOTE}${note}`,
          actor,
        });
        await store.audit(tx, actor, 'commerce.seller_order.pickup_failed', target(order.id), {
          outcome: input.outcome,
        });
        return current;
      });
    },
  };
}

export type Handovers = ReturnType<typeof createHandovers>;
