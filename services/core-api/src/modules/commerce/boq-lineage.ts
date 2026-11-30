// A BOQ's rows on their way to an order (docs/design/boq.md B8; TD-02, the TD-01 audit §2.2 item
// 2): which cart line carries which rows (`commerce_cart_sources`), the lines' rows as checkout
// freezes them into order lines (`OrderLine.sources`), and each row's progress (in the cart, or
// in a paid order), which the cart's batches skip (§4, B5).
//
// The invariant (B8): a cart line holds at least its sources' units. A BOQ's add sets the line to
// its sources' sum; a row leaving a line (held back, matched again, left out) takes its units with
// it; the buyer's own change below the sum trims the newest sources (B10), and units above it are
// the buyer's own, without a source. Every change runs under the customer's cart lock.
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { BoqOwner } from './boq-owners';
import { ORDERED_STATUSES, type BoqLineSource, type RowProgress } from './boq-source-rules';
import { commerceCartSources } from './schema-boqs';
import { commerceCartLines } from './schema-marketplace';
import { commerceRfqLineSources, commerceRfqs } from './schema-rfqs';

type Exec = Db | Tx;

/**
 * B8: one customer's cart changes in turn (a BOQ's add, the buyer's own edit), so a line's units
 * and its sources never drift. Held to the end of the caller's transaction.
 */
export const lockCart = (tx: Tx, customerId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.cart:${customerId}`}))`);

/** Each cart line's BOQ rows, by line id, in BOQ and row order (B8). */
export async function sourcesOfLines(
  exec: Exec,
  lineIds: readonly string[],
): Promise<Map<string, BoqLineSource[]>> {
  if (lineIds.length === 0) return new Map();
  const rows = await exec
    .select()
    .from(commerceCartSources)
    .where(inArray(commerceCartSources.cartLineId, [...lineIds]))
    .orderBy(commerceCartSources.boqId, commerceCartSources.rowNo);
  const out = new Map<string, BoqLineSource[]>();
  for (const r of rows) {
    const source = { boqId: r.boqId, rowNo: r.rowNo, quantity: r.quantity };
    out.set(r.cartLineId, [...(out.get(r.cartLineId) ?? []), source]);
  }
  return out;
}

/** The units a line's sources ask for. */
export async function sumOnLine(tx: Tx, cartLineId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`coalesce(sum(${commerceCartSources.quantity}), 0)::int` })
    .from(commerceCartSources)
    .where(eq(commerceCartSources.cartLineId, cartLineId));
  return row?.n ?? 0;
}

/** A line's units less `units`; a line left with none leaves the cart (its units were the rows'). */
async function takeUnits(tx: Tx, cartLineId: string, units: number, now: Date): Promise<void> {
  const [line] = await tx
    .select({ quantity: commerceCartLines.quantity })
    .from(commerceCartLines)
    .where(eq(commerceCartLines.id, cartLineId));
  if (!line) return;
  const left = line.quantity - units;
  if (left <= 0) {
    await tx.delete(commerceCartLines).where(eq(commerceCartLines.id, cartLineId));
    return;
  }
  await tx
    .update(commerceCartLines)
    .set({ quantity: left, updatedAt: now })
    .where(eq(commerceCartLines.id, cartLineId));
}

/**
 * B8: these rows out of the cart's lineage, each line they leave losing their units. On
 * `keepLineId` (the line the caller is about to set) only the sources go: the caller sets its units.
 */
export async function releaseRows(
  tx: Tx,
  boqId: string,
  rowNos: readonly number[],
  now: Date,
  keepLineId?: string,
): Promise<void> {
  if (rowNos.length === 0) return;
  const which = and(
    eq(commerceCartSources.boqId, boqId),
    inArray(commerceCartSources.rowNo, [...rowNos]),
  );
  const gone = await tx.delete(commerceCartSources).where(which).returning();
  const byLine = new Map<string, number>();
  for (const s of gone) {
    if (s.cartLineId === keepLineId) continue;
    byLine.set(s.cartLineId, (byLine.get(s.cartLineId) ?? 0) + s.quantity);
  }
  for (const [lineId, units] of byLine) await takeUnits(tx, lineId, units, now);
}

