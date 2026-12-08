// Marketplace seller orders after payment (docs/design/marketplace-orders.md §3, M4–M6): the
// seller accepts within its SLA (the pickup booked through Logistics, the goods invoice first
// above ₹50,000, so the carrier's e-way bill quotes it) or a promised date for its own delivery;
// Logistics' events dispatch and deliver platform orders with the carrier's proof; and before
// dispatch the customer, the seller, the system or Ops cancel, the stock going back on the shelf
// and what the hold holds back to its source. R1-11's order core does the rest (work.ts).
import {
  SellerOrderAcceptedV1,
  SellerOrderCancelledV1,
  SellerOrderRefundStartedV1,
  type KnownEvent,
} from '@platform/contracts';
import { AppError, istDate, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, lte, or, sql } from 'drizzle-orm';
import { LOGISTICS_SYSTEM, type DeliveryAddress, type ShipAddress } from '../logistics';
import { ewayInvoice, refundExpectedBy } from './checkout-rules';
import { reservationRef, type Checkouts } from './checkouts';
import type { Locations } from './locations';
import type { MarketplaceLogistics } from './logistics-port';
import { contributionLeft, type Orders } from './orders';
import { siteAddressOf, type CommercePorts, type OrderPayments } from './ports';
import type { SettingsReader } from '../settings';
import { needsEwayBill, SELLER_VISIBLE, type OrderLine, type OrderStatus } from './rules';
import {
  commercePriceItems,
  materialsOrderClaims,
  materialsOrders,
  type MaterialsOrder,
} from './schema';
import { commerceReturns } from './schema-marketplace';
import { commerceOrderDispatches } from './schema-receiving';
import type { PurchaseOrderHooks } from './purchase-orders';
import type { CallOffCheckoutHooks } from './call-off-hooks';
import type { RecoveryCases } from './checkout-recovery';
import type { Fulfilment } from './fulfilment';
import type { Samples } from './samples';
import type { Handovers } from './handovers';
import type { SharedTransport } from './shared-transport';
import type { Stock } from './stock';
import { PROMISE_DAYS, REFUND_DAYS } from './settings';
import { orderNotFound, wrongState, type Actor } from './store';
import type { Work } from './work';

/** Who cancels a marketplace order, and from which states (M6, Q7). */
export type CancelledBy = 'customer' | 'seller' | 'staff' | 'system';
const CANCELLABLE: Record<CancelledBy, readonly OrderStatus[]> = {
  customer: ['paid', 'confirmed'],
  seller: ['paid', 'confirmed'],
  staff: ['paid', 'confirmed', 'dispatched'],
  // M4: not accepted in time; or the goods came back to the seller undelivered.
  system: ['paid', 'dispatched'],
};
const SWEEP_BATCH = 50;
const DAY_MS = 86_400_000;
/** The seller's queue: waiting for acceptance first, then the open ones. */
const SELLER_OPEN: readonly OrderStatus[] = [
  'paid',
  'confirmed',
  'dispatched',
  'claimed',
  'returning',
];

/** A pickup order waiting at the store, never collected (trade-extras.md §7). */
const uncollected = (order: MaterialsOrder) =>
  order.deliveryMode === 'pickup' && order.status === 'dispatched' && order.pickedUpAt === null;

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const isCode = (error: unknown, ...codes: string[]) =>
  error instanceof AppError && codes.includes(error.code);
/** marketplace-orders.md §11: paid after its stock had gone; the system refunds it. */
const stockShort = () =>
  refused(
    'STOCK_SHORT',
    409,
    'The stock for this order had gone when its payment arrived; it is being refunded.',
  );

/** Where a shipment calls at the site: Identity's address with the checkout's contact and floor. */
export async function siteAddress(
  ports: CommercePorts,
  checkouts: Checkouts,
  order: MaterialsOrder,
): Promise<DeliveryAddress> {
  const checkout = await checkouts.get(order.checkoutId!);
  // purchasing.md P6: a business's site is the business's address, not the member's own.
  const site = await siteAddressOf(ports, order, checkout);
  if (!site) throw refused('SITE_NOT_FOUND', 409, 'The customer’s site is no longer theirs.');
  const { delivery } = checkout;
  return {
    name: delivery.contactName,
    line1: site.line1,
    line2: [site.line2, site.landmark].filter(Boolean).join(', ') || null,
    city: site.city,
    state: site.stateCode,
    pincode: site.pincode,
    contactName: delivery.contactName,
    contactPhone: delivery.contactPhone,
    floor: delivery.floor,
    note: delivery.note,
  };
}

