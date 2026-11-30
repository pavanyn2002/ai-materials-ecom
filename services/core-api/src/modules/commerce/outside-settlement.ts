// An outside order's invoices, match and payments (docs/design/off-platform-purchases.md O-I1 to
// O-I3, O-M1 to O-M3; FG-23). The supplier's invoices are TD-15's supplier documents on the
// outside order (the same upload, AI reading and confirmation); the three-way match is TD-15's
// rules over the order, its receipts and the confirmed documents, worked out on each read; the
// business's approvers override a finding once for its figures. Payments are records of money the
// business paid itself: never beyond what is owed, never while a blocking finding stands, with
// the TDS it deducted; a payment recorded in error is voided, never edited.
import { createHash } from 'node:crypto';
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import {
  carryForward,
  financialYearOf,
  findingsOf,
  outcomeOf,
  type FindingCode,
  type MatchStatus,
  type StoredFinding,
} from './invoice-match-rules';
import {
  BLOCKING_CHECKS,
  FREIGHT_TOLERANCE_PAISE,
  PRICE_TOLERANCE_BPS,
  PRICE_TOLERANCE_PAISE,
  QUANTITY_TOLERANCE,
  TAX_TOLERANCE_PAISE,
} from './matching-settings';
import {
  CASH_PAYMENT_LIMIT,
  TDS_GOODS_NO_PAN_RATE,
  TDS_GOODS_RATE,
  TDS_GOODS_SECTION,
  TDS_GOODS_THRESHOLD,
} from './outside-purchase-settings';
import {
  beyondOwed,
  cashOverLimit,
  financialYearDays,
  invalid,
  invoicedTotal,
  matchDocumentOf,
  outsideMatchInput,
  amountOwed,
  owedCeiling,
  paymentOf,
  settledBy,
  tdsSuggestion,
  type PaymentInput,
} from './outside-purchase-rules';
import {
  confirmedDocumentsOf,
  currentReceipts,
  outsideLineTotals,
  receiptsOf,
} from './outside-reads';
import type { OutsidePurchases } from './outside-purchases';
import type { LineReceived } from './receiving-rules';
import { commerceSupplierDocuments, type SupplierDocument } from './schema-matching';
import {
  commerceOutsideMatchOverrides,
  commerceOutsidePayments,
  commerceOutsidePurchaseOrders,
  type OutsideMatchOverride,
  type OutsidePayment,
  type OutsidePurchaseOrder,
  type OutsideReceipt,
  type OutsideSupplier,
} from './schema-outside-purchases';
import { orderStore, type Actor } from './store';
import type { DocumentPlace, RecordInput, SupplierDocuments } from './supplier-documents';

const d = commerceSupplierDocuments;
const po = commerceOutsidePurchaseOrders;
const ov = commerceOutsideMatchOverrides;
const pay = commerceOutsidePayments;
const UNIQUE = '23505';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pgCode = (error: unknown): string | undefined => {
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  return typeof e?.code === 'string'
    ? e.code
    : typeof e?.cause?.code === 'string'
      ? e.cause.code
      : undefined;
};

/** O-I2: the match as the order's page reads it. */
export interface OutsideMatch {
  status: MatchStatus;
  findings: StoredFinding[];
  /** A blocking finding stands, not overridden: payments wait (O-M2). */
  blocking: boolean;
  overrides: OutsideMatchOverride[];
}

/** O-M3: what the page shows of the year's TDS for the supplier. */
export interface TdsView {
  section: string;
  thresholdPaise: bigint;
  rateBps: number;
  hasPan: boolean;
  /** Settled with the supplier this financial year (paid and TDS, live payments). */
  yearToDatePaise: bigint;
  /** What the rest still owed on this order would bear, were it paid now in one payment. */
  suggestedPaise: bigint;
}

/** Everything one outside order's page shows. */
export interface OutsideOrderView {
  order: OutsidePurchaseOrder;
  supplier: OutsideSupplier;
  siteName: string;
  receipts: OutsideReceipt[];
  totals: LineReceived[];
  documents: SupplierDocument[];
  match: OutsideMatch;
  payments: OutsidePayment[];
  invoicedPaise: bigint;
  settledPaise: bigint;
  owedPaise: bigint;
  tds: TdsView;
}

