// A business's budget ledger (docs/design/purchasing.md §10, B2 to B5; plan TD-14): the lines
// every purchase for a site commits, written once when an approval is asked for it (TD-05) and
// when its seller orders are placed (TD-06), each line's state read from its source; a site's
// budgets' figures from them; and the one check, at an approval's decision and at a placement,
// that a purchase leaves none of its site's budgets below nothing. The check that counts runs
// under the site's lock in the deciding or placing transaction, so two approvals, or two
// checkouts, never both spend what is left. Received value comes through `BudgetReceipts`, a port
// TD-10's measured receipts fill. What a line is worth, whether waiting requests hold budget,
// which overspends apply and whether a purchase over a budget is refused are the business's
// budget policy's (§10.8), read once per check.
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { BudgetPolicies } from './budget-policies';
import type { BudgetPolicyBody } from './budget-policy-rules';
import {
  askedBefore,
  budgetBreaches,
  budgetCovers,
  budgetStandingOf,
  budgetUsageOf,
  chargedLines,
  gstOn,
  lineValue,
  ordersKeepingNothing,
  type BudgetBasis,
  type BudgetBreach,
  type BudgetStanding,
  type CommitmentLine,
  type LineReceipt,
  type OrderCharges,
} from './budget-rules';
import { BUDGETS_ENFORCE } from './budget-settings';
import type { CommercePorts } from './ports';
import { outsideBudgetReads, type OutsideBudgetReads } from './outside-reads';
import type { OrderLine } from './rules';
import { materialsOrders } from './schema';
import {
  commerceBudgetCommitments,
  commerceBudgetOverspends,
  commerceBudgets,
  type Budget,
} from './schema-budgets';
import { commerceOrderExtras } from './schema-fulfilment';
import { commerceOutsidePurchaseOrders } from './schema-outside-purchases';
import { commercePurchaseApprovals } from './schema-purchase-approvals';
import { commerceRfqs } from './schema-rfqs';
import { orderStore, type Actor } from './store';

type Exec = Db | Tx;

/**
 * TD-10's measured receipts, as budgets read them (purchasing.md B4): for each seller order line,
 * keyed `orderId:lineNo`, the units accepted at the site and the units its seller closed and will
 * not send; a line absent has neither. Read on the caller's connection: under the site's lock, a
 * second connection from the pool would wait on the lock's own holder.
 */
export interface BudgetReceipts {
  receivedUnits(
    exec: Exec,
    lines: readonly { orderId: string; lineNo: number }[],
  ): Promise<Map<string, LineReceipt>>;
}

export const noBudgetReceipts: BudgetReceipts = { receivedUnits: async () => new Map() };

/**
 * B4, wired (batch 10): TD-10's goods receiving as budgets read it. `lineTotals` gives each seller
 * order line's `accepted` (accepted at receipt and released from inspection, by the current
 * version of each receipt: a correction replaces, never adds; held goods are not accepted) and
 * `notShipped` (closed by the seller).
 */
export function receivingBudgetReceipts(receiving: {
  lineTotals(
    orderIds: readonly string[],
    exec?: Exec,
  ): Promise<
    Map<string, readonly { lineNo: number; accepted: number; notShipped: number; short: number }[]>
  >;
}): BudgetReceipts {
  return {
    async receivedUnits(exec, lines) {
      const out = new Map<string, LineReceipt>();
      if (lines.length === 0) return out;
      const totals = await receiving.lineTotals([...new Set(lines.map((l) => l.orderId))], exec);
      for (const [orderId, received] of totals) {
        for (const line of received) {
          out.set(`${orderId}:${line.lineNo}`, {
            accepted: line.accepted,
            notShipped: line.notShipped,
            // TD-11 (returns.md R8): a credit of these is beyond the closed rest.
            short: line.short,
          });
        }
      }
      return out;
    },
  };
}

/** One line of a purchase as budgets count it, before it is written. */
export interface ChargeLine {
  variantId: string;
  quantity: number;
  /** Goods before GST, net of the seller's and the tier's discounts. */
  amountPaise: bigint;
  /** GST and levies on those goods. */
  taxPaise: bigint;
  categoryPath: readonly string[];
}

/** One seller order of a checkout before it is written: its lines and its freight (TD-09). */
export interface ChargeOrder {
  lines: readonly ChargeLine[];
  /** Carriage and unloading before GST, and their GST, as the checkout priced them. */
  freightPaise: bigint;
  freightGstPaise: bigint;
}

