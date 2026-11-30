// What a contractor's materials cost each of its projects (docs/design/job-costing.md §4.1, §4.2;
// FG-21), read from Commerce's own rows for job costing:
// - platform purchases: paid checkouts naming the project or bought for one of its sites, less
//   what came back (procurement.md V5), with supplier credit still owed and its due day (TD-17);
// - outside orders (FG-23) for its sites: the order committed, its confirmed invoices less credit
//   notes as actual, its live payments with TDS as paid;
// - site stock moved to or from its sites from elsewhere, and opening stock entered there, at the
//   business's average bought rate of the item (receipt-fed movements' order lines).
// Values are before GST; cash is with GST. Nothing here writes.
import { istDate } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, inArray, isNotNull, or } from 'drizzle-orm';
import { CLAIM_REFUNDED, orderRefund, RETURN_REFUNDED } from './procurement';
import { materialsOrderClaims, materialsOrders } from './schema';
import { commerceCheckouts, commerceReturns } from './schema-marketplace';
import { commerceSupplierDocuments } from './schema-matching';
import { commerceOutsidePayments, commerceOutsidePurchaseOrders } from './schema-outside-purchases';
import { commerceProcurementContexts } from './schema-procurement';
import {
  commerceSiteStock,
  commerceSiteStockMovements,
  commerceSiteStockTransfers,
} from './schema-site-stock';
import { commerceSupplierCreditEntries } from './schema-supplier-credit';

/** One source's cost to one project (job costing's `CostRow`, head materials). */
export interface MaterialCost {
  projectId: string;
  head: 'materials';
  kind: 'platform_purchase' | 'outside_order' | 'stock_move';
  id: string;
  label: string;
  on: string | null;
  committedPaise: bigint;
  actualPaise: bigint;
  committedGstPaise: bigint;
  actualGstPaise: bigint;
  cashPaise: bigint;
  paidPaise: bigint;
  dueOn: string | null;
  dueRule: 'supplier' | null;
  unpriced?: boolean;
}

/** `part × num ÷ den`, half-up; 0 when the denominator is. */
const scale = (part: bigint, num: bigint, den: bigint) =>
  den === 0n ? 0n : (part * num * 2n + den) / (2n * den);

const day = (d: Date | null) => (d ? istDate(d) : null);

const blank = (
  projectId: string,
  kind: MaterialCost['kind'],
  id: string,
  label: string,
  on: string | null,
): MaterialCost => ({
  projectId,
  head: 'materials',
  kind,
  id,
  label,
  on,
  committedPaise: 0n,
  actualPaise: 0n,
  committedGstPaise: 0n,
  actualGstPaise: 0n,
  cashPaise: 0n,
  paidPaise: 0n,
  dueOn: null,
  dueRule: null,
});

/** The business's sites (procurement contexts) that name each of these projects. */
async function sitesOf(db: Db, orgId: string, projectIds: readonly string[]) {
  const pc = commerceProcurementContexts;
  const rows = await db
    .select({ id: pc.id, projectId: pc.projectId })
    .from(pc)
    .where(and(eq(pc.buyerOrgId, orgId), inArray(pc.projectId, [...projectIds])));
  return new Map(rows.map((r) => [r.id, r.projectId!]));
}

