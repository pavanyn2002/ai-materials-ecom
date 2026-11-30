// RFQs for bulk quantities (docs/design/rfqs.md): a buyer posts lines and a site; sellers
// approved for a line's category bid with their own offers; the buyer accepts one bid per line
// and pays an ordinary checkout at the bid prices (R5). The RFQ follows its checkout: paid, it
// is ordered; lapsed, it is open again (R6).
//
// TD-03 (§10; purchasing.md P1): an RFQ made from a BOQ is owned as its BOQ is, a person's or a
// business's; its lines keep their BOQ rows, frozen into the order lines. A business's RFQ is read
// by its members with `org:purchases:read`, worked on with `:prepare`, and ordered for the business
// by a member who may place its purchases (`org:purchases:place`, TD-04); TD-05 brings approval.
import type { SettingsReader } from '../settings';
import { RfqBidSubmittedV1 } from '@platform/contracts';
import type { IdempotencyTx } from '@platform/db-kit';
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, gt, inArray, isNull, lte, type Column, type SQL } from 'drizzle-orm';
import { mayUse, type BoqAccess, type BoqNeed, type BoqOwner } from './boq-owners';
import type { BoqLineSource } from './boq-source-rules';
import type { CheckoutPricing, Site } from './checkout-pricing';
import type { CheckoutRequest, CheckoutSource, PreparedCheckout } from './checkouts';
import { mrpLevies, mrpPrice } from './offer-rules';
import type { CommercePorts, DeliveryEstimates, TradeBuyer, TradePricing } from './ports';
import type { PriceList } from './price-list';
import type { ApprovalSubject, Placement } from './purchase-approval-rules';
import type { RfqCheckoutHooks } from './rfq-hooks';
import {
  checkChoices,
  checkRfqLines,
  closesAt,
  RFQ_BID,
  type RfqLineInput,
  type RfqStatus,
} from './rfq-rules';
import { LINE_QUANTITY, RFQ_BID_DAYS, RFQ_BIDS_OPEN_DAYS, RFQ_LINES } from './settings';
import { commerceLocations, commercePriceItems, onSale, type MaterialsOrder } from './schema';
import { commerceCheckouts, type Checkout } from './schema-marketplace';
import {
  commerceRfqBids,
  commerceRfqLines,
  commerceRfqLineSources,
  commerceRfqs,
  type Rfq,
  type RfqBid,
  type RfqBidLine,
  type RfqLine,
} from './schema-rfqs';
import type { Actor, OrderStore } from './store';

export interface NewRfq {
  addressId: string;
  /** `YYYY-MM-DD`, IST. */
  wantedBy: string;
  note?: string | undefined;
  lines: RfqLineInput[];
}

export interface BidInput {
  validUntil: Date;
  note?: string | undefined;
  lines: { lineNo: number; offerId: string; unitPricePaise: bigint; deliveryBy: string }[];
}

/** An RFQ checked before its transaction (ADR-0023). */
export interface PreparedRfq {
  id: string;
  customerId: string;
  site: Site;
  input: NewRfq;
  lines: Omit<RfqLine, 'rfqId'>[];
  /**
   * TD-03: its owner and site when a BOQ made it, the BOQ, and each line's rows. TD-27: a
   * business's private quotation names its business and no BOQ.
   */
  owner?: { buyerOrgId: string | null; procurementContextId: string | null; boqId: string | null };
  sources?: ReadonlyMap<number, readonly BoqLineSource[]>;
  /** TD-27 (rate-agreements.md A2): the one supplier a private quotation is asked of. */
  privateSellerOrgId?: string | undefined;
}

/** TD-03, TD-04: who orders an RFQ, and what their session lets them do with its purchases. */
export interface RfqOrderer {
  access: BoqAccess;
  /** `org:purchases:place` in the active organisation (purchasing.md P5): may order for it. */
  place: boolean;
}

/** A buyer's choice of bid for a line; `bidVersion` is the bid as the buyer saw it (TD-03). */
export interface RfqChoice {
  lineNo: number;
  bidId: string;
  bidVersion?: number | undefined;
}

/** The RFQ's checkout, opened before its transaction, with the choices that made it. */
export interface PreparedRfqCheckout {
  rfqId: string;
  choices: { lineNo: number; bidId: string }[];
  /** Each chosen bid's version when it was priced: a bid changed since refuses the commit. */
  bidVersions: Map<string, number>;
  checkout: PreparedCheckout;
}

/** What Rfqs asks of checkouts: open one from bids, and commit it. */
export interface RfqCheckouts {
  prepareFrom(source: CheckoutSource, actor: Actor): Promise<PreparedCheckout>;
  commit(
    tx: IdempotencyTx,
    prepared: PreparedCheckout,
    actor: Actor,
  ): Promise<{ checkout: Checkout; orders: MaterialsOrder[] }>;
}

const MAX_BID_PAISE = 10_000_000_000n;
/** A bid's terms in one string; jsonb keeps no key order, so its fields are named. */
const termsOf = (lines: readonly RfqBidLine[]) =>
  lines.map((l) => `${l.lineNo}|${l.offerId}|${l.unitPricePaise}|${l.deliveryBy}`).join(';');
