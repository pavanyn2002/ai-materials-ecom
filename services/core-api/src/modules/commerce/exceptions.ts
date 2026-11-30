// Ops' marketplace order exceptions (docs/design/marketplace-operations.md §4.1, M5): the seller
// orders that need a person now, derived from the orders, their claims and returns, and their
// shipments as they stand; nothing is stored about them but Ops' working notes on an order.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, desc, eq, gte, inArray, lte, notInArray, or, sql } from 'drizzle-orm';
import type { ReturnReason } from './checkout-rules';
import { istDate } from './rules';
import type { MarketplaceLogistics } from './logistics-port';
import { materialsOrderClaims, materialsOrders, type MaterialsOrder } from './schema';
import { commerceOrderNotes, commerceReturns } from './schema-marketplace';
import { commerceOrderBalances } from './schema-payments';
import {
  EXCEPTION_ACCEPTANCE_HOURS,
  EXCEPTION_RETURN_STUCK_DAYS,
  EXCEPTION_RETURNED_DAYS,
} from './settings';
import { orderNotFound, orderStore, type Actor } from './store';
import type { SettingsReader } from '../settings';

export const EXCEPTION_KINDS = [
  'acceptance_due',
  'late',
  'delivery_failed',
  'proof_pending',
  /** The carrier says it collected; the seller has not entered the pickup code (pickup-otp.md §7). */
  'pickup_unconfirmed',
  'returned_to_seller',
  'damage',
  'return_stuck',
] as const;
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number];

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const LIMIT = 200;
const DAMAGE_REASONS: readonly ReturnReason[] = ['damaged', 'defective'];

export interface OrderException {
  order: MaterialsOrder;
  kinds: ExceptionKind[];
  /** When it entered its oldest kind. */
  since: Date;
  /** When it entered each of its kinds (supplier-fulfilment.md F7: a kind found again). */
  sinceByKind: Partial<Record<ExceptionKind, Date>>;
  /** The shipment at fault, when a kind is about one. */
  shipmentId: string | null;
  /** The carrier's note on a failed attempt. */
  note: string | null;
}

/** The end of an IST day, when an order promised for it became late. */
const endOfIstDay = (day: string) => new Date(`${day}T18:30:00.000Z`);

