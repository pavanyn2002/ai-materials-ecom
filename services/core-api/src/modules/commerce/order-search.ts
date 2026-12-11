// A business's orders, searched (docs/design/purchasing.md §9.3): each seller order of the
// business's checkouts with its purchase order's number, its site, its supplier, where it stands,
// its dates and whether its payout is held. Read only. The business is always the caller's: every
// query starts from `commerce_checkouts.buyer_org_id`, so another business's order is never
// reached by its id, its purchase order's number, its site or its supplier.
import { AppError } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { OrderStatus } from './rules';
import { materialsOrders } from './schema';
import { commerceCheckouts } from './schema-marketplace';
import { commerceInvoiceMatches } from './schema-matching';
import { commerceProcurementContexts } from './schema-procurement';
import { commercePurchaseOrders } from './schema-purchase-orders';
import { commerceOrderReceiving } from './schema-receiving';

/** Rows a page when none is asked for, and the most a page may hold. */
export const ORDER_SEARCH_PAGE = 25;
export const ORDER_SEARCH_MAX_PAGE = 100;

/** Why an order's payout is held: the invoice match (M10) or receiving's dispute (R10). */
export const ORDER_HOLD_REASONS = ['invoice_mismatch', 'receiving_dispute'] as const;
export type OrderHoldReason = (typeof ORDER_HOLD_REASONS)[number];

export interface OrderSearchFilter {
  /** The business's site (a procurement context). */
  siteId?: string | undefined;
  statuses?: readonly OrderStatus[] | undefined;
  /** When the order was placed: from, and up to but not including. */
  createdFrom?: Date | undefined;
  createdBefore?: Date | undefined;
  /** The delivery date expected (the supplier's promise, else the date wanted), both inclusive. */
  expectedFrom?: string | undefined;
  expectedTo?: string | undefined;
  supplierOrgId?: string | undefined;
  categoryId?: string | undefined;
  variantId?: string | undefined;
  /** Part of a line's description or SKU. */
  material?: string | undefined;
  /** Part of the purchase order's number, or an order's id exactly. */
  q?: string | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}

export interface OrderSearchRow {
  orderId: string;
  checkoutId: string;
  purchaseOrderId: string | null;
  purchaseOrderNumber: string | null;
  site: { id: string; name: string } | null;
  supplier: { orgId: string; legalName: string | null };
  status: OrderStatus;
  lineCount: number;
  /** The goods and the freight with GST (paise). */
  totalPaise: bigint;
  createdAt: Date;
  wantedBy: string | null;
  promisedDate: string | null;
  dispatchedAt: Date | null;
  deliveredAt: Date | null;
  hold: { reason: OrderHoldReason; findings: string[] } | null;
}

const o = materialsOrders;
const c = commerceCheckouts;
const p = commercePurchaseOrders;
const x = commerceProcurementContexts;
const m = commerceInvoiceMatches;
const g = commerceOrderReceiving;

/** `%` and `_` are the caller's own characters, never wildcards. */
const part = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

export const cursorInvalid = () =>
  new AppError('CURSOR_INVALID', 400, 'Use the cursor from the last page.');

/** The last row's `createdAt|id`, as the next page's cursor. */
export const orderCursorOf = (row: Pick<OrderSearchRow, 'createdAt' | 'orderId'>) =>
  `${row.createdAt.toISOString()}|${row.orderId}`;

export function parseOrderCursor(cursor: string): { before: Date; id: string } {
  const [at, id, ...rest] = cursor.split('|');
  const before = new Date(at ?? '');
  if (Number.isNaN(before.getTime()) || !id || rest.length > 0) throw cursorInvalid();
  return { before, id };
}

/** The codes of the findings that hold the payout: blocking, not overridden. */
const blockingCodes = (
  findings: readonly { code: string; blocks: boolean; overridden: unknown }[],
) => [...new Set(findings.filter((f) => f.blocks && f.overridden === null).map((f) => f.code))];

export type OrderSearch = ReturnType<typeof createOrderSearch>;