/** §4.1: paid platform purchases for the projects, less refunds, with credit still owed. */
async function platformCosts(
  db: Db,
  orgId: string,
  projectIds: readonly string[],
  sites: ReadonlyMap<string, string>,
): Promise<MaterialCost[]> {
  const c = commerceCheckouts;
  const siteIds = [...sites.keys()];
  const paid = await db
    .select({
      id: c.id,
      projectId: c.projectId,
      contextId: c.procurementContextId,
      taxablePaise: c.taxablePaise,
      gstPaise: c.gstPaise,
      levyPaise: c.levyPaise,
      freightPaise: c.freightPaise,
      freightGstPaise: c.freightGstPaise,
      totalPaise: c.totalPaise,
      paidAt: c.paidAt,
    })
    .from(c)
    .where(
      and(
        eq(c.buyerOrgId, orgId),
        eq(c.status, 'paid'),
        siteIds.length
          ? or(inArray(c.projectId, [...projectIds]), inArray(c.procurementContextId, siteIds))
          : inArray(c.projectId, [...projectIds]),
      ),
    );
  if (paid.length === 0) return [];
  const ids = paid.map((p) => p.id);
  const orders = await db
    .select()
    .from(materialsOrders)
    .where(inArray(materialsOrders.checkoutId, ids));
  const orderIds = orders.map((o) => o.id);
  const [claims, returns, credit] = orderIds.length
    ? await Promise.all([
        db
          .select({
            orderId: materialsOrderClaims.orderId,
            refundPaise: materialsOrderClaims.refundPaise,
          })
          .from(materialsOrderClaims)
          .where(
            and(
              inArray(materialsOrderClaims.orderId, orderIds),
              inArray(materialsOrderClaims.status, [...CLAIM_REFUNDED]),
            ),
          ),
        db
          .select({ orderId: commerceReturns.orderId, refundPaise: commerceReturns.refundPaise })
          .from(commerceReturns)
          .where(
            and(
              inArray(commerceReturns.orderId, orderIds),
              eq(commerceReturns.outcome, 'refund'),
              inArray(commerceReturns.status, [...RETURN_REFUNDED]),
            ),
          ),
        db
          .select({
            checkoutId: commerceSupplierCreditEntries.checkoutId,
            amountPaise: commerceSupplierCreditEntries.amountPaise,
            reversedPaise: commerceSupplierCreditEntries.reversedPaise,
            paidPaise: commerceSupplierCreditEntries.paidPaise,
            dueOn: commerceSupplierCreditEntries.dueOn,
          })
          .from(commerceSupplierCreditEntries)
          .where(
            and(
              inArray(commerceSupplierCreditEntries.checkoutId, ids),
              eq(commerceSupplierCreditEntries.status, 'open'),
            ),
          ),
      ])
    : [[], [], []];
  const refunds = [...claims, ...returns];
  return paid.flatMap((p) => {
    const projectId = p.projectId ?? (p.contextId ? sites.get(p.contextId) : undefined);
    if (!projectId) return [];
    const gst = p.gstPaise + p.freightGstPaise;
    const value = p.totalPaise - gst;
    const refund = orders
      .filter((o) => o.checkoutId === p.id)
      .reduce((s, o) => s + orderRefund(o, refunds), 0n);
    const valueBack = scale(refund, value, p.totalPaise);
    const owed = credit
      .filter((e) => e.checkoutId === p.id)
      .reduce((s, e) => s + e.amountPaise - e.reversedPaise - e.paidPaise, 0n);
    const due = credit
      .filter((e) => e.checkoutId === p.id && e.dueOn)
      .map((e) => e.dueOn!)
      .sort()[0];
    const cash = p.totalPaise - refund;
    const row = blank(projectId, 'platform_purchase', p.id, p.id, day(p.paidAt));
    return [
      {
        ...row,
        committedPaise: value - valueBack,
        actualPaise: value - valueBack,
        committedGstPaise: gst - (refund - valueBack),
        actualGstPaise: gst - (refund - valueBack),
        cashPaise: cash,
        paidPaise: cash - owed,
        // Bought on credit: owed until its due day (TD-17); otherwise paid at checkout.
        dueOn: owed > 0n ? (due ?? null) : null,
      },
    ];
  });
}

