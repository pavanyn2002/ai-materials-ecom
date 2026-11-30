// Where a BOQ's ordered rows stand (docs/design/purchasing.md P18; need-by.md §7; plan TD-06):
// for each row a paid seller order of the business bought (boq-lineage.ts B8), the purchase order
// that records it, with its progress and the supplier's promised date; and, the other way, the
// need-by date of the rows an order buys (need-by.md N1), which the order takes as its date wanted.
// Read only; nothing here changes a row or an order.
import type { Db, Tx } from '@platform/outbox';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { ORDERED_STATUSES } from './boq-source-rules';
import { progressOf, type PoProgress, type PurchaseOrderStatus } from './purchase-order-rules';
import type { OrderLine, OrderStatus } from './rules';
import { commerceBoqSchedules, commerceNeedDates } from './schema-schedules';

/** What a BOQ's row shows of the purchase order that bought it. */
export interface RowOrder {
  purchaseOrderId: string;
  number: string;
  progress: PoProgress;
  promisedDate: string | null;
}

interface Found {
  row_no: number | string;
  id: string;
  number: string;
  po_status: PurchaseOrderStatus;
  revision: number;
  acknowledged_revision: number | null;
  order_status: OrderStatus;
  dispatched_at: Date | string | null;
  delivered_at: Date | string | null;
  promised_date: string | null;
}

const at = (value: Date | string | null) => (value ? new Date(value) : null);

/**
 * The business's purchase orders over the BOQ's rows, by row: those a paid order counts as
 * ordered (B8), the latest issued first, so a row bought twice shows its latest order.
 */
export async function purchaseOrdersOfRows(
  db: Db,
  buyerOrgId: string,
  boqId: string,
): Promise<Map<number, RowOrder>> {
  const statuses = sql.join(
    ORDERED_STATUSES.map((s) => sql`${s}`),
    sql`, `,
  );
  const result = await db.execute(
    sql`select distinct on ((s->>'rowNo')::int) (s->>'rowNo')::int as "row_no",
        p."id", p."number", p."status" as "po_status", p."revision", p."acknowledged_revision",
        o."status" as "order_status", o."dispatched_at", o."delivered_at", o."promised_date"
      from "commerce_purchase_orders" p
      join "materials_orders" o on o."id" = p."order_id"
      cross join lateral jsonb_array_elements(o."lines") l
      cross join lateral jsonb_array_elements(coalesce(l->'sources', '[]'::jsonb)) s
      where p."buyer_org_id" = ${buyerOrgId} and p."status" <> 'draft'
        and o."status" in (${statuses}) and s->>'boqId' = ${boqId}
      order by (s->>'rowNo')::int, p."issued_at" desc, p."id" desc`,
  );
  const out = new Map<number, RowOrder>();
  for (const r of result.rows as unknown as Found[]) {
    out.set(Number(r.row_no), {
      purchaseOrderId: r.id,
      number: r.number,
      progress: progressOf(
        {
          status: r.po_status,
          revision: r.revision,
          acknowledgedRevision: r.acknowledged_revision,
        },
        {
          status: r.order_status,
          dispatchedAt: at(r.dispatched_at),
          deliveredAt: at(r.delivered_at),
        },
      ),
      promisedDate: r.promised_date,
    });
  }
  return out;
}

/**
 * The earliest need-by date, from `today` on, of the business's BOQ rows these order lines buy
 * (B8's lineage; need-by.md N1); null when they buy none with a date. A date already past is not
 * taken: the buyer says a new one by amending. Only the business's own schedules are read.
 */
export async function needByOfLines(
  exec: Db | Tx,
  buyerOrgId: string,
  lines: readonly Pick<OrderLine, 'sources'>[],
  today: string,
): Promise<string | null> {
  const bought = new Set(
    lines.flatMap((l) => (l.sources ?? []).map((s) => `${s.boqId}:${s.rowNo}`)),
  );
  if (bought.size === 0) return null;
  const boqIds = [...new Set([...bought].map((key) => key.slice(0, key.lastIndexOf(':'))))];
  const n = commerceNeedDates;
  const dated = await exec
    .select({ boqId: n.boqId, rowNo: n.rowNo, needBy: n.needBy })
    .from(n)
    .innerJoin(commerceBoqSchedules, eq(commerceBoqSchedules.boqId, n.boqId))
    .where(
      and(
        eq(commerceBoqSchedules.buyerOrgId, buyerOrgId),
        inArray(n.boqId, boqIds),
        gte(n.needBy, today),
      ),
    );
  const dates = dated.filter((d) => bought.has(`${d.boqId}:${d.rowNo}`)).map((d) => d.needBy);
  return dates.sort()[0] ?? null;
}