const LIST_LIMIT = 200;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const notFound = () => new AppError('NOT_FOUND', 404, 'No such RFQ.');
/** TD-03: one owner's RFQs, as BOQs' `ownedBy`: a person's own exclude a business's. */
const rfqsOf = (owner: BoqOwner): SQL =>
  owner.kind === 'org'
    ? eq(commerceRfqs.buyerOrgId, owner.orgId)
    : and(eq(commerceRfqs.customerId, owner.customerId), isNull(commerceRfqs.buyerOrgId))!;
const notOpen = () => new AppError('RFQ_NOT_OPEN', 409, 'This RFQ is not taking bids or orders.');

export { rfqCheckoutHooks, type RfqCheckoutHooks } from './rfq-hooks';

/**
 * R12: whose Identity address the site of an RFQ's checkout is: the RFQ's maker, whose address it
 * was posted with. For a business's RFQ the payer is the owner who ordered it, who need not be the
 * maker, so the order's site is looked up as the maker's (`siteOwnerOf`). Undefined for a checkout
 * that orders no RFQ.
 */
export const rfqSiteOwner =
  (db: Db) =>
  async (checkoutId: string): Promise<string | undefined> => {
    const [row] = await db
      .select({ customerId: commerceRfqs.customerId })
      .from(commerceCheckouts)
      .innerJoin(commerceRfqs, eq(commerceRfqs.id, commerceCheckouts.rfqId))
      .where(eq(commerceCheckouts.id, checkoutId));
    return row?.customerId;
  };

