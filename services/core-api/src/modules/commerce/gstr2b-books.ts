// The books a GSTR-2B is matched against (docs/design/gstr2b-reconciliation.md G-B1; FG-29): a
// business's confirmed purchase documents with a supplier GSTIN dated in a window: the platform
// orders' invoices and credit notes Payments issued in suppliers' names for its paid checkouts
// bought under this GSTIN (the trade statement's candidates), its outside suppliers' confirmed
// invoices and credit notes (FG-23), and the supplier documents it recorded on platform orders
// (TD-15). Read each time; Payments down answers 503 and nothing is kept.
import type { Db } from '@platform/outbox';
import { and, eq, gte, inArray, isNotNull, lt, or } from 'drizzle-orm';
import type { BookDocument, Gstr2bDocType } from './gstr2b-rules';
import { istDay } from './gstr2b-rules';
import type { OrderInvoices } from './ports';
import { commerceSupplierDocuments } from './schema-matching';
import {
  commerceOutsidePurchaseOrders,
  commerceOutsideSuppliers,
} from './schema-outside-purchases';
import { buyerDocumentCandidates } from './statements';

const IST_MS = 330 * 60_000;
/** Documents read from one source for one window, at most. */
const SOURCE_LIMIT = 20_000;

/** The first instant of an IST day. */
const istStart = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - IST_MS);

const KINDS: Record<string, Gstr2bDocType> = {
  supply: 'invoice',
  invoice: 'invoice',
  credit_note: 'credit_note',
  debit_note: 'debit_note',
};

export interface Books {
  books: BookDocument[];
  /** Documents of the window without a supplier GSTIN: not expected in any 2B. */
  unregistered: number;
  /** Platform documents of checkouts bought without this GSTIN: not this registration's. */
  otherRegistration: number;
}

export async function booksOf(
  deps: { db: Db; invoices: Pick<OrderInvoices, 'byIds'> },
  orgId: string,
  gstin: string,
  window: { from: string; to: string },
): Promise<Books> {
  const { db, invoices } = deps;
  const books: BookDocument[] = [];
  let unregistered = 0;
  let otherRegistration = 0;

  // (1) Platform orders' documents, issued by Payments in the suppliers' names.
  const from = istStart(window.from);
  const to = istStart(window.to);
  const { byDocument } = await buyerDocumentCandidates(db, orgId, to);
  const issued =
    byDocument.size > 0 ? await invoices.byIds([...byDocument.keys()], { from, to }) : [];
  for (const doc of issued) {
    const docType = KINDS[doc.kind];
    const order = byDocument.get(doc.id);
    if (!docType || !order || doc.issuedAt < from || doc.issuedAt >= to) continue;
    if (order.buyer?.gstin !== gstin) {
      otherRegistration += 1;
      continue;
    }
    if (!doc.issuerGstin) {
      unregistered += 1;
      continue;
    }
    books.push({
      source: 'platform',
      id: doc.id,
      docType,
      supplierGstin: doc.issuerGstin,
      supplierName: doc.issuerName ?? null,
      number: doc.number,
      docDate: istDay(doc.issuedAt),
      taxablePaise: doc.taxablePaise,
      taxPaise: doc.cgstPaise + doc.sgstPaise + doc.igstPaise,
      orderId: order.orderId,
      purchaseOrderId: null,
    });
  }

  // (2) and (3): the supplier documents the business confirmed, outside orders' and platform's.
  const d = commerceSupplierDocuments;
  const op = commerceOutsidePurchaseOrders;
  const os = commerceOutsideSuppliers;
  const rows = await db
    .select({
      id: d.id,
      kind: d.kind,
      number: d.number,
      issuedOn: d.issuedOn,
      supplierGstin: d.supplierGstin,
      supplierName: d.supplierName,
      lines: d.lines,
      freightPaise: d.freightPaise,
      freightGstPaise: d.freightGstPaise,
      orderId: d.orderId,
      outsidePoId: d.outsidePoId,
      outsideGstin: os.gstin,
      outsideName: os.name,
    })
    .from(d)
    .leftJoin(op, and(eq(op.id, d.outsidePoId), eq(op.buyerOrgId, orgId)))
    .leftJoin(os, eq(os.id, op.supplierId))
    .where(
      and(
        eq(d.buyerOrgId, orgId),
        eq(d.status, 'confirmed'),
        inArray(d.kind, ['invoice', 'credit_note']),
        gte(d.issuedOn, window.from),
        lt(d.issuedOn, window.to),
        or(isNotNull(d.orderId), isNotNull(op.id)),
      ),
    )
    .orderBy(d.issuedOn, d.id)
    .limit(SOURCE_LIMIT);
  for (const r of rows) {
    const outside = r.outsidePoId !== null;
    const supplierGstin = r.supplierGstin ?? (outside ? r.outsideGstin : null);
    if (!supplierGstin) {
      unregistered += 1;
      continue;
    }
    books.push({
      source: outside ? 'outside' : 'recorded',
      id: r.id,
      docType: r.kind === 'credit_note' ? 'credit_note' : 'invoice',
      supplierGstin,
      supplierName: r.supplierName ?? (outside ? r.outsideName : null),
      number: r.number,
      docDate: r.issuedOn,
      taxablePaise:
        r.lines.reduce((sum, l) => sum + BigInt(l.taxablePaise), 0n) + (r.freightPaise ?? 0n),
      taxPaise:
        r.lines.reduce((sum, l) => sum + BigInt(l.gstPaise), 0n) + (r.freightGstPaise ?? 0n),
      orderId: r.orderId,
      purchaseOrderId: r.outsidePoId,
    });
  }
  return { books, unregistered, otherRegistration };
}