/** §4.1: outside orders for the projects' sites, issued or closed (FG-23). */
async function outsideCosts(
  db: Db,
  orgId: string,
  sites: ReadonlyMap<string, string>,
): Promise<MaterialCost[]> {
  if (sites.size === 0) return [];
  const op = commerceOutsidePurchaseOrders;
  const orders = await db
    .select()
    .from(op)
    .where(
      and(
        eq(op.buyerOrgId, orgId),
        inArray(op.procurementContextId, [...sites.keys()]),
        inArray(op.status, ['issued', 'closed']),
      ),
    );
  if (orders.length === 0) return [];
  const ids = orders.map((o) => o.id);
  const sd = commerceSupplierDocuments;
  const pay = commerceOutsidePayments;
  const [docs, payments] = await Promise.all([
    db
      .select({
        poId: sd.outsidePoId,
        kind: sd.kind,
        lines: sd.lines,
        freightPaise: sd.freightPaise,
        freightGstPaise: sd.freightGstPaise,
        totalPaise: sd.totalPaise,
        issuedOn: sd.issuedOn,
      })
      .from(sd)
      .where(
        and(inArray(sd.outsidePoId, ids), eq(sd.status, 'confirmed'), isNotNull(sd.outsidePoId)),
      ),
    db
      .select({ poId: pay.purchaseOrderId, amountPaise: pay.amountPaise, tdsPaise: pay.tdsPaise })
      .from(pay)
      .where(and(inArray(pay.purchaseOrderId, ids), eq(pay.status, 'recorded'))),
  ]);
  return orders.map((o) => {
    let value = 0n;
    let gst = 0n;
    let cash = 0n;
    let last: string | null = null;
    for (const d of docs.filter((x) => x.poId === o.id && x.kind !== 'quotation')) {
      const sign = d.kind === 'credit_note' ? -1n : 1n;
      const lineValue =
        d.lines.reduce((s, l) => s + BigInt(l.taxablePaise), 0n) + (d.freightPaise ?? 0n);
      const lineGst =
        d.lines.reduce((s, l) => s + BigInt(l.gstPaise), 0n) + (d.freightGstPaise ?? 0n);
      value += sign * lineValue;
      gst += sign * lineGst;
      cash += sign * d.totalPaise;
      if (d.kind === 'invoice' && (last === null || d.issuedOn > last)) last = d.issuedOn;
    }
    // Closed: what was left was given up, so it commits what the supplier billed (O5).
    const orderValue = o.status === 'closed' ? 0n : o.taxablePaise + o.freightPaise;
    const orderGst = o.status === 'closed' ? 0n : o.gstPaise + o.freightGstPaise;
    const settled = payments
      .filter((p) => p.poId === o.id)
      .reduce((s, p) => s + p.amountPaise + p.tdsPaise, 0n);
    return {
      ...blank(
        sites.get(o.procurementContextId)!,
        'outside_order',
        o.id,
        o.number ?? o.id,
        day(o.issuedAt),
      ),
      // J4: never committing less than it has cost.
      committedPaise: orderValue > value ? orderValue : value,
      actualPaise: value,
      committedGstPaise: orderGst > gst ? orderGst : gst,
      actualGstPaise: gst,
      cashPaise: cash,
      paidPaise: settled,
      // Due after its latest invoice; nothing invoiced is not yet owed (§4.5).
      on: last ?? day(o.issuedAt),
      dueRule: last ? 'supplier' : null,
    };
  });
}

/** §4.2: a receipt-fed line's rate per unit before GST, from the order line that fed it. */
async function averageRates(db: Db, orgId: string, itemKeys: readonly string[]) {
  if (itemKeys.length === 0) return new Map<string, { value: bigint; units: bigint }>();
  const m = commerceSiteStockMovements;
  const b = commerceSiteStock;
  const fed = await db
    .select({
      variantId: b.variantId,
      quantity: m.quantity,
      orderId: m.orderId,
      outsidePoId: m.outsidePoId,
      lineNo: m.lineNo,
    })
    .from(m)
    .innerJoin(b, eq(b.id, m.balanceId))
    .where(
      and(
        eq(m.buyerOrgId, orgId),
        eq(m.kind, 'receipt'),
        inArray(b.variantId, [...itemKeys]),
        isNotNull(m.lineNo),
      ),
    );
  const orderIds = [...new Set(fed.flatMap((f) => (f.orderId ? [f.orderId] : [])))];
  const outsideIds = [...new Set(fed.flatMap((f) => (f.outsidePoId ? [f.outsidePoId] : [])))];
  const [platform, outside] = await Promise.all([
    orderIds.length
      ? db
          .select({ id: materialsOrders.id, lines: materialsOrders.lines })
          .from(materialsOrders)
          .where(inArray(materialsOrders.id, orderIds))
      : [],
    outsideIds.length
      ? db
          .select({
            id: commerceOutsidePurchaseOrders.id,
            lines: commerceOutsidePurchaseOrders.lines,
          })
          .from(commerceOutsidePurchaseOrders)
          .where(inArray(commerceOutsidePurchaseOrders.id, outsideIds))
      : [],
  ]);
  const rateOf = (f: (typeof fed)[number]): { num: bigint; den: bigint } | null => {
    if (f.orderId) {
      const line = platform
        .find((o) => o.id === f.orderId)
        ?.lines.find((l) => l.lineNo === f.lineNo);
      return line && line.quantity > 0
        ? { num: BigInt(line.taxablePaise), den: BigInt(line.quantity) }
        : null;
    }
    const line = outside
      .find((o) => o.id === f.outsidePoId)
      ?.lines.find((l) => l.lineNo === f.lineNo);
    return line ? { num: BigInt(line.ratePaise), den: 1n } : null;
  };
  const out = new Map<string, { value: bigint; units: bigint }>();
  for (const f of fed) {
    const rate = rateOf(f);
    if (!rate || f.quantity <= 0) continue;
    const was = out.get(f.variantId) ?? { value: 0n, units: 0n };
    // Σ units × rate, kept as a fraction per line: value in paise × den folded in half-up.
    const value = scale(BigInt(f.quantity), rate.num, rate.den);
    out.set(f.variantId, { value: was.value + value, units: was.units + BigInt(f.quantity) });
  }
  return out;
}

