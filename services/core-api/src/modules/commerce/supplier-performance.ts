// A supplier's performance and its corrections (docs/design/supplier-statements.md S8 to S10;
// plan TD-18). The evidence is read from the records the platform holds (orders, receipts and
// inspections, returns, claims, Ops' exceptions, invoice matches); the pure rules work out each
// figure. A supplier asks for an order to be left out of a figure; Ops decide once. Nothing here
// reads or shows a buyer's name, words or contact (I6).
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, desc, eq, gte, inArray, ne, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { currentReceipts } from './receiving';
import { lineTotals } from './receiving-rules';
import { materialsOrderClaims, materialsOrders } from './schema';
import { commerceOrderExceptions } from './schema-fulfilment';
import { commerceCheckouts, commerceReturns } from './schema-marketplace';
import { commerceInvoiceMatches } from './schema-matching';
import { commerceOrderBalances } from './schema-payments';
import {
  commerceGoodsReceipts,
  commerceOrderDispatches,
  commerceReceiptInspections,
} from './schema-receiving';
import {
  commercePerformanceCorrections,
  type PerformanceCorrection,
} from './schema-supplier-account';
import type { Actor, OrderStore } from './store';
import {
  contributions,
  filterEvidence,
  GOODS_EXCEPTIONS,
  METRIC_KEYS,
  metricOf,
  QUALITY_REASONS,
  windowOf,
  type Contribution,
  type DisputeEvidence,
  type Metric,
  type MetricKey,
  type OrderEvidence,
} from './supplier-performance-rules';
import {
  BUYER_SEES_OWN,
  CORRECTIONS_OPEN_MAX,
  MIN_SAMPLE,
  PERFORMANCE_ENABLED,
  WINDOW_DAYS,
} from './supplier-statement-settings';

const c = commercePerformanceCorrections;

/** The newest orders of a window the figures are worked out over; more are said, not counted. */
export const EVIDENCE_MAX = 5000;
/** Orders listed on one page of a figure's evidence. */
export const EVIDENCE_PAGE = 100;

export interface Filter {
  locationId?: string | undefined;
  categoryId?: string | undefined;
}

export interface Performance {
  sellerOrgId: string;
  window: { from: string; to: string; days: number };
  minSample: number;
  /** Orders in the window (after the filters); `truncated` when only the newest were read. */
  orders: number;
  truncated: boolean;
  metrics: Metric[];
}

export interface EvidenceRow extends Contribution {
  paidAt: Date;
  locationId: string | null;
  promisedDate: string | null;
  deliveredAt: Date | null;
  confirmedAt: Date | null;
  cancelledBy: string | null;
  ordered: number;
  accepted: number;
  short: number;
  notShipped: number;
  damaged: number;
  rejected: number;
  qualityReturned: number;
  disputes: DisputeEvidence[];
  match: string | null;
}

const target = (id: string) => ({ type: 'performance_correction', id });
const istStart = (day: string) => new Date(`${day}T00:00:00+05:30`);