export function createOrderSearch(deps: { db: Db }) {
  const { db } = deps;
  return {
    /**
     * The business's orders, the latest placed first; `next` is the cursor of the page after, null
     * on the last. Every filter narrows within the business; none widens beyond it.
     */
    async search(
      buyerOrgId: string,
      filter: OrderSearchFilter = {},
    ): Promise<{ orders: OrderSearchRow[]; next: string | null }> {
      const size = Math.min(Math.max(filter.limit ?? ORDER_SEARCH_PAGE, 1), ORDER_SEARCH_MAX_PAGE);
      const expected = sql`coalesce(${o.promisedDate}, ${o.wantedBy})`;
      const q = filter.q?.trim();
      const material = filter.material?.trim();
      const conditions: (SQL | undefined)[] = [
        eq(c.buyerOrgId, buyerOrgId),
        eq(o.kind, 'marketplace'),
        filter.siteId ? eq(c.procurementContextId, filter.siteId) : undefined,
        filter.statuses?.length ? inArray(o.status, [...filter.statuses]) : undefined,
        filter.createdFrom ? sql`${o.createdAt} >= ${filter.createdFrom}` : undefined,
        filter.createdBefore ? sql`${o.createdAt} < ${filter.createdBefore}` : undefined,
        filter.expectedFrom ? sql`${expected} >= ${filter.expectedFrom}::date` : undefined,
        filter.expectedTo ? sql`${expected} <= ${filter.expectedTo}::date` : undefined,
        filter.supplierOrgId ? eq(o.sellerOrgId, filter.supplierOrgId) : undefined,
        filter.categoryId
          ? sql`${o.lines} @> ${JSON.stringify([{ categoryId: filter.categoryId }])}::jsonb`
          : undefined,
        filter.variantId
          ? sql`${o.lines} @> ${JSON.stringify([{ variantId: filter.variantId }])}::jsonb`
          : undefined,
        material
          ? sql`exists (select 1 from jsonb_array_elements(${o.lines}) as line where line->>'description' ilike ${part(material)} or line->>'sku' ilike ${part(material)})`
          : undefined,
        q ? or(ilike(p.number, part(q)), eq(o.id, q)) : undefined,
      ];
      if (filter.cursor) {
        const { before, id } = parseOrderCursor(filter.cursor);
        conditions.push(sql`(${o.createdAt}, ${o.id}) < (${before}, ${id})`);
      }
      const rows = await db
        .select({
          orderId: o.id,
          checkoutId: c.id,
          purchaseOrderId: p.id,
          purchaseOrderNumber: p.number,
          placement: p.placement,
          siteId: x.id,
          siteName: x.name,
          sellerOrgId: o.sellerOrgId,
          status: o.status,
          lineCount: sql<number>`jsonb_array_length(${o.lines})`.mapWith(Number),
          amountPaise: o.amountPaise,
          freightPaise: o.freightPaise,
          freightGstPaise: o.freightGstPaise,
          createdAt: o.createdAt,
          wantedBy: o.wantedBy,
          promisedDate: o.promisedDate,
          dispatchedAt: o.dispatchedAt,
          deliveredAt: o.deliveredAt,
          matchHolds: m.holdsPayout,
          findings: m.findings,
          disputeOpen: g.disputeOpen,
        })
        .from(o)
        .innerJoin(c, eq(c.id, o.checkoutId))
        .leftJoin(p, eq(p.orderId, o.id))
        // A site is the business's own: one of another business is never named.
        .leftJoin(x, and(eq(x.id, c.procurementContextId), eq(x.buyerOrgId, buyerOrgId)))
        .leftJoin(m, eq(m.orderId, o.id))
        .leftJoin(g, eq(g.orderId, o.id))
        .where(and(...conditions))
        .orderBy(desc(o.createdAt), desc(o.id))
        .limit(size + 1);
      const orders = rows.slice(0, size).map((row): OrderSearchRow => {
        const hold: OrderSearchRow['hold'] = row.matchHolds
          ? { reason: 'invoice_mismatch', findings: blockingCodes(row.findings ?? []) }
          : row.disputeOpen
            ? { reason: 'receiving_dispute', findings: [] }
            : null;
        return {
          orderId: row.orderId,
          checkoutId: row.checkoutId,
          purchaseOrderId: row.purchaseOrderId,
          purchaseOrderNumber: row.purchaseOrderNumber,
          site: row.siteId && row.siteName ? { id: row.siteId, name: row.siteName } : null,
          supplier: {
            orgId: row.sellerOrgId,
            legalName: row.placement?.supplier.legalName ?? null,
          },
          status: row.status,
          lineCount: row.lineCount,
          totalPaise: row.amountPaise + row.freightPaise + row.freightGstPaise,
          createdAt: row.createdAt,
          wantedBy: row.wantedBy,
          promisedDate: row.promisedDate,
          dispatchedAt: row.dispatchedAt,
          deliveredAt: row.deliveredAt,
          hold,
        };
      });
      const last = orders.at(-1);
      return { orders, next: rows.length > size && last ? orderCursorOf(last) : null };
    },
  };
}
