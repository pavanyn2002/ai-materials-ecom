// Monthly trade statements (docs/design/trade-extras.md E2, §6, §7): every goods invoice and
// credit note Payments issued in an IST month for a business's paid checkouts, with totals and by
// client. Goods invoices name the buyer's user, so the statement starts here: the business's
// paid checkouts, their seller orders' invoices and credit notes (cancellations', returns' and
// claims'), then those of them Payments issued in the month. Computed each time; Payments down
// answers 503 and nothing is kept as money.
import { auditLog } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { renderWithFallback, type TemplateItem } from '@platform/templating/documents';
import { and, desc, eq, gt, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import type { InvoiceMoney, OrderInvoices } from './ports';
import { materialsOrderClaims, materialsOrders } from './schema';
import { commerceCheckouts, commerceReturns } from './schema-marketplace';
import { commerceOrderDebitNotes } from './schema-debit-notes';
import { commerceSupplierDocuments } from './schema-matching';
import {
  commerceOutsidePurchaseOrders,
  commerceOutsideSuppliers,
} from './schema-outside-purchases';
import {
  byClient,
  istMonthBounds,
  monthDays,
  outsideStatementTotals,
  statementTotals,
  type OutsideStatementTotals,
  type StatementDocument,
  type StatementTotals,
} from './statement-rules';
import { statementVariables, TRADE_STATEMENT_DOCUMENT } from './statement-document';
import type { Actor, OrderStore } from './store';

/** One document of the month, with the order it belongs to and the buyer's labels (E1). */
export interface StatementEntry extends StatementDocument {
  invoiceId: string;
  number: string;
  issuedAt: Date;
  orderId: string;
  checkoutId: string;
  sellerOrgId: string;
  sellerName: string;
  clientLabel: string | null;
  projectLabel: string | null;
}

/** FG-23 (O-V1): a confirmed outside invoice or credit note of the month, marked as outside. */
export interface OutsideStatementEntry {
  documentId: string;
  kind: 'invoice' | 'credit_note';
  number: string;
  issuedOn: string;
  purchaseOrderId: string;
  purchaseOrderNumber: string | null;
  supplierName: string;
  taxablePaise: bigint;
  gstPaise: bigint;
  totalPaise: bigint;
}

export interface TradeStatement {
  orgId: string;
  month: string;
  /** The business as its invoices name it (T3), from its latest paid checkout. */
  legalName: string | null;
  gstin: string | null;
  documents: StatementEntry[];
  totals: StatementTotals;
  byClient: ReturnType<typeof byClient<StatementEntry>>;
  /** O-V1: the outside suppliers' documents dated in the month, apart from the platform's. */
  outside: { documents: OutsideStatementEntry[]; totals: OutsideStatementTotals };
}

/** A template in force for a document kind (Customise's `pick`), or null. */
export type StatementTemplate = (
  kind: string,
  where: { state: string | null; language: string },
  at: Date,
) => TemplateItem<unknown> | null;

/** Media's document pipeline (as Payments' invoices use it), in the caller's transaction. */
export type RequestStatementPdf = (
  html: string,
  orgId: string,
  requestedBy: string,
  tx: Tx,
) => Promise<string>;

const REQUESTED = 'commerce.trade_statement.requested';
/** A month's PDF asked again within this is the one already asked (or rendering); after, anew. */
const PDF_REUSE_MS = 10 * 60_000;

/**
 * E2: each goods document a business's paid checkouts before `before` could have, by document id,
 * with its order, checkout and the buyer the checkout froze; and the latest buyer. GSTR-2B
 * reconciliation reads the same (gstr2b-reconciliation.md G-B1).
 */
export async function buyerDocumentCandidates(db: Db, orgId: string, before: Date) {
  const orders = await db
    .select({
      orderId: materialsOrders.id,
      invoiceId: materialsOrders.invoiceId,
      creditNoteId: materialsOrders.creditNoteId,
      sellerOrgId: materialsOrders.sellerOrgId,
      checkoutId: commerceCheckouts.id,
      clientLabel: commerceCheckouts.clientLabel,
      projectLabel: commerceCheckouts.projectLabel,
      buyer: commerceCheckouts.buyer,
      paidAt: commerceCheckouts.paidAt,
    })
    .from(materialsOrders)
    .innerJoin(commerceCheckouts, eq(materialsOrders.checkoutId, commerceCheckouts.id))
    .where(
      and(
        eq(commerceCheckouts.buyerOrgId, orgId),
        eq(commerceCheckouts.status, 'paid'),
        lt(commerceCheckouts.paidAt, before),
        isNotNull(materialsOrders.invoiceId),
      ),
    );
  const ids = orders.map((o) => o.orderId);
  const [returned, claimed, debited] =
    ids.length === 0
      ? [[], [], []]
      : await Promise.all([
          db
            .select({ orderId: commerceReturns.orderId, id: commerceReturns.creditNoteId })
            .from(commerceReturns)
            .where(
              and(inArray(commerceReturns.orderId, ids), isNotNull(commerceReturns.creditNoteId)),
            ),
          db
            .select({
              orderId: materialsOrderClaims.orderId,
              id: materialsOrderClaims.creditNoteId,
            })
            .from(materialsOrderClaims)
            .where(
              and(
                inArray(materialsOrderClaims.orderId, ids),
                isNotNull(materialsOrderClaims.creditNoteId),
              ),
            ),
          // FG-05: each issued debit note for a price increase (gst-documents.md §3).
          db
            .select({
              orderId: commerceOrderDebitNotes.orderId,
              id: commerceOrderDebitNotes.invoiceId,
            })
            .from(commerceOrderDebitNotes)
            .where(
              and(
                inArray(commerceOrderDebitNotes.orderId, ids),
                isNotNull(commerceOrderDebitNotes.invoiceId),
              ),
            ),
        ]);
  const byOrder = new Map(orders.map((o) => [o.orderId, o]));
  const byDocument = new Map<string, (typeof orders)[number]>();
  for (const o of orders) {
    for (const id of [o.invoiceId, o.creditNoteId]) if (id) byDocument.set(id, o);
  }
  for (const r of [...returned, ...claimed, ...debited]) {
    const order = byOrder.get(r.orderId);
    if (order && r.id) byDocument.set(r.id, order);
  }
  // The business as its latest paid checkout's invoices name it (T3).
  const latest = [...orders].sort(
    (a, b) => (b.paidAt?.getTime() ?? 0) - (a.paidAt?.getTime() ?? 0),
  )[0];
  return { byDocument, buyer: latest?.buyer ?? null };
}

export function createTradeStatements(deps: {
  db: Db;
  clock: Clock;
  store: OrderStore;
  invoices: OrderInvoices;
  names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
  /** Media: the statuses of PDFs asked earlier. */
  files: (ids: readonly string[]) => Promise<Map<string, { status: string }>>;
  requestPdf?: RequestStatementPdf | undefined;
  /**
   * Customise: the `statement.trade` template in force (adaptability.md §6.4, R3-30) for the
   * business's state; null or unset: the shipped one.
   */
  documentTemplate?: StatementTemplate | undefined;
}) {
  const { db, clock, store, invoices } = deps;

  /** The month's PDF asked within the last few minutes, unless its render failed. */
  async function recentPdf(exec: Db | Tx, orgId: string, month: string) {
    const [row] = await exec
      .select({ mediaId: sql<string>`${auditLog.after}->>'mediaId'` })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.aggregateType, 'org'),
          eq(auditLog.aggregateId, orgId),
          eq(auditLog.action, REQUESTED),
          sql`${auditLog.after}->>'month' = ${month}`,
          gt(auditLog.createdAt, new Date(clock.now().getTime() - PDF_REUSE_MS)),
        ),
      )
      // Ids are monotonic: the newest of rows written in the same instant.
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(1);
    if (!row) return null;
    const status = (await deps.files([row.mediaId])).get(row.mediaId)?.status;
    return status === 'rendering' || status === 'ready' ? row.mediaId : null;
  }

  const candidates = (orgId: string, before: Date) => buyerDocumentCandidates(db, orgId, before);

  /** O-V1: the business's confirmed outside documents dated in the month, oldest first. */
  async function outsideOf(orgId: string, month: string) {
    const days = monthDays(month);
    const d = commerceSupplierDocuments;
    const op = commerceOutsidePurchaseOrders;
    const os = commerceOutsideSuppliers;
    const rows = await db
      .select({
        id: d.id,
        kind: d.kind,
        number: d.number,
        issuedOn: d.issuedOn,
        lines: d.lines,
        freightPaise: d.freightPaise,
        freightGstPaise: d.freightGstPaise,
        totalPaise: d.totalPaise,
        poId: op.id,
        poNumber: op.number,
        supplierName: os.name,
      })
      .from(d)
      .innerJoin(op, eq(op.id, d.outsidePoId))
      .innerJoin(os, eq(os.id, op.supplierId))
      .where(
        and(
          eq(d.buyerOrgId, orgId),
          eq(op.buyerOrgId, orgId),
          eq(d.status, 'confirmed'),
          inArray(d.kind, ['invoice', 'credit_note']),
          gte(d.issuedOn, days.from),
          lt(d.issuedOn, days.to),
        ),
      )
      .orderBy(d.issuedOn, d.number)
      .limit(1000);
    const documents: OutsideStatementEntry[] = rows.map((r) => {
      const taxable =
        r.lines.reduce((sum, l) => sum + BigInt(l.taxablePaise), 0n) + (r.freightPaise ?? 0n);
      const gst =
        r.lines.reduce((sum, l) => sum + BigInt(l.gstPaise), 0n) + (r.freightGstPaise ?? 0n);
      return {
        documentId: r.id,
        kind: r.kind === 'credit_note' ? 'credit_note' : 'invoice',
        number: r.number,
        issuedOn: r.issuedOn,
        purchaseOrderId: r.poId,
        purchaseOrderNumber: r.poNumber,
        supplierName: r.supplierName,
        taxablePaise: taxable,
        gstPaise: gst,
        totalPaise: r.totalPaise,
      };
    });
    return { documents, totals: outsideStatementTotals(documents) };
  }

  async function statement(orgId: string, month: string): Promise<TradeStatement> {
    const { from, to } = istMonthBounds(month);
    const { byDocument, buyer } = await candidates(orgId, to);
    const docs: InvoiceMoney[] =
      byDocument.size > 0 ? await invoices.byIds([...byDocument.keys()], { from, to }) : [];
    const kept = docs.filter(
      (d) =>
        (d.kind === 'supply' || d.kind === 'credit_note' || d.kind === 'debit_note') &&
        d.issuedAt.getTime() >= from.getTime() &&
        d.issuedAt.getTime() < to.getTime() &&
        byDocument.has(d.id),
    );
    const names = await deps.names([
      ...new Set(kept.map((d) => byDocument.get(d.id)!.sellerOrgId)),
    ]);
    const documents: StatementEntry[] = kept
      .map((d) => {
        const order = byDocument.get(d.id)!;
        return {
          invoiceId: d.id,
          number: d.number,
          kind: d.kind as StatementEntry['kind'],
          issuedAt: d.issuedAt,
          orderId: order.orderId,
          checkoutId: order.checkoutId,
          sellerOrgId: order.sellerOrgId,
          sellerName: names.get(order.sellerOrgId) ?? 'The seller',
          clientLabel: order.clientLabel,
          projectLabel: order.projectLabel,
          taxablePaise: d.taxablePaise,
          cgstPaise: d.cgstPaise,
          sgstPaise: d.sgstPaise,
          igstPaise: d.igstPaise,
          totalPaise: d.totalPaise,
        };
      })
      .sort(
        (a, b) => a.issuedAt.getTime() - b.issuedAt.getTime() || a.number.localeCompare(b.number),
      );
    return {
      orgId,
      month,
      legalName: buyer?.legalName ?? null,
      gstin: buyer?.gstin ?? null,
      documents,
      totals: statementTotals(documents),
      byClient: byClient(documents),
      outside: await outsideOf(orgId, month),
    };
  }

  return {
    statement,

    /**
     * E2: the month's statement as a PDF the business's owners read; answers its media id. Asked
     * again within minutes, the same request answers (one per org and month at a time); the
     * request and its audit row commit together.
     */
    async document(orgId: string, month: string, actor: Actor): Promise<string> {
      const requestPdf = deps.requestPdf;
      if (!requestPdf) {
        throw new AppError('DOCUMENTS_UNAVAILABLE', 503, 'Documents are unavailable; try again.');
      }
      const recent = await recentPdf(db, orgId, month);
      if (recent) return recent;
      const s = await statement(orgId, month);
      return db.transaction(async (tx) => {
        const key = `commerce.trade_statement:${orgId}:${month}`;
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
        const raced = await recentPdf(tx, orgId, month);
        if (raced) return raced;
        const template =
          deps.documentTemplate?.(
            TRADE_STATEMENT_DOCUMENT.kind,
            { state: s.gstin?.slice(0, 2) ?? null, language: 'en' },
            clock.now(),
          ) ?? null;
        const document = renderWithFallback(TRADE_STATEMENT_DOCUMENT, template, {
          ...statementVariables(s),
        });
        const mediaId = await requestPdf(document.html, orgId, actor.id, tx);
        // The template it was printed with (A3): a statement is computed each time, so its
        // audit row is where the PDF's template is kept.
        await store.audit(
          tx,
          actor,
          REQUESTED,
          { type: 'org', id: orgId },
          {
            month,
            documents: s.documents.length,
            mediaId,
            ...(document.ref ? { template: document.ref } : {}),
            ...(document.fallback ? { templateRefused: document.fallback.code } : {}),
          },
        );
        return mediaId;
      });
    },
  };
}

export type TradeStatements = ReturnType<typeof createTradeStatements>;
