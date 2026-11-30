// Off-platform purchases' shared reads (docs/design/off-platform-purchases.md O-R1, O-B1, O-I2;
// FG-23): an outside order's current receipt versions and what each line received (TD-10's line
// totals), and what its confirmed invoices bill per line, as budgets, the match and the pages
// read them. Read on the caller's connection, so a budget check under the site's lock never asks
// for a second one.
import type { Db, Tx } from '@platform/outbox';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { spreadCharges, type LineInvoiced, type LineReceipt } from './budget-rules';
import { lineTotals, type LineReceived } from './receiving-rules';
import { commerceSupplierDocuments, type SupplierDocument } from './schema-matching';
import {
  commerceOutsidePurchaseOrders,
  commerceOutsideReceipts,
  type OutsidePurchaseOrder,
  type OutsideReceipt,
} from './schema-outside-purchases';

type Exec = Db | Tx;
const po = commerceOutsidePurchaseOrders;
const rc = commerceOutsideReceipts;
const d = commerceSupplierDocuments;

/** O-R1: the versions in force: those no later version replaced. */
export function currentReceipts(rows: readonly OutsideReceipt[]): OutsideReceipt[] {
  const replaced = new Set(rows.map((r) => r.supersedesId).filter((id) => id !== null));
  return rows.filter((r) => !replaced.has(r.id));
}

/** R8: each line's ordered, counted, accepted and open units, from the current receipts. */
export function outsideLineTotals(
  order: Pick<OutsidePurchaseOrder, 'lines'>,
  receipts: readonly OutsideReceipt[],
): LineReceived[] {
  return lineTotals(
    order.lines.map((l) => ({
      lineNo: l.lineNo,
      variantId: l.itemKey,
      unit: l.unit,
      quantity: l.quantity,
    })),
    [],
    true,
    currentReceipts(receipts).map((r) => ({ lines: r.lines, inspections: [] })),
  );
}

/** Every receipt version of these orders. */
export const receiptsOf = (exec: Exec, poIds: readonly string[]) =>
  poIds.length === 0
    ? Promise.resolve([] as OutsideReceipt[])
    : exec
        .select()
        .from(rc)
        .where(inArray(rc.purchaseOrderId, [...poIds]));

/** The confirmed invoices and credit notes of these orders. */
export const confirmedDocumentsOf = (exec: Exec, poIds: readonly string[]) =>
  poIds.length === 0
    ? Promise.resolve([] as SupplierDocument[])
    : exec
        .select()
        .from(d)
        .where(
          and(
            isNotNull(d.outsidePoId),
            inArray(d.outsidePoId, [...poIds]),
            eq(d.status, 'confirmed'),
          ),
        );

/**
 * O-B1: per line (`poId:lineNo`) what its confirmed invoices bill less its credit notes: goods,
 * their GST, and its share of the documents' freight and the freight's GST, spread over the
 * order's lines by their ordered value as an order's own freight is.
 */
export function invoicedByLine(
  order: Pick<OutsidePurchaseOrder, 'id' | 'lines'>,
  documents: readonly SupplierDocument[],
): Map<string, LineInvoiced> {
  const goods = new Map<number, { amount: bigint; tax: bigint }>();
  let freight = 0n;
  let freightTax = 0n;
  for (const doc of documents) {
    const sign = doc.kind === 'credit_note' ? -1n : 1n;
    freight += sign * (doc.freightPaise ?? 0n);
    freightTax += sign * (doc.freightGstPaise ?? 0n);
    for (const l of doc.lines) {
      if (l.lineNo === null) continue;
      const was = goods.get(l.lineNo) ?? { amount: 0n, tax: 0n };
      goods.set(l.lineNo, {
        amount: was.amount + sign * BigInt(l.taxablePaise),
        tax: was.tax + sign * BigInt(l.gstPaise),
      });
    }
  }
  const weights = order.lines.map((l) => ({
    lineNo: l.lineNo,
    amountPaise: BigInt(l.taxablePaise),
  }));
  const net = spreadCharges(weights, freight > 0n ? freight : 0n);
  const tax = spreadCharges(weights, freightTax > 0n ? freightTax : 0n);
  const out = new Map<string, LineInvoiced>();
  if (documents.length === 0) return out;
  for (const line of order.lines) {
    const g = goods.get(line.lineNo) ?? { amount: 0n, tax: 0n };
    out.set(`${order.id}:${line.lineNo}`, {
      amountPaise: g.amount,
      taxPaise: g.tax,
      chargesPaise: net.get(line.lineNo) ?? 0n,
      chargesTaxPaise: tax.get(line.lineNo) ?? 0n,
    });
  }
  return out;
}

/** What budgets read of outside orders (O-B1): received and closed units, and invoiced value. */
export interface OutsideBudgetReads {
  received(exec: Exec, poIds: readonly string[]): Promise<Map<string, LineReceipt>>;
  invoiced(exec: Exec, poIds: readonly string[]): Promise<Map<string, LineInvoiced>>;
}

export const outsideBudgetReads: OutsideBudgetReads = {
  async received(exec, poIds) {
    const out = new Map<string, LineReceipt>();
    if (poIds.length === 0) return out;
    const [orders, receipts] = await Promise.all([
      exec
        .select()
        .from(po)
        .where(inArray(po.id, [...poIds])),
      receiptsOf(exec, poIds),
    ]);
    for (const order of orders) {
      const totals = outsideLineTotals(
        order,
        receipts.filter((r) => r.purchaseOrderId === order.id),
      );
      for (const t of totals) {
        out.set(`${order.id}:${t.lineNo}`, {
          accepted: t.accepted,
          // A closed rest will not come (O-P3): it leaves the commitment, as TD-10's does.
          notShipped: order.status === 'closed' ? Math.max(0, t.ordered - t.accepted) : 0,
        });
      }
    }
    return out;
  },
  async invoiced(exec, poIds) {
    const out = new Map<string, LineInvoiced>();
    if (poIds.length === 0) return out;
    const [orders, documents] = await Promise.all([
      exec
        .select()
        .from(po)
        .where(inArray(po.id, [...poIds])),
      confirmedDocumentsOf(exec, poIds),
    ]);
    for (const order of orders) {
      const mine = documents.filter((doc) => doc.outsidePoId === order.id);
      for (const [key, value] of invoicedByLine(order, mine)) out.set(key, value);
    }
    return out;
  },
};