/** Where a shipment calls at the seller: the order's location and its pickup contact (Q13). */
export async function pickupAddress(
  locations: Locations,
  order: MaterialsOrder,
): Promise<ShipAddress> {
  const location = (await locations.byIds([order.locationId!])).get(order.locationId!);
  if (!location?.contactName || !location.contactPhone) {
    throw refused(
      'PICKUP_CONTACT_MISSING',
      409,
      'The location has no pickup contact; add one in its settings first.',
    );
  }
  return {
    name: location.name,
    line1: location.line1,
    line2: location.line2,
    city: location.city,
    state: location.stateCode,
    pincode: location.pincode,
    contactName: location.contactName,
    contactPhone: location.contactPhone,
  };
}

/** The lines of an order as an e-way bill's invoice carries them. */
export const invoiceLines = (lines: readonly OrderLine[]) =>
  lines.map((l) => ({
    hsn: l.hsn,
    description: l.description,
    quantity: l.quantity,
    unit: l.unit,
    taxablePaise: l.taxablePaise,
    gstPaise: l.gstPaise,
    gstRateBps: l.gstRateBps,
  }));

/** Which troubled orders Seller Hub's returns page asks for. */
export const SELLER_ISSUES = ['return', 'claim', 'any'] as const;
export type SellerIssue = (typeof SELLER_ISSUES)[number];

