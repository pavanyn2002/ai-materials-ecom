// A buyer's returns in one list, editing an unpaid personal order and the payment receipt
// (docs/design/buyer-extras.md DL1–DL7; FG-13). Reads and the receipt's PDF request; the edit's
// give-up, pricing and commit are the route's, through the checkout's own paths.
import { auditLog, writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import type { TemplateItem } from '@platform/templating/documents';
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { editBlocker, type EditableLine, type EditBlocker } from './checkout-edit-rules';
import { fullHoldPaise, type OrderBalances } from './order-balances';
import {
  PAYMENT_RECEIPT_DOCUMENT,
  receiptDocument,
  type ReceiptEntry,
  type ReceiptMethod,
} from './payment-receipt-document';
import { contributionOf } from './rules';
import { materialsOrders, type MaterialsOrder } from './schema';
import { commerceReturns, type Checkout } from './schema-marketplace';
import { commerceSharedTrips } from './schema-shared-transport';
import { commerceOrderTransport } from './schema-transport';
import type { Actor } from './store';

/** DL1: at most this many returns in the buyer's list. */
export const RETURNS_LIST_LIMIT = 200;
/** DL7: a receipt asked again within this is the one already asked (or rendering). */
const RECEIPT_REUSE_MS = 10 * 60_000;
const RECEIPT_REQUESTED = 'commerce.receipt.requested';

export interface DirectLeftoverDeps {
  db: Db;
  clock: Clock;
  balances: Pick<OrderBalances, 'ofOrders'>;
  /** Sellers' names. */
  names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
  /** Media's state of files (a receipt reused only while rendering or ready). */
  files: (ids: readonly string[]) => Promise<Map<string, { status: string }>>;
  /** Media's document pipeline: the buyer's own PDF, in the caller's transaction. */
  requestPdf?:
    ((html: string, userId: string, requestedBy: string, tx: Tx) => Promise<string>) | undefined;
  /** The receipt's template in force (adaptability.md §6.4); the shipped one when none. */
  template?:
    | ((
        kind: string,
        where: { state: string | null; language: string },
        at: Date,
      ) => TemplateItem<unknown> | null)
    | undefined;
  issuer: { name: string; legalName: string; gstin: string; address: string };
}

export interface EditView {
  editable: boolean;
  reason: EditBlocker | null;
  lines: (EditableLine & {
    sellerName: string;
    description: string;
    unitPricePaise: bigint;
    totalPaise: bigint;
  })[];
}

export function createBuyerExtras(deps: DirectLeftoverDeps) {
  const { db, clock } = deps;

  async function ordersOf(checkoutId: string): Promise<MaterialsOrder[]> {
    return db
      .select()
      .from(materialsOrders)
      .where(eq(materialsOrders.checkoutId, checkoutId))
      .orderBy(materialsOrders.createdAt, materialsOrders.id);
  }

  /** DL2: why the checkout cannot be edited, or null. */
  async function blockerOf(checkout: Checkout, orders: readonly MaterialsOrder[]) {
    const ids = orders.map((o) => o.id);
    const [balances, transport, trips] = await Promise.all([
      deps.balances.ofOrders(ids),
      ids.length === 0
        ? []
        : db
            .select({ id: commerceOrderTransport.orderId })
            .from(commerceOrderTransport)
            .where(inArray(commerceOrderTransport.orderId, ids)),
      db
        .select({ id: commerceSharedTrips.id })
        .from(commerceSharedTrips)
        .where(eq(commerceSharedTrips.checkoutId, checkout.id)),
    ]);
    return editBlocker({
      status: checkout.status,
      buyerOrgId: checkout.buyerOrgId,
      procurementContextId: checkout.procurementContextId,
      projectId: checkout.projectId,
      rfqId: checkout.rfqId,
      callOffId: checkout.callOffId,
      payWith: checkout.payWith,
      hasEmiPlan: checkout.emiPlan !== null,
      installationPaise: checkout.installationPaise,
      hasDeposit: balances.size > 0,
      hasSamples: orders.some((o) => o.sample || o.lines.some((l) => l.sample)),
      hasBoqRows: orders.some((o) => o.lines.some((l) => (l.sources?.length ?? 0) > 0)),
      hasTransportChoice: transport.length > 0 || trips.length > 0,
    });
  }

  return {
    /** DL1: the buyer's own returns and shortfall credits, newest first, with their orders. */
    async buyerReturns(customerId: string) {
      const rows = await db
        .select({
          ret: commerceReturns,
          checkoutId: materialsOrders.checkoutId,
          sellerOrgId: materialsOrders.sellerOrgId,
        })
        .from(commerceReturns)
        .innerJoin(materialsOrders, eq(materialsOrders.id, commerceReturns.orderId))
        .where(
          and(
            eq(commerceReturns.customerId, customerId),
            eq(materialsOrders.customerId, customerId),
            eq(materialsOrders.kind, 'marketplace'),
            inArray(commerceReturns.kind, ['return', 'shortfall']),
          ),
        )
        .orderBy(desc(commerceReturns.createdAt), desc(commerceReturns.id))
        .limit(RETURNS_LIST_LIMIT);
      const names = await deps.names([...new Set(rows.map((r) => r.sellerOrgId))]);
      return rows.map((r) => ({
        ...r,
        sellerName: names.get(r.sellerOrgId) ?? 'The seller',
        units: r.ret.lines.reduce((sum, l) => sum + l.quantity, 0),
      }));
    },

    /** DL2: whether the checkout may be edited, and its goods lines as they stand. */
    async editView(checkout: Checkout): Promise<EditView> {
      const orders = await ordersOf(checkout.id);
      const reason = await blockerOf(checkout, orders);
      const names = await deps.names([...new Set(orders.map((o) => o.sellerOrgId))]);
      return {
        editable: reason === null,
        reason,
        lines: orders.flatMap((o) =>
          o.lines
            .filter((l) => !l.sample)
            .map((l) => ({
              orderId: o.id,
              lineNo: l.lineNo,
              variantId: l.variantId,
              offerId: l.priceItemId,
              quantity: l.quantity,
              sellerName: names.get(o.sellerOrgId) ?? 'The seller',
              description: l.description,
              unitPricePaise: BigInt(l.unitPricePaise),
              totalPaise: BigInt(l.totalPaise),
            })),
        ),
      };
    },

    /** DL6, DL7: the receipt's PDF for a paid checkout, the buyer's own; its media id. */
    async receipt(checkout: Checkout, actor: Actor): Promise<string> {
      const requestPdf = deps.requestPdf;
      if (!requestPdf) {
        throw new AppError('DOCUMENTS_UNAVAILABLE', 503, 'Documents are unavailable; try again.');
      }
      const method = checkout.payWith as ReceiptMethod | 'supplier_credit';
      if (checkout.status !== 'paid' || !checkout.paidAt || method === 'supplier_credit') {
        throw new AppError('NOTHING_PAID', 409, 'There is no payment on this order to receipt.');
      }
      const recent = async (exec: Db | Tx) => {
        const [row] = await exec
          .select({ mediaId: sql<string>`${auditLog.after}->>'mediaId'` })
          .from(auditLog)
          .where(
            and(
              eq(auditLog.aggregateType, 'commerce_checkout'),
              eq(auditLog.aggregateId, checkout.id),
              eq(auditLog.action, RECEIPT_REQUESTED),
              gt(auditLog.createdAt, new Date(clock.now().getTime() - RECEIPT_REUSE_MS)),
            ),
          )
          .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
          .limit(1);
        if (!row) return null;
        const status = (await deps.files([row.mediaId])).get(row.mediaId)?.status;
        return status === 'rendering' || status === 'ready' ? row.mediaId : null;
      };
      const again = await recent(db);
      if (again) return again;
      const orders = (await ordersOf(checkout.id)).filter((o) => o.status !== 'pending_payment');
      const [balances, names] = await Promise.all([
        deps.balances.ofOrders(orders.map((o) => o.id)),
        deps.names([...new Set(orders.map((o) => o.sellerOrgId))]),
      ]);
      const entries: ReceiptEntry[] = [];
      for (const o of orders) {
        const sellerName = names.get(o.sellerOrgId) ?? 'The seller';
        const balance = balances.get(o.id);
        entries.push({
          orderId: o.id,
          sellerName,
          kind: 'checkout',
          // The buyer's money: the deposit, or the hold less {Brand}'s promotion share.
          amountPaise: balance ? balance.depositPaise : fullHoldPaise(o) - contributionOf(o.lines),
          paidAt: checkout.paidAt,
        });
        if (balance?.status === 'paid' && balance.paidAt) {
          entries.push({
            orderId: o.id,
            sellerName,
            kind: 'balance',
            amountPaise: balance.balancePaise,
            paidAt: balance.paidAt,
          });
        }
      }
      return db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`commerce.receipt:${checkout.id}`}))`,
        );
        const raced = await recent(tx);
        if (raced) return raced;
        const now = clock.now();
        const template =
          deps.template?.(
            PAYMENT_RECEIPT_DOCUMENT.kind,
            { state: checkout.siteStateCode, language: 'en' },
            now,
          ) ?? null;
        const document = receiptDocument(
          {
            checkoutId: checkout.id,
            paymentRef: checkout.intentId,
            method,
            issuer: deps.issuer,
            payer: checkout.delivery.contactName,
            city: checkout.city,
            issuedAt: now,
            entries,
          },
          template,
        );
        const mediaId = await requestPdf(document.html, checkout.customerId, actor.id, tx);
        await writeAudit(
          tx,
          {
            actor: { type: actor.type, id: actor.id },
            action: RECEIPT_REQUESTED,
            aggregate: { type: 'commerce_checkout', id: checkout.id },
            after: {
              mediaId,
              entries: entries.length,
              ...(document.ref ? { template: document.ref } : {}),
              ...(document.fallback ? { templateRefused: document.fallback.code } : {}),
            },
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
        return mediaId;
      });
    },
  };
}

export type BuyerExtras = ReturnType<typeof createBuyerExtras>;
