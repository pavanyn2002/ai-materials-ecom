// A business's purchase orders (docs/design/purchasing.md §9; plan TD-06): the buyer's
// numbered, versioned commercial record over each seller order of a business's checkout. A draft
// is kept when the checkout is placed (the supplier as Network named it then); the order's
// payment gives it its number in the business's series and its first revision; an amendment or
// the order's cancellation writes the next revision; the supplier acknowledges a revision by
// accepting the order or by saying so. The order core (seller-orders.ts) still moves the goods
// and the money: nothing here refunds, reserves or invoices. Each change runs under the order's
// row lock, then the purchase order's, with its audit row. A personal order has none.
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, ne } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { ResolvedLine } from './checkout-pricing';
import {
  amendedBody,
  cancelledBody,
  firstRevisionOf,
  PO_OUTSTANDING,
  type PoAmendment,
  type PoCancelledBy,
} from './purchase-order-rules';
import { needByOfLines, purchaseOrdersOfRows } from './purchase-order-progress';
import {
  placementOf,
  purchaseOrderChanged,
  purchaseOrderNotFound,
  purchaseOrderStore,
} from './purchase-order-store';
import { materialsOrders, type MaterialsOrder } from './schema';
import type { Checkout } from './schema-marketplace';
import {
  commercePurchaseOrderRevisions,
  commercePurchaseOrders,
  type PurchaseOrder,
} from './schema-purchase-orders';
import { PURCHASE_ORDER_REVISIONS, PURCHASE_ORDERS_ENABLED } from './settings';
import type { Actor, OrderStore } from './store';

export { type RowOrder } from './purchase-order-progress';
export { placementOf, type PurchaseOrderDetail } from './purchase-order-store';

const p = commercePurchaseOrders;
const r = commercePurchaseOrderRevisions;
const LIST_LIMIT = 200;

