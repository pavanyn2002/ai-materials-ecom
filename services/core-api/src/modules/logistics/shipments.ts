// Shipments (docs/design/logistics.md §3): quoted when an order is placed, booked when the seller
// accepts it (with the e-way bill above ₹50,000, L3), cancelled before pickup. Calls to the carrier
// come before the transaction that records them, and the carrier answers a repeat with the same
// booking or e-way bill, so a retry after a failed commit is safe.
import { ShipmentBookedV1, ShipmentCancelledV1 } from '@platform/contracts';
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { ProviderSet } from '@platform/kernel/providers';
import type { Db, Tx } from '@platform/outbox';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  min,
  ne,
  notInArray,
  or,
  type Column,
  type SQL,
} from 'drizzle-orm';
import { EWAY_BILL_PATTERN, needsEwayBill } from '../pricing';
import type { SettingsReader } from '../settings';
import { issueCode } from './pickups';
import { awaitingPickupCode, needsPickupCode, pickupCodeExpiry } from './pickup-rules';
import {
  LogisticsUnavailableError,
  type CarrierOf,
  type DeliveryAddress,
  type EwayBillInvoice,
  type LogisticsProvider,
  type ShipAddress,
} from './provider';
import { unavailableLogistics } from './mock';
import { startsAtSite } from './places';
import { carrier, type Quotes } from './quotes';
import {
  addWorkingDays,
  invoiceValuePaise,
  PINCODE,
  REFERENCE_KINDS,
  SHIPMENT,
  type ReferenceKind,
  type ShipmentStatus,
} from './rules';
import { logisticsShipments, logisticsTrackingEvents, type Shipment } from './schema';
import type { Settings } from './settings';
import { eventBase, type Actor, type ShipmentStore } from './store';

export interface CreateShipment {
  referenceKind: ReferenceKind;
  referenceId: string;
  sellerOrgId: string;
  pickup: ShipAddress;
  delivery: DeliveryAddress;
  items: { variantId: string; quantity: number }[];
  /** The goods' taxable value plus GST: the consignment value of L3. */
  declaredValuePaise: bigint;
  leadDays?: number | undefined;
}

export interface BookShipment {
  /** The seller's own e-way bill, generated on the GST portal. */
  ewayBillNumber?: string | undefined;
  /** The seller's goods invoice, from which the provider generates one above ₹50,000. */
  invoice?: EwayBillInvoice | undefined;
}

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const LIST_LIMIT = 200;

