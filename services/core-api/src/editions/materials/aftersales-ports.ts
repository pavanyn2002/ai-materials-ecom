// Materials' side of the warranty wallet and service requests (warranties.md §6;
// src/aftersales-ports.ts puts the sides together): Commerce's deliveries, refunded returns and an
// order line's papers for the daily reconciliation and the wallet, and its warranty returns.
import type { Db } from '@platform/outbox';
import { and, asc, eq, gt, gte, inArray, or, type AnyColumn } from 'drizzle-orm';
import type { Actor as AftersalesActor } from '../../modules/aftersales';
import {
  commerceReturns,
  materialsOrders,
  type OrderInvoices,
  type Returns,
} from '../../modules/commerce';
import type { createMediaService } from '../../modules/media';
import type { MaterialsReaders } from '../readers';

/** After a (time, id) cursor, for paging oldest first. */
const keyset = (at: AnyColumn, id: AnyColumn, after: { at: Date; id: string }) =>
  or(gt(at, after.at), and(eq(at, after.at), gt(id, after.id)));

/** The goods invoice and its credit and debit notes (FG-05), as the order's own page lists them. */
const ORDER_PAPERS = new Set(['supply', 'credit_note', 'debit_note']);

/** Commerce's actor: always someone (a seller's member, or Ops). */
const commerceActor = (a: AftersalesActor) => ({
  type: a.type === 'staff' ? ('staff' as const) : ('user' as const),
  id: a.id ?? 'system',
  requestId: a.requestId,
});

export function materialsAftersales(deps: {
  db: Db;
  media: ReturnType<typeof createMediaService>;
  invoices: OrderInvoices;
  returns: () => Returns;
}): MaterialsReaders['aftersales'] {
  const { db, media, invoices } = deps;
  return {
    wallet: {
      // The daily reconciliation's reads (W1, W5), oldest first by (time, id).
      async recentDeliveries(since, after, limit) {
        return db
          .select()
          .from(materialsOrders)
          .where(
            and(
              gte(materialsOrders.deliveredAt, since),
              eq(materialsOrders.sample, false),
              after ? keyset(materialsOrders.deliveredAt, materialsOrders.id, after) : undefined,
            ),
          )
          .orderBy(asc(materialsOrders.deliveredAt), asc(materialsOrders.id))
          .limit(limit);
      },

      async recentReturns(since, after, limit) {
        const rows = await db
          .select({ ret: commerceReturns, order: materialsOrders })
          .from(commerceReturns)
          .innerJoin(materialsOrders, eq(materialsOrders.id, commerceReturns.orderId))
          .where(
            and(
              eq(commerceReturns.outcome, 'refund'),
              inArray(commerceReturns.status, ['refunding', 'refunded']),
              gte(commerceReturns.refundRequestedAt, since),
              after
                ? keyset(commerceReturns.refundRequestedAt, commerceReturns.id, after)
                : undefined,
            ),
          )
          .orderBy(asc(commerceReturns.refundRequestedAt), asc(commerceReturns.id))
          .limit(limit);
        return rows.map(({ ret, order }) => ({
          id: ret.id,
          at: ret.refundRequestedAt!,
          order,
          lines: ret.lines,
        }));
      },
      async sourceFacts(source) {
        if (source.kind !== 'order_line') return { invoices: [], checkoutId: null };
        const [order] = await db
          .select({
            holdId: materialsOrders.holdId,
            invoiceId: materialsOrders.invoiceId,
            checkoutId: materialsOrders.checkoutId,
          })
          .from(materialsOrders)
          .where(eq(materialsOrders.id, source.id));
        const checkoutId = order?.checkoutId ?? null;
        if (!order?.invoiceId) return { invoices: [], checkoutId };
        const papers = (await invoices.forHold(order.holdId)).filter((i) =>
          ORDER_PAPERS.has(i.kind),
        );
        const links = await media.urlsOf(
          papers.flatMap((i) => (i.documentMediaId ? [i.documentMediaId] : [])),
        );
        const out = papers.map((i) => ({
          id: i.id,
          number: i.number,
          kind: i.kind,
          totalPaise: i.totalPaise,
          issuedAt: i.issuedAt,
          document: i.documentMediaId
            ? { id: i.documentMediaId, url: links.get(i.documentMediaId)?.url ?? null }
            : null,
        }));
        return { invoices: out, checkoutId };
      },
    },
    requests: {
      async openWarrantyReturn(input, actor) {
        const { orderId, ...request } = input;
        const ret = await deps.returns().requestWarranty(orderId, request, commerceActor(actor));
        return { id: ret.id };
      },
      withdrawWarrantyReturn: (requestId, actor) =>
        deps.returns().withdrawWarranty(requestId, commerceActor(actor)),
      async returnStatuses(ids) {
        if (ids.length === 0) return new Map();
        const rows = await db
          .select({ id: commerceReturns.id, status: commerceReturns.status })
          .from(commerceReturns)
          .where(inArray(commerceReturns.id, [...ids]));
        return new Map(rows.map((r) => [r.id, r.status]));
      },
      async orderedQuantity(orderId, lineNo) {
        const [order] = await db
          .select({ lines: materialsOrders.lines })
          .from(materialsOrders)
          .where(eq(materialsOrders.id, orderId));
        return order?.lines.find((l) => l.lineNo === lineNo)?.quantity;
      },
    },
  };
}