export function createPurchaseOrders(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: Pick<OrderStore, 'audit' | 'lock' | 'patch'>;
}) {
  const { db, clock, settings, store } = deps;
  const { audit } = store;
  const rows = purchaseOrderStore({ db, clock, settings, audit });
  const { aggregate, lockOfOrder, bodyAt, takeNumber, revise, acknowledgeIn, get, detailOf } = rows;

  return {
    get,
    detailOf,

    /**
     * P15: with the checkout's commit, a draft for each of its seller orders, keeping the supplier
     * as Network named it and the packs as the catalogue gave them when the cart was priced. No
     * number yet: a checkout that lapses unpaid leaves none behind. An order placed without a
     * date wanted takes the earliest need-by date of the BOQ rows it buys (P18; need-by.md N1),
     * so the supplier is shown it with the order.
     */
    async placed(
      tx: Tx,
      input: {
        buyerOrgId: string;
        checkoutId: string;
        approvalId: string | null;
        orders: readonly MaterialsOrder[];
        lines: readonly ResolvedLine[];
      },
      actor: Actor,
    ): Promise<void> {
      const now = clock.now();
      if (!settings.at(PURCHASE_ORDERS_ENABLED, now)) return;
      for (const order of input.orders) {
        const placement = placementOf(input.lines, order.sellerOrgId);
        if (!placement) throw new Error(`no seller facts for order ${order.id}`);
        const id = newId('cpo');
        await tx.insert(p).values({
          id,
          buyerOrgId: input.buyerOrgId,
          sellerOrgId: order.sellerOrgId,
          orderId: order.id,
          checkoutId: input.checkoutId,
          status: 'draft',
          revision: 0,
          placement,
          approvalId: input.approvalId,
          version: 1,
          createdAt: now,
          updatedAt: now,
        });
        await audit(tx, actor, 'commerce.purchase_order.drafted', aggregate(id), {
          orderId: order.id,
          checkoutId: input.checkoutId,
        });
        if (order.wantedBy !== null) continue;
        const needBy = await needByOfLines(tx, input.buyerOrgId, order.lines, istDate(now));
        if (needBy === null) continue;
        await store.patch(
          tx,
          order,
          actor,
          'commerce.materials_order.wanted_by_need_by',
          { wantedBy: needBy },
          { purchaseOrderId: id, wantedBy: needBy },
        );
      }
    },

    /**
     * P15, P16: the order is paid: its draft takes the business's next number and its first
     * revision, the order as it was paid for. A repeat of the payment's event writes nothing.
     */
    async paid(tx: Tx, order: MaterialsOrder, checkout: Checkout): Promise<void> {
      const row = await lockOfOrder(tx, order.id);
      if (!row || row.status !== 'draft' || !checkout.buyerOrgId || !checkout.buyer) return;
      const now = clock.now();
      const number = await takeNumber(tx, row.buyerOrgId, now);
      await tx.insert(r).values({
        purchaseOrderId: row.id,
        revision: 1,
        kind: 'issued',
        body: firstRevisionOf({
          order,
          checkout: {
            buyerOrgId: checkout.buyerOrgId,
            buyer: checkout.buyer,
            procurementContextId: checkout.procurementContextId,
            payWith: checkout.payWith,
            emi: checkout.emiPlan !== null,
          },
          placement: row.placement,
          approvalId: row.approvalId,
          paidAt: now,
        }),
        createdBy: null,
        createdAt: now,
      });
      await tx
        .update(p)
        .set({
          status: 'issued',
          number,
          revision: 1,
          issuedAt: now,
          version: row.version + 1,
          updatedAt: now,
        })
        .where(eq(p.id, row.id));
      await audit(tx, null, 'commerce.purchase_order.issued', aggregate(row.id), {
        orderId: order.id,
        number,
        approvalId: row.approvalId,
      });
    },

    /** The checkout lapsed unpaid: its order's draft goes, having taken no number. */
    async lapsed(tx: Tx, orderId: string): Promise<void> {
      await tx.delete(p).where(and(eq(p.orderId, orderId), eq(p.status, 'draft')));
    },

    /**
     * P17: the supplier's own member accepted the order, with its purchase order's terms before
     * them: the revision in force is acknowledged with it. Ops accepting for a seller acknowledge
     * nothing.
     */
    async accepted(tx: Tx, order: MaterialsOrder, actor: Actor): Promise<void> {
      if (actor.type !== 'user') return;
      const row = await lockOfOrder(tx, order.id);
      if (!row || row.status !== 'issued') return;
      await acknowledgeIn(tx, row, 'accept', actor);
    },

    /**
     * P19: the order was cancelled (by the buyer, the supplier, Ops or the system, by the order
     * core's own rules and refund): the purchase order ends with a revision that says who and
     * why. The supplier's own member ending it acknowledges that revision.
     */
    async cancelled(
      tx: Tx,
      order: MaterialsOrder,
      by: PoCancelledBy,
      reason: string | null,
      actor: Actor | null,
    ): Promise<void> {
      const row = await lockOfOrder(tx, order.id);
      if (!row || row.status !== 'issued') return;
      const { body } = await bodyAt(tx, row.id, row.revision);
      const ended = await revise(
        tx,
        row,
        {
          kind: 'cancelled',
          body: cancelledBody(body, by, reason),
          set: { status: 'cancelled', cancelledAt: clock.now() },
        },
        actor,
      );
      await audit(tx, actor, 'commerce.purchase_order.cancelled', aggregate(row.id), {
        revision: ended.revision,
        by,
      });
      if (by === 'seller' && actor?.type === 'user') {
        await acknowledgeIn(tx, ended, 'cancel', actor);
      }
    },

    /**
     * The business's purchase orders, the latest issued first (one checkout's when named), each
     * with its terms in force and its fulfilment order as it stands.
     */
    list: (orgId: string, filter: { checkoutId?: string | undefined } = {}) =>
      db
        .select({ order: p, body: r.body, fulfilment: materialsOrders })
        .from(p)
        .innerJoin(r, and(eq(r.purchaseOrderId, p.id), eq(r.revision, p.revision)))
        .innerJoin(materialsOrders, eq(materialsOrders.id, p.orderId))
        .where(
          and(
            eq(p.buyerOrgId, orgId),
            ne(p.status, 'draft'),
            filter.checkoutId ? eq(p.checkoutId, filter.checkoutId) : undefined,
          ),
        )
        .orderBy(desc(p.issuedAt), desc(p.id))
        .limit(LIST_LIMIT),

    /** P18: the purchase order over each of a business's BOQ's ordered rows (need-by.md §7). */
    ofBoqRows: (buyerOrgId: string, boqId: string) => purchaseOrdersOfRows(db, buyerOrgId, boqId),

    /** The supplier's purchase order for its own order; null for an order that has none. */
    async ofSellerOrder(sellerOrgId: string, orderId: string): Promise<PurchaseOrder | null> {
      const [row] = await db
        .select()
        .from(p)
        .where(and(eq(p.orderId, orderId), eq(p.sellerOrgId, sellerOrgId), ne(p.status, 'draft')));
      return row ?? null;
    },

    /**
     * P17: the supplier acknowledges the terms of the revision it read. A later revision since
     * answers 409 `PURCHASE_ORDER_CHANGED`; a repeat returns it as it is.
     */
    async acknowledge(
      sellerOrgId: string,
      orderId: string,
      revision: number,
      actor: Actor,
    ): Promise<PurchaseOrder> {
      return db.transaction(async (tx) => {
        const row = await lockOfOrder(tx, orderId);
        if (!row || row.sellerOrgId !== sellerOrgId || row.status === 'draft')
          throw purchaseOrderNotFound();
        if (row.revision !== revision) throw purchaseOrderChanged();
        return acknowledgeIn(tx, row, 'acknowledge', actor);
      });
    },

    /**
     * P19: the buyer amends what moves no money and no stock (the date wanted, its terms and
     * instructions), while nothing is dispatched: the next revision, which the supplier is asked
     * to acknowledge again. On the revision seen (409 `PURCHASE_ORDER_CHANGED`); a repeat of the
     * same amendment by the same member returns it. 409 `PURCHASE_ORDER_NOT_OPEN`,
     * `PURCHASE_ORDER_DISPATCHED`, `PURCHASE_ORDER_REVISIONS_FULL`; 422 `DATE_INVALID`,
     * `PURCHASE_ORDER_UNCHANGED`.
     */
    async amend(
      orgId: string,
      id: string,
      input: PoAmendment & { revision: number },
      actor: Actor,
    ): Promise<PurchaseOrder> {
      const seen = await get(orgId, id);
      return db.transaction(async (tx) => {
        const order = await store.lock(tx, seen.orderId);
        const row = await lockOfOrder(tx, seen.orderId);
        if (!row || row.buyerOrgId !== orgId || row.status === 'draft')
          throw purchaseOrderNotFound();
        const latest = await bodyAt(tx, row.id, row.revision);
        const { body, changed: fields } = amendedBody(latest.body, input);
        // A retry of the amendment just written: the same member, the same terms.
        if (
          input.revision === row.revision - 1 &&
          latest.kind === 'amended' &&
          latest.createdBy === actor.id &&
          fields.length === 0
        ) {
          return row;
        }
        if (row.status !== 'issued') {
          throw new AppError('PURCHASE_ORDER_NOT_OPEN', 409, 'A cancelled order is not amended.');
        }
        if (input.revision !== row.revision) throw purchaseOrderChanged();
        if (!PO_OUTSTANDING.includes(order.status)) {
          throw new AppError(
            'PURCHASE_ORDER_DISPATCHED',
            409,
            'Its goods are dispatched: only an order not yet dispatched is amended.',
          );
        }
        if (fields.length === 0) {
          throw new AppError('PURCHASE_ORDER_UNCHANGED', 422, 'The amendment changes nothing.');
        }
        if (fields.includes('wantedBy') && body.wantedBy && body.wantedBy < istDate(clock.now())) {
          throw new AppError('DATE_INVALID', 422, 'The date wanted is today or later.');
        }
        if (row.revision >= settings.at(PURCHASE_ORDER_REVISIONS)) {
          throw new AppError(
            'PURCHASE_ORDER_REVISIONS_FULL',
            409,
            'This purchase order has as many revisions as one may have.',
          );
        }
        const amended = await revise(tx, row, { kind: 'amended', body, changed: fields }, actor);
        // The fulfilment order shows the supplier the same date.
        if (fields.includes('wantedBy')) {
          await store.patch(
            tx,
            order,
            actor,
            'commerce.materials_order.wanted_by_amended',
            { wantedBy: body.wantedBy },
            { purchaseOrderId: row.id, revision: amended.revision },
          );
        }
        await audit(tx, actor, 'commerce.purchase_order.amended', aggregate(row.id), {
          revision: amended.revision,
          changed: fields,
        });
        return amended;
      });
    },

    /**
     * P19: what the buyer's cancellation acts on: the purchase order at the revision seen, and its
     * fulfilment order, which the order core then cancels and refunds by its own rules (writing
     * this one's last revision through `cancelled`). One already cancelled is returned as it is.
     */
    async forCancel(
      orgId: string,
      id: string,
      revision: number,
    ): Promise<{ order: PurchaseOrder; orderId: string; done: boolean }> {
      const row = await get(orgId, id);
      if (row.status === 'cancelled') return { order: row, orderId: row.orderId, done: true };
      if (row.revision !== revision) throw purchaseOrderChanged();
      return { order: row, orderId: row.orderId, done: false };
    },
  };
}

export type PurchaseOrders = ReturnType<typeof createPurchaseOrders>;
/** What the order core tells a purchase order of (checkouts.ts, seller-orders.ts). */
export type PurchaseOrderHooks = Pick<
  PurchaseOrders,
  'placed' | 'paid' | 'lapsed' | 'accepted' | 'cancelled'
>;
