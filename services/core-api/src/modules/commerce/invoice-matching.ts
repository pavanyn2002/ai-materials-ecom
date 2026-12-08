// Invoice, purchase order and receipt matching (docs/design/invoice-matching.md; plan TD-15):
// for each seller order bought under a purchase order, what was ordered (the revision in force),
// received (TD-10's receipts, less what TD-11 took back) and invoiced (Payments' issued goods
// invoice less its credit notes, and the supplier's own confirmed documents), compared line by
// line. The views work the findings out as things stand and change nothing (I1); the check keeps
// them with their first sight, holds the supplier's payout through receiving's own dispute while a
// blocking finding stands (M10), opens and clears Ops' `invoice_mismatch` exception, and an
// override covers one finding for the figures it was decided on (M11). Nothing here issues a
// document or moves money but receiving's hold.
import { AppError, newId, type Clock } from '@platform/kernel';
import { InvoiceMatchHoldChangedV1 } from '@platform/contracts';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, eq, gte, inArray, isNull, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import {
  carryForward,
  counted,
  findingsNote,
  findingsOf,
  financialYearOf,
  latestSeenOf,
  outcomeOf,
  receiptDue,
  receivedByLine,
  netByLine,
  reconciledWith,
  type Finding,
  type FindingCode,
  type MatchDocument,
  type MatchInput,
  type MatchStatus,
  type OverrideFact,
  type OverrideSide,
  type Remedy,
  type StoredFinding,
} from './invoice-match-rules';
import {
  BLOCKING_CHECKS,
  FREIGHT_TOLERANCE_PAISE,
  HOLDS_PAYOUT,
  MATCH_CHECK_DAYS,
  MATCH_GRACE_MINUTES,
  MATCHING_ENABLED,
  OVERRIDE_BY_SETTING,
  PRICE_TOLERANCE_BPS,
  PRICE_TOLERANCE_PAISE,
  QUANTITY_TOLERANCE,
  RECEIPT_WAIT_DAYS,
  TAX_TOLERANCE_PAISE,
} from './matching-settings';
import type { OrderExceptions } from './order-exceptions';
import type { OrderInvoice, OrderInvoices, OrderPayments } from './ports';
import type { PoLine, PoRevisionBody } from './purchase-order-rules';
import type { LineReceived } from './receiving-rules';
import { returnedUnitsOf } from './return-units';
import { materialsOrders, type MaterialsOrder } from './schema';
import { commerceOrderExceptions } from './schema-fulfilment';
import {
  commerceInvoiceMatches,
  commerceMatchOverrides,
  commerceSupplierDocuments,
  type InvoiceMatchRow,
  type MatchOverride,
  type SupplierDocument,
} from './schema-matching';
import { commercePurchaseOrderRevisions, commercePurchaseOrders } from './schema-purchase-orders';
import { commerceGoodsReceipts } from './schema-receiving';
import type { Actor, OrderStore } from './store';
import type { DocumentPlace } from './supplier-documents';

const KIND = 'invoice_mismatch' as const;
/** Orders the sweep matches a pass, and how soon one matched is looked at again. */
const SWEEP_BATCH = 50;
const RECHECK_AFTER_MS = 15 * 60_000;
const DAY_MS = 86_400_000;
/** Postgres' unique violation: an override decided twice at once. */
const UNIQUE = '23505';
const pgCode = (error: unknown): string | undefined => {
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  return typeof e?.code === 'string'
    ? e.code
    : typeof e?.cause?.code === 'string'
      ? e.cause.code
      : undefined;
};
const noOrder = () => new AppError('NOT_FOUND', 404, 'No such order.');
const decided = () =>
  new AppError('OVERRIDE_DECIDED', 409, 'This finding was overridden already for these figures.');

/** The purchase order of a seller order, as matching reads it. */
export interface MatchPurchaseOrder {
  id: string;
  number: string | null;
  buyerOrgId: string;
  sellerOrgId: string;
  revision: number;
  lines: PoLine[];
  freight: { paise: bigint; gstPaise: bigint };
}

/** One line's three legs as shown (M2). */
export interface MatchLine {
  lineNo: number;
  description: string;
  unit: string;
  ordered: number;
  unitPricePaise: bigint;
  accepted: number;
  held: number;
  returned: number;
  /** What the match counts as received (M5). */
  received: number;
  /** Invoiced less credited per set; null when the set has no document. */
  issued: number | null;
  supplier: number | null;
}