/** B8: these rows now on `cartLineId`; the caller released them first, so none is on two lines. */
export async function placeRows(
  tx: Tx,
  boqId: string,
  cartLineId: string,
  rows: readonly { rowNo: number; quantity: number }[],
  now: Date,
): Promise<void> {
  if (rows.length === 0) return;
  await tx.insert(commerceCartSources).values(
    rows.map((r) => ({
      boqId,
      rowNo: r.rowNo,
      cartLineId,
      quantity: r.quantity,
      createdAt: now,
    })),
  );
}

/**
 * B10: the buyer set a line below its sources' units: the newest sources give way first (the
 * latest BOQ add, its last rows), each down to what still fits, so the sum never exceeds the line.
 */
export async function trimLineSources(tx: Tx, cartLineId: string, quantity: number) {
  const rows = await tx
    .select()
    .from(commerceCartSources)
    .where(eq(commerceCartSources.cartLineId, cartLineId))
    .orderBy(
      desc(commerceCartSources.createdAt),
      desc(commerceCartSources.boqId),
      desc(commerceCartSources.rowNo),
    );
  let excess = rows.reduce((n, r) => n + r.quantity, 0) - quantity;
  for (const r of rows) {
    if (excess <= 0) return;
    const cut = Math.min(excess, r.quantity);
    const key = and(eq(commerceCartSources.boqId, r.boqId), eq(commerceCartSources.rowNo, r.rowNo));
    if (cut === r.quantity) await tx.delete(commerceCartSources).where(key);
    else
      await tx
        .update(commerceCartSources)
        .set({ quantity: r.quantity - cut })
        .where(key);
    excess -= cut;
  }
}

/**
 * B8, P9: whether each of these rows is still on a line of the customer's cart for the same units.
 * A checkout asks under the cart's lock before it freezes them into order lines: a take of a saved
 * purchase, or a BOQ's add, may have moved a row since the cart was read.
 */
export async function stillCarted(
  tx: Tx,
  customerId: string,
  sources: readonly BoqLineSource[],
): Promise<boolean> {
  if (sources.length === 0) return true;
  const held = await tx
    .select({
      boqId: commerceCartSources.boqId,
      rowNo: commerceCartSources.rowNo,
      quantity: commerceCartSources.quantity,
    })
    .from(commerceCartSources)
    .innerJoin(commerceCartLines, eq(commerceCartLines.id, commerceCartSources.cartLineId))
    .where(
      and(
        eq(commerceCartLines.customerId, customerId),
        inArray(commerceCartSources.boqId, [...new Set(sources.map((s) => s.boqId))]),
      ),
    );
  const units = new Map(held.map((h) => [`${h.boqId}:${h.rowNo}`, h.quantity]));
  return sources.every((s) => units.get(`${s.boqId}:${s.rowNo}`) === s.quantity);
}

/** M4: a discarded BOQ's rows leave the cart's lineage; the lines and their units stay. */
export async function dropBoqSources(tx: Tx, boqId: string): Promise<void> {
  await tx.delete(commerceCartSources).where(eq(commerceCartSources.boqId, boqId));
}

/**
 * B11: a business's BOQ is shared by its members, each with their own cart. These rows are on a
 * line of another member's cart: the BOQ's add leaves them there (`in_other_cart`), as only that
 * member's cart lock may change their line.
 */
export async function rowsInOtherCarts(
  tx: Tx,
  boqId: string,
  customerId: string,
): Promise<Set<number>> {
  const rows = await tx
    .select({ rowNo: commerceCartSources.rowNo })
    .from(commerceCartSources)
    .innerJoin(commerceCartLines, eq(commerceCartLines.id, commerceCartSources.cartLineId))
    .where(and(eq(commerceCartSources.boqId, boqId), ne(commerceCartLines.customerId, customerId)));
  return new Set(rows.map((r) => r.rowNo));
}

/**
 * The rows of a BOQ in a seller order that counts as bought (B8, `ORDERED_STATUSES`): the person's
 * own orders, or for a business's BOQ the orders bought for the business (B11).
 */
