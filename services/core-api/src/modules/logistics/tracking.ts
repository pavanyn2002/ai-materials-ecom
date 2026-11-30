// Tracking (docs/design/logistics.md §3, L5, L6): the carrier's updates, from signed webhooks or
// the poll, are stored once each and then applied. An update older than the last applied one never
// moves a shipment back; a delivery waits for its proof, fetched and stored in Media before the
// transaction, and stays `pending` for the poll to retry when that fails. A shipment waiting for its
// pickup code holds its updates `pending` until the code is in (pickup-otp.md P6).
import {
  ShipmentDeliveredV1,
  ShipmentFailedV1,
  ShipmentOutForDeliveryV1,
  ShipmentPickedUpV1,
  ShipmentReturnedV1,
} from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { awaitingPickupCode } from './pickup-rules';
import type { CarrierOf, TrackingEvent } from './provider';
import type { LogisticsPorts } from './ports';
import { carrier } from './quotes';
import { CARRIED, decideEvent, type EventOutcome, type ShipmentStatus } from './rules';
import {
  logisticsShipments,
  logisticsTrackingEvents,
  type Shipment,
  type TrackingEventRow,
} from './schema';
import { eventBase, SYSTEM, type ShipmentStore } from './store';

/** §3 with P6: the decision, holding the updates of a shipment waiting for its pickup code. */
const decide = (shipment: Shipment, event: TrackingEventRow) =>
  decideEvent({ ...shipment, awaitingPickupCode: awaitingPickupCode(shipment) }, event);

/** A shipment not heard from or polled for this long is asked about (§7). */
export const POLL_AFTER_MS = 30 * 60_000;
const POLL_BATCH = 50;
/** A pending update younger than this may still be in its webhook's hands. */
const PENDING_GRACE_MS = 60_000;

interface Proof {
  method: 'photo' | 'otp';
  receivedBy: string;
  otpVerified: boolean;
  photoIds: string[];
}

/**
 * Where updates came from: the carrier's name and the provider instance whose webhook (or poll)
 * brought them (null: the environment's carrier). Only that instance's shipments match.
 */
export interface UpdateSource {
  provider: string;
  instance: string | null;
}