export function createRfqs(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  store: OrderStore;
  pricing: CheckoutPricing;
  priceList: PriceList;
  delivery: DeliveryEstimates;
  checkouts: RfqCheckouts;
  hooks: RfqCheckoutHooks;
  settings: SettingsReader;
  trade: TradePricing;
}) {
  const { db, clock, ports, store, pricing, priceList, delivery, checkouts, hooks } = deps;

  /** TD-03: each RFQ's lines' BOQ rows, by RFQ and line. */
  async function sourcesOf(ids: readonly string[]) {
    const rows =
      ids.length === 0
        ? []
        : await db
            .select()
            .from(commerceRfqLineSources)
            .where(inArray(commerceRfqLineSources.rfqId, [...ids]))
            .orderBy(asc(commerceRfqLineSources.boqId), asc(commerceRfqLineSources.rowNo));
    const out = new Map<string, Map<number, BoqLineSource[]>>();
    for (const r of rows) {
      const byLine = out.get(r.rfqId) ?? new Map<number, BoqLineSource[]>();
      byLine.set(r.lineNo, [
        ...(byLine.get(r.lineNo) ?? []),
        { boqId: r.boqId, rowNo: r.rowNo, quantity: r.quantity },
      ]);
      out.set(r.rfqId, byLine);
    }
    return out;
  }

  /** TD-03: the business an RFQ is bought for, verified for trade buying now; null for a person's. */
  async function buyerOf(rfq: Pick<Rfq, 'buyerOrgId'>): Promise<TradeBuyer | null> {
    if (rfq.buyerOrgId === null) return null;
    const [buyer] = await deps.trade.buyers([rfq.buyerOrgId]);
    return buyer ?? null;
  }

  const linesOf = (ids: readonly string[]) =>
    ids.length === 0
      ? Promise.resolve([] as RfqLine[])
      : db
          .select()
          .from(commerceRfqLines)
          .where(inArray(commerceRfqLines.rfqId, [...ids]))
          .orderBy(asc(commerceRfqLines.rfqId), asc(commerceRfqLines.lineNo));

  async function get(id: string): Promise<Rfq> {
    const [row] = await db.select().from(commerceRfqs).where(eq(commerceRfqs.id, id));
    if (!row) throw notFound();
    return row;
  }

  /** The RFQ with its lines (and their BOQ rows) and every bid: the buyer's and Ops' view. */
  async function view(rfq: Rfq) {
    const [lines, bids, sources] = await Promise.all([
      linesOf([rfq.id]),
      db
        .select()
        .from(commerceRfqBids)
        .where(eq(commerceRfqBids.rfqId, rfq.id))
        .orderBy(asc(commerceRfqBids.createdAt)),
      sourcesOf([rfq.id]),
    ]);
    return { rfq, lines, bids, sources: sources.get(rfq.id) ?? new Map<number, BoqLineSource[]>() };
  }

  /** Bids are taken while the RFQ is open and before it closes. */
  const takingBids = (rfq: Rfq) => rfq.status === 'open' && rfq.closesAt > clock.now();

  /** R2: the categories among these the seller may sell in (Seller Hub S2), each asked once. */
  async function eligibleCategories(orgId: string, categoryIds: Iterable<string>) {
    const out: string[] = [];
    for (const categoryId of new Set(categoryIds)) {
      if (await ports.mayOffer(orgId, await ports.categoryPath(categoryId))) out.push(categoryId);
    }
    return out;
  }

  /** R2: whether the seller may sell in some line's category. */
  const eligibleFor = async (orgId: string, lines: readonly RfqLine[]) =>
    (
      await eligibleCategories(
        orgId,
        lines.map((l) => l.categoryId),
      )
    ).length > 0;

  async function ownBid(rfqId: string, orgId: string): Promise<RfqBid | undefined> {
    const [bid] = await db
      .select()
      .from(commerceRfqBids)
      .where(and(eq(commerceRfqBids.rfqId, rfqId), eq(commerceRfqBids.sellerOrgId, orgId)));
    return bid;
  }

  /** R3: each bid line's problem, by line; empty when the bid stands. */
  async function bidProblems(orgId: string, rfq: Rfq, lines: readonly RfqLine[], input: BidInput) {
    const problems: { lineNo: number; problem: string }[] = [];
    const byNo = new Map(lines.map((l) => [l.lineNo, l]));
    const offerIds = [...new Set(input.lines.map((l) => l.offerId))];
    const offers = new Map(
      (offerIds.length === 0
        ? []
        : await db.select().from(commercePriceItems).where(inArray(commercePriceItems.id, offerIds))
      ).map((o) => [o.id, o]),
    );
    const locationIds = [...offers.values()].flatMap((o) => (o.locationId ? [o.locationId] : []));
    const locations = new Map(
      (locationIds.length === 0
        ? []
        : await db
            .select()
            .from(commerceLocations)
            .where(inArray(commerceLocations.id, locationIds))
      ).map((l) => [l.id, l]),
    );
    const variants = new Map(
      (await ports.variants([...new Set([...offers.values()].map((o) => o.variantId))])).map(
        (v) => [v.id, v],
      ),
    );
    const today = istDate(clock.now());
    // O10 (R3-16): the levies on each HSN in each offer's unit, asked once for the whole bid.
    const leviesOf = mrpLevies(ports.levyCharges?.bind(ports), clock.now());
    const seen = new Set<number>();
    for (const bidLine of input.lines) {
      const line = byNo.get(bidLine.lineNo);
      const offer = offers.get(bidLine.offerId);
      const variant = offer ? variants.get(offer.variantId) : undefined;
      const location = offer?.locationId ? locations.get(offer.locationId) : undefined;
      const fail = (problem: string) => problems.push({ lineNo: bidLine.lineNo, problem });
      if (!line || seen.has(bidLine.lineNo)) {
        fail('line_unknown');
        continue;
      }
      seen.add(bidLine.lineNo);
      if (!offer || offer.sellerOrgId !== orgId || !onSale(offer) || !variant?.sellable) {
        fail('offer_unavailable');
        continue;
      }
      // Q3: a described line is answered with an offer in its category.
      const answers = line.variantId
        ? offer.variantId === line.variantId
        : variant.categoryPath.includes(line.categoryId);
      if (!answers) {
        fail('offer_mismatch');
        continue;
      }
      if (!(await ports.mayOffer(orgId, variant.categoryPath))) {
        fail('category_not_approved');
        continue;
      }
      const days = await delivery.transitDays(
        [{ key: offer.id, city: location?.city ?? offer.city, pincode: location?.pincode ?? null }],
        { city: rfq.city, pincode: rfq.pincode },
      );
      if (days.get(offer.id) == null || location?.status === 'closed') {
        fail('not_serviceable');
        continue;
      }
      if (bidLine.unitPricePaise <= 0n || bidLine.unitPricePaise > MAX_BID_PAISE) {
        fail('price_invalid');
        continue;
      }
      if (offer.mrpPaise !== null) {
        // The bid's unit price with GST and the levies in the offer's unit, as checkout charges
        // it, never above the offer's MRP (O10, R3-16; the MRP includes every tax).
        const rate = await ports.gstRateBps(variant.hsn, clock.now());
        if (
          rate !== undefined &&
          mrpPrice(
            bidLine.unitPricePaise,
            rate,
            await leviesOf(variant.hsn, offer.unit),
            offer.unit,
          ).totalPaise > offer.mrpPaise
        ) {
          fail('price_above_mrp');
          continue;
        }
      }
      if (!DATE.test(bidLine.deliveryBy) || bidLine.deliveryBy < today) fail('delivery_invalid');
    }
    return problems;
  }

  /** Many RFQs with their lines and bids, read once for the page (the buyer's and Ops' lists). */
  async function viewMany(rfqs: readonly Rfq[]) {
    const ids = rfqs.map((r) => r.id);
    const [lines, bids, sources] = await Promise.all([
      linesOf(ids),
      ids.length === 0
        ? Promise.resolve([] as RfqBid[])
        : db
            .select()
            .from(commerceRfqBids)
            .where(inArray(commerceRfqBids.rfqId, ids))
            .orderBy(asc(commerceRfqBids.createdAt)),
      sourcesOf(ids),
    ]);
    return rfqs.map((rfq) => ({
      rfq,
      lines: lines.filter((l) => l.rfqId === rfq.id),
      bids: bids.filter((b) => b.rfqId === rfq.id),
      sources: sources.get(rfq.id) ?? new Map<number, BoqLineSource[]>(),
    }));
  }

  return {
    get,
    view,
    viewMany,
    linesOf,
    buyerOf,

    /** R1: the RFQ's lines and site, checked before its transaction. */
    async prepare(customerId: string, input: NewRfq): Promise<PreparedRfq> {
      checkRfqLines(input.lines, {
        maxLines: deps.settings.at(RFQ_LINES),
        maxQuantity: deps.settings.at(LINE_QUANTITY),
      });
      if (!DATE.test(input.wantedBy) || input.wantedBy <= istDate(clock.now())) {
        throw new AppError('RFQ_INVALID', 422, 'Choose a wanted-by date after today.');
      }
      const site = await pricing.site(customerId, input.addressId);
      // cities.md C4: no new RFQ for a city that is planned or paused; accepting a bid on an
      // RFQ made before the city paused goes on.
      await ports.takesWork?.(site);
      const skuOf = (l: RfqLineInput) => l.sku?.trim().toUpperCase() ?? '';
      const skus = input.lines.flatMap((l) => (l.sku ? [skuOf(l)] : []));
      const bySku = await ports.variantIdsBySku(skus);
      const missing = skus.filter((s) => !bySku.has(s));
      if (missing.length > 0) {
        throw new AppError('SKU_UNKNOWN', 422, `No product has the SKU ${missing.join(', ')}.`, {
          skus: missing,
        });
      }
      const variants = new Map((await ports.variants([...bySku.values()])).map((v) => [v.id, v]));
      const lines: Omit<RfqLine, 'rfqId'>[] = [];
      for (const [i, line] of input.lines.entries()) {
        const variant = line.sku ? variants.get(bySku.get(skuOf(line))!) : undefined;
        if (line.sku && !variant?.sellable) {
          throw new AppError('RFQ_INVALID', 422, `Item ${i + 1}: ${line.sku} is not on sale.`);
        }
        if (!line.sku && (await ports.categoryPath(line.categoryId!)).length === 0) {
          throw new AppError('RFQ_INVALID', 422, `Item ${i + 1}: choose one of our categories.`);
        }
        lines.push({
          lineNo: i + 1,
          variantId: variant?.id ?? null,
          categoryId: variant?.categoryId ?? line.categoryId!,
          description: variant ? `${variant.title} (${variant.sku})` : line.description!.trim(),
          quantity: line.quantity,
          unit: line.unit?.trim() || null,
        });
      }
      return { id: newId('rfq'), customerId, site, input, lines };
    },

    async commit(tx: IdempotencyTx, prepared: PreparedRfq, actor: Actor): Promise<Rfq> {
      const t = tx as Tx;
      const now = clock.now();
      const { site, input } = prepared;
      const [rfq] = await t
        .insert(commerceRfqs)
        .values({
          id: prepared.id,
          customerId: prepared.customerId,
          addressId: site.id,
          city: site.city,
          pincode: site.pincode,
          siteStateCode: site.siteStateCode,
          wantedBy: input.wantedBy,
          note: input.note?.trim() || null,
          closesAt: closesAt(now, input.wantedBy, deps.settings.at(RFQ_BIDS_OPEN_DAYS)),
          status: 'open',
          version: 1,
          createdAt: now,
          updatedAt: now,
          buyerOrgId: prepared.owner?.buyerOrgId ?? null,
          procurementContextId: prepared.owner?.procurementContextId ?? null,
          boqId: prepared.owner?.boqId ?? null,
          privateSellerOrgId: prepared.privateSellerOrgId ?? null,
        })
        .returning();
      await t
        .insert(commerceRfqLines)
        .values(prepared.lines.map((l) => ({ ...l, rfqId: rfq!.id })));
      const sources = [...(prepared.sources ?? new Map<number, BoqLineSource[]>())].flatMap(
        ([lineNo, rows]) => rows.map((r) => ({ rfqId: rfq!.id, lineNo, ...r })),
      );
      if (sources.length > 0) await t.insert(commerceRfqLineSources).values(sources);
      await store.audit(
        t,
        actor,
        'commerce.rfq.posted',
        { type: 'rfq', id: rfq!.id },
        {
          lines: prepared.lines.length,
          closesAt: rfq!.closesAt.toISOString(),
          ...(prepared.owner
            ? {
                boqId: prepared.owner.boqId,
                buyerOrgId: prepared.owner.buyerOrgId,
                procurementContextId: prepared.owner.procurementContextId,
                rows: sources.length,
              }
            : {}),
          ...(prepared.privateSellerOrgId
            ? { privateSellerOrgId: prepared.privateSellerOrgId }
            : {}),
        },
      );
      return rfq!;
    },

    /** TD-03: the RFQ if `access` may read or work on it (as its BOQ, B11); 404 otherwise. */
    async ofAccess(access: BoqAccess, id: string, need: BoqNeed): Promise<Rfq> {
      const rfq = await get(id);
      if (!mayUse(rfq, access, need)) throw notFound();
      return rfq;
    },

    /** One owner's RFQs, newest first: a person's own, or a business's (TD-03). */
    listFor: (owner: BoqOwner) =>
      db
        .select()
        .from(commerceRfqs)
        .where(rfqsOf(owner))
        .orderBy(desc(commerceRfqs.createdAt))
        .limit(LIST_LIMIT),

    listForOps: (
      status?: RfqStatus,
      /** Staff scoped to cities see only theirs (cities.md C7). */
      place?: ((city: Column, pincode: Column) => SQL) | undefined,
    ) =>
      db
        .select()
        .from(commerceRfqs)
        .where(
          and(
            place ? place(commerceRfqs.city, commerceRfqs.pincode) : undefined,
            status ? eq(commerceRfqs.status, status) : undefined,
          ),
        )
        .orderBy(desc(commerceRfqs.createdAt))
        .limit(LIST_LIMIT),

    /** The buyer (who prepares it, TD-03) or Ops cancel an open RFQ; its bids end with it. */
    async cancel(id: string, actor: Actor, access?: BoqAccess): Promise<Rfq> {
      return db.transaction(async (tx) => {
        const rfq = await hooks.lockRfq(tx, id);
        if (!rfq || (access !== undefined && !mayUse(rfq, access, 'prepare'))) throw notFound();
        if (rfq.status === 'cancelled') return rfq;
        if (rfq.status !== 'open') throw notOpen();
        const row = await hooks.moveRfq(tx, rfq, 'cancelled', actor);
        await hooks.moveBids(tx, id, () => 'expired');
        return row;
      });
    },

    /** R2: the open RFQs the seller may bid on, and those it bid on, newest first. */
    async inbox(orgId: string): Promise<{ rfq: Rfq; lines: RfqLine[]; bid: RfqBid | null }[]> {
      const now = clock.now();
      const live = and(eq(commerceRfqs.status, 'open'), gt(commerceRfqs.closesAt, now));
      // The categories asked for now, then the RFQs in those the seller may sell in, so the
      // limit counts only RFQs it may bid on.
      const asked = await db
        .selectDistinct({ categoryId: commerceRfqLines.categoryId })
        .from(commerceRfqLines)
        .innerJoin(commerceRfqs, eq(commerceRfqs.id, commerceRfqLines.rfqId))
        .where(live);
      const eligible = await eligibleCategories(
        orgId,
        asked.map((a) => a.categoryId),
      );
      const [open, bids, privately] = await Promise.all([
        eligible.length === 0
          ? Promise.resolve([] as Rfq[])
          : db
              .select()
              .from(commerceRfqs)
              .where(
                and(
                  live,
                  // TD-27: a private quotation is its one supplier's, never in another's inbox.
                  isNull(commerceRfqs.privateSellerOrgId),
                  inArray(
                    commerceRfqs.id,
                    db
                      .select({ id: commerceRfqLines.rfqId })
                      .from(commerceRfqLines)
                      .where(inArray(commerceRfqLines.categoryId, eligible)),
                  ),
                ),
              )
              .orderBy(desc(commerceRfqs.createdAt))
              .limit(LIST_LIMIT),
        db
          .select()
          .from(commerceRfqBids)
          .where(eq(commerceRfqBids.sellerOrgId, orgId))
          .orderBy(desc(commerceRfqBids.updatedAt))
          .limit(LIST_LIMIT),
        // TD-27: the private quotations asked of this supplier, whatever its categories.
        db
          .select()
          .from(commerceRfqs)
          .where(and(live, eq(commerceRfqs.privateSellerOrgId, orgId)))
          .orderBy(desc(commerceRfqs.createdAt))
          .limit(LIST_LIMIT),
      ]);
      const bidOf = new Map(bids.map((b) => [b.rfqId, b]));
      const openIds = new Set([...open, ...privately].map((r) => r.id));
      const bidOnly = bids.map((b) => b.rfqId).filter((id) => !openIds.has(id));
      const others =
        bidOnly.length === 0
          ? []
          : await db.select().from(commerceRfqs).where(inArray(commerceRfqs.id, bidOnly));
      const all = [...open, ...privately, ...others];
      const lines = await linesOf(all.map((r) => r.id));
      return all
        .map((rfq) => ({
          rfq,
          lines: lines.filter((l) => l.rfqId === rfq.id),
          bid: bidOf.get(rfq.id) ?? null,
        }))
        .sort((a, b) => b.rfq.createdAt.getTime() - a.rfq.createdAt.getTime());
    },

    /** One RFQ as the seller sees it (R2): the lines and its own bid only. */
    async forSeller(orgId: string, id: string) {
      const rfq = await get(id);
      const [lines, bid] = await Promise.all([linesOf([id]), ownBid(id, orgId)]);
      // TD-27: a private quotation is its one supplier's alone.
      if (rfq.privateSellerOrgId !== null && rfq.privateSellerOrgId !== orgId) throw notFound();
      const mayBid = rfq.privateSellerOrgId === orgId || (await eligibleFor(orgId, lines));
      if (!bid && !(takingBids(rfq) && mayBid)) throw notFound();
      return { rfq, lines, bid: bid ?? null };
    },

    /**
     * TD-27 (rate-agreements.md A2): a private quotation asked of one supplier the business
     * joined, by a member who prepares its purchases: an RFQ owned by the business, seen and bid
     * on by that supplier alone (its categories and readiness are still checked when it bids).
     */
    async preparePrivate(
      customerId: string,
      orgId: string,
      sellerOrgId: string,
      input: NewRfq,
    ): Promise<PreparedRfq> {
      const prepared = await this.prepare(customerId, input);
      return {
        ...prepared,
        owner: { buyerOrgId: orgId, procurementContextId: null, boqId: null },
        privateSellerOrgId: sellerOrgId,
      };
    },

    /** TD-27: a link ended: the open private quotations it carried are cancelled, bids ended. */
    async closePrivate(tx: Tx, buyerOrgId: string, sellerOrgId: string, actor: Actor) {
      const open = await tx
        .select({ id: commerceRfqs.id })
        .from(commerceRfqs)
        .where(
          and(
            eq(commerceRfqs.buyerOrgId, buyerOrgId),
            eq(commerceRfqs.privateSellerOrgId, sellerOrgId),
            eq(commerceRfqs.status, 'open'),
          ),
        );
      for (const { id } of open) {
        const rfq = await hooks.lockRfq(tx, id);
        if (rfq?.status !== 'open') continue;
        await hooks.moveRfq(tx, rfq, 'cancelled', actor);
        await hooks.moveBids(tx, id, () => 'expired');
      }
    },

    /** R3, R4: the seller's bid, made or replaced while the RFQ takes bids. */
    async bid(orgId: string, id: string, input: BidInput, actor: Actor): Promise<RfqBid> {
      const rfq = await get(id);
      const lines = await linesOf([id]);
      // TD-27: a private quotation takes its one supplier's bid only.
      const asked =
        rfq.privateSellerOrgId === null
          ? await eligibleFor(orgId, lines)
          : rfq.privateSellerOrgId === orgId;
      if (!asked) throw notFound();
      if (!takingBids(rfq)) throw notOpen();
      if ((await priceList.sellingSellers([orgId])).size === 0) {
        throw new AppError('SELLER_INELIGIBLE', 409, 'Your account cannot take orders now.');
      }
      const now = clock.now();
      const bidDays = deps.settings.at(RFQ_BID_DAYS);
      const latest = new Date(now.getTime() + bidDays * 86_400_000);
      if (input.validUntil <= now || input.validUntil > latest) {
        throw new AppError('BID_INVALID', 422, `Keep the bid open for up to ${bidDays} days.`);
      }
      if (input.lines.length === 0) {
        throw new AppError('BID_INVALID', 422, 'Bid on at least one item.');
      }
      const problems = await bidProblems(orgId, rfq, lines, input);
      if (problems.length > 0) {
        throw new AppError('BID_INVALID', 422, 'Some lines of the bid cannot stand.', { problems });
      }
      const variantOf = new Map(
        (
          await db
            .select({ id: commercePriceItems.id, variantId: commercePriceItems.variantId })
            .from(commercePriceItems)
            .where(inArray(commercePriceItems.id, [...new Set(input.lines.map((l) => l.offerId))]))
        ).map((o) => [o.id, o.variantId]),
      );
      const bidLines: RfqBidLine[] = input.lines
        .map((l) => ({
          lineNo: l.lineNo,
          offerId: l.offerId,
          variantId: variantOf.get(l.offerId)!,
          unitPricePaise: String(l.unitPricePaise),
          deliveryBy: l.deliveryBy,
        }))
        .sort((a, b) => a.lineNo - b.lineNo);
      return db.transaction(async (tx) => {
        const current = await hooks.lockRfq(tx, id);
        if (!current || !takingBids(current)) throw notOpen();
        const [earlier] = await tx
          .select()
          .from(commerceRfqBids)
          .where(and(eq(commerceRfqBids.rfqId, id), eq(commerceRfqBids.sellerOrgId, orgId)))
          .for('update');
        const values = {
          validUntil: input.validUntil,
          note: input.note?.trim() || null,
          lines: bidLines,
          updatedAt: now,
        };
        let row: RfqBid;
        if (earlier) {
          RFQ_BID.assert(earlier.status, 'submitted');
          [row] = (await tx
            .update(commerceRfqBids)
            .set({ ...values, status: 'submitted', version: earlier.version + 1 })
            .where(eq(commerceRfqBids.id, earlier.id))
            .returning()) as [RfqBid];
        } else {
          [row] = (await tx
            .insert(commerceRfqBids)
            .values({
              ...values,
              id: newId('rfb'),
              rfqId: id,
              sellerOrgId: orgId,
              status: 'submitted',
              version: 1,
              createdAt: now,
            })
            .returning()) as [RfqBid];
        }
        await store.audit(
          tx,
          actor,
          'commerce.rfq_bid.submitted',
          { type: 'rfq_bid', id: row.id },
          {
            rfqId: id,
            lines: bidLines.length,
            validUntil: input.validUntil.toISOString(),
          },
        );
        const changed =
          !earlier ||
          earlier.status !== 'submitted' ||
          termsOf(earlier.lines) !== termsOf(bidLines);
        if (changed) {
          await store.publish(tx, RfqBidSubmittedV1, {
            rfqId: id,
            bidId: row.id,
            customerId: current.customerId,
            sellerOrgId: orgId,
          });
        }
        return row;
      });
    },

    /** The seller takes its bid back while the RFQ is open. */
    async withdraw(orgId: string, id: string, actor: Actor): Promise<RfqBid> {
      return db.transaction(async (tx) => {
        const rfq = await hooks.lockRfq(tx, id);
        const [bid] = await tx
          .select()
          .from(commerceRfqBids)
          .where(and(eq(commerceRfqBids.rfqId, id), eq(commerceRfqBids.sellerOrgId, orgId)))
          .for('update');
        if (!rfq || !bid) throw notFound();
        if (bid.status === 'withdrawn') return bid;
        if (rfq.status !== 'open') throw notOpen();
        RFQ_BID.assert(bid.status, 'withdrawn');
        const [row] = await tx
          .update(commerceRfqBids)
          .set({ status: 'withdrawn', version: bid.version + 1, updatedAt: clock.now() })
          .where(eq(commerceRfqBids.id, bid.id))
          .returning();
        await store.audit(
          tx,
          actor,
          'commerce.rfq_bid.withdrawn',
          { type: 'rfq_bid', id: bid.id },
          {
            from: bid.status,
          },
        );
        return row!;
      });
    },

    /**
     * R4, R5: the buyer's choices opened as a checkout at the bid prices, before its transaction
     * (stock reserved, the intent open); `commitCheckout` records it on the RFQ.
     */
    async prepareCheckout(
      orderer: RfqOrderer,
      id: string,
      input: Omit<CheckoutRequest, 'addressId' | 'procurementContextId'> & {
        choices: RfqChoice[];
      },
      actor: Actor,
    ): Promise<PreparedRfqCheckout> {
      const { customerId } = orderer.access;
      const rfq = await get(id);
      if (!mayUse(rfq, orderer.access, 'read')) throw notFound();
      // purchasing.md P5 (TD-04; TD-05 brings approval): a business's RFQ is ordered for the
      // business by a member who may place its purchases, who also prepares them.
      if (rfq.buyerOrgId !== null && !(mayUse(rfq, orderer.access, 'prepare') && orderer.place)) {
        throw new AppError(
          'FORBIDDEN',
          403,
          'Only a member who places the business’s purchases may order its quotes.',
          {
            reason: 'org_purchases_order',
            orgId: rfq.buyerOrgId,
          },
        );
      }
      if (!takingBids(rfq)) throw notOpen();
      const buyer = await buyerOf(rfq);
      if (rfq.buyerOrgId !== null && buyer === null) {
        throw new AppError(
          'BUYER_NOT_VERIFIED',
          422,
          'This business is not verified for trade buying.',
        );
      }
      const { lines, bids, sources } = await view(rfq);
      const byId = new Map(bids.map((b) => [b.id, b]));
      checkChoices(input.choices, byId, new Set(lines.map((l) => l.lineNo)), clock.now());
      // TD-03: a bid changed since the buyer compared it is looked at again before it is ordered.
      const changed = input.choices.some(
        (c) => c.bidVersion !== undefined && c.bidVersion !== byId.get(c.bidId)!.version,
      );
      if (changed) {
        throw new AppError('BID_CHANGED', 409, 'A seller changed a bid you chose; look again.');
      }
      const quantityOf = new Map(lines.map((l) => [l.lineNo, l.quantity]));
      const wanted = input.choices.map(({ lineNo, bidId }) => {
        const line = byId.get(bidId)!.lines.find((l) => l.lineNo === lineNo)!;
        const rows = sources.get(lineNo);
        return {
          variantId: line.variantId,
          offerId: line.offerId,
          quantity: quantityOf.get(lineNo)!,
          unitPricePaise: BigInt(line.unitPricePaise),
          ...(rows?.length ? { sources: rows } : {}),
        };
      });
      const checkout = await checkouts.prepareFrom(
        {
          customerId,
          wanted,
          // The site as the RFQ was posted: its maker's address (a business's site address, and
          // organisation addresses at checkout, come with TD-04).
          site: await pricing.site(rfq.customerId, rfq.addressId),
          buyer,
          rfqId: rfq.id,
          expectedPayPaise:
            input.expectedPayPaise === undefined ? undefined : BigInt(input.expectedPayPaise),
          delivery: {
            contactName: input.contact.name.trim(),
            contactPhone: input.contact.phone,
            floor: input.floor?.trim() || null,
            note: input.note?.trim() || null,
          },
        },
        actor,
      );
      const bidVersions = new Map(
        input.choices.map((c) => [c.bidId, byId.get(c.bidId)!.version] as const),
      );
      const choices = input.choices.map(({ lineNo, bidId }) => ({ lineNo, bidId }));
      return { rfqId: rfq.id, choices, bidVersions, checkout };
    },

    /**
     * purchasing.md P11 (TD-05): the choices a member who prepares the business's purchases
     * would order, as what an approval of that order is for: each chosen bid's seller, the
     * line's units and its amount at the bid's price, delivered where the RFQ was posted for and
     * paid at the checkout. The same refusals as ordering (R4), none of them holding anything.
     */
    async quoteOrder(
      access: BoqAccess,
      id: string,
      choices: readonly RfqChoice[],
    ): Promise<{
      orgId: string;
      subject: ApprovalSubject;
      placement: Placement;
      siteId: string | null;
    }> {
      const rfq = await get(id);
      if (!mayUse(rfq, access, 'read')) throw notFound();
      if (rfq.buyerOrgId === null || !mayUse(rfq, access, 'prepare')) {
        throw new AppError(
          'FORBIDDEN',
          403,
          'Only a member who prepares a business’s purchases asks for approval of its quotes.',
          { reason: 'org_purchases_prepare' },
        );
      }
      if (!takingBids(rfq)) throw notOpen();
      const { lines, bids } = await view(rfq);
      const byId = new Map(bids.map((b) => [b.id, b]));
      checkChoices(choices, byId, new Set(lines.map((l) => l.lineNo)), clock.now());
      const moved = choices.some(
        (c) => c.bidVersion !== undefined && c.bidVersion !== byId.get(c.bidId)!.version,
      );
      if (moved) {
        throw new AppError('BID_CHANGED', 409, 'A seller changed a bid you chose; look again.');
      }
      const quantityOf = new Map(lines.map((l) => [l.lineNo, l.quantity]));
      const site = await pricing.site(rfq.customerId, rfq.addressId);
      return {
        orgId: rfq.buyerOrgId,
        subject: { kind: 'rfq', id: rfq.id, revision: null },
        siteId: rfq.procurementContextId,
        placement: {
          // The order's checkout names no site of the business: it goes to the RFQ's address.
          contextId: null,
          city: site.city,
          pincode: site.pincode,
          payWith: 'checkout',
          lines: choices.map(({ lineNo, bidId }) => {
            const bid = byId.get(bidId)!;
            const quantity = quantityOf.get(lineNo)!;
            const line = bid.lines.find((l) => l.lineNo === lineNo)!;
            return {
              variantId: line.variantId,
              sellerOrgId: bid.sellerOrgId,
              quantity,
              amountPaise: String(BigInt(line.unitPricePaise) * BigInt(quantity)),
            };
          }),
        },
      };
    },

    /** R6: one checkout at a time; the RFQ is ordering until it is paid or lapses. */
    async commitCheckout(tx: IdempotencyTx, prepared: PreparedRfqCheckout, actor: Actor) {
      const t = tx as Tx;
      const rfq = await hooks.lockRfq(t, prepared.rfqId);
      if (!rfq || !takingBids(rfq)) throw notOpen();
      // R4 again under the RFQ's lock, which bids and withdrawals take too: a chosen bid changed,
      // withdrawn or expired since it was priced refuses the order.
      const chosen = await t
        .select()
        .from(commerceRfqBids)
        .where(inArray(commerceRfqBids.id, [...prepared.bidVersions.keys()]))
        .for('update');
      const lines = await linesOf([rfq.id]);
      checkChoices(
        prepared.choices,
        new Map(chosen.map((b) => [b.id, b])),
        new Set(lines.map((l) => l.lineNo)),
        clock.now(),
      );
      if (chosen.some((b) => b.version !== prepared.bidVersions.get(b.id))) {
        throw new AppError('BID_CHANGED', 409, 'A seller changed a bid you chose; look again.');
      }
      const committed = await checkouts.commit(tx, prepared.checkout, actor);
      await hooks.moveRfq(t, rfq, 'ordering', actor, {
        checkoutId: committed.checkout.id,
        choices: prepared.choices,
      });
      return committed;
    },

    /** Q2: RFQs past their closing take no more bids; their bids end with them. */
    async sweep(): Promise<number> {
      const due = await db
        .select({ id: commerceRfqs.id })
        .from(commerceRfqs)
        .where(and(eq(commerceRfqs.status, 'open'), lte(commerceRfqs.closesAt, clock.now())))
        .limit(50);
      for (const { id } of due) {
        await db.transaction(async (tx) => {
          const rfq = await hooks.lockRfq(tx, id);
          if (rfq?.status !== 'open' || rfq.closesAt > clock.now()) return;
          await hooks.moveRfq(tx, rfq, 'expired', null);
          await hooks.moveBids(tx, id, () => 'expired');
        });
      }
      return due.length;
    },
  };
}

export type Rfqs = ReturnType<typeof createRfqs>;