/** A budget and its figures now, on the business's basis. */
export interface BudgetFigures {
  budget: Budget;
  standing: BudgetStanding;
  basis: BudgetBasis;
}

/** How a check reads a site's budgets: the policy in force, and the purchase it is for. */
interface CheckOf {
  policy: BudgetPolicyBody;
  /** A waiting request counted as approved: the decision being made. */
  asApproved?: string | undefined;
  /** The request for approval whose own overspends apply (Q22 `request`). */
  forApproval?: string | null | undefined;
}

/** Where a check that does not refuse records a purchase over a budget (Q24 warn). */
interface Recorded {
  tx: Tx;
  actor: Actor | null;
  kind: 'approval' | 'checkout' | 'outside_po';
  id: string;
}

const c = commerceBudgetCommitments;
const b = commerceBudgets;
const a = commercePurchaseApprovals;
const o = materialsOrders;
const s = commerceBudgetOverspends;
const e = commerceOrderExtras;
const op = commerceOutsidePurchaseOrders;
/** A placement's lines before they are written, one id per order: counted as live orders. */
const UNWRITTEN = 'unwritten:';

const exceeded = (breaches: readonly BudgetBreach[]) =>
  new AppError(
    'BUDGET_EXCEEDED',
    409,
    'This purchase goes over a budget of its site; ask for an overspend, or raise the budget.',
    {
      budgets: breaches.map((x) => ({
        budgetId: x.budgetId,
        contextId: x.contextId,
        categoryId: x.categoryId,
        chargePaise: String(x.chargePaise),
        availablePaise: String(x.availablePaise),
        overPaise: String(-x.availablePaise),
      })),
    },
  );

/** GST and levies of an order line, never below nothing. */
const taxOfLine = (line: Pick<OrderLine, 'totalPaise' | 'taxablePaise'>): bigint => {
  const tax = BigInt(line.totalPaise) - BigInt(line.taxablePaise);
  return tax > 0n ? tax : 0n;
};

/** A checkout's priced seller orders as budgets count them (Q20: goods, tax and freight). */
export const chargeOrdersOf = (
  orders: readonly {
    freightPaise: bigint;
    freightGstPaise: bigint;
    lines: readonly Pick<OrderLine, 'variantId' | 'quantity' | 'taxablePaise' | 'totalPaise'>[];
  }[],
  categoryPaths: ReadonlyMap<string, readonly string[]>,
): ChargeOrder[] =>
  orders.map((order) => ({
    freightPaise: order.freightPaise,
    freightGstPaise: order.freightGstPaise,
    lines: order.lines.map((l) => ({
      variantId: l.variantId,
      quantity: l.quantity,
      amountPaise: BigInt(l.taxablePaise),
      taxPaise: taxOfLine(l),
      categoryPath: categoryPaths.get(l.variantId) ?? [],
    })),
  }));