/** §4.2: stock moved to or from the projects' sites from elsewhere, and opening stock there. */
async function stockCosts(
  db: Db,
  orgId: string,
  sites: ReadonlyMap<string, string>,
): Promise<MaterialCost[]> {
  if (sites.size === 0) return [];
  const m = commerceSiteStockMovements;
  const b = commerceSiteStock;
  const tr = commerceSiteStockTransfers;
  const moves = await db
    .select({
      id: m.id,
      kind: m.kind,
      contextId: m.contextId,
      quantity: m.quantity,
      occurredAt: m.occurredAt,
      variantId: b.variantId,
      name: b.name,
      fromContextId: tr.fromContextId,
      toContextId: tr.toContextId,
    })
    .from(m)
    .innerJoin(b, eq(b.id, m.balanceId))
    .leftJoin(tr, eq(tr.id, m.transferId))
    .where(
      and(
        eq(m.buyerOrgId, orgId),
        inArray(m.contextId, [...sites.keys()]),
        inArray(m.kind, ['transfer_in', 'transfer_delivered', 'opening']),
      ),
    );
  // A move between two sites of the same project is not a cost to it (J8).
  const counted = moves.flatMap((mv) => {
    const project = sites.get(mv.contextId)!;
    if (mv.kind === 'opening') return [{ ...mv, project, sign: 1n }];
    const other = mv.kind === 'transfer_in' ? mv.fromContextId : mv.toContextId;
    if (other && sites.get(other) === project) return [];
    return [{ ...mv, project, sign: mv.kind === 'transfer_in' ? 1n : -1n }];
  });
  const rates = await averageRates(db, orgId, [...new Set(counted.map((c) => c.variantId))]);
  return counted.map((mv) => {
    const rate = rates.get(mv.variantId);
    const value = rate ? mv.sign * scale(BigInt(mv.quantity), rate.value, rate.units) : 0n;
    const words = mv.kind === 'opening' ? 'Opening stock' : mv.sign > 0n ? 'Moved in' : 'Moved out';
    return {
      ...blank(
        mv.project,
        'stock_move',
        mv.id,
        `${words}: ${mv.quantity} × ${mv.name}`,
        day(mv.occurredAt),
      ),
      committedPaise: value,
      actualPaise: value,
      ...(rate ? {} : { unpriced: true }),
    };
  });
}

/** Every materials source of these projects for the buying business (§4.1, §4.2). */
export async function jobMaterialCosts(
  db: Db,
  orgId: string,
  projectIds: readonly string[],
): Promise<MaterialCost[]> {
  if (projectIds.length === 0) return [];
  const sites = await sitesOf(db, orgId, projectIds);
  const [platform, outside, stock] = await Promise.all([
    platformCosts(db, orgId, projectIds, sites),
    outsideCosts(db, orgId, sites),
    stockCosts(db, orgId, sites),
  ]);
  return [...platform, ...outside, ...stock];
}