export function createSellerOrders(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  payments: OrderPayments;
  orders: Orders;
  work: Work;
  stock: Stock;
  locations: Locations;
  checkouts: Checkouts;
  logistics?: MarketplaceLogistics | undefined;
  /** Sample stock back when a sample order is cancelled before dispatch (samples.md S3). */
  samples: Samples;
  /** The e-way bill threshold (configuration.md §5). */
  settings: SettingsReader;
  /** A business's purchase orders (purchasing.md P17, P19); unset, none follows an order. */
  purchaseOrders?: Pick<PurchaseOrderHooks, 'accepted' | 'cancelled'> | undefined;
  /** A call-off's order cancelled gives its agreed quantities back (rate-agreements.md A7). */
  callOffs?: Pick<CallOffCheckoutHooks, 'orderCancelled'> | undefined;
  /** Checkout recovery (marketplace-orders.md §11): an order waiting to be refunded for want of stock. */
  recovery?: Pick<RecoveryCases, 'isShort'> | undefined;
  /** The site's frozen facts and the unloading the buyer paid (supplier-fulfilment.md F2, F3). */
  fulfilment?: Pick<Fulfilment, 'forCarrier' | 'unloadingPaid'> | undefined;
  /**
   * goods-receiving.md R9 (TD-10): a business's specification approvals. A platform order's
   * pickup is booked at acceptance, so its lines must be approved before it is accepted.
   */
  specGate?: ((order: MaterialsOrder) => Promise<void>) | undefined;
  /** handover.md H1 (TD-19): the carrier's proof of delivery kept as the order's handover. */
  handovers?: Pick<Handovers, 'record'> | undefined;
  /**
   * shared-transport.md S12 (TD-24): a stop of a shared trip is booked ready on the trip's day,
   * its stop in the carrier's note.
   */
  sharedTransport?: Pick<SharedTransport, 'forBooking'> | undefined;
}) {
  const { db, clock, ports, payments, orders, work, stock, locations, checkouts } = deps;
  const { lock, move, publish, audit } = orders.store;

  function carrier(): MarketplaceLogistics {
    if (!deps.logistics?.provider) {
      throw refused('LOGISTICS_UNAVAILABLE', 503, 'Delivery is unavailable; try again shortly.');
    }
    return deps.logistics;
  }

  const sellerBase = (row: MaterialsOrder) => ({
    orderId: row.id,
    checkoutId: row.checkoutId!,
    customerId: row.customerId,
    sellerOrgId: row.sellerOrgId,
  });

  /** The slowest offer of the order's lines: the consignment is ready when it is (Q4). */
  async function leadDaysOf(order: MaterialsOrder): Promise<number> {
    const rows = await db
      .select({ leadDays: commercePriceItems.leadDays })
      .from(commercePriceItems)
      .where(inArray(commercePriceItems.id, [...new Set(order.lines.map((l) => l.priceItemId))]));
    return Math.max(0, ...rows.map((r) => r.leadDays));
  }

  /** The site with its frozen facts in the carrier's note (supplier-fulfilment.md F1). */
  async function siteFor(order: MaterialsOrder): Promise<DeliveryAddress> {
    const address = await siteAddress(ports, checkouts, order);
    return deps.fulfilment ? deps.fulfilment.forCarrier(order.id, address) : address;
  }

  /** M5: the shipment created and booked; above ₹50,000 with the invoice for its e-way bill. */
  async function book(order: MaterialsOrder, actor: Actor | null) {
    const logistics = carrier();
    const who = actor ?? LOGISTICS_SYSTEM;
    const ownLeadDays = await leadDaysOf(order);
    // S12: a shared trip's stop is its own shipment, ready on the trip's day.
    const trip = await deps.sharedTransport?.forBooking(order, ownLeadDays);
    const site = await siteFor(order);
    const shipment = await logistics.shipments.create(
      {
        referenceKind: 'seller_order',
        referenceId: order.id,
        sellerOrgId: order.sellerOrgId,
        pickup: await pickupAddress(locations, order),
        delivery: trip ? { ...site, note: trip.note(site.note) } : site,
        items: order.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
        declaredValuePaise: order.amountPaise,
        leadDays: trip?.leadDays ?? ownLeadDays,
      },
      who,
    );
    const seller = await ports.seller(order.sellerOrgId);
    const invoice =
      needsEwayBill(
        deps.settings,
        order.amountPaise,
        clock.now(),
        order.sellerStateCode,
        order.siteStateCode,
      ) &&
      order.invoiceNumber &&
      seller
        ? ewayInvoice({
            number: order.invoiceNumber,
            date: istDate(clock.now()),
            supplierGstin: seller.gstin,
            interstate: order.interstate,
            lines: invoiceLines(order.lines),
          })
        : undefined;
    return logistics.shipments.book(shipment.id, invoice ? { invoice } : {}, who);
  }

  /**
   * M4, M6: an acceptance that lost to a cancellation (the SLA's sweep, the customer) or found the
   * order short booked a pickup the order never took: it is cancelled at the carrier, best effort,
   * so no vehicle comes for a refunded order. An order still to be accepted keeps its booking (the
   * next accept reuses it), and so does one another accept confirmed with it.
   */
  async function dropBooking(orderId: string, shipmentId: string, error: unknown, actor: Actor) {
    try {
      const now = await orders.get(orderId);
      const kept =
        now.shipmentId === shipmentId || (now.status === 'paid' && !isCode(error, 'STOCK_SHORT'));
      if (!kept) await carrier().shipments.cancel(shipmentId, 'order_not_accepted', actor);
    } catch {
      // The carrier or the database is away: the acceptance's own refusal is what the caller hears.
    }
  }

  /** M6: what may cancel now, and refuses what may not. */
  function assertCancellable(order: MaterialsOrder, by: CancelledBy) {
    if (CANCELLABLE[by].includes(order.status)) return;
    // trade-extras.md §7: a pickup the buyer never came for is cancelled as any undelivered order.
    if (uncollected(order) && by !== 'customer') return;
    throw refused(
      'ORDER_NOT_CANCELLABLE',
      409,
      order.status === 'dispatched'
        ? 'It is on its way: return it once it is delivered.'
        : `A ${order.status} order cannot be cancelled.`,
    );
  }

  /**
   * Batch 10 review H1: an order sent in parts (goods-receiving.md R1) is never cancelled whole by
   * Ops or the system: what was sent may be received, and a cancellation would refund it all,
   * give its agreed units back and leave its received value committed. The rest is closed instead.
   */
  async function assertNotSentInParts(exec: Db | Tx, order: MaterialsOrder, by: CancelledBy) {
    if (by !== 'staff' && by !== 'system') return;
    const [part] = await exec
      .select({ id: commerceOrderDispatches.id })
      .from(commerceOrderDispatches)
      .where(
        and(
          eq(commerceOrderDispatches.orderId, order.id),
          eq(commerceOrderDispatches.kind, 'shipment'),
        ),
      )
      .limit(1);
    if (part) {
      throw refused(
        'ORDER_SENT_IN_PARTS',
        409,
        'Part of this order was sent: close the rest that will not be sent, and settle what arrived by a claim or a return.',
      );
    }
  }

  /** M6: sold units back on hand, for goods that never left or came back undelivered. */
  async function restock(tx: Tx, order: MaterialsOrder, actor: Actor | null) {
    for (const line of order.lines.filter((l) => !l.sample)) {
      await stock.restock(tx, reservationRef(order.id, line.lineNo), actor);
    }
    await deps.samples.giveBack(tx, order);
  }

  // A customer's return; a warranty return is the seller's claim (warranties.md W6).
  const returned = sql`exists (select 1 from ${commerceReturns} where ${commerceReturns.orderId} = ${materialsOrders.id} and ${commerceReturns.kind} in ('return', 'shortfall'))`;
  const claimed = sql`exists (select 1 from ${materialsOrderClaims} where ${materialsOrderClaims.orderId} = ${materialsOrders.id})`;
  const issueFilter = (issue: SellerIssue) =>
    issue === 'return' ? returned : issue === 'claim' ? claimed : or(returned, claimed);

  const api = {
    /** The seller's own marketplace order, once paid; another's looks absent. */
    ofSeller: (sellerOrgId: string, id: string) => orders.ofSeller(sellerOrgId, id, 'marketplace'),

    /**
     * The seller's queue: those waiting for acceptance first (by `acceptBy`), then open ones.
     * `issue` keeps orders with a return, a claim, or either (Seller Hub's returns page).
     */
    listForSeller: (
      sellerOrgId: string,
      status?: OrderStatus | undefined,
      issue?: SellerIssue | undefined,
    ) =>
      db
        .select()
        .from(materialsOrders)
        .where(
          and(
            eq(materialsOrders.kind, 'marketplace'),
            eq(materialsOrders.sellerOrgId, sellerOrgId),
            inArray(materialsOrders.status, status ? [status] : [...SELLER_VISIBLE]),
            issue ? issueFilter(issue) : undefined,
          ),
        )
        .orderBy(
          sql`case when ${materialsOrders.status} = 'paid' then 0 when ${inArray(materialsOrders.status, [...SELLER_OPEN])} then 1 else 2 end`,
          asc(materialsOrders.acceptBy),
          desc(materialsOrders.createdAt),
        )
        .limit(200),

    /**
     * M4, M5: the seller (or Ops for it) accepts within its SLA. A platform order's pickup is
     * booked now, the goods invoice first above ₹50,000; the promise is the booking's. A seller's
     * own delivery promises a date. A repeat returns the order.
     */
    async accept(
      order: MaterialsOrder,
      input: { promisedDate?: string | undefined },
      actor: Actor,
    ) {
      if (order.kind !== 'marketplace') throw orderNotFound();
      if (order.status === 'confirmed') return order;
      if (order.status !== 'paid') throw wrongState(order, 'accepted');
      if (order.acceptBy && clock.now() > order.acceptBy) {
        throw refused('ACCEPT_WINDOW_CLOSED', 409, 'The time to accept has passed.');
      }
      // §11: before anything is booked at the carrier or invoiced.
      if (await deps.recovery?.isShort(order.id)) throw stockShort();
      if (order.deliveryMode === 'platform') await deps.specGate?.(order);
      let promisedDate = input.promisedDate;
      let shipmentId: string | null = null;
      let freightTotal: bigint | null = null;
      // F2: the unloading in the buyer's freight is never in the carrier's rate.
      const unloadingPaid = (await deps.fulfilment?.unloadingPaid(order.id)) ?? 0n;
      if (order.deliveryMode === 'seller' || order.deliveryMode === 'pickup') {
        // E4: a pickup is ready by its lead days' date unless the seller promises another.
        promisedDate ??=
          order.deliveryMode === 'pickup' ? (order.promisedDate ?? undefined) : undefined;
        const today = istDate(clock.now());
        const latest = istDate(
          new Date(clock.now().getTime() + deps.settings.at(PROMISE_DAYS) * DAY_MS),
        );
        if (!promisedDate || promisedDate < today || promisedDate > latest) {
          throw refused('DATE_INVALID', 422, `Promise a delivery date from today to ${latest}.`);
        }
      } else {
        const invoiced = needsEwayBill(
          deps.settings,
          order.amountPaise,
          clock.now(),
          order.sellerStateCode,
          order.siteStateCode,
        )
          ? await work.invoiceForBooking(order, actor)
          : order;
        const shipment = await book(invoiced, actor);
        promisedDate = shipment.promisedDate;
        shipmentId = shipment.id;
        freightTotal = shipment.freightTotalPaise;
      }
      const confirm = db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        if (current.status === 'confirmed') return current;
        if (current.status !== 'paid') throw wrongState(current, 'accepted');
        // §11: asked again under the order's lock, where its case is written.
        if (await deps.recovery?.isShort(current.id, tx)) throw stockShort();
        const row = await move(tx, current, 'confirmed', actor, {
          promisedDate: promisedDate!,
          confirmedAt: clock.now(),
          shipmentId,
        });
        const paid = current.freightPaise + current.freightGstPaise - unloadingPaid;
        if (freightTotal !== null && freightTotal !== paid) {
          // Q6: the carrier's rate moved since the checkout; the difference is the platform's.
          await audit(
            tx,
            actor,
            'commerce.seller_order.freight_differs',
            { type: 'materials_order', id: row.id },
            { quotedPaise: String(paid), bookedPaise: String(freightTotal) },
          );
        }
        await publish(tx, SellerOrderAcceptedV1, {
          ...sellerBase(row),
          promisedDate: promisedDate!,
        });
        // purchasing.md P17: the seller's own acceptance acknowledges the terms in force.
        await deps.purchaseOrders?.accepted(tx, row, actor);
        return row;
      });
      if (shipmentId === null) return confirm;
      const booked = shipmentId;
      return confirm.catch(async (error: unknown) => {
        await dropBooking(order.id, booked, error, actor);
        throw error;
      });
    },

    /**
     * M6, Q7: cancelled before dispatch (and by the system on a missed SLA or goods returned
     * undelivered). The shipment is cancelled at the carrier first; the order is marked refunding
     * with its stock back on the shelf; then what the hold holds is refunded to source with the
     * seller's credit note once invoiced. A refund that fails is asked again by the sweep.
     */
    async cancel(
      order: MaterialsOrder,
      by: CancelledBy,
      reason: string,
      actor: Actor | null,
    ): Promise<MaterialsOrder> {
      if (order.kind !== 'marketplace') throw orderNotFound();
      if (order.status === 'refunding' || order.status === 'refunded') return order;
      assertCancellable(order, by);
      await assertNotSentInParts(db, order, by);
      if (order.shipmentId && order.status === 'confirmed') {
        try {
          await carrier().shipments.cancel(order.shipmentId, reason, actor ?? LOGISTICS_SYSTEM);
        } catch (error) {
          if (isCode(error, 'SHIPMENT_PICKED_UP')) {
            throw refused('ORDER_DISPATCHED', 409, 'It has left the seller: return it instead.');
          }
          throw error;
        }
      }
      const held = await payments.heldPaise(order.holdId);
      const row = await db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        if (current.status === 'refunding' || current.status === 'refunded') return current;
        assertCancellable(current, by);
        await assertNotSentInParts(tx, current, by);
        const now = clock.now();
        const moved = await move(
          tx,
          current,
          'refunding',
          actor,
          { cancelReason: reason, cancelledBy: by, refundRequestedAt: now },
          reason,
        );
        // The goods never left, or came back to the seller: back on the shelf.
        if (current.status !== 'dispatched' || by === 'system' || uncollected(current)) {
          await restock(tx, current, actor);
        }
        await publish(tx, SellerOrderCancelledV1, { ...sellerBase(moved), by });
        // purchasing.md P19: its purchase order ends with a revision saying who and why.
        await deps.purchaseOrders?.cancelled(tx, moved, by, reason, actor);
        await deps.callOffs?.orderCancelled(tx, moved);
        await publish(tx, SellerOrderRefundStartedV1, {
          ...sellerBase(moved),
          // What reaches the customer; a promotion's contribution goes back to {Brand} (P5).
          amountPaise: String(held - contributionLeft(current, held)),
          expectedBy: refundExpectedBy(now, deps.settings.at(REFUND_DAYS)),
          cause: 'cancelled',
        });
        return moved;
      });
      try {
        if (row.cancelReason !== null) await orders.refundCancelled(row);
      } catch {
        // Payments down: R1-11's sweep asks again with the same keys (materials-orders.md §4).
      }
      return orders.get(order.id);
    },

    /** M4: paid orders not accepted in time are cancelled by the system and refunded. */
    async expireUnaccepted(): Promise<number> {
      const due = await db
        .select()
        .from(materialsOrders)
        .where(
          and(
            eq(materialsOrders.kind, 'marketplace'),
            eq(materialsOrders.status, 'paid'),
            lte(materialsOrders.acceptBy, clock.now()),
          ),
        )
        .orderBy(asc(materialsOrders.acceptBy))
        .limit(SWEEP_BATCH);
      let cancelled = 0;
      for (const order of due) {
        try {
          await api.cancel(order, 'system', 'not_accepted', null);
          cancelled += 1;
        } catch {
          // Accepted meanwhile, or the next sweep tries again.
        }
      }
      return cancelled;
    },

    /**
     * M5: Logistics' events of a seller order's own shipment: the pickup dispatches it (its
     * invoice issued if not yet, the shipment's e-way bill), the delivery delivers it with the
     * carrier's proof (dispatching first if the pickup's event is late), and goods back at the
     * seller undelivered cancel it. Each step is idempotent by state.
     */
    async applyShipmentEvent(event: KnownEvent): Promise<void> {
      if (
        event.type !== 'logistics.shipment.picked_up.v1' &&
        event.type !== 'logistics.shipment.delivered.v1' &&
        event.type !== 'logistics.shipment.returned.v1'
      ) {
        return;
      }
      if (event.data.referenceKind !== 'seller_order') return;
      let order: MaterialsOrder;
      try {
        order = await orders.get(event.data.referenceId);
      } catch (error) {
        if (isCode(error, 'NOT_FOUND')) return;
        throw error;
      }
      if (order.kind !== 'marketplace' || order.shipmentId !== event.data.shipmentId) return;
      const shipment = await carrier().shipments.get(event.data.shipmentId);
      if (event.type === 'logistics.shipment.returned.v1') {
        if (order.status === 'dispatched') {
          await api.cancel(order, 'system', 'returned_to_seller', null);
        }
        return;
      }
      if (order.status === 'confirmed') {
        order = await work.dispatch(
          order,
          { ewayBillNumber: shipment.ewayBillNumber ?? undefined },
          null,
        );
      }
      if (event.type === 'logistics.shipment.delivered.v1' && order.status === 'dispatched') {
        const otpVerified = shipment.podMethod === 'otp' && shipment.podOtpVerified === true;
        const receivedBy = shipment.podReceivedBy ?? 'The carrier’s receiver';
        await work.deliver(
          order,
          {
            proofPhotoIds: shipment.podPhotoIds,
            receivedBy,
            owners: [{ kind: 'platform' }],
            otpVerified,
          },
          null,
          deps.handovers
            ? async (tx, row) => {
                await deps.handovers!.record(tx, {
                  order: row,
                  dispatchId: null,
                  kind: 'delivery',
                  handedByType: 'carrier',
                  handedBy: null,
                  receivedBy,
                  receiverRole: 'other',
                  // A code only when no photo is the proof, as the order keeps it (M5).
                  photoIds: row.proofOtpVerified ? [] : shipment.podPhotoIds,
                  codeVerified: row.proofOtpVerified,
                  strict: false,
                });
              }
            : undefined,
        );
      }
    },
  };
  return api;
}

export type SellerOrders = ReturnType<typeof createSellerOrders>;