async function orderedRows(exec: Exec, owner: BoqOwner, boqId: string): Promise<Set<number>> {
  const statuses = sql.join(
    ORDERED_STATUSES.map((s) => sql`${s}`),
    sql`, `,
  );
  const whose =
    owner.kind === 'org'
      ? sql`o."checkout_id" in (select c."id" from "commerce_checkouts" c where c."buyer_org_id" = ${owner.orgId})`
      : sql`o."customer_id" = ${owner.customerId}`;
  const result = await exec.execute(
    sql`select distinct (s->>'rowNo')::int as "row_no"
      from "materials_orders" o
      cross join lateral jsonb_array_elements(o."lines") l
      cross join lateral jsonb_array_elements(coalesce(l->'sources', '[]'::jsonb)) s
      where ${whose} and o."kind" = 'marketplace'
        and o."status" in (${statuses}) and s->>'boqId' = ${boqId}`,
  );
  return new Set((result.rows as { row_no: number | string }[]).map((r) => Number(r.row_no)));
}

/**
 * TD-03: the BOQ's rows asked for in a live RFQ (open, or ordering while its checkout waits for
 * payment). The cart skips them (`in_rfq`) and another RFQ does not ask for them again, so a row is
 * never bought twice by the two ways.
 */
export async function rowsOnLiveRfqs(exec: Exec, boqId: string): Promise<Set<number>> {
  const rows = await exec
    .select({ rowNo: commerceRfqLineSources.rowNo })
    .from(commerceRfqLineSources)
    .innerJoin(commerceRfqs, eq(commerceRfqs.id, commerceRfqLineSources.rfqId))
    .where(
      and(
        eq(commerceRfqLineSources.boqId, boqId),
        inArray(commerceRfqs.status, ['open', 'ordering']),
      ),
    );
  return new Set(rows.map((r) => r.rowNo));
}

/**
 * P9: the rows of these BOQs frozen into a checkout of the business that waits for payment, as
 * `boqId:rowNo`. Their cart line still carries them (B8), so a take leaves them where they are:
 * moved to another cart they would be bought twice, once by each checkout.
 */
export async function rowsBeingPaid(
  exec: Exec,
  orgId: string,
  boqIds: readonly string[],
): Promise<Set<string>> {
  if (boqIds.length === 0) return new Set();
  const ids = sql.join(
    boqIds.map((id) => sql`${id}`),
    sql`, `,
  );
  const result = await exec.execute(
    sql`select distinct s->>'boqId' as "boq_id", (s->>'rowNo')::int as "row_no"
      from "materials_orders" o
      cross join lateral jsonb_array_elements(o."lines") l
      cross join lateral jsonb_array_elements(coalesce(l->'sources', '[]'::jsonb)) s
      where o."kind" = 'marketplace' and o."status" = 'pending_payment'
        and o."checkout_id" in (
          select c."id" from "commerce_checkouts" c where c."buyer_org_id" = ${orgId}
        )
        and s->>'boqId' in (${ids})`,
  );
  return new Set(
    (result.rows as { boq_id: string; row_no: number | string }[]).map(
      (r) => `${r.boq_id}:${Number(r.row_no)}`,
    ),
  );
}

/**
 * B8: each row's progress: `in_cart` while a cart line carries it (also while its checkout waits
 * for payment), else `in_rfq` while a live RFQ asks for it (TD-03), else `ordered` once a paid
 * seller order bought it; rows absent are neither yet.
 */
export async function progressOf(
  exec: Exec,
  owner: BoqOwner,
  boqId: string,
): Promise<Map<number, RowProgress>> {
  const [inCart, ordered, inRfq] = await Promise.all([
    exec
      .select({ rowNo: commerceCartSources.rowNo })
      .from(commerceCartSources)
      .where(eq(commerceCartSources.boqId, boqId)),
    orderedRows(exec, owner, boqId),
    rowsOnLiveRfqs(exec, boqId),
  ]);
  const out = new Map<number, RowProgress>([...ordered].map((n) => [n, 'ordered'] as const));
  for (const rowNo of inRfq) out.set(rowNo, 'in_rfq');
  for (const { rowNo } of inCart) out.set(rowNo, 'in_cart');
  return out;
}
