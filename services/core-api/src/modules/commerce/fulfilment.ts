// Supplier fulfilment (docs/design/supplier-fulfilment.md; plan TD-09): each seller order's
// freight as it was explained before payment and the site's facts it was quoted for, frozen at
// placement (F3); the supplier's work queue (F4); packing, a delay it reports and a delivery
// attempt of its own that failed (F5); and extras asked for later, owed only once the buyer
// approves them (F6). Orders move on their own routes (seller-orders.ts, work.ts); a purchase
// order's acknowledgment is purchase-orders.ts's: the queue only shows whether one is owed.
import { SellerOrderExtraProposedV1 } from '@platform/contracts';
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import type { DeliveryAddress } from '../logistics';
import type { SettingsReader } from '../settings';
import type { ConsignmentQuote } from './checkout-pricing';
import {
  assertExtra,
  carrierNote,
  EXTRA_OPEN_STATUSES,
  freezeFreight,
  queueWork,
  unloadingWithGst,
  type AttemptOutcome,
  type ExtraKind,
  type FrozenFreight,
  type QueueWork,
} from './fulfilment-rules';
import { EXTRA_MAX, EXTRAS_MAX } from './fulfilment-settings';
import type { OrderExceptions } from './order-exceptions';
import { awaitsAcknowledgment } from './purchase-order-rules';
import { materialsOrders, type MaterialsOrder } from './schema';
import {
  commerceOrderExtras,
  commerceOrderFulfilment,
  type OrderExceptionRow,
  type OrderExtra,
  type OrderFulfilment,
} from './schema-fulfilment';
import { commerceCheckoutRecoveries } from './schema-checkout-recovery';
import { commercePurchaseOrders } from './schema-purchase-orders';
import { EXCEPTION_ACCEPTANCE_HOURS, PROMISE_DAYS } from './settings';
import { orderNotFound, wrongState, type Actor, type OrderStore } from './store';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const QUEUE_LIMIT = 200;
const REASON_MIN = 3;
const REASON_MAX = 500;

const f = commerceOrderFulfilment;
const x = commerceOrderExtras;

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const extraNotFound = () => new AppError('NOT_FOUND', 404, 'No such extra charge.');

function reasonOf(given: string): string {
  const reason = given.trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    throw refused(
      'REASON_INVALID',
      422,
      `Give a reason of ${REASON_MIN} to ${REASON_MAX} characters.`,
    );
  }
  return reason;
}

/** An order placed before fulfilment rows were kept: its own figures, nothing said of the site. */
export const legacyFreight = (order: MaterialsOrder): FrozenFreight => ({
  deliveryMode: order.deliveryMode ?? 'seller',
  carriagePaise: String(order.freightPaise),
  unloadingPaise: '0',
  gstRateBps: order.freightGstRateBps,
  gstPaise: String(order.freightGstPaise),
  totalPaise: String(order.freightPaise + order.freightGstPaise),
  unloading:
    order.deliveryMode === 'pickup'
      ? 'collected'
      : order.deliveryMode === 'platform'
        ? 'not_stated'
        : 'with_seller',
  weightGrams: null,
  floorsCarried: 0,
  vehicleClass: null,
  vehicleFits: null,
});

/** One order of the supplier's queue. */
export interface QueueItem {
  order: MaterialsOrder;
  fulfilment: OrderFulfilment | undefined;
  work: QueueWork;
  /** Its purchase order's number and whether its terms wait for acknowledgment; null without one. */
  purchaseOrder: { number: string | null; revision: number; awaits: boolean } | null;
  exceptions: OrderExceptionRow[];
}