export function createSupplierPerformance(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
}) {
  const { db, clock, settings, store } = deps;

  /** S8: the supplier's orders of the window with their evidence; one buyer's only when named. */
  async function evidence(sellerOrgId: string, from: string, buyerOrgId?: string | undefined) {
    const rows = await db
      .select({
        // Only what the figures use: an order's row is wide and up to EVIDENCE_MAX are read.
        order: {
          id: materialsOrders.id,
          locationId: materialsOrders.locationId,
          lines: materialsOrders.lines,
          cancelReason: materialsOrders.cancelReason,
          cancelledBy: materialsOrders.cancelledBy,
          confirmedAt: materialsOrders.confirmedAt,
          promisedDate: materialsOrders.promisedDate,
          deliveredAt: materialsOrders.deliveredAt,
          dispatchedAt: materialsOrders.dispatchedAt,
        },
        paidAt: commerceCheckouts.paidAt,
      })
      .from(materialsOrders)
      .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
      .where(
        and(
          eq(materialsOrders.kind, 'marketplace'),
          eq(materialsOrders.sellerOrgId, sellerOrgId),
          eq(materialsOrders.sample, false),
          eq(commerceCheckouts.status, 'paid'),
          gte(commerceCheckouts.paidAt, istStart(from)),
          buyerOrgId === undefined ? undefined : eq(commerceCheckouts.buyerOrgId, buyerOrgId),
        ),
      )
      .orderBy(desc(commerceCheckouts.paidAt), desc(materialsOrders.id))
      .limit(EVIDENCE_MAX + 1);
    const truncated = rows.length > EVIDENCE_MAX;
    const kept = rows.slice(0, EVIDENCE_MAX);
    const ids = kept.map((r) => r.order.id);
    if (ids.length === 0) return { orders: [] as OrderEvidence[], truncated };
    const parts = await db
      .select()
      .from(commerceOrderDispatches)
      .where(inArray(commerceOrderDispatches.orderId, ids));
    const receipts = await db
      .select()
      .from(commerceGoodsReceipts)
      .where(inArray(commerceGoodsReceipts.orderId, ids));
    // TD-16: a balance owed before dispatch keeps the goods back; on_time leaves such orders out.
    const balances = await db
      .select({ orderId: commerceOrderBalances.orderId, paidAt: commerceOrderBalances.paidAt })
      .from(commerceOrderBalances)
      .where(
        and(
          inArray(commerceOrderBalances.orderId, ids),
          eq(commerceOrderBalances.dueRule, 'before_dispatch'),
        ),
      );
    const balanceOf = new Map(balances.map((b) => [b.orderId, { paidAt: b.paidAt }]));
    const inspections = await db
      .select()
      .from(commerceReceiptInspections)
      .where(inArray(commerceReceiptInspections.orderId, ids));
    const returns = await db
      .select({
        orderId: commerceReturns.orderId,
        reason: commerceReturns.reason,
        lines: commerceReturns.lines,
      })
      .from(commerceReturns)
      .where(
        and(
          inArray(commerceReturns.orderId, ids),
          eq(commerceReturns.kind, 'return'),
          ne(commerceReturns.status, 'withdrawn'),
        ),
      );
    const claims = await db
      .select({
        id: materialsOrderClaims.id,
        orderId: materialsOrderClaims.orderId,
        createdAt: materialsOrderClaims.createdAt,
        decidedAt: materialsOrderClaims.decidedAt,
      })
      .from(materialsOrderClaims)
      .where(inArray(materialsOrderClaims.orderId, ids));
    const exceptions = await db
      .select({
        id: commerceOrderExceptions.id,
        orderId: commerceOrderExceptions.orderId,
        kind: commerceOrderExceptions.kind,
        openedAt: commerceOrderExceptions.openedAt,
        resolvedAt: commerceOrderExceptions.resolvedAt,
      })
      .from(commerceOrderExceptions)
      .where(
        and(
          inArray(commerceOrderExceptions.orderId, ids),
          inArray(commerceOrderExceptions.kind, GOODS_EXCEPTIONS as never),
        ),
      );
    const matches = await db
      .select({ orderId: commerceInvoiceMatches.orderId, status: commerceInvoiceMatches.status })
      .from(commerceInvoiceMatches)
      .where(inArray(commerceInvoiceMatches.orderId, ids));

    const group = <T extends { orderId: string }>(list: readonly T[]) => {
      const out = new Map<string, T[]>();
      for (const item of list) {
        const found = out.get(item.orderId);
        if (found) found.push(item);
        else out.set(item.orderId, [item]);
      }
      return out;
    };
    const partsOf = group(parts);
    const receiptsOf = group(receipts);
    const inspectionsOf = group(inspections);
    const returnsOf = group(returns);
    const claimsOf = group(claims);
    const exceptionsOf = group(exceptions);
    const matchOf = new Map(matches.map((m) => [m.orderId, m.status]));

    const orders = kept.map(({ order, paidAt }): OrderEvidence => {
      const mine = partsOf.get(order.id) ?? [];
      const got = currentReceipts(receiptsOf.get(order.id) ?? []);
      const checked = inspectionsOf.get(order.id) ?? [];
      const shipments = mine.filter((p) => p.kind === 'shipment');
      const totals = lineTotals(
        order.lines,
        mine.map((p) => ({ kind: p.kind, lines: p.lines })),
        shipments.length === 0 && order.dispatchedAt !== null,
        got.map((x) => ({
          lines: x.lines,
          inspections: checked.filter((k) => k.receiptRootId === x.rootId),
        })),
      );
      const add = (pick: (t: (typeof totals)[number]) => number) =>
        totals.reduce((acc, t) => acc + pick(t), 0);
      const hasReceipt = got.length > 0;
      const match = matchOf.get(order.id);
      return {
        orderId: order.id,
        locationId: order.locationId,
        categoryIds: [...new Set(order.lines.map((l) => l.categoryId))],
        paidAt: paidAt!,
        cancelled: order.cancelReason !== null,
        cancelledBy: order.cancelledBy,
        confirmedAt: order.confirmedAt,
        promisedDate: order.promisedDate,
        deliveredAt: order.deliveredAt,
        balanceHeld: balanceOf.get(order.id) ?? null,
        ordered: add((t) => t.ordered),
        hasReceipt,
        hasClosure: mine.some((p) => p.kind === 'closure'),
        accepted: add((t) => t.accepted),
        // A shortage is what a receipt found missing; without one nothing is known short.
        short: hasReceipt ? add((t) => t.short) : 0,
        notShipped: add((t) => t.notShipped),
        damaged: add((t) => t.damaged),
        rejected: add((t) => t.rejected),
        qualityReturned: (returnsOf.get(order.id) ?? [])
          .filter((r) => QUALITY_REASONS.includes(r.reason))
          .reduce((acc, r) => acc + r.lines.reduce((n, l) => n + l.quantity, 0), 0),
        disputes: [
          ...(claimsOf.get(order.id) ?? []).map((x) => ({
            ref: x.id,
            kind: 'claim',
            openedAt: x.createdAt,
            resolvedAt: x.decidedAt,
          })),
          ...(exceptionsOf.get(order.id) ?? []).map((x) => ({
            ref: x.id,
            kind: x.kind as string,
            openedAt: x.openedAt,
            resolvedAt: x.resolvedAt,
          })),
        ],
        match: match === 'matched' || match === 'exceptions' ? match : null,
      };
    });
    return { orders, truncated };
  }

  const correctionsOf = (sellerOrgId: string) =>
    db
      .select()
      .from(c)
      .where(eq(c.sellerOrgId, sellerOrgId))
      .orderBy(desc(c.requestedAt), desc(c.id));

  function frame(sellerOrgId: string) {
    const now = clock.now();
    const days = settings.at(WINDOW_DAYS, now, `party:${sellerOrgId}`);
    const today = istDate(now);
    return {
      today,
      window: { ...windowOf(today, days), days },
      minSample: settings.at(MIN_SAMPLE, now),
    };
  }

  async function figures(
    sellerOrgId: string,
    filter: Filter,
    buyerOrgId?: string | undefined,
  ): Promise<Performance> {
    const { today, window, minSample } = frame(sellerOrgId);
    const [{ orders, truncated }, corrections] = await Promise.all([
      evidence(sellerOrgId, window.from, buyerOrgId),
      correctionsOf(sellerOrgId),
    ]);
    const chosen = filterEvidence(orders, filter);
    return {
      sellerOrgId,
      window,
      minSample,
      orders: chosen.length,
      truncated,
      metrics: METRIC_KEYS.map((key) =>
        metricOf(key, contributions(key, chosen, corrections, today), minSample),
      ),
    };
  }

  const enabled = (sellerOrgId: string) =>
    settings.at(PERFORMANCE_ENABLED, clock.now(), `party:${sellerOrgId}`);
  const off = () =>
    new AppError('PERFORMANCE_OFF', 409, 'Performance is not available for this supplier.');

  return {
    /** Ops' read, whatever the switch. */
    figures: (sellerOrgId: string, filter: Filter = {}) => figures(sellerOrgId, filter),

    /** S8, S9: the supplier's own figures. */
    async forSupplier(sellerOrgId: string, filter: Filter = {}) {
      if (!enabled(sellerOrgId)) throw off();
      return figures(sellerOrgId, filter);
    },

    /**
     * S9: a buying business's view: the figures over its own orders with the supplier. Absent
     * (null) when the supplier's figures or the business's view are off, or it never bought there.
     */
    async forBuyer(buyerOrgId: string, sellerOrgId: string): Promise<Performance | null> {
      if (!enabled(sellerOrgId)) return null;
      if (!settings.at(BUYER_SEES_OWN, clock.now(), `party:${buyerOrgId}`)) return null;
      const view = await figures(sellerOrgId, {}, buyerOrgId);
      return view.orders > 0 ? view : null;
    },

    /** S8: one figure's orders with the facts used, newest first. */
    async evidenceOf(
      sellerOrgId: string,
      metric: MetricKey,
      filter: Filter & { page?: number | undefined } = {},
    ): Promise<{ rows: EvidenceRow[]; total: number; page: number }> {
      if (!enabled(sellerOrgId)) throw off();
      const { today, window } = frame(sellerOrgId);
      const [{ orders }, corrections] = await Promise.all([
        evidence(sellerOrgId, window.from),
        correctionsOf(sellerOrgId),
      ]);
      const chosen = filterEvidence(orders, filter);
      const byId = new Map(chosen.map((o) => [o.orderId, o]));
      const all = contributions(metric, chosen, corrections, today);
      const page = Math.max(1, filter.page ?? 1);
      const rows = all.slice((page - 1) * EVIDENCE_PAGE, page * EVIDENCE_PAGE).map((k) => {
        const o = byId.get(k.orderId)!;
        return {
          ...k,
          paidAt: o.paidAt,
          locationId: o.locationId,
          promisedDate: o.promisedDate,
          deliveredAt: o.deliveredAt,
          confirmedAt: o.confirmedAt,
          cancelledBy: o.cancelled ? o.cancelledBy : null,
          ordered: o.ordered,
          accepted: o.accepted,
          short: o.short,
          notShipped: o.notShipped,
          damaged: o.damaged,
          rejected: o.rejected,
          qualityReturned: o.qualityReturned,
          disputes: [...o.disputes],
          match: o.match,
        };
      });
      return { rows, total: all.length, page };
    },

    corrections: (sellerOrgId: string): Promise<PerformanceCorrection[]> =>
      correctionsOf(sellerOrgId),

    /** Ops' list, oldest first. */
    correctionsByStatus: (status: PerformanceCorrection['status']) =>
      db
        .select()
        .from(c)
        .where(eq(c.status, status))
        .orderBy(asc(c.requestedAt), asc(c.id))
        .limit(200),

    /**
     * S10: the supplier asks that one of its orders be left out of one figure. One standing
     * request per order and figure (the index refuses a second); a limit on those open.
     */
    async requestCorrection(
      sellerOrgId: string,
      input: { orderId: string; metric: MetricKey; reason: string },
      actor: Actor,
    ): Promise<PerformanceCorrection> {
      if (!enabled(sellerOrgId)) throw off();
      const now = clock.now();
      const max = settings.at(CORRECTIONS_OPEN_MAX, now, `party:${sellerOrgId}`);
      const { window } = frame(sellerOrgId);
      const [found] = await db
        .select({ id: materialsOrders.id, paidAt: commerceCheckouts.paidAt })
        .from(materialsOrders)
        .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
        .where(
          and(
            eq(materialsOrders.id, input.orderId),
            eq(materialsOrders.sellerOrgId, sellerOrgId),
            eq(materialsOrders.kind, 'marketplace'),
          ),
        );
      // Another supplier's order is absent.
      if (!found) throw new AppError('NOT_FOUND', 404, 'No such order.');
      if (!found.paidAt || found.paidAt < istStart(window.from)) {
        throw new AppError('NOT_IN_WINDOW', 422, 'That order is not in the figures’ window.');
      }
      return db.transaction(async (tx) => {
        // One at a time per supplier, so the limit holds.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`commerce.performance_correction:${sellerOrgId}`}))`,
        );
        const [open] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(c)
          .where(and(eq(c.sellerOrgId, sellerOrgId), eq(c.status, 'open')));
        if ((open?.n ?? 0) >= max) {
          throw new AppError(
            'CORRECTIONS_FULL',
            409,
            max === 0
              ? 'Corrections are not open for this supplier.'
              : 'Too many corrections are waiting; wait for a decision.',
          );
        }
        const [row] = await tx
          .insert(c)
          .values({
            id: newId('pfc'),
            sellerOrgId,
            orderId: input.orderId,
            metric: input.metric,
            reason: input.reason.trim(),
            status: 'open',
            requestedBy: actor.id,
            requestedAt: now,
            version: 1,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (!row) {
          throw new AppError(
            'CORRECTION_EXISTS',
            409,
            'A correction for this order and figure was already asked.',
          );
        }
        await store.audit(tx, actor, 'commerce.performance_correction.requested', target(row.id), {
          orderId: input.orderId,
          metric: input.metric,
        });
        return row;
      });
    },

    /** S10: Ops decide an open correction once. */
    async decideCorrection(
      id: string,
      input: { decision: 'accepted' | 'rejected'; note: string },
      actor: Actor,
    ): Promise<PerformanceCorrection> {
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(c).where(eq(c.id, id)).for('update');
        if (!row) throw new AppError('NOT_FOUND', 404, 'No such correction.');
        if (row.status !== 'open') {
          throw new AppError('CORRECTION_DECIDED', 409, 'This correction was already decided.');
        }
        const now = clock.now();
        const [next] = await tx
          .update(c)
          .set({
            status: input.decision,
            decidedBy: actor.id,
            decidedAt: now,
            decisionNote: input.note.trim(),
            version: row.version + 1,
            updatedAt: now,
          })
          .where(eq(c.id, id))
          .returning();
        await store.audit(
          tx,
          actor,
          `commerce.performance_correction.${input.decision}`,
          target(id),
          { orderId: row.orderId, metric: row.metric },
        );
        return next!;
      });
    },
  };
}

export type SupplierPerformance = ReturnType<typeof createSupplierPerformance>;