export function createTracking(deps: {
  db: Db;
  clock: Clock;
  /** The carrier that booked a shipment (adaptability.md §8: in-flight work stays with it). */
  carrierOf: CarrierOf;
  ports: LogisticsPorts;
  store: ShipmentStore;
}) {
  const { db, clock, carrierOf, ports, store } = deps;

  /** Stores an update once (L5); null for a repeat or a booking we do not know. */
  async function record(
    event: TrackingEvent,
    via: 'webhook' | 'poll',
    source: UpdateSource,
  ): Promise<string | null> {
    const [shipment] = await db
      .select({ id: logisticsShipments.id })
      .from(logisticsShipments)
      .where(
        and(
          eq(logisticsShipments.provider, source.provider),
          eq(logisticsShipments.providerRef, event.providerRef),
          source.instance === null
            ? isNull(logisticsShipments.providerInstance)
            : eq(logisticsShipments.providerInstance, source.instance),
        ),
      );
    if (!shipment) return null;
    const [row] = await db
      .insert(logisticsTrackingEvents)
      .values({
        id: newId('trk'),
        shipmentId: shipment.id,
        provider: source.provider,
        eventId: event.eventId,
        status: event.status,
        at: event.at,
        location: event.location,
        note: event.note,
        via,
        outcome: 'pending',
        receivedAt: clock.now(),
      })
      .onConflictDoNothing()
      .returning({ id: logisticsTrackingEvents.id });
    return row?.id ?? null;
  }

  /**
   * L6, Q7: the carrier's proof, its photos stored in Media as the platform's proof photos. A
   * photo Media refuses is left out; with none stored, the carrier's OTP check stands in, or the
   * proof is not complete and the delivery waits.
   */
  async function fetchProof(shipment: Shipment): Promise<Proof> {
    const ref = shipment.providerRef!;
    const provider = carrierOf(shipment);
    const pod = await carrier(() => provider.proofOfDelivery(ref));
    const photoIds: string[] = [];
    for (const photo of pod.photos) {
      try {
        photoIds.push(
          await ports.storeProofPhoto({ ...photo, createdBy: `logistics:${provider.name}` }),
        );
      } catch (error) {
        if (!(error instanceof AppError) || error.status >= 500) throw error;
      }
    }
    const method = photoIds.length > 0 ? 'photo' : 'otp';
    if (method === 'otp' && !pod.otpVerified) {
      throw new AppError('PROOF_INCOMPLETE', 409, 'The carrier has no usable proof yet.');
    }
    return { method, receivedBy: pod.receivedBy, otpVerified: pod.otpVerified, photoIds };
  }

  /** The columns a move sets: when it happened, the proof, the carrier's failure note. */
  function movedColumns(
    shipment: Shipment,
    to: ShipmentStatus,
    event: TrackingEventRow,
    proof?: Proof,
  ) {
    const set: Partial<Shipment> = { lastEventAt: event.at };
    if (!shipment.pickedUpAt) set.pickedUpAt = event.at;
    if (to === 'failed') set.failureNote = event.note;
    if (to === 'returned') set.returnedAt = event.at;
    if (to === 'delivered' && proof) {
      set.deliveredAt = event.at;
      set.podMethod = proof.method;
      set.podPhotoIds = proof.photoIds;
      set.podReceivedBy = proof.receivedBy;
      set.podOtpVerified = proof.otpVerified;
    }
    return set;
  }

  async function publishMove(tx: Tx, from: Shipment, row: Shipment, at: Date) {
    const base = { ...eventBase(row), at: at.toISOString() };
    // The goods left the seller: once, whatever the carrier reported first.
    if (from.status === 'booked') await store.publish(tx, ShipmentPickedUpV1, base);
    if (row.status === 'out_for_delivery') await store.publish(tx, ShipmentOutForDeliveryV1, base);
    if (row.status === 'failed') await store.publish(tx, ShipmentFailedV1, base);
    if (row.status === 'returned') await store.publish(tx, ShipmentReturnedV1, base);
    if (row.status === 'delivered') {
      await store.publish(tx, ShipmentDeliveredV1, { ...base, proof: row.podMethod! });
    }
  }

  /** Decides a stored update under the shipment's lock and applies it (§3). */
  async function apply(eventId: string): Promise<EventOutcome | undefined> {
    const [stored] = await db
      .select()
      .from(logisticsTrackingEvents)
      .where(eq(logisticsTrackingEvents.id, eventId));
    if (!stored || stored.outcome !== 'pending') return stored?.outcome;
    const before = await store.get(stored.shipmentId);
    let proof: Proof | undefined;
    if (decide(before, stored).move === 'delivered') {
      try {
        proof = await fetchProof(before);
      } catch (error) {
        // The poll asks again (§7); anything but an outage or a missing proof is a bug.
        if (!(error instanceof AppError) || error.status < 409) throw error;
        return 'pending';
      }
    }
    return db.transaction(async (tx) => {
      const [event] = await tx
        .select()
        .from(logisticsTrackingEvents)
        .where(eq(logisticsTrackingEvents.id, eventId))
        .for('update');
      if (!event || event.outcome !== 'pending') return event?.outcome;
      const shipment = await store.lock(tx, event.shipmentId);
      const decision = decide(shipment, event);
      if (decision.outcome === 'pending') return 'pending';
      if (decision.move === 'delivered' && !proof) return 'pending';
      await tx
        .update(logisticsTrackingEvents)
        .set({ outcome: decision.outcome })
        .where(eq(logisticsTrackingEvents.id, event.id));
      if (decision.move) {
        const row = await store.move(
          tx,
          shipment,
          decision.move,
          SYSTEM,
          movedColumns(shipment, decision.move, event, proof),
          { eventId: event.eventId, at: event.at.toISOString(), via: event.via },
        );
        await publishMove(tx, shipment, row, event.at);
      } else if (decision.outcome === 'applied' && event.status !== 'info') {
        await tx
          .update(logisticsShipments)
          .set({ lastEventAt: event.at, updatedAt: clock.now() })
          .where(eq(logisticsShipments.id, shipment.id));
      }
      return decision.outcome;
    });
  }

  /** Stores and applies updates; how many were applied (repeats and stale ones are not). */
  async function receive(
    events: readonly TrackingEvent[],
    via: 'webhook' | 'poll',
    source: UpdateSource,
  ) {
    let applied = 0;
    for (const event of events) {
      const id = await record(event, via, source);
      if (id && (await apply(id)) === 'applied') applied += 1;
    }
    return applied;
  }

  /** Bookkeeping only: no version, no audit. */
  const markPolled = (id: string) =>
    db
      .update(logisticsShipments)
      .set({ polledAt: clock.now() })
      .where(eq(logisticsShipments.id, id));

  async function poll(shipment: Shipment): Promise<number> {
    if (!shipment.providerRef || !CARRIED.includes(shipment.status)) return 0;
    const ref = shipment.providerRef;
    const provider = carrierOf(shipment);
    const events = await carrier(() => provider.track(ref));
    const applied = await receive(
      [...events].sort((a, b) => a.at.getTime() - b.at.getTime()),
      'poll',
      { provider: shipment.provider, instance: shipment.providerInstance },
    );
    await markPolled(shipment.id);
    return applied;
  }

  return {
    receive,
    poll,

    /** P6: a shipment's held updates, in their order, once its pickup code is in. */
    async applyHeld(shipmentId: string): Promise<number> {
      const rows = await db
        .select({ id: logisticsTrackingEvents.id })
        .from(logisticsTrackingEvents)
        .where(
          and(
            eq(logisticsTrackingEvents.shipmentId, shipmentId),
            eq(logisticsTrackingEvents.outcome, 'pending'),
          ),
        )
        .orderBy(asc(logisticsTrackingEvents.at), asc(logisticsTrackingEvents.receivedAt));
      let applied = 0;
      for (const row of rows) {
        if ((await apply(row.id)) === 'applied') applied += 1;
      }
      return applied;
    },

    /**
     * Updates still waiting: deliveries whose proof failed, or a crash between store and apply.
     * Those never tried come first, then the least recently tried, so updates that can never get
     * their proof take their turn rather than every batch (more than 50 stuck no longer starve
     * newer ones).
     */
    async retryPending(): Promise<number> {
      const before = new Date(clock.now().getTime() - PENDING_GRACE_MS);
      const rows = await db
        .select({ id: logisticsTrackingEvents.id })
        .from(logisticsTrackingEvents)
        .where(
          and(
            eq(logisticsTrackingEvents.outcome, 'pending'),
            lt(logisticsTrackingEvents.receivedAt, before),
            // P6: updates held for a pickup code wait for the code, not for this job.
            sql`not exists (select 1 from ${logisticsShipments} where ${logisticsShipments.id} = ${logisticsTrackingEvents.shipmentId} and ${logisticsShipments.status} = 'booked' and ${logisticsShipments.pickupCodeRequired} and ${logisticsShipments.pickupConfirmedAt} is null)`,
          ),
        )
        .orderBy(
          sql`${logisticsTrackingEvents.triedAt} asc nulls first`,
          asc(logisticsTrackingEvents.at),
        )
        .limit(POLL_BATCH);
      let applied = 0;
      for (const row of rows) {
        const outcome = await apply(row.id);
        if (outcome === 'applied') applied += 1;
        if (outcome === 'pending') {
          await db
            .update(logisticsTrackingEvents)
            .set({ triedAt: clock.now() })
            .where(eq(logisticsTrackingEvents.id, row.id));
        }
      }
      return applied;
    },

    /**
     * §7: the poll fallback. Shipments with the carrier not heard from or polled for 30 minutes,
     * 50 at a time; a carrier's outage skips its shipments for the rest of the run (the next run
     * tries again), so one instance down does not hold up another's.
     */
    async pollDue(): Promise<number> {
      const before = new Date(clock.now().getTime() - POLL_AFTER_MS);
      const due = await db
        .select()
        .from(logisticsShipments)
        .where(
          and(
            inArray(logisticsShipments.status, [...CARRIED]),
            lt(logisticsShipments.updatedAt, before),
            or(isNull(logisticsShipments.polledAt), lt(logisticsShipments.polledAt, before)),
          ),
        )
        .orderBy(sql`${logisticsShipments.polledAt} asc nulls first`)
        .limit(POLL_BATCH);
      let applied = 0;
      const down = new Set<string | null>();
      for (const shipment of due) {
        if (down.has(shipment.providerInstance)) continue;
        try {
          applied += await poll(shipment);
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          if (error.code === 'LOGISTICS_UNAVAILABLE') {
            down.add(shipment.providerInstance);
            continue;
          }
          // A refusal for one booking must not hold up the rest: it is asked again next time.
          await markPolled(shipment.id);
        }
      }
      return applied;
    },
  };
}

export type Tracking = ReturnType<typeof createTracking>;
