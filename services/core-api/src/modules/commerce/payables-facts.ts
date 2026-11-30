// What contractor reports read of a buying business's payables (docs/design/contractor-reports.md
// §4.5, FG-28): its outside orders (FG-23) with their confirmed invoices, credit notes and live
// payments, with each supplier's name and Udyam number; and its open supplier-credit entries
// (TD-17) on platform orders. Computed from Commerce's rows on each call; nothing here writes.
import { istDate } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { commerceSupplierDocuments } from './schema-matching';
import {
  commerceOutsidePayments,
  commerceOutsidePurchaseOrders,
  commerceOutsideSuppliers,
} from './schema-outside-purchases';
import {
  commerceSupplierCreditAccounts,
  commerceSupplierCreditEntries,
} from './schema-supplier-credit';

export interface OutsidePayable {
  orderId: string;
  orderNumber: string;
  supplier: { id: string; name: string; udyam: string | null };
  invoices: { id: string; number: string; on: string; totalPaise: bigint }[];
  /** Credit notes' totals, with GST. */
  creditNotesPaise: bigint;
  /** Live payments with the TDS withheld on them. */
  paidPaise: bigint;
}

export interface CreditPayable {
  entryId: string;
  orderId: string;
  supplierOrgId: string;
  /** Delivered in full, else the day the order was placed on credit. */
  on: string;
  dueOn: string | null;
  outstandingPaise: bigint;
}

export async function payablesFacts(
  db: Db,
  orgId: string,
): Promise<{ outside: OutsidePayable[]; credit: CreditPayable[] }> {
  const op = commerceOutsidePurchaseOrders;
  const [orders, entries] = await Promise.all([
    db
      .select({ order: op, supplier: commerceOutsideSuppliers })
      .from(op)
      .innerJoin(commerceOutsideSuppliers, eq(commerceOutsideSuppliers.id, op.supplierId))
      .where(and(eq(op.buyerOrgId, orgId), inArray(op.status, ['issued', 'closed']))),
    db
      .select({
        entry: commerceSupplierCreditEntries,
        supplierOrgId: commerceSupplierCreditAccounts.supplierOrgId,
      })
      .from(commerceSupplierCreditEntries)
      .innerJoin(
        commerceSupplierCreditAccounts,
        eq(commerceSupplierCreditAccounts.id, commerceSupplierCreditEntries.accountId),
      )
      .where(
        and(
          eq(commerceSupplierCreditAccounts.buyerOrgId, orgId),
          eq(commerceSupplierCreditEntries.status, 'open'),
        ),
      ),
  ]);
  const ids = orders.map((o) => o.order.id);
  const sd = commerceSupplierDocuments;
  const pay = commerceOutsidePayments;
  const [docs, payments] = ids.length
    ? await Promise.all([
        db
          .select({
            id: sd.id,
            poId: sd.outsidePoId,
            kind: sd.kind,
            number: sd.number,
            issuedOn: sd.issuedOn,
            totalPaise: sd.totalPaise,
          })
          .from(sd)
          .where(
            and(
              inArray(sd.outsidePoId, ids),
              eq(sd.status, 'confirmed'),
              isNotNull(sd.outsidePoId),
            ),
          ),
        db
          .select({
            poId: pay.purchaseOrderId,
            amountPaise: pay.amountPaise,
            tdsPaise: pay.tdsPaise,
          })
          .from(pay)
          .where(and(inArray(pay.purchaseOrderId, ids), eq(pay.status, 'recorded'))),
      ])
    : [[], []];
  return {
    outside: orders.map(({ order, supplier }) => {
      const own = docs.filter((d) => d.poId === order.id);
      return {
        orderId: order.id,
        orderNumber: order.number ?? order.id,
        supplier: { id: supplier.id, name: supplier.name, udyam: supplier.udyam },
        invoices: own
          .filter((d) => d.kind === 'invoice')
          .map((d) => ({ id: d.id, number: d.number, on: d.issuedOn, totalPaise: d.totalPaise })),
        creditNotesPaise: own
          .filter((d) => d.kind === 'credit_note')
          .reduce((s, d) => s + d.totalPaise, 0n),
        paidPaise: payments
          .filter((p) => p.poId === order.id)
          .reduce((s, p) => s + p.amountPaise + p.tdsPaise, 0n),
      };
    }),
    credit: entries.map(({ entry, supplierOrgId }) => ({
      entryId: entry.id,
      orderId: entry.orderId,
      supplierOrgId,
      on: entry.deliveredOn ?? istDate(entry.createdAt),
      dueOn: entry.dueOn,
      outstandingPaise: entry.amountPaise - entry.reversedPaise - entry.paidPaise,
    })),
  };
}