export function createFulfilment(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  exceptions: Pick<OrderExceptions, 'open' | 'openOf' | 'renotify'>;
}) {
  const { db, clock, settings, store } = deps;
  const { audit, lock, publish } = store;
  const target = (id: string) => ({ type: 'materials_order', id });

  async function rowOf(orderId: string, exec: Db | Tx = db): Promise<OrderFulfilment | undefined> {
    const [row] = await exec.select().from(f).where(eq(f.orderId, orderId));
    return row;
  }

  /** The order's row, made from its own figures when it was placed before rows were kept. */
  async function ensure(tx: Tx, order: MaterialsOrder): Promise<OrderFulfilment> {
    const now = clock.now();
    await tx
      .insert(f)
      .values({
        orderId: order.id,
        sellerOrgId: order.sellerOrgId,
        freight: legacyFreight(order),
        site: null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    const [row] = await tx.select().from(f).where(eq(f.orderId, order.id)).for('update');
    return row!;
  }

  const marketplace = (order: MaterialsOrder) => {
    if (order.kind !== 'marketplace') throw orderNotFound();
    return order;
  };

  const api = {
    of: rowOf,

    /**
     * F3: at placement, in the checkout's transaction: each seller order keeps the freight it was
     * explained and the site's facts it was quoted for. Samples and orders without an
     * explanation keep none.
     */
    async placed(
      tx: Tx,
      orders: readonly Pick<MaterialsOrder, 'id' | 'sellerOrgId'>[],
      orderIds: ReadonlyMap<string, string>,
      quotes: ReadonlyMap<string, ConsignmentQuote>,
    ): Promise<void> {
      const keyOf = new Map([...orderIds].map(([key, id]) => [id, key]));
      const now = clock.now();
      const rows = orders.flatMap((order) => {
        const explained = quotes.get(keyOf.get(order.id) ?? '')?.explained;
        return explained
          ? [
              {
                orderId: order.id,
                sellerOrgId: order.sellerOrgId,
                freight: freezeFreight(explained),
                site: explained.site,
                createdAt: now,
                updatedAt: now,
              },
            ]
          : [];
      });
      if (rows.length > 0) await tx.insert(f).values(rows);
    },

    /** The unloading in the freight the buyer paid, with its GST: never in the carrier's rate. */
    async unloadingPaid(orderId: string): Promise<bigint> {
      const row = await rowOf(orderId);
      return row ? unloadingWithGst(row.freight) : 0n;
    },

    /** F1: the delivery address with the site's frozen facts in the carrier's note. */
    async forCarrier(orderId: string, address: DeliveryAddress): Promise<DeliveryAddress> {
      const row = await rowOf(orderId);
      return row?.site ? { ...address, note: carrierNote(address.note, row.site) } : address;
    },

    /**
     * F4: the supplier's open orders with the work each needs now, the most urgent first: those
     * to accept by their deadline, then by the promised date. At most 200.
     */
    async queue(sellerOrgId: string): Promise<QueueItem[]> {
      const now = clock.now();
      const today = istDate(now);
      const orders = await db
        .select()
        .from(materialsOrders)
        .where(
          and(
            eq(materialsOrders.kind, 'marketplace'),
            eq(materialsOrders.sellerOrgId, sellerOrgId),
            inArray(materialsOrders.status, ['paid', 'confirmed', 'dispatched']),
          ),
        )
        .orderBy(
          sql`case when ${materialsOrders.status} = 'paid' then 0 else 1 end`,
          asc(materialsOrders.acceptBy),
          asc(materialsOrders.promisedDate),
          asc(materialsOrders.id),
        )
        .limit(QUEUE_LIMIT);
      if (orders.length === 0) return [];
      const ids = orders.map((o) => o.id);
      const [rows, pos, open, short] = await Promise.all([
        db.select().from(f).where(inArray(f.orderId, ids)),
        db
          .select({
            orderId: commercePurchaseOrders.orderId,
            number: commercePurchaseOrders.number,
            status: commercePurchaseOrders.status,
            revision: commercePurchaseOrders.revision,
            acknowledgedRevision: commercePurchaseOrders.acknowledgedRevision,
          })
          .from(commercePurchaseOrders)
          .where(
            and(
              inArray(commercePurchaseOrders.orderId, ids),
              // Another seller's purchase order never shows, whatever the order id.
              eq(commercePurchaseOrders.sellerOrgId, sellerOrgId),
              eq(commercePurchaseOrders.status, 'issued'),
            ),
          ),
        deps.exceptions.openOf(ids),
        // marketplace-orders.md §11 (TD-07): an order whose stock had gone when its late payment
        // arrived is paid but its seller is not asked; the system cancels and refunds it.
        db
          .select({ orderId: commerceCheckoutRecoveries.orderId })
          .from(commerceCheckoutRecoveries)
          .where(
            and(
              inArray(commerceCheckoutRecoveries.orderId, ids),
              eq(commerceCheckoutRecoveries.kind, 'stock_short'),
              // The states the recovery's `isShort` refuses an acceptance in: only a refund ends it.
              inArray(commerceCheckoutRecoveries.status, ['open', 'review', 'closed']),
            ),
          ),
      ]);
      const notAsked = new Set(short.map((r) => r.orderId));
      const rowBy = new Map(rows.map((r) => [r.orderId, r]));
      const poBy = new Map(pos.map((p) => [p.orderId, p]));
      const warnMs = settings.at(EXCEPTION_ACCEPTANCE_HOURS) * HOUR_MS;
      return orders.flatMap((order) => {
        // Nothing to accept, acknowledge or pack: it is not the seller's work.
        if (notAsked.has(order.id)) return [];
        const fulfilment = rowBy.get(order.id);
        const po = poBy.get(order.id);
        const awaits = po ? awaitsAcknowledgment(po) : false;
        const work = queueWork(
          {
            status: order.status,
            deliveryMode: order.deliveryMode ?? 'seller',
            acceptBy: order.acceptBy,
            promisedDate: order.promisedDate,
            expectedDate: fulfilment?.expectedDate ?? null,
            packedAt: fulfilment?.packedAt ?? null,
            pickedUpAt: order.pickedUpAt,
            awaitsAcknowledgment: awaits,
          },
          now,
          today,
          warnMs,
        );
        return work
          ? [
              {
                order,
                fulfilment,
                work,
                purchaseOrder: po ? { number: po.number, revision: po.revision, awaits } : null,
                exceptions: open.filter((e) => e.orderId === order.id),
              },
            ]
          : [];
      });
    },

    /** F5: the supplier packed an accepted order. A repeat changes nothing. */
    async packed(order: MaterialsOrder, actor: Actor): Promise<OrderFulfilment> {
      marketplace(order);
      return db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        if (current.status !== 'confirmed') throw wrongState(current, 'packed');
        const row = await ensure(tx, current);
        if (row.packedAt) return row;
        const now = clock.now();
        const [next] = await tx
          .update(f)
          .set({ packedAt: now, packedBy: actor.id, updatedAt: now })
          .where(eq(f.orderId, order.id))
          .returning();
        await audit(tx, actor, 'commerce.seller_order.packed', target(order.id), {});
        return next!;
      });
    },

    /**
     * F5: the supplier says an accepted or dispatched order will arrive later than promised: the
     * date it now expects and why. The promise is not moved (it stays late against it); the
     * buyer is told and Ops own the exception. The same date again changes nothing.
     */
    async delay(
      order: MaterialsOrder,
      input: { expectedDate: string; reason: string },
      actor: Actor,
    ): Promise<OrderFulfilment> {
      marketplace(order);
      const reason = reasonOf(input.reason);
      return db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        if (current.status !== 'confirmed' && current.status !== 'dispatched') {
          throw wrongState(current, 'delayed');
        }
        const now = clock.now();
        const today = istDate(now);
        const latest = istDate(new Date(now.getTime() + settings.at(PROMISE_DAYS) * DAY_MS));
        const promised = current.promisedDate ?? today;
        if (
          input.expectedDate <= promised ||
          input.expectedDate < today ||
          input.expectedDate > latest
        ) {
          throw refused(
            'DATE_INVALID',
            422,
            `Give a date after the promised ${promised}, from today to ${latest}.`,
          );
        }
        const row = await ensure(tx, current);
        if (row.expectedDate === input.expectedDate) return row;
        const [next] = await tx
          .update(f)
          .set({
            expectedDate: input.expectedDate,
            delayReason: reason,
            delayedAt: now,
            delayedBy: actor.id,
            updatedAt: now,
          })
          .where(eq(f.orderId, order.id))
          .returning();
        await audit(tx, actor, 'commerce.seller_order.delayed', target(order.id), {
          promisedDate: current.promisedDate,
          expectedDate: input.expectedDate,
          previous: row.expectedDate,
        });
        const { opened } = await deps.exceptions.open(tx, {
          order: current,
          kind: 'supplier_delay',
          source: 'reported',
          since: now,
          note: reason,
          expectedDate: input.expectedDate,
          actor,
        });
        // A date moved again on an exception already open: the buyer hears of the new date too.
        if (!opened) {
          await deps.exceptions.renotify(tx, current, 'supplier_delay', input.expectedDate);
        }
        return next!;
      });
    },

    /**
     * F5: the supplier's own delivery was attempted and failed: nobody to receive it, or another
     * reason in its words. The order stays dispatched; the buyer is told and Ops own the
     * exception. One open report of a kind at a time: a repeat changes nothing.
     */
    async attempt(
      order: MaterialsOrder,
      input: { outcome: AttemptOutcome; note: string },
      actor: Actor,
    ): Promise<OrderExceptionRow> {
      marketplace(order);
      const note = reasonOf(input.note);
      return db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        if (current.deliveryMode !== 'seller') {
          throw refused(
            'PLATFORM_DELIVERY',
            409,
            'The carrier reports its own attempts; only a seller’s own delivery is reported here.',
          );
        }
        if (current.status !== 'dispatched') throw wrongState(current, 'reported undelivered');
        const { row, opened } = await deps.exceptions.open(tx, {
          order: current,
          kind: input.outcome,
          source: 'reported',
          since: clock.now(),
          note,
          actor,
        });
        if (opened) {
          await audit(tx, actor, 'commerce.seller_order.attempt_failed', target(order.id), {
            outcome: input.outcome,
            exceptionId: row.id,
          });
        }
        return row;
      });
    },

    /** An order's extras, oldest first. */
    async extrasOf(orderId: string): Promise<OrderExtra[]> {
      return db
        .select()
        .from(x)
        .where(eq(x.orderId, orderId))
        .orderBy(asc(x.proposedAt), asc(x.id));
    },

    /**
     * F6: the supplier asks for a charge beyond what was agreed, before GST, with the reason.
     * Nothing is owed until the buyer approves it. 409 `ORDER_INVALID_STATE`, `EXTRA_LIMIT`; 422
     * `EXTRA_INVALID`.
     */
    async proposeExtra(
      order: MaterialsOrder,
      input: { kind: ExtraKind; amountPaise: bigint; reason: string },
      actor: Actor,
    ): Promise<OrderExtra> {
      marketplace(order);
      const reason = reasonOf(input.reason);
      assertExtra({ amountPaise: input.amountPaise, maxPaise: BigInt(settings.at(EXTRA_MAX)) });
      return db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        if (!EXTRA_OPEN_STATUSES.includes(current.status) || !current.checkoutId) {
          throw wrongState(current, 'charged an extra');
        }
        const [made] = await tx.select({ n: count() }).from(x).where(eq(x.orderId, order.id));
        if ((made?.n ?? 0) >= settings.at(EXTRAS_MAX)) {
          throw refused('EXTRA_LIMIT', 409, 'This order has had its extra charges.');
        }
        const now = clock.now();
        const [row] = await tx
          .insert(x)
          .values({
            id: newId('oxc'),
            orderId: order.id,
            sellerOrgId: current.sellerOrgId,
            customerId: current.customerId,
            kind: input.kind,
            amountPaise: input.amountPaise,
            reason,
            status: 'proposed',
            proposedBy: actor.id,
            proposedAt: now,
            updatedAt: now,
          })
          .returning();
        await audit(tx, actor, 'commerce.seller_order.extra_proposed', target(order.id), {
          extraId: row!.id,
          kind: input.kind,
          amountPaise: String(input.amountPaise),
        });
        await publish(tx, SellerOrderExtraProposedV1, {
          orderId: order.id,
          checkoutId: current.checkoutId,
          customerId: current.customerId,
          sellerOrgId: current.sellerOrgId,
          extraId: row!.id,
          amountPaise: String(input.amountPaise),
        });
        return row!;
      });
    },

    /**
     * F6: a proposed extra decided: `approved` or `declined` by the buyer, `withdrawn` by the
     * supplier. Decided once: a repeat of the same decision returns it, another is 409
     * `EXTRA_DECIDED`. The extra must be the order's own, else 404.
     */
    async decideExtra(
      order: MaterialsOrder,
      extraId: string,
      decision: 'approved' | 'declined' | 'withdrawn',
      note: string | undefined,
      actor: Actor,
    ): Promise<OrderExtra> {
      marketplace(order);
      const decisionNote = note?.trim() ? reasonOf(note) : null;
      return db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        const [row] = await tx
          .select()
          .from(x)
          .where(and(eq(x.id, extraId), eq(x.orderId, order.id)))
          .for('update');
        if (!row) throw extraNotFound();
        if (row.status === decision) return row;
        if (row.status !== 'proposed') {
          throw refused('EXTRA_DECIDED', 409, `The extra charge was ${row.status} already.`);
        }
        // Consent to pay more is for an order still under way: one cancelled, refunded or paid
        // out takes no new charge. Declining or withdrawing one is always allowed.
        if (decision === 'approved' && !EXTRA_OPEN_STATUSES.includes(current.status)) {
          throw wrongState(current, 'charged an extra');
        }
        const now = clock.now();
        const [next] = await tx
          .update(x)
          .set({
            status: decision,
            decidedBy: actor.id,
            decidedAt: now,
            decisionNote,
            updatedAt: now,
          })
          .where(eq(x.id, row.id))
          .returning();
        await audit(tx, actor, `commerce.seller_order.extra_${decision}`, target(order.id), {
          extraId: row.id,
          amountPaise: String(row.amountPaise),
        });
        return next!;
      });
    },
  };
  return api;
}

export type Fulfilment = ReturnType<typeof createFulfilment>;