export function createShipments(deps: {
  db: Db;
  clock: Clock;
  /** The carriers (adaptability.md §8): new shipments go to the instance taking new work. */
  providers: ProviderSet<LogisticsProvider>;
  /** The carrier that took a shipment: its booking, bill, cancel stay with it. */
  carrierOf: CarrierOf;
  quotes: Quotes;
  settings: Settings;
  /** The e-way bill threshold (configuration.md §5). */
  register: SettingsReader;
  store: ShipmentStore;
  /** core-api's hash key (base64): pickup codes' digests (pickup-otp.md P2). */
  pickupCodeKey: string;
}) {
  const { db, clock, carrierOf, quotes, settings, store } = deps;

  async function live(kind: ReferenceKind, id: string): Promise<Shipment | undefined> {
    const [row] = await db
      .select()
      .from(logisticsShipments)
      .where(
        and(
          eq(logisticsShipments.referenceKind, kind),
          eq(logisticsShipments.referenceId, id),
          ne(logisticsShipments.status, 'cancelled'),
        ),
      );
    return row;
  }

  /** P6: a shipment awaiting its code whose carrier has reported it collected (updates held). */
  async function collectedUnconfirmed(shipment: Shipment, tx: Tx | Db = db): Promise<boolean> {
    if (!awaitingPickupCode(shipment)) return false;
    const [held] = await tx
      .select({ id: logisticsTrackingEvents.id })
      .from(logisticsTrackingEvents)
      .where(
        and(
          eq(logisticsTrackingEvents.shipmentId, shipment.id),
          eq(logisticsTrackingEvents.outcome, 'pending'),
        ),
      )
      .limit(1);
    return held !== undefined;
  }

  /** L3: the e-way bill to book with, generated through the carrier when the seller has none. */
  async function ewayBillFor(shipment: Shipment, input: BookShipment) {
    if (input.ewayBillNumber !== undefined) {
      if (!EWAY_BILL_PATTERN.test(input.ewayBillNumber)) {
        throw refused('EWAY_BILL_INVALID', 422, 'An e-way bill number has 12 digits.');
      }
      return {
        ewayBillNumber: input.ewayBillNumber,
        ewayBillValidUntil: null,
        invoiceNumber: input.invoice?.number ?? null,
        generated: false,
      };
    }
    const [origin, destination] = [shipment.pickupAddress.state, shipment.deliveryAddress.state];
    const value = shipment.declaredValuePaise;
    if (!needsEwayBill(deps.register, value, clock.now(), origin, destination)) {
      return {
        ewayBillNumber: null,
        ewayBillValidUntil: null,
        invoiceNumber: input.invoice?.number ?? null,
        generated: false,
      };
    }
    const invoice = input.invoice;
    if (!invoice) {
      throw refused(
        'EWAY_BILL_INVOICE_REQUIRED',
        422,
        "This consignment is above ₹50,000: give the seller's invoice so the e-way bill can be made.",
      );
    }
    if (invoiceValuePaise(invoice) !== shipment.declaredValuePaise) {
      throw refused(
        'INVOICE_MISMATCH',
        422,
        "The invoice's value is not the consignment's declared value.",
      );
    }
    const bill = await carrier(() =>
      carrierOf(shipment).generateEwayBill({
        shipmentId: shipment.id,
        invoice,
        fromPincode: shipment.pickupPincode,
        toPincode: shipment.deliveryPincode,
        declaredValuePaise: shipment.declaredValuePaise,
        transitDays: shipment.transitDays,
      }),
    );
    return {
      ewayBillNumber: bill.ewayBillNumber,
      ewayBillValidUntil: bill.validUntil,
      invoiceNumber: invoice.number,
      generated: true,
    };
  }

  return {
    get: (id: string) => store.get(id),

    /** The shipment carrying a reference, unless cancelled. */
    forReference: live,

    async list(
      filter: { status?: ShipmentStatus | undefined; referenceId?: string | undefined },
      /**
       * Staff scoped to cities see only theirs, by the PIN code of the customer's site (cities.md
       * C7): a return's pickup PIN code, every other shipment's delivery PIN code.
       */
      place?: ((city: Column, pincode: Column) => SQL) | undefined,
    ) {
      const where: SQL[] = [];
      if (place) {
        const returns = REFERENCE_KINDS.filter(startsAtSite);
        const site = or(
          and(
            inArray(logisticsShipments.referenceKind, returns),
            place(logisticsShipments.pickupPincode, logisticsShipments.pickupPincode),
          ),
          and(
            notInArray(logisticsShipments.referenceKind, returns),
            place(logisticsShipments.deliveryPincode, logisticsShipments.deliveryPincode),
          ),
        );
        if (site) where.push(site);
      }
      if (filter.status) where.push(eq(logisticsShipments.status, filter.status));
      if (filter.referenceId) where.push(eq(logisticsShipments.referenceId, filter.referenceId));
      return db
        .select()
        .from(logisticsShipments)
        .where(and(...where))
        .orderBy(desc(logisticsShipments.createdAt))
        .limit(LIST_LIMIT);
    },

    /**
     * The shipments of these references' kinds that need a person (marketplace-operations.md
     * §4.1): the last attempt failed, the carrier said delivered and its proof is still pending
     * (§7), or the carrier says it collected and the seller has not entered the pickup code
     * (pickup-otp.md §7). Oldest first, at most 200.
     */
    async needingAttention(kinds: readonly ReferenceKind[]) {
      const failed = await db
        .select()
        .from(logisticsShipments)
        .where(
          and(
            inArray(logisticsShipments.referenceKind, [...kinds]),
            or(
              eq(logisticsShipments.status, 'failed'),
              // A return's pickup the carrier took back to the customer failed too.
              and(
                eq(logisticsShipments.referenceKind, 'seller_order_return'),
                eq(logisticsShipments.status, 'returned'),
              ),
            ),
          ),
        )
        .orderBy(asc(logisticsShipments.lastEventAt))
        .limit(LIST_LIMIT);
      const pending = await db
        .select({ shipment: logisticsShipments, at: min(logisticsTrackingEvents.at) })
        .from(logisticsTrackingEvents)
        .innerJoin(
          logisticsShipments,
          eq(logisticsShipments.id, logisticsTrackingEvents.shipmentId),
        )
        .where(
          and(
            inArray(logisticsShipments.referenceKind, [...kinds]),
            eq(logisticsTrackingEvents.outcome, 'pending'),
            eq(logisticsTrackingEvents.status, 'delivered'),
            ne(logisticsShipments.status, 'delivered'),
            // A delivery held for the pickup code is the pickup's trouble, not the proof's.
            or(
              ne(logisticsShipments.status, 'booked'),
              eq(logisticsShipments.pickupCodeRequired, false),
              isNotNull(logisticsShipments.pickupConfirmedAt),
            ),
          ),
        )
        .groupBy(logisticsShipments.id)
        .orderBy(asc(min(logisticsTrackingEvents.at)))
        .limit(LIST_LIMIT);
      const unconfirmed = await db
        .select({ shipment: logisticsShipments, at: min(logisticsTrackingEvents.at) })
        .from(logisticsTrackingEvents)
        .innerJoin(
          logisticsShipments,
          eq(logisticsShipments.id, logisticsTrackingEvents.shipmentId),
        )
        .where(
          and(
            inArray(logisticsShipments.referenceKind, [...kinds]),
            eq(logisticsShipments.status, 'booked'),
            eq(logisticsShipments.pickupCodeRequired, true),
            isNull(logisticsShipments.pickupConfirmedAt),
            eq(logisticsTrackingEvents.outcome, 'pending'),
            ne(logisticsTrackingEvents.status, 'info'),
          ),
        )
        .groupBy(logisticsShipments.id)
        .orderBy(asc(min(logisticsTrackingEvents.at)))
        .limit(LIST_LIMIT);
      return [
        ...failed.map((shipment) => ({
          shipment,
          kind: 'failed' as const,
          since: shipment.lastEventAt ?? shipment.updatedAt,
        })),
        ...pending.map(({ shipment, at }) => ({
          shipment,
          kind: 'proof_pending' as const,
          since: at ?? shipment.updatedAt,
        })),
        ...unconfirmed.map(({ shipment, at }) => ({
          shipment,
          kind: 'pickup_unconfirmed' as const,
          since: at ?? shipment.updatedAt,
        })),
      ];
    },

    /** The carrier's updates, oldest first. */
    async timeline(id: string) {
      return db
        .select()
        .from(logisticsTrackingEvents)
        .where(eq(logisticsTrackingEvents.shipmentId, id))
        .orderBy(asc(logisticsTrackingEvents.at), asc(logisticsTrackingEvents.receivedAt));
    },

    /**
     * L1, L2: a quoted shipment with its freight and promise fixed. One per live reference: a
     * repeat returns the shipment already made.
     */
    async create(input: CreateShipment, actor: Actor): Promise<Shipment> {
      const existing = await live(input.referenceKind, input.referenceId);
      if (existing) return existing;
      for (const pincode of [input.pickup.pincode, input.delivery.pincode]) {
        if (!PINCODE.test(pincode)) {
          throw refused('PINCODE_INVALID', 422, `Bad PIN code ${pincode}.`);
        }
      }
      if (input.declaredValuePaise < 0n) {
        throw refused('DECLARED_VALUE_INVALID', 422, 'A declared value is never negative.');
      }
      // §8: the instance taking new work now; the shipment keeps it whatever is switched later.
      const chosen = deps.providers.current({
        key: `${input.referenceKind}:${input.referenceId}`,
      });
      const quote = await quotes.quoteConsignment(
        input.delivery.pincode,
        {
          sellerOrgId: input.sellerOrgId,
          pickupPincode: input.pickup.pincode,
          leadDays: input.leadDays,
          declaredValuePaise: input.declaredValuePaise,
          items: input.items,
        },
        chosen?.provider ?? unavailableLogistics(),
      );
      // None can take it: the quote above has already answered 503 (the outage it is).
      const picked = await carrier(async () => {
        if (!chosen) throw new LogisticsUnavailableError('create');
        return chosen;
      });
      if (!quote.serviceable || !quote.freight || !quote.promise) {
        throw refused('NOT_SERVICEABLE', 422, 'No carrier delivers between these PIN codes.');
      }
      const { freight, promise } = quote;
      const now = clock.now();
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(logisticsShipments)
          .values({
            id: newId('shp'),
            referenceKind: input.referenceKind,
            referenceId: input.referenceId,
            sellerOrgId: input.sellerOrgId,
            provider: picked.provider.name,
            providerInstance: picked.instance,
            status: 'quoted',
            pickupPincode: input.pickup.pincode,
            deliveryPincode: input.delivery.pincode,
            pickupAddress: input.pickup,
            deliveryAddress: input.delivery,
            items: quote.items,
            parcels: quote.parcels,
            weightGrams: quote.weightGrams,
            chargeableWeightGrams: quote.chargeableWeightGrams!,
            declaredValuePaise: input.declaredValuePaise,
            carrierRatePaise: freight.carrierRatePaise,
            marginBps: Number(freight.marginBps),
            freightPaise: freight.freightPaise,
            freightGstRateBps: Number(freight.gstRateBps),
            freightGstPaise: freight.gstPaise,
            freightTotalPaise: freight.totalPaise,
            leadDays: quote.leadDays,
            transitDays: quote.transitDays!,
            readyDate: promise.readyDate,
            pickupDate: promise.pickupDate,
            promisedDate: promise.promisedDate,
            vehicleClass: quote.vehicleClass,
            version: 1,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();
        // Another request for the same reference won the race: theirs stands.
        if (!row) return (await live(input.referenceKind, input.referenceId))!;
        await store.audit(tx, actor, 'logistics.shipment.quoted', row.id, {
          referenceKind: row.referenceKind,
          referenceId: row.referenceId,
          freightTotalPaise: String(row.freightTotalPaise),
          promisedDate: row.promisedDate,
        });
        return row;
      });
    },

    /**
     * §3: the pickup booked with the carrier when the seller accepts. Above ₹50,000 the e-way bill
     * is the seller's or generated first (L3). The pickup is the later of the quoted day and the
     * next working day; a later pickup moves the promise later, audited. Booking twice returns it.
     */
    async book(id: string, input: BookShipment, actor: Actor): Promise<Shipment> {
      const shipment = await store.get(id);
      if (shipment.status === 'cancelled') SHIPMENT.assert('cancelled', 'booked');
      if (shipment.status !== 'quoted') return shipment;
      const bill = await ewayBillFor(shipment, input);
      const today = istDate(clock.now());
      const holidays = await settings.holidaysFrom(today);
      const earliest = addWorkingDays(today, 1, holidays);
      const pickupDate = earliest > shipment.pickupDate ? earliest : shipment.pickupDate;
      const arrival = addWorkingDays(pickupDate, shipment.transitDays, holidays);
      const promisedDate = arrival > shipment.promisedDate ? arrival : shipment.promisedDate;
      const provider = carrierOf(shipment);
      const booking = await carrier(() =>
        provider.book({
          shipmentId: shipment.id,
          pickup: shipment.pickupAddress,
          delivery: shipment.deliveryAddress,
          parcels: shipment.parcels,
          declaredValuePaise: shipment.declaredValuePaise,
          pickupDate,
          transitDays: shipment.transitDays,
          ewayBillNumber: bill.ewayBillNumber,
          invoiceNumber: bill.invoiceNumber,
          vehicleClass: shipment.vehicleClass,
        }),
      );
      const code =
        needsPickupCode(shipment.referenceKind) && provider.issuesPickupCodes
          ? await issueCode({
              provider,
              key: deps.pickupCodeKey,
              shipmentId: shipment.id,
              providerRef: booking.providerRef,
              issue: 1,
              expiresAt: pickupCodeExpiry(pickupDate, today),
            })
          : undefined;
      const outcome = await db.transaction(async (tx) => {
        const current = await store.lock(tx, id);
        // Cancelled while the carrier booked: that booking is cancelled below, after the commit.
        if (current.status === 'cancelled') return null;
        if (current.status !== 'quoted') return current;
        const row = await store.move(
          tx,
          current,
          'booked',
          actor,
          {
            provider: provider.name,
            providerRef: booking.providerRef,
            awb: booking.awb,
            bookedAt: clock.now(),
            pickupDate,
            promisedDate,
            ewayBillNumber: bill.ewayBillNumber,
            ewayBillValidUntil: bill.ewayBillValidUntil,
            invoiceNumber: bill.invoiceNumber,
            ...(code
              ? {
                  pickupCodeRequired: true,
                  pickupCodeDigest: code.digest,
                  pickupCodeIssue: 1,
                  pickupCodeExpiresAt: code.expiresAt,
                  pickupCodeAttempts: 0,
                  pickupCodeLockedAt: null,
                }
              : {}),
          },
          {
            pickupDate,
            promisedDate,
            ...(code ? { pickupCodeExpiresAt: code.expiresAt.toISOString() } : {}),
            ...(promisedDate > current.promisedDate
              ? { promiseSlippedFrom: current.promisedDate }
              : {}),
            ewayBillGenerated: bill.generated,
          },
        );
        await store.publish(
          tx,
          ShipmentBookedV1,
          {
            ...eventBase(row),
            pickupDate,
            promisedDate,
            ewayBillGenerated: bill.generated,
          },
          actor.requestId,
        );
        return row;
      });
      if (outcome) return outcome;
      // The shipment was cancelled before it was booked: the booking just made must not stay live
      // at the carrier (§3: a cancelled shipment has no pickup). Best effort; the refusal stands.
      await carrier(() => provider.cancel(booking.providerRef)).catch(() => undefined);
      SHIPMENT.assert('cancelled', 'booked');
      return store.get(id); // not reached: a cancelled shipment is never booked
    },

    /** §3: before pickup only; a booked one is cancelled at the carrier first. */
    cancel: async function cancel(id: string, reason: string, actor: Actor): Promise<Shipment> {
      const shipment = await store.get(id);
      if (shipment.status === 'cancelled') return shipment;
      const pickedUp = () =>
        refused('SHIPMENT_PICKED_UP', 409, 'The goods have left the seller: this is a return now.');
      if (shipment.status !== 'quoted' && shipment.status !== 'booked') throw pickedUp();
      // pickup-otp.md P6: the carrier says it has the goods but the code is not in yet; its
      // updates are held, so the shipment still reads booked. Settle the code first.
      if (await collectedUnconfirmed(shipment)) throw pickedUp();
      const cancelledRef = shipment.status === 'booked' ? shipment.providerRef : null;
      if (cancelledRef) await carrier(() => carrierOf(shipment).cancel(cancelledRef));
      const outcome = await db.transaction(async (tx) => {
        const current = await store.lock(tx, id);
        if (current.status === 'cancelled') return current;
        if (current.status !== 'quoted' && current.status !== 'booked') throw pickedUp();
        if (await collectedUnconfirmed(current, tx)) throw pickedUp();
        // Booked meanwhile (read as quoted above): cancel that booking at the carrier first.
        if (current.status === 'booked' && current.providerRef !== cancelledRef) return null;
        const row = await store.move(
          tx,
          current,
          'cancelled',
          actor,
          { cancelledAt: clock.now(), cancelReason: reason },
          { reason },
        );
        await store.publish(tx, ShipmentCancelledV1, eventBase(row), actor.requestId);
        return row;
      });
      // Read again: now booked, so this pass cancels the booking at the carrier.
      return outcome ?? cancel(id, reason, actor);
    },
  };
}

export type Shipments = ReturnType<typeof createShipments>;
