// The supplier's account and its statement (docs/design/supplier-statements.md S1 to S7; plan
// TD-18). Posting reads one order's hold, refunds, release and payouts from Payments and writes
// the entries not there yet (I1, I3); the statement adds entries up and moves nothing. Commerce's
// sweep posts open orders, least recently posted first.
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { StoredFinding } from './payment-check-rules';
import type { HoldRefundFact } from './payment-status-rules';
import type { OrderPayments } from './ports';
import type { CreditBook, SupplierCreditBook } from './supplier-credit-book';
import { contributionOf } from './rules';
import {
  commerceLocations,
  materialsOrderClaims,
  materialsOrders,
  type MaterialsOrder,
} from './schema';
import { commerceCheckouts, commerceReturns } from './schema-marketplace';
import { commercePaymentChecks, commercePayoutRecoveries } from './schema-payments';
import {
  commerceSupplierAccountEntries,
  commerceSupplierAccountOrders,
} from './schema-supplier-account';
import {
  closingParts,
  emptyTotals,
  ENTRY_KINDS,
  owedBack,
  postingOf,
  refundTotals,
  statementPeriod,
  type AccountFacts,
  type EntryKind,
  type KindTotals,
  type OwedBack,
  type StatementPeriod,
} from './supplier-account-rules';
import {
  LINES_MAX,
  POST_BATCH,
  RANGE_DAYS_MAX,
  REPOST_MINUTES,
  STATEMENTS_ENABLED,
} from './supplier-statement-settings';

const e = commerceSupplierAccountEntries;
const a = commerceSupplierAccountOrders;

/** Breaks listed on one statement, per kind. */
const BREAKS_MAX = 200;
const RETURN_IN_FLIGHT: readonly string[] = ['received', 'refunding'];
const RETURN_FINISHED: readonly string[] = ['refunded', 'settled'];

export const BREAK_KINDS = [
  'unexplained_balance',
  'release_mismatch',
  'refund_total',
  'payment_check',
] as const;
export type BreakKind = (typeof BREAK_KINDS)[number];

export interface StatementBreak {
  kind: BreakKind;
  orderId: string;
  /** The amount in question: the balance left, the payouts' or the refunds' difference. */
  amountPaise: bigint | null;
  /** TD-12's finding, for `payment_check`. */
  code: string | null;
  since: Date | null;
}

export interface OriginStatement {
  locationId: string | null;
  name: string | null;
  openingPaise: bigint;
  totals: KindTotals;
  closingPaise: bigint;
}

export interface StatementLine {
  id: string;
  orderId: string;
  locationId: string | null;
  kind: EntryKind;
  amountPaise: bigint;
  occurredAt: Date;
  ref: string;
}

export interface SupplierStatement {
  orgId: string;
  from: string;
  to: string;
  locationId: string | null;
  openingPaise: bigint;
  totals: KindTotals;
  closingPaise: bigint;
  closing: { heldPaise: bigint; awaitingPayoutPaise: bigint; unexplainedPaise: bigint };
  owedBack: OwedBack;
  /** The closing balance less what is owed back at the end: shown, never deducted (S7). */
  netPositionPaise: bigint;
  byOrigin: OriginStatement[];
  lines: StatementLine[];
  /** Entries of the period beyond those listed; the totals cover them. */
  linesOmitted: number;
  breaks: StatementBreak[];
  /** The oldest posting among the supplier's open orders: the account is complete up to it. */
  asOf: Date | null;
  /** Paid orders not posted yet. */
  unposted: number;
  /**
   * supplier-credit.md §12 (CB5): what buyers owe the supplier on its credit, a book of its own;
   * null for one pickup address (a payment names none) or without supplier credit.
   */
  credit: SupplierCreditBook | null;
}

const big = (value: string | number | bigint | null | undefined) => BigInt(value ?? 0);