export function createBudgetLedger(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  /** Catalogue's facts, and Pricing's GST rate for a request's lines (absent: none counted). */
  ports: Pick<CommercePorts, 'variants'> & Partial<Pick<CommercePorts, 'gstRateBps'>>;
  /** Each business's budget policy (§10.8). */
  policies: Pick<BudgetPolicies, 'policyOf'>;
  receipts?: BudgetReceipts | undefined;
  /** FG-23 (O-B1): outside orders' receipts and invoices; their own tables by default. */
  outside?: OutsideBudgetReads | undefined;
}) {
  const { db, clock, settings, ports, policies } = deps;
  const receipts = deps.receipts ?? noBudgetReceipts;
  const outside = deps.outside ?? outsideBudgetReads;
  const { audit } = orderStore(db, clock);

  /** A site's budget figures and commitments are changed in turn (B5). */
  const lockSite = (tx: Tx, contextId: string) =>
    tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.bdg:${contextId}`}))`);

  /** The extras each order's buyer approved, before GST (supplier-fulfilment.md F6). */
  async function extrasOf(exec: Exec, orderIds: readonly string[]): Promise<Map<string, bigint>> {
    if (orderIds.length === 0) return new Map();
    const rows = await exec
      .select({ orderId: e.orderId, sum: sql<string>`coalesce(sum(${e.amountPaise}), 0)` })
      .from(e)
      .where(and(inArray(e.orderId, [...orderIds]), eq(e.status, 'approved')))
      .groupBy(e.orderId);
    return new Map(rows.map((r) => [r.orderId, BigInt(r.sum)]));
  }

  /**
   * The site's commitment lines that may still count, each with its source's state now and, for
   * an order's, its share of the order's frozen freight and the extras its buyer approved (Q20).
   */
  async function linesOf(exec: Exec, orgId: string, contextId: string): Promise<CommitmentLine[]> {
    const rows = await exec
      .select({
        source: c.sourceKind,
        sourceId: c.sourceId,
        lineNo: c.lineNo,
        contextId: c.procurementContextId,
        categoryPath: c.categoryPath,
        quantity: c.quantity,
        amountPaise: c.amountPaise,
        taxPaise: c.taxPaise,
        createdAt: c.createdAt,
        approvalStatus: a.status,
        expiresAt: a.expiresAt,
        orderStatus: o.status,
        freightPaise: o.freightPaise,
        freightGstPaise: o.freightGstPaise,
        freightGstRateBps: o.freightGstRateBps,
        outsideStatus: op.status,
        outsideFreightPaise: op.freightPaise,
        outsideFreightGstPaise: op.freightGstPaise,
      })
      .from(c)
      .leftJoin(a, and(eq(c.sourceKind, 'approval'), eq(a.id, c.sourceId)))
      .leftJoin(o, and(eq(c.sourceKind, 'order'), eq(o.id, c.sourceId)))
      .leftJoin(op, and(eq(c.sourceKind, 'outside'), eq(op.id, c.sourceId)))
      .where(
        and(
          eq(c.buyerOrgId, orgId),
          eq(c.procurementContextId, contextId),
          // An approval decided otherwise, withdrawn, stale or used counts nothing (B3).
          or(
            inArray(c.sourceKind, ['order', 'outside']),
            inArray(a.status, ['pending', 'approved']),
          ),
        ),
      );
    const lines: CommitmentLine[] = rows.map((r) => ({
      source: r.source,
      sourceId: r.sourceId,
      lineNo: r.lineNo,
      contextId: r.contextId,
      categoryPath: r.categoryPath,
      quantity: r.quantity,
      amountPaise: r.amountPaise,
      taxPaise: r.taxPaise,
      chargesPaise: 0n,
      chargesTaxPaise: 0n,
      sourceStatus:
        (r.source === 'approval'
          ? r.approvalStatus
          : r.source === 'order'
            ? r.orderStatus
            : r.outsideStatus) ?? 'gone',
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
    }));
    const orders = new Map<string, { freightPaise: bigint; gstPaise: bigint; rateBps: number }>();
    for (const r of rows) {
      if (r.source !== 'order' || r.freightPaise === null || r.freightGstPaise === null) continue;
      const rateBps = r.freightGstRateBps ?? 0;
      orders.set(r.sourceId, {
        freightPaise: r.freightPaise,
        gstPaise: r.freightGstPaise,
        rateBps,
      });
    }
    const extras = await extrasOf(exec, [...orders.keys()]);
    const charges = new Map<string, OrderCharges>();
    // O-B1: an outside order's freight is its charges, as a seller order's is; it has no extras.
    for (const r of rows) {
      if (r.source !== 'outside' || r.outsideFreightPaise === null) continue;
      charges.set(r.sourceId, {
        freightPaise: r.outsideFreightPaise,
        freightGstPaise: r.outsideFreightGstPaise ?? 0n,
        extrasPaise: 0n,
        extrasGstPaise: 0n,
      });
    }
    for (const [orderId, order] of orders) {
      const extrasPaise = extras.get(orderId) ?? 0n;
      charges.set(orderId, {
        freightPaise: order.freightPaise,
        freightGstPaise: order.gstPaise,
        extrasPaise,
        // An extra is asked before GST (TD-09 F6): taxed at its order's freight rate, as
        // unloading is, once on the order's sum.
        extrasGstPaise: gstOn(extrasPaise, order.rateBps),
      });
    }
    return chargedLines(lines, charges);
  }

  /**
   * What was received, and closed, of the order lines among these (TD-10, through the port), and
   * of the outside orders' lines (FG-23, from their own receipts).
   */
  async function acceptedOf(exec: Exec, lines: readonly CommitmentLine[]) {
    const platform = await receipts.receivedUnits(
      exec,
      lines
        .filter((l) => l.source === 'order')
        .map((l) => ({ orderId: l.sourceId, lineNo: l.lineNo })),
    );
    const outsideIds = [
      ...new Set(lines.filter((l) => l.source === 'outside').map((l) => l.sourceId)),
    ];
    if (outsideIds.length === 0) return platform;
    return new Map([...platform, ...(await outside.received(exec, outsideIds))]);
  }

  /** O-B1: what outside orders' confirmed invoices bill per line (actuals). */
  const invoicedOf = (exec: Exec, lines: readonly CommitmentLine[]) =>
    outside.invoiced(exec, [
      ...new Set(lines.filter((l) => l.source === 'outside').map((l) => l.sourceId)),
    ]);

  /**
   * The site's open budgets, each with the overspends approved on its version in force: those for
   * the whole version (Q22 `version`), and those for one named request each (Q22 `request`).
   */
  async function budgetsOf(exec: Exec, orgId: string, contextId: string) {
    const rows = await exec
      .select()
      .from(b)
      .where(
        and(eq(b.buyerOrgId, orgId), eq(b.procurementContextId, contextId), eq(b.status, 'open')),
      );
    if (rows.length === 0) return [];
    const over = await exec
      .select({
        budgetId: s.budgetId,
        approvalId: s.approvalId,
        sum: sql<string>`coalesce(sum(${s.amountPaise}), 0)`,
      })
      .from(s)
      .innerJoin(b, eq(b.id, s.budgetId))
      .where(
        and(
          inArray(
            s.budgetId,
            rows.map((r) => r.id),
          ),
          eq(s.status, 'approved'),
          eq(s.budgetVersion, b.version),
        ),
      )
      .groupBy(s.budgetId, s.approvalId);
    return rows.map((budget) => {
      const named = new Map<string, bigint>();
      let overspendPaise = 0n;
      for (const r of over.filter((y) => y.budgetId === budget.id)) {
        if (r.approvalId === null) overspendPaise += BigInt(r.sum);
        else named.set(r.approvalId, BigInt(r.sum));
      }
      return { budget, overspendPaise, named };
    });
  }

  /** B3, B5: a site's open budgets with their figures, from these lines, as a check reads them. */
  async function figuresFrom(
    exec: Exec,
    orgId: string,
    contextId: string,
    lines: readonly CommitmentLine[],
    check: CheckOf,
  ): Promise<BudgetFigures[]> {
    const budgets = await budgetsOf(exec, orgId, contextId);
    if (budgets.length === 0) return [];
    const accepted = await acceptedOf(exec, lines);
    const invoiced = await invoicedOf(exec, lines);
    // B7, returns.md R4: whether an order keeps anything is read across all its lines (every
    // line of an order is committed to its one site), before a budget's scope takes some.
    const keptNothing = ordersKeepingNothing(lines, accepted);
    const now = clock.now();
    const { basis, waitingRequests } = check.policy;
    return budgets.map(({ budget, overspendPaise, named }) => {
      const scope = { contextId: budget.procurementContextId, categoryId: budget.categoryId };
      const usage = budgetUsageOf(
        lines.filter((l) => budgetCovers(scope, l)),
        now,
        accepted,
        check.asApproved,
        basis,
        keptNothing,
        invoiced,
      );
      // Q22 `request`: an overspend named for a request raises the ceiling for that one only.
      const own = check.forApproval ? (named.get(check.forApproval) ?? 0n) : 0n;
      const amounts = {
        amountPaise: budget.amountPaise,
        overspendPaise: overspendPaise + own,
        namedOverspendPaise: [...named.values()].reduce((sum, v) => sum + v, 0n),
      };
      const standing = budgetStandingOf(amounts, usage, waitingRequests === 'held');
      return { budget, standing, basis };
    });
  }

  /** B5: the budgets a purchase's lines go over, with what each would have left. */
  function breaches(
    figures: readonly BudgetFigures[],
    charged: (line: CommitmentLine) => boolean,
    lines: readonly CommitmentLine[],
  ): BudgetBreach[] {
    return budgetBreaches(
      figures.map(({ budget, standing, basis }) => {
        const scope = { contextId: budget.procurementContextId, categoryId: budget.categoryId };
        return {
          budgetId: budget.id,
          contextId: budget.procurementContextId,
          categoryId: budget.categoryId,
          chargePaise: lines
            .filter((l) => charged(l) && budgetCovers(scope, l))
            .reduce((sum, l) => sum + lineValue(l, basis), 0n),
          availablePaise: standing.availablePaise,
        };
      }),
    );
  }

  /**
   * Q24: refused when the platform enforces budgets and the business refuses; otherwise the
   * purchase goes ahead and, where it is being written, each budget it takes below nothing is
   * recorded with it (`commerce.budget.exceeded`, amounts only), and shows as over.
   */
  async function refuseOrRecord(
    found: readonly BudgetBreach[],
    policy: BudgetPolicyBody,
    record: Recorded | null,
  ): Promise<void> {
    if (found.length === 0) return;
    if (settings.at(BUDGETS_ENFORCE) && policy.overBudget === 'refuse') throw exceeded(found);
    if (!record) return;
    for (const breach of found) {
      const target = { type: 'budget', id: breach.budgetId };
      await audit(record.tx, record.actor, 'commerce.budget.exceeded', target, {
        sourceKind: record.kind,
        sourceId: record.id,
        basis: policy.basis,
        chargePaise: String(breach.chargePaise),
        overPaise: String(-breach.availablePaise),
      });
    }
  }

  async function write(
    tx: Tx,
    source: { kind: 'approval' | 'order' | 'outside'; id: string },
    orgId: string,
    contextId: string,
    lines: readonly (ChargeLine & { lineNo: number })[],
  ): Promise<void> {
    const rows = lines
      .filter((l) => l.quantity > 0)
      .map((l) => ({
        sourceKind: source.kind,
        sourceId: source.id,
        lineNo: l.lineNo,
        buyerOrgId: orgId,
        procurementContextId: contextId,
        variantId: l.variantId,
        categoryPath: [...l.categoryPath],
        quantity: l.quantity,
        amountPaise: l.amountPaise,
        taxPaise: l.taxPaise,
        createdAt: clock.now(),
      }));
    if (rows.length > 0) await tx.insert(c).values(rows).onConflictDoNothing();
  }

  /** The site a checkout counts against: its own, or, for an RFQ's order, the RFQ's (rfqs.md §10). */
  async function siteOf(
    exec: Exec,
    checkout: { procurementContextId: string | null; rfqId: string | null },
  ): Promise<string | null> {
    if (checkout.procurementContextId !== null) return checkout.procurementContextId;
    if (checkout.rfqId === null) return null;
    const [rfq] = await exec
      .select({ contextId: commerceRfqs.procurementContextId })
      .from(commerceRfqs)
      .where(eq(commerceRfqs.id, checkout.rfqId));
    return rfq?.contextId ?? null;
  }

  /** Each product's GST rate now, by HSN, from Pricing; none known counts no tax. */
  async function ratesOf(hsns: readonly string[]): Promise<Map<string, number>> {
    const gstRateBps = ports.gstRateBps;
    if (!gstRateBps) return new Map();
    const now = clock.now();
    const unique = [...new Set(hsns)];
    const rates = await Promise.all(unique.map((hsn) => gstRateBps(hsn, now)));
    return new Map(unique.map((hsn, i) => [hsn, rates[i] ?? 0]));
  }

  return {
    lockSite,

    /**
     * Each product's category path, and the GST its goods would carry at its rate now (Q20), read
     * from Catalogue and Pricing before a transaction.
     */
    async charge(
      lines: readonly { variantId: string; quantity: number; amountPaise: string | bigint }[],
    ): Promise<ChargeLine[]> {
      const facts = await ports.variants([...new Set(lines.map((l) => l.variantId))]);
      const byId = new Map(facts.map((v) => [v.id, v]));
      const rates = await ratesOf(facts.map((v) => v.hsn));
      return lines.map((l) => {
        const fact = byId.get(l.variantId);
        const amountPaise = BigInt(l.amountPaise);
        return {
          variantId: l.variantId,
          quantity: l.quantity,
          amountPaise,
          taxPaise: fact ? gstOn(amountPaise, rates.get(fact.hsn) ?? 0) : 0n,
          categoryPath: fact?.categoryPath ?? [],
        };
      });
    },

    /** A site's open budgets with their figures now, on its business's policy. */
    async figures(orgId: string, contextId: string, exec: Exec = db): Promise<BudgetFigures[]> {
      const { body: policy } = await policies.policyOf(orgId, exec);
      const lines = await linesOf(exec, orgId, contextId);
      return figuresFrom(exec, orgId, contextId, lines, { policy });
    },

    /**
     * B2: a request for approval of a purchase for a site counts as requested from its asking;
     * nothing is refused here (Q21 held: it holds in the order asked, and its approver is told).
     */
    async asked(
      tx: Tx,
      approval: { id: string; buyerOrgId: string; procurementContextId: string | null },
      lines: readonly ChargeLine[],
    ): Promise<void> {
      if (approval.procurementContextId === null) return;
      await write(
        tx,
        { kind: 'approval', id: approval.id },
        approval.buyerOrgId,
        approval.procurementContextId,
        lines.map((l, i) => ({ ...l, lineNo: i + 1 })),
      );
    },

    /**
     * B5: approving a request leaves every budget it touches at nothing or more; asked under the
     * site's lock in the decision's transaction (409 `BUDGET_EXCEEDED` with each budget over, or
     * recorded where the business only warns). Q21 held: requests asked after it do not count
     * against it; Q22: overspends named for it apply.
     */
    async approving(
      tx: Tx,
      approval: { id: string; buyerOrgId: string; procurementContextId: string | null },
      actor: Actor | null = null,
    ): Promise<void> {
      const contextId = approval.procurementContextId;
      if (contextId === null) return;
      await lockSite(tx, contextId);
      const { body: policy } = await policies.policyOf(approval.buyerOrgId, tx);
      const all = await linesOf(tx, approval.buyerOrgId, contextId);
      const mine = all.find((l) => l.sourceId === approval.id);
      const lines =
        policy.waitingRequests === 'held' && mine
          ? all.filter(
              (l) =>
                l.source !== 'approval' ||
                l.sourceStatus !== 'pending' ||
                l.sourceId === approval.id ||
                askedBefore(l, mine),
            )
          : all;
      const check = { policy, asApproved: approval.id, forApproval: approval.id };
      const figures = await figuresFrom(tx, approval.buyerOrgId, contextId, lines, check);
      const found = breaches(figures, (l) => l.sourceId === approval.id, lines);
      await refuseOrRecord(found, policy, { tx, actor, kind: 'approval', id: approval.id });
    },

    /** What approving this request would leave of each budget it touches, for its approver. */
    async impact(approval: {
      id: string;
      buyerOrgId: string;
      procurementContextId: string | null;
    }) {
      const contextId = approval.procurementContextId;
      if (contextId === null) return [];
      const { body: policy } = await policies.policyOf(approval.buyerOrgId);
      const lines = await linesOf(db, approval.buyerOrgId, contextId);
      const mine = lines.filter((l) => l.sourceId === approval.id);
      const check = { policy, asApproved: approval.id, forApproval: approval.id };
      const figures = await figuresFrom(db, approval.buyerOrgId, contextId, lines, check);
      return figures.flatMap(({ budget, standing, basis }) => {
        const scope = { contextId: budget.procurementContextId, categoryId: budget.categoryId };
        const chargePaise = mine
          .filter((l) => budgetCovers(scope, l))
          .reduce((sum, l) => sum + lineValue(l, basis), 0n);
        return chargePaise > 0n ? [{ budget, standing, basis, chargePaise }] : [];
      });
    },

    /**
     * B5: before anything is held, whether a checkout just priced fits its site's budgets, the
     * approval it will use set aside (its order takes its place). Read without a lock: a refusal
     * here is early; `placed` decides and records.
     */
    async preflight(
      orgId: string,
      checkout: { procurementContextId: string | null; rfqId: string | null },
      orders: readonly ChargeOrder[],
      approvalId: string | null,
    ): Promise<void> {
      const contextId = await siteOf(db, checkout);
      if (contextId === null) return;
      const now = clock.now();
      const charges = new Map<string, OrderCharges>();
      const unwritten: CommitmentLine[] = orders.flatMap((order, i) => {
        const id = `${UNWRITTEN}${i}`;
        charges.set(id, {
          freightPaise: order.freightPaise,
          freightGstPaise: order.freightGstPaise,
          extrasPaise: 0n,
          extrasGstPaise: 0n,
        });
        return order.lines.map((l, j) => ({
          ...l,
          source: 'order' as const,
          sourceId: id,
          lineNo: j + 1,
          contextId,
          chargesPaise: 0n,
          chargesTaxPaise: 0n,
          sourceStatus: 'pending_payment',
          expiresAt: null,
          createdAt: now,
        }));
      });
      const { body: policy } = await policies.policyOf(orgId);
      const kept = (await linesOf(db, orgId, contextId)).filter((l) => l.sourceId !== approvalId);
      const all = [...kept, ...chargedLines(unwritten, charges)];
      const check = { policy, forApproval: approvalId };
      const figures = await figuresFrom(db, orgId, contextId, all, check);
      const found = breaches(figures, (l) => l.sourceId.startsWith(UNWRITTEN), all);
      await refuseOrRecord(found, policy, null);
    },

    /**
     * B2, B5: a checkout's seller orders, placed in its transaction, commit their lines to their
     * site, after the approval it used is used up; under the site's lock, every budget they touch
     * must stay at nothing or more (409 `BUDGET_EXCEEDED`, and the checkout does not commit), or,
     * where the business only warns, each one it takes past is recorded with the checkout.
     */
    async placed(
      tx: Tx,
      placement: {
        buyerOrgId: string;
        checkoutId: string;
        procurementContextId: string | null;
        rfqId: string | null;
        /** The approval it used: overspends named for it apply (Q22 `request`). */
        approvalId: string | null;
        orders: readonly { id: string; lines: readonly OrderLine[] }[];
        /** Each product's category path, as the checkout read it from Catalogue. */
        categoryPaths: ReadonlyMap<string, readonly string[]>;
      },
      actor: Actor | null = null,
    ): Promise<void> {
      const contextId = await siteOf(tx, placement);
      if (contextId === null) return;
      await lockSite(tx, contextId);
      const ids = new Set(placement.orders.map((order) => order.id));
      for (const order of placement.orders) {
        await write(
          tx,
          { kind: 'order', id: order.id },
          placement.buyerOrgId,
          contextId,
          order.lines.map((l) => ({
            lineNo: l.lineNo,
            variantId: l.variantId,
            quantity: l.quantity,
            amountPaise: BigInt(l.taxablePaise),
            taxPaise: taxOfLine(l),
            categoryPath: placement.categoryPaths.get(l.variantId) ?? [],
          })),
        );
      }
      const { body: policy } = await policies.policyOf(placement.buyerOrgId, tx);
      const lines = await linesOf(tx, placement.buyerOrgId, contextId);
      const check = { policy, forApproval: placement.approvalId };
      const figures = await figuresFrom(tx, placement.buyerOrgId, contextId, lines, check);
      const found = breaches(figures, (l) => ids.has(l.sourceId), lines);
      const record = { tx, actor, kind: 'checkout' as const, id: placement.checkoutId };
      await refuseOrRecord(found, policy, record);
    },

    /**
     * FG-23 (off-platform-purchases.md O-B1): an outside order issued commits its lines to its
     * site in the issuing transaction, after the approval it used is used up; under the site's
     * lock every budget they touch must stay at nothing or more (409 `BUDGET_EXCEEDED`), or, where
     * the business only warns, each one it takes past is recorded with the order.
     */
    async outsideIssued(
      tx: Tx,
      issue: {
        buyerOrgId: string;
        purchaseOrderId: string;
        procurementContextId: string;
        approvalId: string | null;
        lines: readonly (ChargeLine & { lineNo: number })[];
      },
      actor: Actor | null = null,
    ): Promise<void> {
      const contextId = issue.procurementContextId;
      await lockSite(tx, contextId);
      await write(
        tx,
        { kind: 'outside', id: issue.purchaseOrderId },
        issue.buyerOrgId,
        contextId,
        issue.lines,
      );
      const { body: policy } = await policies.policyOf(issue.buyerOrgId, tx);
      const lines = await linesOf(tx, issue.buyerOrgId, contextId);
      const check = { policy, forApproval: issue.approvalId };
      const figures = await figuresFrom(tx, issue.buyerOrgId, contextId, lines, check);
      const found = breaches(figures, (l) => l.sourceId === issue.purchaseOrderId, lines);
      const record = { tx, actor, kind: 'outside_po' as const, id: issue.purchaseOrderId };
      await refuseOrRecord(found, policy, record);
    },
  };
}

export type BudgetLedger = ReturnType<typeof createBudgetLedger>;