export function createExceptions(deps: {
  db: Db;
  clock: Clock;
  logistics?: MarketplaceLogistics | undefined;
  settings: SettingsReader;
}) {
  const { db, clock, logistics, settings } = deps;
  const { audit } = orderStore(db, clock);

  /** Shipments that failed or wait for a proof, by the order they serve; empty when unwired. */
  async function shipmentKinds() {
    if (!logistics) return { rows: [], partial: false };
    try {
      const rows = await logistics.shipments.needingAttention([
        'seller_order',
        'seller_order_return',
      ]);
      return { rows, partial: false };
    } catch {
      // §7: Logistics' read failing leaves its kinds out; the rest still list.
      return { rows: [], partial: true };
    }
  }

  return {
    /** M5: every marketplace order that needs a person, with its kinds, oldest first. */
    async list(): Promise<{ exceptions: OrderException[]; partial: boolean }> {
      const now = clock.now();
      const found = new Map<
        string,
        {
          kinds: Map<ExceptionKind, Date>;
          since: Date;
          shipmentId: string | null;
          note: string | null;
        }
      >();
      const add = (
        orderId: string,
        kind: ExceptionKind,
        since: Date,
        shipment: { id: string; note: string | null } | null = null,
      ) => {
        const entry = found.get(orderId) ?? {
          kinds: new Map<ExceptionKind, Date>(),
          since,
          shipmentId: null,
          note: null,
        };
        const known = entry.kinds.get(kind);
        if (!known || since < known) entry.kinds.set(kind, since);
        if (since < entry.since) entry.since = since;
        if (shipment) {
          entry.shipmentId = shipment.id;
          entry.note = shipment.note ?? entry.note;
        }
        found.set(orderId, entry);
      };

      const marketplace = eq(materialsOrders.kind, 'marketplace');
      // Q4's thresholds in force now.
      const acceptanceDueMs = settings.at(EXCEPTION_ACCEPTANCE_HOURS) * HOUR_MS;
      const returnedShownMs = settings.at(EXCEPTION_RETURNED_DAYS) * DAY_MS;
      const returnStuckMs = settings.at(EXCEPTION_RETURN_STUCK_DAYS) * DAY_MS;
      const due = await db
        .select({ id: materialsOrders.id, acceptBy: materialsOrders.acceptBy })
        .from(materialsOrders)
        .where(
          and(
            marketplace,
            eq(materialsOrders.status, 'paid'),
            lte(materialsOrders.acceptBy, new Date(now.getTime() + acceptanceDueMs)),
          ),
        )
        .orderBy(asc(materialsOrders.acceptBy))
        .limit(LIMIT);
      for (const o of due) {
        add(o.id, 'acceptance_due', new Date(o.acceptBy!.getTime() - acceptanceDueMs));
      }

      const late = await db
        .select({ id: materialsOrders.id, promisedDate: materialsOrders.promisedDate })
        .from(materialsOrders)
        .where(
          and(
            marketplace,
            inArray(materialsOrders.status, ['confirmed', 'dispatched']),
            sql`${materialsOrders.promisedDate} < ${istDate(now)}`,
            // partial-payments.md D3 (TD-16): not the supplier's lateness while it may not
            // dispatch; Ops hear of the balance itself (`balance_overdue`).
            sql`not exists (select 1 from ${commerceOrderBalances} where ${commerceOrderBalances.orderId} = ${materialsOrders.id} and ${commerceOrderBalances.status} = 'due' and ${commerceOrderBalances.dueRule} = 'before_dispatch')`,
          ),
        )
        .orderBy(asc(materialsOrders.promisedDate))
        .limit(LIMIT);
      for (const o of late) add(o.id, 'late', endOfIstDay(o.promisedDate!));

      const returned = await db
        .select({ id: materialsOrders.id, updatedAt: materialsOrders.updatedAt })
        .from(materialsOrders)
        .where(
          and(
            marketplace,
            // A cancellation refunds at once (marketplace-orders.md §3): refunding, then refunded.
            inArray(materialsOrders.status, ['cancelled', 'refunding', 'refunded']),
            eq(materialsOrders.cancelReason, 'returned_to_seller'),
            gte(materialsOrders.updatedAt, new Date(now.getTime() - returnedShownMs)),
          ),
        )
        .orderBy(asc(materialsOrders.updatedAt))
        .limit(LIMIT);
      for (const o of returned) add(o.id, 'returned_to_seller', o.updatedAt);

      const claims = await db
        .select({
          orderId: materialsOrderClaims.orderId,
          createdAt: materialsOrderClaims.createdAt,
        })
        .from(materialsOrderClaims)
        .innerJoin(materialsOrders, eq(materialsOrders.id, materialsOrderClaims.orderId))
        .where(and(marketplace, eq(materialsOrderClaims.status, 'open')))
        .orderBy(asc(materialsOrderClaims.createdAt))
        .limit(LIMIT);
      for (const c of claims) add(c.orderId, 'damage', c.createdAt);

      const returns = await db
        .select()
        .from(commerceReturns)
        .where(
          or(
            and(
              // A warranty return replaces goods under cover, not a damaged delivery (W6).
              eq(commerceReturns.kind, 'return'),
              inArray(commerceReturns.reason, DAMAGE_REASONS),
              notInArray(commerceReturns.status, ['settled', 'withdrawn']),
            ),
            and(
              eq(commerceReturns.status, 'picked_up'),
              lte(commerceReturns.updatedAt, new Date(now.getTime() - returnStuckMs)),
            ),
          ),
        )
        .orderBy(asc(commerceReturns.createdAt))
        .limit(LIMIT);
      for (const r of returns) {
        if (
          r.kind === 'return' &&
          DAMAGE_REASONS.includes(r.reason) &&
          !['settled', 'withdrawn'].includes(r.status)
        ) {
          add(r.orderId, 'damage', r.createdAt);
        }
        if (r.status === 'picked_up' && r.updatedAt.getTime() <= now.getTime() - returnStuckMs) {
          const shipment = r.shipmentId ? { id: r.shipmentId, note: null } : null;
          add(r.orderId, 'return_stuck', new Date(r.updatedAt.getTime() + returnStuckMs), shipment);
        }
      }

      const shipments = await shipmentKinds();
      const returnShipments = shipments.rows.filter(
        (s) => s.shipment.referenceKind === 'seller_order_return',
      );
      const returnOrders = new Map(
        returnShipments.length === 0
          ? []
          : (
              await db
                .select({ id: commerceReturns.id, orderId: commerceReturns.orderId })
                .from(commerceReturns)
                .where(
                  and(
                    inArray(
                      commerceReturns.id,
                      returnShipments.map((s) => s.shipment.referenceId),
                    ),
                    // A pickup's trouble matters only while its goods are on their way back.
                    inArray(commerceReturns.status, ['requested', 'picked_up']),
                  ),
                )
            ).map((r) => [r.id, r.orderId]),
      );
      for (const { shipment, kind, since } of shipments.rows) {
        const forward = shipment.referenceKind === 'seller_order';
        const orderId = forward ? shipment.referenceId : returnOrders.get(shipment.referenceId);
        if (!orderId) continue;
        // A forward shipment the carrier returned is the order's own kind (returned_to_seller).
        if (forward && shipment.status === 'returned') continue;
        const exceptionKind: ExceptionKind = !forward
          ? 'return_stuck'
          : kind === 'failed'
            ? 'delivery_failed'
            : kind === 'pickup_unconfirmed'
              ? 'pickup_unconfirmed'
              : 'proof_pending';
        add(orderId, exceptionKind, since, { id: shipment.id, note: shipment.failureNote });
      }

      const ids = [...found.keys()];
      const orders =
        ids.length === 0
          ? []
          : await db.select().from(materialsOrders).where(inArray(materialsOrders.id, ids));
      const exceptions = orders
        .map((order) => {
          const entry = found.get(order.id)!;
          return {
            order,
            kinds: EXCEPTION_KINDS.filter((k) => entry.kinds.has(k)),
            since: entry.since,
            sinceByKind: Object.fromEntries(entry.kinds),
            shipmentId: entry.shipmentId,
            note: entry.note,
          };
        })
        // A shipment's kind outlives its order's: a delivered or cancelled order is done.
        .filter(
          (e) =>
            e.order.kind === 'marketplace' &&
            !(
              e.kinds.every((k) => k === 'delivery_failed' || k === 'proof_pending') &&
              ['delivered', 'released', 'cancelled', 'refunding', 'refunded'].includes(
                e.order.status,
              )
            ),
        )
        .sort((a, b) => a.since.getTime() - b.since.getTime())
        .slice(0, LIMIT);
      return { exceptions, partial: shipments.partial };
    },

    /** Ops' working notes on a seller order, newest first; never shown to customer or seller. */
    async notes(orderId: string) {
      return db
        .select()
        .from(commerceOrderNotes)
        .where(eq(commerceOrderNotes.orderId, orderId))
        .orderBy(desc(commerceOrderNotes.createdAt), asc(commerceOrderNotes.id));
    },

    async addNote(orderId: string, note: string, actor: Actor) {
      return db.transaction(async (tx) => {
        const [order] = await tx
          .select({ id: materialsOrders.id, kind: materialsOrders.kind })
          .from(materialsOrders)
          .where(eq(materialsOrders.id, orderId));
        if (!order || order.kind !== 'marketplace') throw orderNotFound();
        const trimmed = note.trim();
        if (trimmed.length < 3 || trimmed.length > 1000) {
          throw new AppError('NOTE_INVALID', 422, 'Write a note of 3 to 1,000 characters.');
        }
        const [row] = await tx
          .insert(commerceOrderNotes)
          .values({
            id: newId('onn'),
            orderId,
            note: trimmed,
            createdBy: actor.id,
            createdAt: clock.now(),
          })
          .returning();
        await audit(
          tx,
          actor,
          'commerce.seller_order.noted',
          { type: 'materials_order', id: orderId },
          { noteId: row!.id, noteLength: trimmed.length },
        );
        return row!;
      });
    },
  };
}

export type Exceptions = ReturnType<typeof createExceptions>;
