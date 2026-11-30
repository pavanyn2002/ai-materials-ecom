// Vendor procurement (docs/design/procurement.md): a contracted vendor's owner buys a project's
// materials from its list as a marketplace checkout bought for the vendor's verified business, at
// its trade tier, delivered to the project's site by a milestone's start. The purchase is R1-13's
// checkout carrying the project (V3); its spend is what its paid checkouts came to, less refunds.
import { AppError, istDate, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { priceGoodsLine } from '../pricing';
import type { BuyBoxService } from './buy-box';
import type { CheckoutPricing, Site, WantedLine } from './checkout-pricing';
import type { Checkouts } from './checkouts';
import type { MaterialsList } from './materials-list';
import type { CommercePorts, MilestoneFacts, TradePricing } from './ports';
import type { SettingsReader } from '../settings';
import { commissionScopes } from './rules';
import { materialsOrderClaims, materialsOrders, type MaterialsOrder } from './schema';
import { commerceCheckouts, commerceReturns, type DeliveryContact } from './schema-marketplace';
import { commerceSupplierDocuments } from './schema-matching';
import { commerceOutsidePayments, commerceOutsidePurchaseOrders } from './schema-outside-purchases';
import { commerceProcurementContexts } from './schema-procurement';
import { LINE_QUANTITY } from './settings';
import type { Actor } from './store';

export interface ProcurementLineInput {
  listItemId: string;
  quantity: number;
  /** Another seller's offer of the line's variant; the buy box's for the site by default. */
  offerId?: string | undefined;
}

export interface ProcurementInput {
  lines: readonly ProcurementLineInput[];
  milestoneId: string;
}

/** Milestones whose work is still to come: goods may be bought for them (Q3). */
// `issue` follows `completed`: its work is done, only disputed, so goods are not wanted for it.
const OPEN_MILESTONES = new Set(['pending', 'funding', 'funded']);
/** Seller orders refunded in full: their money came back (V5). */
const REFUNDED_ORDERS = new Set(['refunding', 'refunded']);
/** Refunds decided or paid, so under way or done (§10): a claim accepted waits for Finance. */
export const CLAIM_REFUNDED = ['accepted', 'refunded', 'settled'] as const;
export const RETURN_REFUNDED = ['refunding', 'refunded', 'settled'] as const;
const MAX_PURCHASES = 100;

/** Q3: each open milestone with the date its goods are wanted by, its start. */
export function wantedDates(
  milestones: readonly MilestoneFacts[],
  today: string,
): (MilestoneFacts & { wantedBy: string })[] {
  const ordered = [...milestones].sort((a, b) => a.position - b.position);
  return ordered.flatMap((m, i) => {
    if (!OPEN_MILESTONES.has(m.status)) return [];
    const start = i === 0 ? today : ordered[i - 1]!.dueOn;
    return [{ ...m, wantedBy: start < today ? today : start }];
  });
}

/**
 * V5: what came back to the buyer for one seller order, counted once. A cancelled order (before
 * delivery, or returned by the carrier) gives back what was held for it; otherwise its refunded
 * claims and returns do.
 */
export function orderRefund(
  order: Pick<
    MaterialsOrder,
    'id' | 'status' | 'cancelReason' | 'amountPaise' | 'freightPaise' | 'freightGstPaise'
  >,
  refunds: readonly { orderId: string; refundPaise: bigint | null }[],
): bigint {
  if (order.cancelReason !== null && REFUNDED_ORDERS.has(order.status)) {
    return order.amountPaise + order.freightPaise + order.freightGstPaise;
  }
  return refunds
    .filter((r) => r.orderId === order.id)
    .reduce((acc, r) => acc + (r.refundPaise ?? 0n), 0n);
}

/** V5: what a project's purchases came to, less what came back to the vendor. */
export interface Spend {
  paidPaise: bigint;
  refundedPaise: bigint;
  netPaise: bigint;
  /** Paid purchases counted. */
  purchases: number;
  /**
   * FG-23 (off-platform-purchases.md O-V1): outside orders for the project's site, marked as
   * outside: what their confirmed invoices bill less credit notes, and what was paid (with TDS).
   */
  outsideInvoicedPaise: bigint;
  outsidePaidPaise: bigint;
  outsideOrders: number;
}

const NO_SPEND: Spend = {
  paidPaise: 0n,
  refundedPaise: 0n,
  netPaise: 0n,
  purchases: 0,
  outsideInvoicedPaise: 0n,
  outsidePaidPaise: 0n,
  outsideOrders: 0,
};

const notFound = () => new AppError('NOT_FOUND', 404, 'No such project.');

export function createProcurement(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  trade: TradePricing;
  pricing: CheckoutPricing;
  buyBox: BuyBoxService;
  list: MaterialsList;
  checkouts: Checkouts;
  settings: SettingsReader;
}) {
  const { db, clock, ports, trade, pricing, buyBox, list, checkouts } = deps;

  /** V1, V2: the contracted vendor's job, the vendor as a verified business, and the site. */
  async function job(orgId: string, projectId: string) {
    const project = await list.projectFor(projectId, { kind: 'vendor', orgId });
    if (project.status !== 'contracted') throw notFound();
    const [buyer] = await trade.buyers([orgId]);
    if (!buyer) {
      const message = 'Your business is not verified, so it cannot buy for a job now.';
      throw new AppError('BUYER_NOT_VERIFIED', 422, message);
    }
    const site = await pricing.site(project.customerId, project.addressId);
    return { project, buyer, site };
  }

  async function milestonesOf(projectId: string) {
    return wantedDates(await ports.milestones(projectId), istDate(clock.now()));
  }

  /** The list's lines chosen, each with its offer: the one named, else the buy box's (§4). */
  async function wanted(
    projectId: string,
    site: Site,
    input: ProcurementInput,
  ): Promise<{ lines: WantedLine[]; wantedBy: string }> {
    if (input.lines.length === 0)
      throw new AppError('LINES_EMPTY', 422, 'Choose something to buy.');
    const milestone = (await milestonesOf(projectId)).find((m) => m.id === input.milestoneId);
    if (!milestone) {
      const message = 'Choose a milestone whose work is still to come.';
      throw new AppError('MILESTONE_NOT_OPEN', 422, message);
    }
    const ids = input.lines.map((l) => l.listItemId);
    if (new Set(ids).size !== ids.length) {
      throw new AppError('LINES_INVALID', 422, 'Each line of the list once.');
    }
    const items = new Map((await list.byIds(projectId, ids)).map((i) => [i.id, i]));
    const lines: WantedLine[] = [];
    for (const line of input.lines) {
      const item = items.get(line.listItemId);
      if (!item) {
        throw new AppError('LIST_ITEM_NOT_FOUND', 422, 'A line is no longer on the list.', {
          listItemId: line.listItemId,
        });
      }
      const lineMax = deps.settings.at(LINE_QUANTITY);
      if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > lineMax) {
        throw new AppError('QUANTITY_INVALID', 422, `Quantities are 1 to ${lineMax}.`);
      }
      const offerId =
        line.offerId ??
        (
          await buyBox.forVariant({
            variantId: item.variantId,
            city: site.city,
            pincode: site.pincode,
            quantity: line.quantity,
          })
        ).winner?.offerId;
      if (!offerId) {
        throw new AppError('NOT_OFFERED', 422, 'No seller offers a line there now.', {
          listItemId: item.id,
        });
      }
      lines.push({
        variantId: item.variantId,
        offerId,
        quantity: line.quantity,
        listItemId: item.id,
      });
    }
    return { lines, wantedBy: milestone.wantedBy };
  }

  /**
   * V5: what the vendor's paid purchases came to, by project, less what came back: a seller order
   * cancelled (before delivery, or returned by the carrier) gives back what was held for it;
   * otherwise its refunded claims and returns do. Each order's refund counts once.
   */
  async function spendFor(orgId: string, projectId?: string): Promise<Map<string, Spend>> {
    return outsideSpend(orgId, await platformSpend(orgId, projectId), projectId);
  }

  /**
   * O-V1: outside orders issued for a site that names the project, added apart: their confirmed
   * invoices less credit notes, and their live payments with TDS.
   */
  async function outsideSpend(
    orgId: string,
    spend: Map<string, Spend>,
    projectId?: string,
  ): Promise<Map<string, Spend>> {
    const op = commerceOutsidePurchaseOrders;
    const pcx = commerceProcurementContexts;
    const rows = await db
      .select({ id: op.id, projectId: pcx.projectId })
      .from(op)
      .innerJoin(pcx, eq(pcx.id, op.procurementContextId))
      .where(
        and(
          eq(op.buyerOrgId, orgId),
          inArray(op.status, ['issued', 'closed']),
          projectId ? eq(pcx.projectId, projectId) : isNotNull(pcx.projectId),
        ),
      );
    if (rows.length === 0) return spend;
    const ids = rows.map((r) => r.id);
    const sd = commerceSupplierDocuments;
    const pay = commerceOutsidePayments;
    const [docs, paid] = await Promise.all([
      db
        .select({ poId: sd.outsidePoId, kind: sd.kind, totalPaise: sd.totalPaise })
        .from(sd)
        .where(and(inArray(sd.outsidePoId, ids), eq(sd.status, 'confirmed'))),
      db
        .select({ poId: pay.purchaseOrderId, amountPaise: pay.amountPaise, tdsPaise: pay.tdsPaise })
        .from(pay)
        .where(and(inArray(pay.purchaseOrderId, ids), eq(pay.status, 'recorded'))),
    ]);
    const out = new Map(spend);
    for (const r of rows) {
      const key = r.projectId!;
      const was = out.get(key) ?? NO_SPEND;
      const invoiced = docs
        .filter((x) => x.poId === r.id)
        .reduce((s, x) => s + (x.kind === 'credit_note' ? -x.totalPaise : x.totalPaise), 0n);
      const settled = paid
        .filter((x) => x.poId === r.id)
        .reduce((s, x) => s + x.amountPaise + x.tdsPaise, 0n);
      out.set(key, {
        ...was,
        outsideInvoicedPaise: was.outsideInvoicedPaise + invoiced,
        outsidePaidPaise: was.outsidePaidPaise + settled,
        outsideOrders: was.outsideOrders + 1,
      });
    }
    return out;
  }

  /** V5: the vendor's paid platform purchases by project, less what came back. */
  async function platformSpend(orgId: string, projectId?: string): Promise<Map<string, Spend>> {
    const paid = await db
      .select({
        id: commerceCheckouts.id,
        projectId: commerceCheckouts.projectId,
        totalPaise: commerceCheckouts.totalPaise,
      })
      .from(commerceCheckouts)
      .where(
        and(
          eq(commerceCheckouts.buyerOrgId, orgId),
          projectId
            ? eq(commerceCheckouts.projectId, projectId)
            : isNotNull(commerceCheckouts.projectId),
          eq(commerceCheckouts.status, 'paid'),
        ),
      );
    if (paid.length === 0) return new Map();
    const orders = await db
      .select()
      .from(materialsOrders)
      .where(
        inArray(
          materialsOrders.checkoutId,
          paid.map((c) => c.id),
        ),
      );
    const ids = orders.map((o) => o.id);
    const [claims, returns] = await Promise.all([
      db
        .select({
          orderId: materialsOrderClaims.orderId,
          refundPaise: materialsOrderClaims.refundPaise,
        })
        .from(materialsOrderClaims)
        .where(
          and(
            inArray(materialsOrderClaims.orderId, ids),
            inArray(materialsOrderClaims.status, [...CLAIM_REFUNDED]),
          ),
        ),
      db
        .select({ orderId: commerceReturns.orderId, refundPaise: commerceReturns.refundPaise })
        .from(commerceReturns)
        .where(
          and(
            inArray(commerceReturns.orderId, ids),
            eq(commerceReturns.outcome, 'refund'),
            inArray(commerceReturns.status, [...RETURN_REFUNDED]),
          ),
        ),
    ]);
    const refunds = [...claims, ...returns];
    const project = new Map(paid.map((c) => [c.id, c.projectId!]));
    const out = new Map<string, Spend>();
    const at = (key: string) => out.get(key) ?? NO_SPEND;
    for (const c of paid) {
      const spend = at(c.projectId!);
      out.set(c.projectId!, {
        ...spend,
        paidPaise: spend.paidPaise + c.totalPaise,
        netPaise: spend.netPaise + c.totalPaise,
        purchases: spend.purchases + 1,
      });
    }
    for (const order of orders) {
      const key = project.get(order.checkoutId!)!;
      const refund = orderRefund(order, refunds);
      const spend = at(key);
      out.set(key, {
        ...spend,
        refundedPaise: spend.refundedPaise + refund,
        netPaise: spend.netPaise - refund,
      });
    }
    return out;
  }

  /** The vendor's purchases for a project, newest first, with their seller orders. */
  async function purchasesOf(orgId: string, projectId: string) {
    const rows = await db
      .select()
      .from(commerceCheckouts)
      .where(
        and(eq(commerceCheckouts.buyerOrgId, orgId), eq(commerceCheckouts.projectId, projectId)),
      )
      .orderBy(desc(commerceCheckouts.createdAt))
      .limit(MAX_PURCHASES);
    const orders =
      rows.length === 0
        ? []
        : await db
            .select()
            .from(materialsOrders)
            .where(
              inArray(
                materialsOrders.checkoutId,
                rows.map((c) => c.id),
              ),
            );
    return { rows, orders };
  }

  return {
    job,

    /** §4: what can be bought for the job, at the vendor's tier, and for which milestone. */
    async options(orgId: string, projectId: string) {
      const { buyer, site } = await job(orgId, projectId);
      const [items, ordered, milestones] = await Promise.all([
        list.items(projectId),
        list.ordered(projectId),
        milestonesOf(projectId),
      ]);
      const variants = new Map(
        (await ports.variants([...new Set(items.map((i) => i.variantId))])).map((v) => [v.id, v]),
      );
      const now = clock.now();
      const lines = await Promise.all(
        items.map(async (item) => {
          const remaining = Math.max(item.quantity - (ordered.get(item.id) ?? 0), 0);
          const box = await buyBox.forVariant({
            variantId: item.variantId,
            city: site.city,
            pincode: site.pincode,
            quantity: Math.max(remaining, 1),
          });
          const variant = variants.get(item.variantId);
          const winner = box.winner;
          const discountBps =
            winner && variant && buyer.tier
              ? await trade.tierDiscountBps(
                  buyer.tier,
                  commissionScopes(winner.sellerOrgId, variant.categoryPath),
                  now,
                )
              : 0;
          return {
            item,
            variant,
            remaining,
            ordered: ordered.get(item.id) ?? 0,
            offer: winner && {
              ...winner,
              tierDiscountBps: discountBps,
              // One unit at the tier, before GST (trade-accounts.md T4).
              tradeUnitPaise: priceGoodsLine({
                unitPaise: winner.pricePaise,
                quantity: 1,
                gstRateBps: 0n,
                tierDiscountBps: BigInt(discountBps),
                interstate: false,
              }).taxablePaise,
            },
          };
        }),
      );
      return { buyer, site, lines, milestones };
    },

    /** The order priced as its checkout would be, freezing nothing (§4). */
    async preview(orgId: string, projectId: string, input: ProcurementInput) {
      const { buyer, site } = await job(orgId, projectId);
      const { lines, wantedBy } = await wanted(projectId, site, input);
      return { cart: await pricing.price(buyer, lines, site), wantedBy, lines };
    },

    /**
     * The network half of a job's purchase: R1-13's checkout, bought for the vendor (V3). Paid
     * by the business's credit line when asked (working-capital-credit.md WC4, R2-20's TC3).
     */
    async prepare(
      orgId: string,
      projectId: string,
      input: ProcurementInput & {
        delivery: DeliveryContact;
        payWith?: 'checkout' | 'trade_credit' | undefined;
        /** The organisations the buyer owns, from their session: who may draw on a line. */
        ownerOrgIds?: readonly string[] | undefined;
        /** All the buyer's organisations: their own goods are never paid with the line (WC4). */
        memberOrgIds?: readonly string[] | undefined;
      },
      actor: Actor,
    ) {
      const { buyer, site } = await job(orgId, projectId);
      const { lines, wantedBy } = await wanted(projectId, site, input);
      return checkouts.prepareFrom(
        {
          customerId: actor.id,
          wanted: lines,
          site,
          buyer,
          delivery: input.delivery,
          projectId,
          wantedBy,
          ...(input.payWith === 'trade_credit'
            ? {
                payWith: 'trade_credit' as const,
                ownerOrgIds: input.ownerOrgIds ?? [],
                ownSellerOrgIds: input.memberOrgIds ?? [],
              }
            : {}),
        },
        actor,
      );
    },

    /** The project's purchases and their spend (V5); a completed project's stay readable. */
    async purchases(orgId: string, projectId: string) {
      await list.projectFor(projectId, { kind: 'vendor', orgId });
      const [{ rows, orders }, spend] = await Promise.all([
        purchasesOf(orgId, projectId),
        spendFor(orgId, projectId),
      ]);
      return { rows, orders, spend: spend.get(projectId) ?? NO_SPEND };
    },

    /** The spend by project, for the Money page (§4): projects with a paid purchase. */
    async spendByProject(orgId: string): Promise<(Spend & { projectId: string })[]> {
      return [...(await spendFor(orgId)).entries()].map(([projectId, spend]) => ({
        projectId,
        ...spend,
      }));
    },
  };
}

export type Procurement = ReturnType<typeof createProcurement>;