export interface IssuedDocument {
  id: string;
  number: string;
  kind: string;
  totalPaise: bigint;
  issuedAt: Date;
  documentMediaId: string | null;
}

export interface CapturedDocument {
  document: SupplierDocument;
  /** M7: the issued invoice it is, or another tax invoice for the same supply. */
  reconciled: 'reconciled' | 'conflict' | null;
  /** A link to its file for whoever may see the order (I7). */
  fileUrl: string | null;
}

export interface MatchView {
  orderId: string;
  purchaseOrder: { id: string; number: string | null; revision: number } | null;
  status: MatchStatus;
  remedy: Remedy;
  /** The hold in force: the latest check's (M10). */
  holdsPayout: boolean;
  released: boolean;
  checkedAt: Date | null;
  lines: MatchLine[];
  issued: IssuedDocument[];
  documents: CapturedDocument[];
  findings: StoredFinding[];
  overrides: MatchOverride[];
}

interface Facts {
  order: MaterialsOrder;
  po: MatchPurchaseOrder | null;
  enabled: boolean;
  totals: LineReceived[];
  returned: Map<number, number>;
  receiptRecorded: boolean;
  invoices: OrderInvoice[];
  documents: SupplierDocument[];
  duplicates: Map<string, string[]>;
  overrides: MatchOverride[];
  /** The money was released to the supplier: by Commerce's order, or already at Payments. */
  released: boolean;
}

const toBig = (s: string | null | undefined) => BigInt(s ?? '0');

/** M2: Payments' goods invoice and credit notes as the issued set, by the order's lines. */
export function issuedSetOf(invoices: readonly OrderInvoice[]): MatchDocument[] {
  const out: MatchDocument[] = [];
  for (const i of invoices) {
    if ((i.kind !== 'supply' && i.kind !== 'credit_note') || !i.lines) continue;
    out.push({
      id: i.id,
      set: 'issued',
      kind: i.kind === 'supply' ? 'invoice' : 'credit_note',
      number: i.number,
      lines: i.lines.map((l) => ({
        lineNo: i.kind === 'credit_note' ? (l.originalLineNo ?? l.lineNo) : l.lineNo,
        quantity: Number(l.quantity),
        taxablePaise: toBig(l.taxablePaise),
        gstRateBps: l.gstRateBps,
        gstPaise: toBig(l.gstPaise),
      })),
      freightPaise: null,
      freightGstPaise: null,
    });
  }
  return out;
}

/** M2, M6: the supplier's confirmed invoices and credit notes on the order. */
export function supplierSetOf(documents: readonly SupplierDocument[]): MatchDocument[] {
  const out: MatchDocument[] = [];
  for (const d of documents) {
    // A quotation bills nothing (and has no order): never part of a match.
    if (d.status !== 'confirmed' || d.kind === 'quotation') continue;
    out.push({
      id: d.id,
      set: 'supplier',
      kind: d.kind,
      number: d.number,
      lines: d.lines.map((l) => ({
        lineNo: l.lineNo ?? 0,
        quantity: Number(l.quantity),
        taxablePaise: toBig(l.taxablePaise),
        gstRateBps: l.gstRateBps,
        gstPaise: toBig(l.gstPaise),
      })),
      freightPaise: d.freightPaise,
      freightGstPaise: d.freightGstPaise,
    });
  }
  return out;
}