export function createSupplierAccount(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  payments: OrderPayments;
  credit?: Pick<CreditBook, 'ofSupplier'> | undefined;
}) {
  const { db, clock, settings, payments } = deps;

  const paymentsDown = () =>
    new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments are unavailable; try again shortly.');

  /** One order's money at Payments now, and Commerce's own count of what was refunded (S6). */
  async function read(order: MaterialsOrder, paidAt: Date | null) {
    if (!payments.holdView) throw paymentsDown();
    const hold = await payments.holdView(order.holdId);
    const released =
      hold.status === 'releasing' || hold.status === 'released'
        ? await payments.releasedWith(order.holdId)
        : null;
    const facts: AccountFacts = {
      holdId: order.holdId,
      paidAt,
      hold: {
        status: hold.status,
        amountPaise: hold.amountPaise,
        refunds: hold.refunds as readonly HoldRefundFact[],
        payments: hold.payments,
      },
      released: released
        ? {
            breakdown: released.breakdown,
            releasedAt: released.releasedAt,
            payouts: released.payouts.map((p) => ({
              id: p.id,
              amountPaise: p.amountPaise,
              status: p.status,
              createdAt: p.createdAt ?? null,
              instructedAt: p.instructedAt ?? null,
              settledAt: p.settledAt,
              transferRef: p.transferRef ?? null,
              waiting: p.waiting ?? false,
            })),
          }
        : null,
    };
    const [returns, claims] = await Promise.all([
      db
        .select({
          status: commerceReturns.status,
          outcome: commerceReturns.outcome,
          refundPaise: commerceReturns.refundPaise,
          refundLines: commerceReturns.refundLines,
        })
        .from(commerceReturns)
        .where(
          and(
            eq(commerceReturns.orderId, order.id),
            inArray(commerceReturns.kind, ['return', 'shortfall']),
          ),
        ),
      db
        .select({
          refundPaise: materialsOrderClaims.refundPaise,
          refundLines: materialsOrderClaims.refundLines,
        })
        .from(materialsOrderClaims)
        .where(
          and(
            eq(materialsOrderClaims.orderId, order.id),
            inArray(materialsOrderClaims.status, ['refunded', 'settled']),
          ),
        ),
    ]);
    const refunds = returns.filter((r) => r.outcome === 'refund');
    const compared = refundTotals({
      orderStatus: order.status,
      holdPaise: hold.amountPaise,
      finished: [
        ...refunds
          .filter((r) => RETURN_FINISHED.includes(r.status))
          .map((r) => ({
            refundPaise: r.refundPaise,
            contributionPaise: contributionOf(r.refundLines),
          })),
        ...claims.map((c) => ({
          refundPaise: c.refundPaise ?? 0n,
          contributionPaise: contributionOf(c.refundLines),
        })),
      ],
      returnInFlight: refunds.some((r) => RETURN_IN_FLIGHT.includes(r.status)),
      refunds: facts.hold.refunds,
    });
    return { facts, compared };
  }

  /**
   * S2: one order posted now. Entries not there yet are inserted (their key refuses a second);
   * the order's row keeps when it was released, whether it is closed and what disagrees.
   * Returns how many entries were added.
   */
  async function post(order: MaterialsOrder, paidAt: Date | null): Promise<number> {
    const { facts, compared } = await read(order, paidAt);
    const posting = postingOf(facts);
    const now = clock.now();
    return db.transaction(async (tx) => {
      let added = 0;
      if (posting.entries.length > 0) {
        const rows = await tx
          .insert(e)
          .values(
            posting.entries.map((d) => ({
              id: newId('sae'),
              sellerOrgId: order.sellerOrgId,
              orderId: order.id,
              locationId: order.locationId,
              kind: d.kind,
              amountPaise: d.amountPaise,
              occurredAt: d.occurredAt,
              ref: d.ref,
              postedAt: now,
            })),
          )
          .onConflictDoNothing()
          .returning({ id: e.id });
        added = rows.length;
      }
      const state = {
        releasedAt: posting.releasedAt,
        mismatchPaise: posting.mismatchPaise,
        commerceRefundedPaise: compared?.commercePaise ?? null,
        paymentsRefundedPaise: compared?.paymentsPaise ?? null,
        postedAt: now,
      };
      await tx
        .insert(a)
        .values({
          orderId: order.id,
          sellerOrgId: order.sellerOrgId,
          locationId: order.locationId,
          closedAt: posting.closed ? now : null,
          version: 1,
          ...state,
        })
        .onConflictDoUpdate({
          target: a.orderId,
          set: {
            ...state,
            // Closed once: when it first was.
            closedAt: posting.closed
              ? sql`coalesce(${a.closedAt}, ${now.toISOString()}::timestamptz)`
              : null,
            version: sql`${a.version} + 1`,
          },
        });
      return added;
    });
  }

  /** The order looked at though Payments refused to read its hold: it waits behind the others. */
  async function stamp(order: MaterialsOrder, now: Date) {
    await db
      .insert(a)
      .values({
        orderId: order.id,
        sellerOrgId: order.sellerOrgId,
        locationId: order.locationId,
        mismatchPaise: 0n,
        postedAt: now,
        version: 1,
      })
      .onConflictDoUpdate({ target: a.orderId, set: { postedAt: now } });
  }

  /** Marketplace orders with their checkout's `paidAt` and their posting row, if any. */
  const paidOrders = () =>
    db
      .select({ order: materialsOrders, paidAt: commerceCheckouts.paidAt })
      .from(materialsOrders)
      .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
      .leftJoin(a, eq(a.orderId, materialsOrders.id));

  const scoped = (orgId: string, locationId: string | undefined) =>
    locationId === undefined
      ? eq(e.sellerOrgId, orgId)
      : and(eq(e.sellerOrgId, orgId), eq(e.locationId, locationId));

  async function statement(
    orgId: string,
    period: StatementPeriod,
    locationId?: string | undefined,
  ): Promise<SupplierStatement> {
    const start = period.start.toISOString();
    const { end } = period;
    const now = clock.now();
    const linesMax = settings.at(LINES_MAX, now);
    const orderScope =
      locationId === undefined
        ? eq(a.sellerOrgId, orgId)
        : and(eq(a.sellerOrgId, orgId), eq(a.locationId, locationId));
    const ofOrigin =
      locationId === undefined ? undefined : eq(materialsOrders.locationId, locationId);
    // Every origin and kind: what stood before the period and what moved in it.
    const sums = await db
      .select({
        locationId: e.locationId,
        kind: e.kind,
        opening: sql<string>`coalesce(sum(${e.amountPaise}) filter (where ${e.occurredAt} < ${start}::timestamptz), 0)`,
        moved: sql<string>`coalesce(sum(${e.amountPaise}) filter (where ${e.occurredAt} >= ${start}::timestamptz), 0)`,
        entries: sql<number>`(count(*) filter (where ${e.occurredAt} >= ${start}::timestamptz))::int`,
      })
      .from(e)
      .where(and(eq(e.sellerOrgId, orgId), lt(e.occurredAt, end)))
      .groupBy(e.locationId, e.kind);
    const lines = await db
      .select()
      .from(e)
      .where(and(scoped(orgId, locationId), gte(e.occurredAt, period.start), lt(e.occurredAt, end)))
      .orderBy(asc(e.occurredAt), asc(e.id))
      .limit(linesMax);
    // S4: each order's balance at the end, with where its money stood.
    const balances = await db
      .select({
        orderId: e.orderId,
        balance: sql<string>`sum(${e.amountPaise})`,
        releasedAt: a.releasedAt,
        closedAt: a.closedAt,
      })
      .from(e)
      .leftJoin(a, eq(a.orderId, e.orderId))
      .where(and(scoped(orgId, locationId), lt(e.occurredAt, end)))
      .groupBy(e.orderId, a.releasedAt, a.closedAt)
      .having(sql`sum(${e.amountPaise}) <> 0`);
    // S5, S6: releases whose payouts do not add up, and refund totals that disagree.
    const mismatched = await db
      .select()
      .from(a)
      .where(
        and(
          orderScope,
          or(
            ne(a.mismatchPaise, 0n),
            sql`${a.commerceRefundedPaise} is distinct from ${a.paymentsRefundedPaise}`,
          ),
        ),
      )
      .orderBy(asc(a.orderId))
      .limit(BREAKS_MAX);
    // TD-12's findings still standing on the supplier's orders.
    const checks = await db
      .select({ orderId: commercePaymentChecks.orderId, findings: commercePaymentChecks.findings })
      .from(commercePaymentChecks)
      .innerJoin(materialsOrders, eq(materialsOrders.id, commercePaymentChecks.orderId))
      .where(
        and(
          eq(materialsOrders.sellerOrgId, orgId),
          ofOrigin,
          sql`jsonb_array_length(${commercePaymentChecks.findings}) > 0`,
        ),
      )
      .orderBy(asc(commercePaymentChecks.orderId))
      .limit(BREAKS_MAX);
    const owed = await db
      .select({
        amountPaise: commercePayoutRecoveries.amountPaise,
        status: commercePayoutRecoveries.status,
        openedAt: commercePayoutRecoveries.openedAt,
        decidedAt: commercePayoutRecoveries.decidedAt,
      })
      .from(commercePayoutRecoveries)
      .innerJoin(materialsOrders, eq(materialsOrders.id, commercePayoutRecoveries.orderId))
      .where(and(eq(commercePayoutRecoveries.sellerOrgId, orgId), ofOrigin));
    const [fresh] = await db
      .select({ asOf: sql<string | null>`min(${a.postedAt})` })
      .from(a)
      .where(and(orderScope, isNull(a.closedAt)));
    const [waiting] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(materialsOrders)
      .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
      .leftJoin(a, eq(a.orderId, materialsOrders.id))
      .where(
        and(
          eq(materialsOrders.kind, 'marketplace'),
          eq(materialsOrders.sellerOrgId, orgId),
          ofOrigin,
          eq(commerceCheckouts.status, 'paid'),
          // supplier-credit.md SC1: an order on the supplier's credit keeps no money for it.
          ne(commerceCheckouts.payWith, 'supplier_credit'),
          isNull(a.orderId),
        ),
      );
    const credit =
      locationId === undefined && deps.credit ? await deps.credit.ofSupplier(orgId, period) : null;
    const places = await db
      .select({ id: commerceLocations.id, name: commerceLocations.name })
      .from(commerceLocations)
      .where(eq(commerceLocations.sellerOrgId, orgId));

    const names = new Map(places.map((p) => [p.id, p.name]));
    const origins = new Map<string, OriginStatement>();
    const originOf = (id: string | null) => {
      const key = id ?? '';
      let found = origins.get(key);
      if (!found) {
        found = {
          locationId: id,
          name: id ? (names.get(id) ?? null) : null,
          openingPaise: 0n,
          totals: emptyTotals(),
          closingPaise: 0n,
        };
        origins.set(key, found);
      }
      return found;
    };
    let entries = 0;
    for (const row of sums) {
      const origin = originOf(row.locationId);
      origin.openingPaise += big(row.opening);
      origin.totals[row.kind] += big(row.moved);
      origin.closingPaise += big(row.opening) + big(row.moved);
      if (locationId === undefined || row.locationId === locationId) entries += Number(row.entries);
    }
    const byOrigin = [...origins.values()].sort((x, y) =>
      (x.name ?? '').localeCompare(y.name ?? ''),
    );
    const chosen = byOrigin.filter((o) => locationId === undefined || o.locationId === locationId);
    const totals = emptyTotals();
    let openingPaise = 0n;
    let closingPaise = 0n;
    for (const o of chosen) {
      openingPaise += o.openingPaise;
      closingPaise += o.closingPaise;
      for (const kind of ENTRY_KINDS) totals[kind] += o.totals[kind];
    }

    const parts = closingParts(
      balances.map((b) => ({
        orderId: b.orderId,
        balancePaise: big(b.balance),
        releasedAt: b.releasedAt,
        closedAt: b.closedAt,
      })),
      end,
    );
    const breaks: StatementBreak[] = [
      ...parts.unexplained.slice(0, BREAKS_MAX).map((u) => ({
        kind: 'unexplained_balance' as const,
        orderId: u.orderId,
        amountPaise: u.amountPaise,
        code: null,
        since: null,
      })),
      ...mismatched
        .filter((m) => m.mismatchPaise !== 0n)
        .map((m) => ({
          kind: 'release_mismatch' as const,
          orderId: m.orderId,
          amountPaise: m.mismatchPaise,
          code: null,
          since: m.releasedAt,
        })),
      ...mismatched
        .filter(
          (m) =>
            m.commerceRefundedPaise !== null &&
            m.paymentsRefundedPaise !== null &&
            m.commerceRefundedPaise !== m.paymentsRefundedPaise,
        )
        .map((m) => ({
          kind: 'refund_total' as const,
          orderId: m.orderId,
          amountPaise: m.paymentsRefundedPaise! - m.commerceRefundedPaise!,
          code: null,
          since: null,
        })),
      ...checks.flatMap((c) =>
        (c.findings as StoredFinding[]).map((f) => ({
          kind: 'payment_check' as const,
          orderId: c.orderId,
          amountPaise: null,
          code: f.code as string,
          since: new Date(f.firstSeen),
        })),
      ),
    ];
    const owedBackTotals = owedBack(owed, period.start, end);
    return {
      orgId,
      from: period.from,
      to: period.to,
      locationId: locationId ?? null,
      openingPaise,
      totals,
      closingPaise,
      closing: {
        heldPaise: parts.heldPaise,
        awaitingPayoutPaise: parts.awaitingPayoutPaise,
        unexplainedPaise: parts.unexplainedPaise,
      },
      owedBack: owedBackTotals,
      netPositionPaise: closingPaise - owedBackTotals.closingPaise,
      byOrigin,
      lines: lines.map((l) => ({
        id: l.id,
        orderId: l.orderId,
        locationId: l.locationId,
        kind: l.kind,
        amountPaise: l.amountPaise,
        occurredAt: l.occurredAt,
        ref: l.ref,
      })),
      linesOmitted: Math.max(0, entries - lines.length),
      breaks,
      asOf: fresh?.asOf ? new Date(fresh.asOf) : null,
      unposted: waiting?.n ?? 0,
      credit,
    };
  }

  return {
    post,

    /** S3: the period asked for; the current IST month when none is. */
    period: (input: {
      month?: string | undefined;
      from?: string | undefined;
      to?: string | undefined;
    }) => {
      const now = clock.now();
      return statementPeriod(input, istDate(now), settings.at(RANGE_DAYS_MAX, now));
    },

    /** The supplier's own read: refused while its statement is switched off. */
    async statementFor(orgId: string, period: StatementPeriod, locationId?: string | undefined) {
      if (!settings.at(STATEMENTS_ENABLED, clock.now(), `party:${orgId}`)) {
        throw new AppError(
          'STATEMENTS_OFF',
          409,
          'Statements are not available for this supplier.',
        );
      }
      return statement(orgId, period, locationId);
    },

    /** Ops' read, whatever the supplier's switch. */
    statement,

    /**
     * S2: a batch of paid marketplace orders not closed, least recently posted first (never
     * posted before any). Payments down ends the pass; one order's other failure is raised once
     * the rest are done.
     */
    async sweep(): Promise<number> {
      if (!payments.holdView) return 0;
      const now = clock.now();
      const again = new Date(now.getTime() - settings.at(REPOST_MINUTES, now) * 60_000);
      const due = await paidOrders()
        .where(
          and(
            eq(materialsOrders.kind, 'marketplace'),
            eq(commerceCheckouts.status, 'paid'),
            // supplier-credit.md SC1: an order on the supplier's credit keeps no money for it.
            ne(commerceCheckouts.payWith, 'supplier_credit'),
            isNull(a.closedAt),
            or(isNull(a.postedAt), lte(a.postedAt, again)),
          ),
        )
        .orderBy(sql`${a.postedAt} asc nulls first`, asc(materialsOrders.createdAt))
        .limit(settings.at(POST_BATCH, now));
      let posted = 0;
      const failed: string[] = [];
      for (const { order, paidAt } of due) {
        try {
          await post(order, paidAt);
          posted += 1;
        } catch (error) {
          if (error instanceof AppError && error.code === 'PAYMENTS_UNAVAILABLE') break;
          if (error instanceof AppError && error.status < 500) {
            await stamp(order, now);
            continue;
          }
          failed.push(`${order.id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (failed.length > 0) {
        throw new Error(`supplier account posting failed: ${failed.join('; ')}`);
      }
      return posted;
    },
  };
}

export type SupplierAccount = ReturnType<typeof createSupplierAccount>;