export function createOutsideSettlement(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  orders: Pick<OutsidePurchases, 'get' | 'lock' | 'siteOf'>;
  suppliers: { get(orgId: string, id: string): Promise<OutsideSupplier> };
  documents: SupplierDocuments;
}) {
  const { db, clock, settings, orders, suppliers, documents } = deps;
  const { audit } = orderStore(db, clock);
  const today = () => istDate(clock.now());

  /** O-I1: where the business's documents of this order belong. */
  const placeOf = (order: OutsidePurchaseOrder): DocumentPlace => ({
    side: 'buyer',
    orgId: order.buyerOrgId,
    buyerOrgId: order.buyerOrgId,
    sellerOrgId: null,
    order: null,
    lineNos: order.lines.map((l) => l.lineNo),
    outsidePoId: order.id,
  });

  /** O-I2: confirmed invoices of the supplier's other outside orders with the same number. */
  async function duplicates(
    exec: Db | Tx,
    order: OutsidePurchaseOrder,
    mine: readonly SupplierDocument[],
  ): Promise<Map<string, string[]>> {
    const invoices = mine.filter((doc) => doc.kind === 'invoice');
    const out = new Map<string, string[]>();
    if (invoices.length === 0) return out;
    const others = await exec
      .select({ id: d.id, poId: d.outsidePoId, numberKey: d.numberKey, issuedOn: d.issuedOn })
      .from(d)
      .innerJoin(po, eq(po.id, d.outsidePoId))
      .where(
        and(
          eq(po.supplierId, order.supplierId),
          eq(po.buyerOrgId, order.buyerOrgId),
          ne(po.id, order.id),
          eq(d.kind, 'invoice'),
          eq(d.status, 'confirmed'),
          inArray(
            d.numberKey,
            invoices.map((i) => i.numberKey),
          ),
        ),
      );
    for (const doc of invoices) {
      const fy = financialYearOf(doc.issuedOn);
      const same = others
        .filter((o) => o.numberKey === doc.numberKey && financialYearOf(o.issuedOn) === fy)
        .map((o) => o.poId!);
      if (same.length > 0) out.set(doc.id, [...new Set(same)].sort());
    }
    return out;
  }

  /** O-I2: TD-15's findings for the order now, with the overrides that cover them. */
  async function matchOf(
    exec: Db | Tx,
    order: OutsidePurchaseOrder,
    receipts: readonly OutsideReceipt[],
    confirmed: readonly SupplierDocument[],
  ): Promise<OutsideMatch> {
    const now = clock.now();
    const scope = `party:${order.buyerOrgId}`;
    const current = currentReceipts(receipts);
    const totals = outsideLineTotals(order, receipts);
    const last = current.reduce<Date | null>(
      (at, r) => (at === null || r.receivedAt > at ? r.receivedAt : at),
      null,
    );
    const input = outsideMatchInput({
      lines: order.lines,
      freightPaise: order.freightPaise,
      freightGstPaise: order.freightGstPaise,
      received: totals,
      lastReceivedAt: last,
      documents: confirmed.map(matchDocumentOf),
      duplicates: await duplicates(exec, order, confirmed),
      tolerances: {
        quantityBps: settings.at(QUANTITY_TOLERANCE, now, scope),
        pricePaise: BigInt(settings.at(PRICE_TOLERANCE_PAISE, now, scope)),
        priceBps: settings.at(PRICE_TOLERANCE_BPS, now, scope),
        taxPaise: BigInt(settings.at(TAX_TOLERANCE_PAISE, now, scope)),
        freightPaise: BigInt(settings.at(FREIGHT_TOLERANCE_PAISE, now, scope)),
      },
      now,
    });
    const overrides = await exec
      .select()
      .from(ov)
      .where(eq(ov.purchaseOrderId, order.id))
      .orderBy(desc(ov.decidedAt));
    const blocking = settings.at(BLOCKING_CHECKS, now, scope) as readonly FindingCode[];
    const findings = carryForward(
      [],
      findingsOf(input),
      now,
      blocking,
      overrides.map((o) => ({
        findingKey: o.findingKey,
        fingerprint: o.fingerprint,
        side: 'buyer' as const,
        decidedBy: o.decidedBy,
        decidedAt: o.decidedAt,
      })),
    );
    const outcome = outcomeOf({
      findings,
      now,
      graceMinutes: 0,
      documents: confirmed.length,
      receiptDue: last !== null,
      released: false,
      holdsPayout: false,
    });
    return {
      status: outcome.status,
      findings,
      blocking: findings.some((f) => f.blocks && f.overridden === null),
      overrides,
    };
  }

  /** Live payments to a supplier settled within days (paid and TDS together). */
  async function settledWithSupplier(exec: Db | Tx, supplierId: string, from: string, to: string) {
    const [row] = await exec
      .select({ sum: sql<string>`coalesce(sum(${pay.amountPaise} + ${pay.tdsPaise}), 0)` })
      .from(pay)
      .where(
        and(
          eq(pay.supplierId, supplierId),
          eq(pay.status, 'recorded'),
          gte(pay.paidOn, from),
          lte(pay.paidOn, to),
        ),
      );
    return BigInt(row?.sum ?? '0');
  }

  const livePaymentsOf = (exec: Db | Tx, poId: string) =>
    exec.select().from(pay).where(eq(pay.purchaseOrderId, poId)).orderBy(desc(pay.recordedAt));

  async function tdsFor(
    supplier: OutsideSupplier,
    owedPaise: bigint,
    exec: Db | Tx = db,
  ): Promise<TdsView> {
    const now = clock.now();
    const year = financialYearDays(today());
    const yearToDate = await settledWithSupplier(exec, supplier.id, year.from, year.to);
    const thresholdPaise = BigInt(settings.at(TDS_GOODS_THRESHOLD, now));
    const rateBps = settings.at(TDS_GOODS_RATE, now);
    const hasPan = supplier.pan !== null;
    return {
      section: settings.at(TDS_GOODS_SECTION, now),
      thresholdPaise,
      rateBps: hasPan ? rateBps : settings.at(TDS_GOODS_NO_PAN_RATE, now),
      hasPan,
      yearToDatePaise: yearToDate,
      suggestedPaise: tdsSuggestion({
        yearBeforePaise: yearToDate,
        grossPaise: owedPaise,
        thresholdPaise,
        rateBps,
        noPanRateBps: settings.at(TDS_GOODS_NO_PAN_RATE, now),
        hasPan,
      }),
    };
  }

  const ownedOrder = async (orgId: string, poId: string) => {
    const order = await orders.get(orgId, poId);
    if (order.status === 'draft') {
      throw new AppError(
        'OUTSIDE_PO_NOT_ISSUED',
        409,
        'Invoices and payments are recorded against an issued order.',
      );
    }
    return order;
  };

  return {
    /** The whole order as its page shows it. */
    async view(orgId: string, poId: string): Promise<OutsideOrderView> {
      const order = await orders.get(orgId, poId);
      const [supplier, site, receipts, docs, payments] = await Promise.all([
        suppliers.get(orgId, order.supplierId),
        orders.siteOf(orgId, order.procurementContextId, false),
        receiptsOf(db, [order.id]),
        documents.list(placeOf(order)),
        livePaymentsOf(db, order.id),
      ]);
      const confirmed = docs.filter((doc) => doc.status === 'confirmed');
      const match = await matchOf(db, order, receipts, confirmed);
      const invoicedPaise = invoicedTotal(confirmed);
      const settledPaise = payments
        .filter((p) => p.status === 'recorded')
        .reduce((sum, p) => sum + settledBy(p), 0n);
      const due = order.status === 'draft' ? 0n : amountOwed(confirmed, order.totalPaise);
      const owedPaise = due > settledPaise ? due - settledPaise : 0n;
      return {
        order,
        supplier,
        siteName: site.name,
        receipts: [...receipts].sort(
          (a, b) => a.recordedAt.getTime() - b.recordedAt.getTime() || a.version - b.version,
        ),
        totals: outsideLineTotals(order, receipts),
        documents: docs,
        match,
        payments,
        invoicedPaise,
        settledPaise,
        owedPaise,
        tds: await tdsFor(supplier, owedPaise),
      };
    },

    placeOf,

    /** O-I1: an issued order's document place, after checking the order is the business's. */
    async place(orgId: string, poId: string) {
      return placeOf(await ownedOrder(orgId, poId));
    },

    /**
     * O-I1: the business's document recorded; a GSTIN typed that is not the supplier's is
     * refused (the supplier is the business's own record of who it bought from).
     */
    async record(
      orgId: string,
      poId: string,
      input: RecordInput,
      key: string | undefined,
      actor: Actor,
    ) {
      const order = await ownedOrder(orgId, poId);
      const supplier = await suppliers.get(orgId, order.supplierId);
      const typed = input.supplierGstin?.trim().toUpperCase() || null;
      if (input.kind === 'quotation') {
        throw invalid('DOCUMENT_INVALID', ['an invoice or a credit note']);
      }
      if (typed !== null && supplier.gstin !== null && typed !== supplier.gstin) {
        throw new AppError(
          'DOCUMENT_INVALID',
          422,
          'The GSTIN on the document is not this supplier’s.',
        );
      }
      return documents.record(placeOf(order), input, key, actor);
    },

    /**
     * Review M1: a confirmed invoice is not withdrawn while live payments would then settle more
     * than the order or its other invoices come to (409 `OUTSIDE_PAID_BEYOND`): void one first.
     */
    async assertWithdrawable(orgId: string, poId: string, documentId: string) {
      const order = await ownedOrder(orgId, poId);
      const [confirmed, payments] = await Promise.all([
        confirmedDocumentsOf(db, [poId]),
        livePaymentsOf(db, poId),
      ]);
      const rest = confirmed.filter((doc) => doc.id !== documentId);
      if (rest.length === confirmed.length) return;
      const settled = payments
        .filter((p) => p.status === 'recorded')
        .reduce((sum, p) => sum + settledBy(p), 0n);
      if (settled > owedCeiling(invoicedTotal(rest), order.totalPaise)) {
        throw new AppError(
          'OUTSIDE_PAID_BEYOND',
          409,
          'Payments settle more than the order would come to without this invoice: void one first.',
        );
      }
    },

    /** O-I3: a finding overridden once, for the figures seen, with a reason. */
    async override(
      orgId: string,
      poId: string,
      input: { findingKey: string; fingerprint: string; reason: string },
      actor: Actor,
    ): Promise<OutsideMatchOverride> {
      const order = await ownedOrder(orgId, poId);
      try {
        return await db.transaction(async (tx) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext(${`commerce.matching:${order.id}`}))`,
          );
          const [receipts, confirmed] = await Promise.all([
            receiptsOf(tx, [order.id]),
            confirmedDocumentsOf(tx, [order.id]),
          ]);
          const match = await matchOf(tx, order, receipts, confirmed);
          const finding = match.findings.find((f) => f.key === input.findingKey);
          if (!finding || finding.fingerprint !== input.fingerprint) {
            throw new AppError(
              'FINDING_CHANGED',
              409,
              'This finding is no longer as you saw it; read the match again.',
            );
          }
          if (finding.overridden) {
            throw new AppError('OVERRIDE_DECIDED', 409, 'This finding was overridden already.');
          }
          const [row] = await tx
            .insert(ov)
            .values({
              id: newId('omo'),
              purchaseOrderId: order.id,
              findingKey: finding.key,
              fingerprint: finding.fingerprint,
              code: finding.code,
              reason: input.reason.trim(),
              decidedBy: actor.id,
              decidedAt: clock.now(),
            })
            .returning();
          await audit(
            tx,
            actor,
            'commerce.outside_match.overridden',
            { type: 'outside_po', id: order.id },
            { code: finding.code },
          );
          return row!;
        });
      } catch (error) {
        if (pgCode(error) === UNIQUE) {
          throw new AppError('OVERRIDE_DECIDED', 409, 'This finding was overridden already.');
        }
        throw error;
      }
    },

    /**
     * O-M1 to O-M3: a payment the business made, recorded with its Idempotency-Key (the same key
     * answers the first; another body under it is refused). Under the order's lock: never while a
     * blocking finding stands (409 `MATCH_FINDINGS_OPEN`), never settling beyond the larger of what
     * is invoiced and what was ordered (409 `PAYMENT_BEYOND_OWED`). Cash past the day's limit is
     * recorded with a warning.
     */
    async pay(
      orgId: string,
      poId: string,
      input: PaymentInput,
      key: string,
      actor: Actor,
    ): Promise<{ payment: OutsidePayment; warnings: string[] }> {
      const order = await ownedOrder(orgId, poId);
      if (order.status === 'cancelled') {
        throw new AppError('OUTSIDE_PO_NOT_ISSUED', 409, 'A cancelled order is not paid.');
      }
      const earliest = istDate(order.issuedAt ?? order.createdAt);
      const { fields, problems } = paymentOf(input, today(), earliest);
      if (problems.length > 0) throw invalid('PAYMENT_INVALID', problems);
      const hash = digest({ poId, ...input });
      const replay = async (exec: Db | Tx = db) => {
        const [row] = await exec
          .select()
          .from(pay)
          .where(and(eq(pay.buyerOrgId, orgId), eq(pay.requestKey, key)));
        if (row && row.requestHash !== hash) {
          throw new AppError(
            'IDEMPOTENCY_MISMATCH',
            409,
            'This Idempotency-Key was used for another payment.',
          );
        }
        return row;
      };
      const before = await replay();
      if (before) return { payment: before, warnings: [] };
      try {
        return await db.transaction(async (tx) => {
          const current = await orders.lock(tx, orgId, poId);
          // Review M1: in turn with the order's documents' confirmations and withdrawals, so a
          // payment never passes an invoice being confirmed with a blocking finding.
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext(${`commerce.matching:${poId}`}))`,
          );
          const raced = await replay(tx);
          if (raced) return { payment: raced, warnings: [] };
          if (current.status !== 'issued' && current.status !== 'closed') {
            throw new AppError('OUTSIDE_PO_NOT_ISSUED', 409, 'Only an issued order is paid.');
          }
          const [receipts, confirmed, payments] = await Promise.all([
            receiptsOf(tx, [poId]),
            confirmedDocumentsOf(tx, [poId]),
            livePaymentsOf(tx, poId),
          ]);
          const match = await matchOf(tx, current, receipts, confirmed);
          if (match.blocking) {
            throw new AppError(
              'MATCH_FINDINGS_OPEN',
              409,
              'The supplier’s invoice does not match the order or the receipts: correct it or override the finding first.',
              {
                codes: [
                  ...new Set(
                    match.findings.filter((f) => f.blocks && !f.overridden).map((f) => f.code),
                  ),
                ],
              },
            );
          }
          const live = payments.filter((p) => p.status === 'recorded');
          const settled = live.reduce((sum, p) => sum + settledBy(p), 0n);
          const invoiced = invoicedTotal(confirmed);
          if (
            beyondOwed({
              settledPaise: settled,
              paymentPaise: settledBy(fields),
              invoicedPaise: invoiced,
              orderedPaise: current.totalPaise,
            })
          ) {
            throw new AppError(
              'PAYMENT_BEYOND_OWED',
              409,
              'This payment settles more than the order or its invoices come to.',
              {
                owedPaise: String(owedCeiling(invoiced, current.totalPaise) - settled),
              },
            );
          }
          const warnings: string[] = [];
          if (fields.mode === 'cash') {
            const [sameDay] = await tx
              .select({ sum: sql<string>`coalesce(sum(${pay.amountPaise}), 0)` })
              .from(pay)
              .where(
                and(
                  eq(pay.supplierId, current.supplierId),
                  eq(pay.status, 'recorded'),
                  eq(pay.mode, 'cash'),
                  eq(pay.paidOn, fields.paidOn),
                ),
              );
            if (
              cashOverLimit({
                mode: fields.mode,
                sameDayCashPaise: BigInt(sameDay?.sum ?? '0'),
                amountPaise: fields.amountPaise,
                limitPaise: BigInt(settings.at(CASH_PAYMENT_LIMIT, clock.now())),
              })
            ) {
              warnings.push('cash_over_limit');
            }
          }
          const [row] = await tx
            .insert(pay)
            .values({
              id: newId('opy'),
              purchaseOrderId: poId,
              buyerOrgId: orgId,
              supplierId: current.supplierId,
              ...fields,
              status: 'recorded',
              recordedBy: actor.id,
              recordedAt: clock.now(),
              requestKey: key,
              requestHash: hash,
            })
            .returning();
          await audit(
            tx,
            actor,
            'commerce.outside_payment.recorded',
            { type: 'outside_payment', id: row!.id },
            {
              purchaseOrderId: poId,
              mode: row!.mode,
              amountPaise: String(row!.amountPaise),
              tdsSection: row!.tdsSection,
              tdsPaise: String(row!.tdsPaise),
              warnings,
            },
          );
          return { payment: row!, warnings };
        });
      } catch (error) {
        if (pgCode(error) === UNIQUE) {
          const again = await replay();
          if (again) return { payment: again, warnings: [] };
        }
        throw error;
      }
    },

    /** O-M1: a payment recorded in error voided with a reason; a voided one stays as it is. */
    voidPayment: (orgId: string, poId: string, paymentId: string, reason: string, actor: Actor) =>
      db.transaction(async (tx) => {
        await orders.lock(tx, orgId, poId);
        const [row] = await tx
          .select()
          .from(pay)
          .where(
            and(eq(pay.id, paymentId), eq(pay.purchaseOrderId, poId), eq(pay.buyerOrgId, orgId)),
          )
          .for('update');
        if (!row) throw new AppError('NOT_FOUND', 404, 'No such payment of this order.');
        if (row.status === 'voided') return row;
        const [next] = await tx
          .update(pay)
          .set({
            status: 'voided',
            voidedBy: actor.id,
            voidedAt: clock.now(),
            voidReason: reason.trim(),
          })
          .where(eq(pay.id, paymentId))
          .returning();
        await audit(
          tx,
          actor,
          'commerce.outside_payment.voided',
          { type: 'outside_payment', id: paymentId },
          { purchaseOrderId: poId, amountPaise: String(row.amountPaise) },
        );
        return next!;
      }),
  };
}

export type OutsideSettlement = ReturnType<typeof createOutsideSettlement>;