export function createInvoiceMatching(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  invoices: OrderInvoices;
  payments: Pick<OrderPayments, 'releasedWith'>;
  ports: { fileUrls(ids: readonly string[]): Promise<Map<string, { url: string | null }>> };
  exceptions: Pick<OrderExceptions, 'open' | 'clearOpen' | 'retried'>;
  receiving: {
    lineTotals(orderIds: readonly string[], exec?: Db | Tx): Promise<Map<string, LineReceived[]>>;
    sync(orderId: string): Promise<boolean>;
  };
}) {
  const { db, clock, settings, store, invoices, exceptions } = deps;
  const aggregate = (order: MaterialsOrder) => ({ type: 'materials_order', id: order.id });
  const lockMatch = (tx: Tx, orderId: string) =>
    tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.matching:${orderId}`}))`);

  /** M1: the order's issued purchase order with its revision in force; null when it has none. */
  async function purchaseOrderOf(orderId: string, exec: Db | Tx = db) {
    const [po] = await exec
      .select()
      .from(commercePurchaseOrders)
      .where(
        and(
          eq(commercePurchaseOrders.orderId, orderId),
          eq(commercePurchaseOrders.status, 'issued'),
        ),
      );
    if (!po || po.revision < 1) return null;
    const [revision] = await exec
      .select({ body: commercePurchaseOrderRevisions.body })
      .from(commercePurchaseOrderRevisions)
      .where(
        and(
          eq(commercePurchaseOrderRevisions.purchaseOrderId, po.id),
          eq(commercePurchaseOrderRevisions.revision, po.revision),
        ),
      );
    if (!revision) return null;
    const body = revision.body as PoRevisionBody;
    return {
      id: po.id,
      number: po.number,
      buyerOrgId: po.buyerOrgId,
      sellerOrgId: po.sellerOrgId,
      revision: po.revision,
      lines: body.lines,
      freight: { paise: toBig(body.freight.paise), gstPaise: toBig(body.freight.gstPaise) },
    } satisfies MatchPurchaseOrder;
  }

  const scopeOf = (po: MatchPurchaseOrder) => `party:${po.buyerOrgId}`;

  /** M8: each of the order's confirmed invoices whose number another of the supplier's bears. */
  async function duplicatesOf(order: MaterialsOrder, documents: readonly SupplierDocument[]) {
    const mine = documents.filter((d) => d.kind === 'invoice' && d.status === 'confirmed');
    const out = new Map<string, string[]>();
    if (mine.length === 0) return out;
    const others = await db
      .select({
        orderId: commerceSupplierDocuments.orderId,
        numberKey: commerceSupplierDocuments.numberKey,
        issuedOn: commerceSupplierDocuments.issuedOn,
      })
      .from(commerceSupplierDocuments)
      .where(
        and(
          eq(commerceSupplierDocuments.sellerOrgId, order.sellerOrgId),
          eq(commerceSupplierDocuments.kind, 'invoice'),
          eq(commerceSupplierDocuments.status, 'confirmed'),
          ne(commerceSupplierDocuments.orderId, order.id),
          inArray(
            commerceSupplierDocuments.numberKey,
            mine.map((d) => d.numberKey),
          ),
        ),
      );
    for (const d of mine) {
      const year = financialYearOf(d.issuedOn);
      const ids = others
        .filter((o) => o.numberKey === d.numberKey && financialYearOf(o.issuedOn) === year)
        .map((o) => o.orderId!)
        .filter((id, i, all) => all.indexOf(id) === i);
      if (ids.length > 0) out.set(d.id, ids);
    }
    return out;
  }

  /** Everything the match reads, outside any transaction (Payments is a call away). */
  async function factsOf(order: MaterialsOrder): Promise<Facts> {
    const po = await purchaseOrderOf(order.id);
    const enabled = po !== null && settings.at(MATCHING_ENABLED, clock.now(), scopeOf(po));
    const [totals, back, receipts, documents, overrides, issued] = await Promise.all([
      deps.receiving.lineTotals([order.id]),
      returnedUnitsOf(db, [order.id]),
      db
        .select({ id: commerceGoodsReceipts.id })
        .from(commerceGoodsReceipts)
        .where(eq(commerceGoodsReceipts.orderId, order.id))
        .limit(1),
      db
        .select()
        .from(commerceSupplierDocuments)
        .where(eq(commerceSupplierDocuments.orderId, order.id))
        .orderBy(asc(commerceSupplierDocuments.recordedAt), asc(commerceSupplierDocuments.id)),
      db.select().from(commerceMatchOverrides).where(eq(commerceMatchOverrides.orderId, order.id)),
      // The platform's invoice is read only once it issued one (Payments is not asked before).
      order.invoiceId ? invoices.forHold(order.holdId) : Promise.resolve<OrderInvoice[]>([]),
    ]);
    // M10: released at Payments before Commerce heard of it is released all the same.
    const paidOut =
      released(order) ||
      (order.status === 'delivered' && (await deps.payments.releasedWith(order.holdId)) !== null);
    const returned = new Map<number, number>();
    for (const [key, units] of back) {
      const lineNo = Number(key.slice(key.lastIndexOf(':') + 1));
      returned.set(lineNo, units.returned);
    }
    return {
      order,
      po,
      enabled,
      totals: totals.get(order.id) ?? [],
      returned,
      receiptRecorded: receipts.length > 0,
      invoices: issued,
      documents,
      duplicates: await duplicatesOf(order, documents),
      overrides,
      released: paidOut,
    };
  }

  /** Whether the order is matched at all (M1). */
  const applies = (f: Facts) =>
    f.po !== null && f.enabled && !['pending_payment', 'cancelled'].includes(f.order.status);

  /** M2 to M8: the pure match's input and what it finds, as things stand. */
  function evaluate(f: Facts, now: Date) {
    const po = f.po!;
    const scope = scopeOf(po);
    const issuedNumber =
      f.invoices.find((i) => i.kind === 'supply')?.number ?? f.order.invoiceNumber ?? null;
    const input: MatchInput = {
      ordered: po.lines.map((l) => ({
        lineNo: l.lineNo,
        quantity: l.quantity,
        taxablePaise: toBig(l.taxablePaise),
        gstRateBps: l.gstRateBps,
        gstPaise: toBig(l.gstPaise),
      })),
      freight: po.freight,
      received: f.totals.map((l) => ({
        lineNo: l.lineNo,
        accepted: l.accepted,
        held: l.held,
        returned: f.returned.get(l.lineNo) ?? 0,
      })),
      deliveredAt: f.order.deliveredAt,
      receiptRecorded: f.receiptRecorded,
      issued: issuedSetOf(f.invoices),
      supplier: supplierSetOf(f.documents),
      issuedNumber: f.order.invoiceId ? issuedNumber : null,
      duplicates: f.duplicates,
      receiptWaitDays: settings.at(RECEIPT_WAIT_DAYS, now, scope),
      tolerances: {
        quantityBps: settings.at(QUANTITY_TOLERANCE, now, scope),
        pricePaise: BigInt(settings.at(PRICE_TOLERANCE_PAISE, now, scope)),
        priceBps: settings.at(PRICE_TOLERANCE_BPS, now, scope),
        taxPaise: BigInt(settings.at(TAX_TOLERANCE_PAISE, now, scope)),
        freightPaise: BigInt(settings.at(FREIGHT_TOLERANCE_PAISE, now, scope)),
      },
      now,
    };
    const blocking = settings.at(BLOCKING_CHECKS, now, scope) as readonly FindingCode[];
    return {
      input,
      found: findingsOf(input),
      blocking,
      holds: settings.at(HOLDS_PAYOUT, now, scope),
      grace: settings.at(MATCH_GRACE_MINUTES, now),
    };
  }

  const overrideFacts = (rows: readonly MatchOverride[]): OverrideFact[] =>
    rows.map((o) => ({
      findingKey: o.findingKey,
      fingerprint: o.fingerprint,
      side: o.side,
      decidedBy: o.decidedBy,
      decidedAt: o.decidedAt,
    }));

  const released = (order: MaterialsOrder) =>
    order.releasedAt !== null || order.status === 'released';

  async function rowOf(orderId: string, exec: Db | Tx = db): Promise<InvoiceMatchRow | null> {
    const [row] = await exec
      .select()
      .from(commerceInvoiceMatches)
      .where(eq(commerceInvoiceMatches.orderId, orderId));
    return row ?? null;
  }

  /** M2, M13: one line's legs, both sets and the received count, as the views show them. */
  function linesOf(f: Facts): MatchLine[] {
    const issued = issuedSetOf(f.invoices);
    const supplier = supplierSetOf(f.documents);
    const issuedNet = netByLine(issued);
    const supplierNet = netByLine(supplier);
    const totals = new Map(f.totals.map((l) => [l.lineNo, l]));
    const received = receivedByLine(
      f.totals.map((l) => ({
        lineNo: l.lineNo,
        accepted: l.accepted,
        held: l.held,
        returned: f.returned.get(l.lineNo) ?? 0,
      })),
    );
    return (f.po?.lines ?? []).map((l) => {
      const got = totals.get(l.lineNo);
      return {
        lineNo: l.lineNo,
        description: l.description,
        unit: l.unit,
        ordered: l.quantity,
        unitPricePaise: toBig(l.unitPricePaise),
        accepted: got?.accepted ?? 0,
        held: got?.held ?? 0,
        returned: f.returned.get(l.lineNo) ?? 0,
        received: received.get(l.lineNo) ?? 0,
        issued: issued.length > 0 ? (issuedNet.get(l.lineNo) ?? 0) : null,
        supplier: supplier.length > 0 ? (supplierNet.get(l.lineNo) ?? 0) : null,
      };
    });
  }

  /** I1: the match as things stand, read only; first sights and the hold from the latest check. */
  async function view(order: MaterialsOrder): Promise<MatchView> {
    const now = clock.now();
    const [f, row] = await Promise.all([factsOf(order), rowOf(order.id)]);
    const urls = await deps.ports.fileUrls(f.documents.map((d) => d.fileId));
    const issuedNumber = f.order.invoiceId
      ? (f.invoices.find((i) => i.kind === 'supply')?.number ?? f.order.invoiceNumber)
      : null;
    const base = {
      orderId: order.id,
      purchaseOrder: f.po ? { id: f.po.id, number: f.po.number, revision: f.po.revision } : null,
      holdsPayout: row?.holdsPayout ?? false,
      released: f.released,
      checkedAt: row?.checkedAt ?? null,
      lines: linesOf(f),
      issued: f.invoices
        .filter((i) => i.kind === 'supply' || i.kind === 'credit_note')
        .map((i) => ({
          id: i.id,
          number: i.number,
          kind: i.kind,
          totalPaise: BigInt(i.totalPaise),
          issuedAt: new Date(i.issuedAt),
          documentMediaId: i.documentMediaId,
        })),
      documents: f.documents.map((d) => ({
        document: d,
        reconciled: d.status === 'confirmed' ? reconciledWith(d, issuedNumber ?? null) : null,
        fileUrl: urls.get(d.fileId)?.url ?? null,
      })),
      overrides: f.overrides,
    };
    if (!applies(f)) {
      return { ...base, status: 'not_applicable', remedy: 'none', findings: [] };
    }
    const e = evaluate(f, now);
    const findings = carryForward(
      row?.findings ?? [],
      e.found,
      now,
      e.blocking,
      overrideFacts(f.overrides),
    );
    const outcome = outcomeOf({
      findings,
      now,
      graceMinutes: e.grace,
      documents: e.input.issued.length + e.input.supplier.length,
      receiptDue: receiptDue(e.input),
      released: f.released,
      holdsPayout: e.holds,
    });
    return { ...base, status: outcome.status, remedy: outcome.remedy, findings };
  }

  /**
   * M12: one order matched now, under its lock: the findings kept with their first sight, the
   * hold and remedy, Ops' exception opened or cleared; then receiving's dispute brought in line.
   * `actor` is Ops' recheck (a line of the exception's history), null otherwise.
   */
  async function check(order: MaterialsOrder, actor: Actor | null): Promise<InvoiceMatchRow> {
    const now = clock.now();
    // The match's version before the facts are read: another check written since may have read
    // newer facts, so this one's are read again under the lock rather than written over its own.
    const seen = (await rowOf(order.id))?.version ?? null;
    let f = await factsOf(order);
    let e = applies(f) ? evaluate(f, now) : null;
    const result = await db.transaction(async (tx) => {
      await lockMatch(tx, order.id);
      await tx
        .insert(commerceInvoiceMatches)
        .values({
          orderId: order.id,
          status: 'not_applicable',
          findings: [],
          holdsPayout: false,
          remedy: 'none',
          checkedAt: now,
          version: 1,
          updatedAt: now,
        })
        .onConflictDoNothing();
      const [row] = await tx
        .select()
        .from(commerceInvoiceMatches)
        .where(eq(commerceInvoiceMatches.orderId, order.id))
        .for('update');
      const current = await store.get(order.id, tx);
      // A row this check made itself is at version 1; any other version means a check wrote in
      // between, possibly from facts newer than ours: they are read again, under the lock.
      if (row!.version !== (seen ?? 1)) {
        f = await factsOf(current);
        e = applies(f) ? evaluate(f, now) : null;
      }
      // Overrides read under the lock: one decided since the facts were read counts now (M11).
      const overrides = await tx
        .select()
        .from(commerceMatchOverrides)
        .where(eq(commerceMatchOverrides.orderId, order.id));
      const findings = e
        ? carryForward(row!.findings, e.found, now, e.blocking, overrideFacts(overrides))
        : [];
      const outcome = e
        ? outcomeOf({
            findings,
            now,
            graceMinutes: e.grace,
            documents: e.input.issued.length + e.input.supplier.length,
            receiptDue: receiptDue(e.input),
            released: f.released || released(current),
            holdsPayout: e.holds,
          })
        : {
            status: 'not_applicable' as const,
            holdsPayout: false,
            remedy: 'none' as const,
            exception: false,
          };
      const [next] = await tx
        .update(commerceInvoiceMatches)
        .set({
          status: outcome.status,
          findings,
          holdsPayout: outcome.holdsPayout,
          remedy: outcome.remedy,
          checkedAt: now,
          version: row!.version + 1,
          updatedAt: now,
        })
        .where(eq(commerceInvoiceMatches.orderId, order.id))
        .returning();
      // FG-10 H5: the supplier hears when its payout starts or stops waiting for a finding.
      if (row!.holdsPayout !== outcome.holdsPayout && current.checkoutId) {
        await enqueueEvent(
          tx,
          InvoiceMatchHoldChangedV1,
          {
            data: {
              orderId: current.id,
              checkoutId: current.checkoutId,
              customerId: current.customerId,
              sellerOrgId: current.sellerOrgId,
              held: outcome.holdsPayout,
            },
            producer: 'core-api',
          },
          clock,
        );
      }
      const live = e ? counted(findings, now, e.grace) : [];
      const note =
        findingsNote(live) +
        (outcome.remedy === 'refund_investigation'
          ? ' Paid out already: investigate a refund.'
          : outcome.remedy === 'hold_payout'
            ? ' The supplier’s payout is held.'
            : '');
      const detail = { before: row!.findings.length, after: findings.length };
      if (outcome.exception) {
        const opened = await exceptions.open(tx, {
          order: current,
          kind: KIND,
          source: 'reported',
          since: latestSeenOf(live, now),
          note,
          actor: null,
        });
        if (opened.opened) {
          await store.audit(tx, null, 'commerce.invoice_match.exception', aggregate(current), {
            codes: [...new Set(live.map((x) => x.code))].join(','),
            remedy: outcome.remedy,
          });
        }
        if (actor) await exceptions.retried(tx, order.id, KIND, actor, detail, note);
      } else {
        if (actor) await exceptions.retried(tx, order.id, KIND, actor, detail);
        await exceptions.clearOpen(tx, order.id, KIND);
      }
      if (actor) {
        await store.audit(
          tx,
          actor,
          'commerce.invoice_match.rechecked',
          aggregate(current),
          detail,
        );
      }
      return { next: next!, before: row!.holdsPayout };
    });
    // M10: receiving's dispute follows the hold (its own lock, intents and sweep).
    if (result.before || result.next.holdsPayout) await deps.receiving.sync(order.id);
    return result.next;
  }

  /** The order's open `invoice_mismatch` exception, for Ops. */
  async function exceptionOf(orderId: string): Promise<string | null> {
    const [open] = await db
      .select({ id: commerceOrderExceptions.id })
      .from(commerceOrderExceptions)
      .where(
        and(
          eq(commerceOrderExceptions.orderId, orderId),
          eq(commerceOrderExceptions.kind, KIND),
          eq(commerceOrderExceptions.status, 'open'),
        ),
      );
    return open?.id ?? null;
  }

  return {
    purchaseOrderOf,
    view,
    check,
    exceptionOf,

    /** M11: whether a business's approvers may override for it. */
    buyerMayOverride(buyerOrgId: string): boolean {
      return (
        settings.at(OVERRIDE_BY_SETTING, clock.now(), `party:${buyerOrgId}`) === 'ops_or_buyer'
      );
    },

    /**
     * Where a side's documents of this order belong (supplier-documents.ts), from its purchase
     * order; an order without one has no documents (404).
     */
    async placeOf(order: MaterialsOrder, side: 'buyer' | 'supplier'): Promise<DocumentPlace> {
      const po = await purchaseOrderOf(order.id);
      if (!po) throw noOrder();
      return {
        side,
        orgId: side === 'buyer' ? po.buyerOrgId : po.sellerOrgId,
        buyerOrgId: po.buyerOrgId,
        sellerOrgId: po.sellerOrgId,
        order,
        lineNos: po.lines.map((l) => l.lineNo),
      };
    },

    /**
     * M11: one finding overridden for the figures seen, with a reason, once. The match is
     * checked first so the finding is current; under the match's lock it must still be there
     * with those figures (409 `FINDING_CHANGED`) and not decided (409 `OVERRIDE_DECIDED`, also a
     * unique index). Then the match is checked again: the hold and exception follow.
     */
    async override(
      order: MaterialsOrder,
      input: { findingKey: string; fingerprint: string; reason: string },
      side: OverrideSide,
      actor: Actor,
    ): Promise<InvoiceMatchRow> {
      await check(order, null);
      try {
        await db.transaction(async (tx) => {
          await lockMatch(tx, order.id);
          const row = await rowOf(order.id, tx);
          const finding = row?.findings.find((x) => x.key === input.findingKey);
          if (!finding || finding.fingerprint !== input.fingerprint) {
            throw new AppError(
              'FINDING_CHANGED',
              409,
              'That finding is no longer there with those figures; read the match again.',
            );
          }
          if (finding.overridden) throw decided();
          await tx.insert(commerceMatchOverrides).values({
            id: newId('mov'),
            orderId: order.id,
            findingKey: finding.key,
            fingerprint: finding.fingerprint,
            code: finding.code,
            side,
            reason: input.reason,
            decidedBy: actor.id,
            decidedAt: clock.now(),
          });
          await store.audit(tx, actor, 'commerce.invoice_match.overridden', aggregate(order), {
            code: finding.code,
            key: finding.key,
            side,
          });
        });
      } catch (error) {
        if (pgCode(error) === UNIQUE) throw decided();
        throw error;
      }
      return check(await store.get(order.id), actor.type === 'staff' ? actor : null);
    },

    /**
     * M12: a batch of orders with a purchase order, least recently matched first (never matched
     * before any); settled ones only within `check_days` of their last change. A match that holds
     * a payout is looked at whatever became of its order or purchase order: a cancelled order's
     * match stops applying and lets go, or its refund would wait on the dispute for Finance.
     * Payments down ends the pass; one order's other failure is kept and raised once the rest are
     * done.
     */
    async sweep(): Promise<number> {
      const now = clock.now();
      const recent = new Date(now.getTime() - settings.at(MATCH_CHECK_DAYS, now) * DAY_MS);
      const due = await db
        .select({ order: materialsOrders })
        .from(materialsOrders)
        .innerJoin(commercePurchaseOrders, eq(commercePurchaseOrders.orderId, materialsOrders.id))
        .leftJoin(commerceInvoiceMatches, eq(commerceInvoiceMatches.orderId, materialsOrders.id))
        .where(
          and(
            or(
              eq(commerceInvoiceMatches.holdsPayout, true),
              and(
                eq(commercePurchaseOrders.status, 'issued'),
                notInArray(materialsOrders.status, ['pending_payment', 'cancelled']),
                or(
                  notInArray(materialsOrders.status, ['released', 'refunded']),
                  gte(materialsOrders.updatedAt, recent),
                ),
              ),
            ),
            or(
              isNull(commerceInvoiceMatches.checkedAt),
              lte(commerceInvoiceMatches.checkedAt, new Date(now.getTime() - RECHECK_AFTER_MS)),
            ),
          ),
        )
        .orderBy(
          sql`${commerceInvoiceMatches.checkedAt} asc nulls first`,
          asc(materialsOrders.updatedAt),
        )
        .limit(SWEEP_BATCH);
      let checked = 0;
      const failed: string[] = [];
      for (const { order } of due) {
        try {
          await check(order, null);
          checked += 1;
        } catch (error) {
          if (error instanceof AppError && error.code === 'PAYMENTS_UNAVAILABLE') break;
          failed.push(`${order.id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (failed.length > 0) throw new Error(`invoice matching failed: ${failed.join('; ')}`);
      return checked;
    },
  };
}

export type InvoiceMatching = ReturnType<typeof createInvoiceMatching>;

/** Findings as a party may see them (I7, M13): the buyer never sees another order named. */
export function findingsFor(
  party: 'buyer' | 'supplier' | 'ops',
  findings: readonly StoredFinding[],
): StoredFinding[] {
  return party === 'buyer' ? findings.map((f) => ({ ...f, otherOrderIds: [] })) : [...findings];
}

export type { Finding };
