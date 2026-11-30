// Seller analytics (docs/design/seller-analytics.md): the storefront's counts recorded per day
// (A3), the shoppers refused for want of stock (A5), and a seller's period read back from those
// counts and from its own orders (A1, A4). The rules are insights-rules.ts.
import { istDate, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, gte, inArray, isNotNull, lt, lte, ne, sql } from 'drizzle-orm';
import type { BuyBoxService } from './buy-box';
import {
  addDays,
  bps,
  istStart,
  periodOf,
  priceStanding,
  rollUp,
  type OrderFacts,
  type OrderRollup,
  type Period,
  type RefundFacts,
} from './insights-rules';
import type { CommercePorts } from './ports';
import type { PriceList } from './price-list';
import {
  commerceLocations,
  commercePriceItems,
  materialsOrderClaims,
  materialsOrders,
  offerOnSale,
} from './schema';
import {
  commerceOfferSignalsDaily,
  commerceProductSignalsDaily,
  commerceStockoutMisses,
} from './schema-insights';
import { commerceCheckouts, commerceReturns } from './schema-marketplace';

/**
 * What the storefront reports (§4): the products a page listed, a product page's view of a
 * variant with the offer it showed first, and an add to a cart from the buy box (always naming
 * its offer). The product of a view or a cart is its variant's.
 */
export type StorefrontSignal =
  | { kind: 'listed'; productIds: readonly string[]; search: boolean }
  | {
      kind: 'viewed';
      variantId: string;
      quantity: number;
      city: string;
      shownOfferId: string | null;
    }
  | { kind: 'carted'; variantId: string; offerId: string; quantity: number };

/** A5: a shopper refused at checkout for want of this offer's stock. */
export interface StockoutMiss {
  offerId: string;
  sellerOrgId: string;
  units: number;
}

/** The most rows a product, price or lost-sales list answers. */
export const MAX_INSIGHT_ROWS = 200;
/** Refunds decided or paid, so under way or done (§4): a claim accepted waits for Finance. */
const CLAIM_REFUNDED = ['accepted', 'refunded', 'settled'] as const;
const RETURN_REFUNDED = new Set(['refunding', 'refunded', 'settled']);

interface ProductCounts {
  listed: number;
  searched: number;
  viewed: number;
}
interface OfferCounts {
  shown: number;
  carted: number;
  cartedUnits: number;
  stockoutViews: number;
}
interface OfferRef {
  id: string;
  sellerOrgId: string;
  variantId: string;
}

const NO_PRODUCT_COUNTS: ProductCounts = { listed: 0, searched: 0, viewed: 0 };
const NO_OFFER_COUNTS: OfferCounts = { shown: 0, carted: 0, cartedUnits: 0, stockoutViews: 0 };

const sum = (column: unknown) => sql<number>`coalesce(sum(${column}), 0)::int`;

/** One report's counters before they are written: each row once, in a stable order. */
function tally() {
  const products = new Map<string, ProductCounts>();
  const offers = new Map<string, OfferRef & { productId: string } & OfferCounts>();
  return {
    products,
    offers,
    product(productId: string, key: keyof ProductCounts) {
      const was = products.get(productId) ?? NO_PRODUCT_COUNTS;
      products.set(productId, { ...was, [key]: was[key] + 1 });
    },
    offer(offer: OfferRef, productId: string, add: Partial<OfferCounts>) {
      const was = offers.get(offer.id) ?? { ...offer, productId, ...NO_OFFER_COUNTS };
      offers.set(offer.id, {
        ...was,
        shown: was.shown + (add.shown ?? 0),
        carted: was.carted + (add.carted ?? 0),
        cartedUnits: was.cartedUnits + (add.cartedUnits ?? 0),
        stockoutViews: was.stockoutViews + (add.stockoutViews ?? 0),
      });
    },
  };
}

export function createInsights(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  buyBox: BuyBoxService;
  priceList: PriceList;
}) {
  const { db, clock, ports, buyBox, priceList } = deps;
  const today = () => istDate(clock.now());

  /** One upsert per table, rows in key order so concurrent reports lock alike. */
  async function write(day: string, counts: ReturnType<typeof tally>) {
    const byKey = <T>(rows: Map<string, T>) =>
      [...rows].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    if (counts.products.size > 0) {
      const t = commerceProductSignalsDaily;
      await db
        .insert(t)
        .values(byKey(counts.products).map(([productId, c]) => ({ day, productId, ...c })))
        .onConflictDoUpdate({
          target: [t.day, t.productId],
          set: {
            listed: sql`${t.listed} + excluded.listed`,
            searched: sql`${t.searched} + excluded.searched`,
            viewed: sql`${t.viewed} + excluded.viewed`,
          },
        });
    }
    if (counts.offers.size > 0) {
      const t = commerceOfferSignalsDaily;
      await db
        .insert(t)
        .values(
          byKey(counts.offers).map(([, o]) => ({
            day,
            offerId: o.id,
            sellerOrgId: o.sellerOrgId,
            productId: o.productId,
            variantId: o.variantId,
            shown: o.shown,
            carted: o.carted,
            cartedUnits: o.cartedUnits,
            stockoutViews: o.stockoutViews,
          })),
        )
        .onConflictDoUpdate({
          target: [t.day, t.offerId],
          set: {
            shown: sql`${t.shown} + excluded.shown`,
            carted: sql`${t.carted} + excluded.carted`,
            cartedUnits: sql`${t.cartedUnits} + excluded.carted_units`,
            stockoutViews: sql`${t.stockoutViews} + excluded.stockout_views`,
          },
        });
    }
  }

  /** The offers named in a report, by id. */
  async function offersNamed(signals: readonly StorefrontSignal[]) {
    const ids = new Set(
      signals.flatMap((s) =>
        s.kind === 'carted'
          ? [s.offerId]
          : s.kind === 'viewed' && s.shownOfferId
            ? [s.shownOfferId]
            : [],
      ),
    );
    if (ids.size === 0) return new Map<string, OfferRef>();
    const rows = await db
      .select({
        id: commercePriceItems.id,
        sellerOrgId: commercePriceItems.sellerOrgId,
        variantId: commercePriceItems.variantId,
      })
      .from(commercePriceItems)
      .where(inArray(commercePriceItems.id, [...ids]));
    return new Map(rows.map((o) => [o.id, o]));
  }

  /** On-sale offers of the viewed variants that track stock and have little: the candidates for A5. */
  async function lowOffers(variantIds: readonly string[]) {
    if (variantIds.length === 0) return [];
    return db
      .select({
        variantId: commercePriceItems.variantId,
        available: sql<number>`(${commercePriceItems.stockOnHand} - ${commercePriceItems.stockReserved})::int`,
      })
      .from(commercePriceItems)
      .where(
        and(
          inArray(commercePriceItems.variantId, [...new Set(variantIds)]),
          eq(commercePriceItems.stockTracked, true),
          offerOnSale(),
        ),
      );
  }

  /**
   * A5: the offers a view's buy box leaves out only for want of stock, in the visitor's city. The
   * buy box is worked out only when some offer of the variant is short of the quantity.
   */
  async function shortOf(
    signal: Extract<StorefrontSignal, { kind: 'viewed' }>,
    low: Awaited<ReturnType<typeof lowOffers>>,
  ): Promise<OfferRef[]> {
    const short = low.some(
      (o) => o.variantId === signal.variantId && o.available < signal.quantity,
    );
    if (!short) return [];
    const box = await buyBox.forVariant({
      variantId: signal.variantId,
      city: signal.city,
      pincode: null,
      quantity: signal.quantity,
    });
    return box.excluded
      .filter(({ reasons }) => reasons.length === 1 && reasons[0] === 'out_of_stock')
      .map(({ offer }) => ({
        id: offer.offerId,
        sellerOrgId: offer.sellerOrgId,
        variantId: signal.variantId,
      }));
  }

  /**
   * A3: adds the storefront's report to today's counters; what was counted. A listing counts its
   * known products; a view its variant's product, the offer the page showed first (when it sells
   * the variant) and the offers short of stock; a cart the offer it names, likewise.
   */
  async function record(signals: readonly StorefrontSignal[]): Promise<number> {
    const listedIds = signals.flatMap((s) => (s.kind === 'listed' ? s.productIds : []));
    const viewedSignals = signals.flatMap((s) => (s.kind === 'viewed' ? [s] : []));
    const [known, variants, named, low] = await Promise.all([
      ports.productIds([...new Set(listedIds)]),
      facts(signals.flatMap((s) => (s.kind === 'listed' ? [] : [s.variantId]))),
      offersNamed(signals),
      lowOffers(viewedSignals.map((s) => s.variantId)),
    ]);
    const counts = tally();
    let counted = 0;
    for (const signal of signals) {
      if (signal.kind === 'listed') {
        for (const productId of new Set(signal.productIds)) {
          if (!known.has(productId)) continue;
          counts.product(productId, signal.search ? 'searched' : 'listed');
          counted += 1;
        }
        continue;
      }
      const variant = variants.get(signal.variantId);
      if (!variant) continue;
      const offerId = signal.kind === 'carted' ? signal.offerId : signal.shownOfferId;
      const offer = offerId ? named.get(offerId) : undefined;
      const sells = offer?.variantId === variant.id ? offer : undefined;
      if (signal.kind === 'carted') {
        if (!sells) continue;
        counts.offer(sells, variant.productId, { carted: 1, cartedUnits: signal.quantity });
        counted += 1;
        continue;
      }
      counts.product(variant.productId, 'viewed');
      counted += 1;
      if (sells) counts.offer(sells, variant.productId, { shown: 1 });
      for (const short of await shortOf(signal, low)) {
        counts.offer(short, variant.productId, { stockoutViews: 1 });
      }
    }
    await write(today(), counts);
    return counted;
  }

  /** A5: once per shopper, offer and day, keeping the most units wanted. */
  async function missed(customerId: string, misses: readonly StockoutMiss[]): Promise<void> {
    if (misses.length === 0) return;
    const t = commerceStockoutMisses;
    const day = today();
    await db
      .insert(t)
      .values(misses.map((m) => ({ day, customerId, ...m })))
      .onConflictDoUpdate({
        target: [t.day, t.offerId, t.customerId],
        set: { units: sql`greatest(${t.units}, excluded.units)` },
      });
  }

  /** A4: the seller's orders whose checkout was paid in the period, with their refunds. */
  async function ordersIn(orgId: string, period: Period) {
    const rows = await db
      .select({ order: materialsOrders, paidAt: commerceCheckouts.paidAt })
      .from(materialsOrders)
      .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
      .where(
        and(
          eq(materialsOrders.kind, 'marketplace'),
          eq(materialsOrders.sellerOrgId, orgId),
          isNotNull(commerceCheckouts.paidAt),
          gte(commerceCheckouts.paidAt, istStart(period.from)),
          lt(commerceCheckouts.paidAt, istStart(addDays(period.to, 1))),
        ),
      );
    const orders: OrderFacts[] = rows.map(({ order, paidAt }) => ({
      id: order.id,
      paidAt: paidAt!,
      status: order.status,
      cancelReason: order.cancelReason,
      cancelledBy: order.cancelledBy,
      acceptBy: order.acceptBy,
      confirmedAt: order.confirmedAt,
      promisedDate: order.promisedDate,
      deliveredAt: order.deliveredAt,
      city: order.city,
      stateCode: order.siteStateCode,
      lines: order.lines,
    }));
    const ids = orders.map((o) => o.id);
    if (ids.length === 0) return { orders, refunds: [] as RefundFacts[], rows };
    const [claims, returns] = await Promise.all([
      db
        .select()
        .from(materialsOrderClaims)
        .where(
          and(
            inArray(materialsOrderClaims.orderId, ids),
            inArray(materialsOrderClaims.status, CLAIM_REFUNDED),
          ),
        ),
      db
        .select()
        .from(commerceReturns)
        .where(
          and(
            inArray(commerceReturns.orderId, ids),
            eq(commerceReturns.kind, 'return'),
            ne(commerceReturns.status, 'withdrawn'),
          ),
        ),
    ]);
    const refunds: RefundFacts[] = [
      ...claims.map((c) => ({
        orderId: c.orderId,
        returned: [],
        // A claim decided before its lines were kept counts in the totals only.
        refunded:
          c.refundLines ??
          (c.refundPaise ? [{ lineNo: -1, totalPaise: String(c.refundPaise) }] : []),
      })),
      ...returns.map((r) => ({
        orderId: r.orderId,
        returned: r.lines,
        refunded: r.outcome === 'refund' && RETURN_REFUNDED.has(r.status) ? r.refundLines : [],
      })),
    ];
    return { orders, refunds, rows };
  }

  const inPeriod = <T extends { day: unknown }>(t: T, period: Period) =>
    and(gte(t.day as never, period.from), lte(t.day as never, period.to));

  async function offerSignals(orgId: string, period: Period) {
    const t = commerceOfferSignalsDaily;
    const where = and(eq(t.sellerOrgId, orgId), inPeriod(t, period));
    const [byOffer, byDay] = await Promise.all([
      db
        .select({
          offerId: t.offerId,
          productId: t.productId,
          variantId: t.variantId,
          shown: sum(t.shown),
          carted: sum(t.carted),
          cartedUnits: sum(t.cartedUnits),
          stockoutViews: sum(t.stockoutViews),
        })
        .from(t)
        .where(where)
        .groupBy(t.offerId, t.productId, t.variantId),
      db
        .select({ day: t.day, shown: sum(t.shown), carted: sum(t.carted) })
        .from(t)
        .where(where)
        .groupBy(t.day),
    ]);
    return { byOffer, byDay };
  }

  async function productSignals(productIds: readonly string[], period: Period) {
    if (productIds.length === 0) return { byProduct: [], byDay: [] };
    const t = commerceProductSignalsDaily;
    const where = and(inArray(t.productId, [...productIds]), inPeriod(t, period));
    const [byProduct, byDay] = await Promise.all([
      db
        .select({
          productId: t.productId,
          listed: sum(t.listed),
          searched: sum(t.searched),
          viewed: sum(t.viewed),
        })
        .from(t)
        .where(where)
        .groupBy(t.productId),
      db
        .select({ day: t.day, viewed: sum(t.viewed) })
        .from(t)
        .where(where)
        .groupBy(t.day),
    ]);
    return { byProduct, byDay };
  }

  async function missesOf(orgId: string, period: Period) {
    const t = commerceStockoutMisses;
    return db
      .select({
        offerId: t.offerId,
        shoppers: sql<number>`count(*)::int`,
        units: sum(t.units),
      })
      .from(t)
      .where(and(eq(t.sellerOrgId, orgId), inPeriod(t, period)))
      .groupBy(t.offerId);
  }

  /**
   * Q4: the seller's live offers against the lowest public offer of every other seller: on sale,
   * from a seller still selling and a location still open, as the product page shows them.
   */
  async function prices(orgId: string) {
    const mine = await db
      .select()
      .from(commercePriceItems)
      .where(and(eq(commercePriceItems.sellerOrgId, orgId), offerOnSale()));
    if (mine.length === 0) return [];
    const rows = await db
      .select({
        sellerOrgId: commercePriceItems.sellerOrgId,
        variantId: commercePriceItems.variantId,
        city: commercePriceItems.city,
        pricePaise: commercePriceItems.pricePaise,
        locationStatus: commerceLocations.status,
      })
      .from(commercePriceItems)
      .leftJoin(commerceLocations, eq(commerceLocations.id, commercePriceItems.locationId))
      .where(
        and(
          inArray(commercePriceItems.variantId, [...new Set(mine.map((o) => o.variantId))]),
          ne(commercePriceItems.sellerOrgId, orgId),
          offerOnSale(),
        ),
      );
    const selling = await priceList.sellingSellers([...new Set(rows.map((r) => r.sellerOrgId))]);
    const all = rows.filter(
      (r) =>
        selling.has(r.sellerOrgId) && (r.locationStatus === null || r.locationStatus === 'active'),
    );
    const key = (variantId: string, city: string) => `${variantId}|${city.trim().toLowerCase()}`;
    // Each other seller once, at its lowest price for the item in the city.
    const others = new Map<string, Map<string, bigint>>();
    for (const o of all) {
      const sellers = others.get(key(o.variantId, o.city)) ?? new Map<string, bigint>();
      const best = sellers.get(o.sellerOrgId);
      if (best === undefined || o.pricePaise < best) sellers.set(o.sellerOrgId, o.pricePaise);
      others.set(key(o.variantId, o.city), sellers);
    }
    return mine.map((offer) => ({
      offer,
      ...priceStanding(offer.pricePaise, [
        ...(others.get(key(offer.variantId, offer.city))?.values() ?? []),
      ]),
    }));
  }

  /** The variants' catalogue facts, by id. */
  async function facts(variantIds: Iterable<string>) {
    const ids = [...new Set(variantIds)];
    return new Map((ids.length ? await ports.variants(ids) : []).map((v) => [v.id, v]));
  }

  /** Everything a period is read from, once per request; the money needs no prices. */
  async function gather(orgId: string, period: Period, withPrices = true) {
    const [{ orders, refunds }, offers, misses, priced] = await Promise.all([
      ordersIn(orgId, period),
      offerSignals(orgId, period),
      missesOf(orgId, period),
      withPrices ? prices(orgId) : Promise.resolve([]),
    ]);
    const missed = misses.length
      ? await db
          .select()
          .from(commercePriceItems)
          .where(
            and(
              eq(commercePriceItems.sellerOrgId, orgId),
              inArray(
                commercePriceItems.id,
                misses.map((m) => m.offerId),
              ),
            ),
          )
      : [];
    const rolled = rollUp(orders, refunds);
    const variants = await facts([
      ...rolled.byVariant.keys(),
      ...offers.byOffer.map((o) => o.variantId),
      ...priced.map((p) => p.offer.variantId),
      ...missed.map((o) => o.variantId),
    ]);
    return { rolled, offers, misses, missed, priced, variants };
  }

  type Gathered = Awaited<ReturnType<typeof gather>>;

  /** Each product's title: its first known variant's. */
  function titles(variants: Gathered['variants']) {
    const byProduct = new Map<string, string>();
    for (const v of variants.values()) {
      if (!byProduct.has(v.productId)) byProduct.set(v.productId, v.title);
    }
    return byProduct;
  }

  /** The order roll-ups by product rather than variant. */
  function byProduct(g: Gathered) {
    const out = new Map<string, OrderRollup>();
    for (const [variantId, r] of g.rolled.byVariant) {
      const productId = g.variants.get(variantId)?.productId;
      if (!productId) continue;
      const into = out.get(productId);
      out.set(productId, into ? merge(into, r) : { ...r });
    }
    return out;
  }

  /** The seller's offer counters by product. */
  function offersByProduct(g: Gathered) {
    const out = new Map<string, OfferTotals>();
    for (const o of g.offers.byOffer) {
      const into = out.get(o.productId) ?? NO_OFFER_TOTALS;
      out.set(o.productId, {
        shown: into.shown + o.shown,
        carted: into.carted + o.carted,
        cartedUnits: into.cartedUnits + o.cartedUnits,
        stockoutViews: into.stockoutViews + o.stockoutViews,
      });
    }
    return out;
  }

  /** A5: each offer that lost sales, with its stock now. */
  function lostSalesOf(g: Gathered) {
    const missOf = new Map(g.misses.map((m) => [m.offerId, m]));
    const offerRows = new Map(g.offers.byOffer.map((o) => [o.offerId, o]));
    const offerFacts = new Map(g.missed.map((o) => [o.id, o]));
    for (const p of g.priced) offerFacts.set(p.offer.id, p.offer);
    const ids = new Set([
      ...g.misses.map((m) => m.offerId),
      ...g.offers.byOffer.filter((o) => o.stockoutViews > 0).map((o) => o.offerId),
    ]);
    return [...ids]
      .map((offerId) => {
        const offer = offerFacts.get(offerId);
        const row = offerRows.get(offerId);
        const variantId = offer?.variantId ?? row?.variantId;
        const variant = variantId ? g.variants.get(variantId) : undefined;
        return {
          offerId,
          productId: variant?.productId ?? row?.productId ?? null,
          title: variant?.title ?? null,
          sku: variant?.sku ?? null,
          city: offer?.city ?? null,
          stockoutViews: row?.stockoutViews ?? 0,
          refusedShoppers: missOf.get(offerId)?.shoppers ?? 0,
          refusedUnits: missOf.get(offerId)?.units ?? 0,
          availableNow: offer?.stockTracked ? offer.stockOnHand - offer.stockReserved : null,
        };
      })
      .sort((a, b) => b.refusedUnits - a.refusedUnits || b.stockoutViews - a.stockoutViews)
      .slice(0, MAX_INSIGHT_ROWS);
  }

  /** Q4: furthest above the lowest other price first; offers alone in their city last. */
  function pricesOf(g: Gathered) {
    return g.priced
      .map((p) => {
        const variant = g.variants.get(p.offer.variantId);
        return {
          offerId: p.offer.id,
          productId: variant?.productId ?? null,
          title: variant?.title ?? null,
          sku: variant?.sku ?? null,
          city: p.offer.city,
          pricePaise: p.offer.pricePaise.toString(),
          lowestOtherPaise: p.lowestOtherPaise?.toString() ?? null,
          otherSellers: p.otherSellers,
          cheapest: p.cheapest,
          gapBps: p.gapBps,
        };
      })
      .sort((a, b) => (b.gapBps ?? -Infinity) - (a.gapBps ?? -Infinity))
      .slice(0, MAX_INSIGHT_ROWS);
  }

  /** §4: the period's counts, for members and owners (A1, A2). */
  async function overview(orgId: string, period: Period) {
    const g = await gather(orgId, period);
    const ordered = byProduct(g);
    const productIds = new Set([...ordered.keys(), ...g.offers.byOffer.map((o) => o.productId)]);
    for (const p of g.priced) {
      const productId = g.variants.get(p.offer.variantId)?.productId;
      if (productId) productIds.add(productId);
    }
    const shared = await productSignals([...productIds], period);
    const sharedOf = new Map(shared.byProduct.map((p) => [p.productId, p]));
    const offerTotals = offersByProduct(g);
    const title = titles(g.variants);
    const products = [...productIds]
      .map((productId) => {
        const s = sharedOf.get(productId);
        const o = offerTotals.get(productId) ?? NO_OFFER_TOTALS;
        const r = ordered.get(productId);
        return {
          productId,
          title: title.get(productId) ?? null,
          listed: s?.listed ?? 0,
          searched: s?.searched ?? 0,
          viewed: s?.viewed ?? 0,
          ...o,
          ...countsOf(r),
          conversionBps: bps(r?.orders ?? 0, o.shown),
        };
      })
      .sort(
        (a, b) =>
          b.orders - a.orders ||
          b.shown - a.shown ||
          b.viewed - a.viewed ||
          (a.title ?? '').localeCompare(b.title ?? ''),
      )
      .slice(0, MAX_INSIGHT_ROWS);

    const sharedSum = (key: 'listed' | 'searched' | 'viewed') =>
      shared.byProduct.reduce((acc, p) => acc + p[key], 0);
    const offerSum = (key: keyof OfferTotals) =>
      g.offers.byOffer.reduce((acc, o) => acc + o[key], 0);
    const viewedByDay = new Map(shared.byDay.map((d) => [d.day, d.viewed]));
    const offerByDay = new Map(g.offers.byDay.map((d) => [d.day, d]));
    const shown = offerSum('shown');
    const f = g.rolled.fulfilment;
    return {
      period: { from: period.from, to: period.to },
      totals: {
        listed: sharedSum('listed'),
        searched: sharedSum('searched'),
        viewed: sharedSum('viewed'),
        shown,
        carted: offerSum('carted'),
        cartedUnits: offerSum('cartedUnits'),
        ...countsOf(g.rolled.totals),
        stockoutViews: offerSum('stockoutViews'),
        refusedShoppers: g.misses.reduce((acc, m) => acc + m.shoppers, 0),
        refusedUnits: g.misses.reduce((acc, m) => acc + m.units, 0),
        conversionBps: bps(g.rolled.totals.orders, shown),
      },
      days: period.days.map((day) => {
        const r = g.rolled.byDay.get(day);
        return {
          day,
          viewed: viewedByDay.get(day) ?? 0,
          shown: offerByDay.get(day)?.shown ?? 0,
          carted: offerByDay.get(day)?.carted ?? 0,
          orders: r?.orders ?? 0,
          units: r?.units ?? 0,
        };
      }),
      products,
      areas: [...g.rolled.byArea.values()]
        .map((a) => ({ stateCode: a.stateCode, city: a.city, orders: a.orders, units: a.units }))
        .sort((a, b) => b.orders - a.orders || b.units - a.units || a.city.localeCompare(b.city)),
      fulfilment: {
        ...f,
        acceptedOnTimeBps: bps(f.acceptedOnTime, f.acceptDue),
        deliveredOnTimeBps: bps(f.deliveredOnTime, f.deliveredPromised),
      },
      lostSales: lostSalesOf(g),
      prices: pricesOf(g),
    };
  }

  /** §4: the period's money, for owners (A2). Net is gross less cancelled and refunded. */
  async function sales(orgId: string, period: Period) {
    const g = await gather(orgId, period, false);
    const title = titles(g.variants);
    const priceOf = new Map(g.missed.map((o) => [o.id, o.pricePaise]));
    const lost = g.misses.reduce(
      (acc, m) => acc + BigInt(m.units) * (priceOf.get(m.offerId) ?? 0n),
      0n,
    );
    const t = g.rolled.totals;
    return {
      period: { from: period.from, to: period.to },
      totals: {
        grossPaise: t.grossPaise.toString(),
        cancelledPaise: t.cancelledPaise.toString(),
        refundedPaise: t.refundedPaise.toString(),
        netPaise: net(t).toString(),
        lostPaise: lost.toString(),
      },
      days: period.days.map((day) => {
        const r = g.rolled.byDay.get(day);
        return {
          day,
          grossPaise: (r?.grossPaise ?? 0n).toString(),
          netPaise: (r ? net(r) : 0n).toString(),
        };
      }),
      products: [...byProduct(g)]
        .sort(([, a], [, b]) => byGross(a, b))
        .map(([productId, r]) => ({
          productId,
          title: title.get(productId) ?? null,
          grossPaise: r.grossPaise.toString(),
          netPaise: net(r).toString(),
        })),
      areas: [...g.rolled.byArea.values()].sort(byGross).map((a) => ({
        stateCode: a.stateCode,
        city: a.city,
        grossPaise: a.grossPaise.toString(),
      })),
    };
  }

  /** A6 against today. */
  const period = (input: { from?: string | undefined; to?: string | undefined }) =>
    periodOf(input, today());

  // `ordersIn`: a period's orders as these figures count them, for distribution (TD-18, S11).
  return { record, missed, overview, sales, period, ordersIn };
}

export type Insights = ReturnType<typeof createInsights>;

interface OfferTotals {
  shown: number;
  carted: number;
  cartedUnits: number;
  stockoutViews: number;
}

const NO_OFFER_TOTALS: OfferTotals = { shown: 0, carted: 0, cartedUnits: 0, stockoutViews: 0 };

/** The roll-up's counts; zero for a product without orders. */
const countsOf = (r: OrderRollup | undefined) => ({
  orders: r?.orders ?? 0,
  units: r?.units ?? 0,
  cancelled: r?.cancelled ?? 0,
  returns: r?.returns ?? 0,
  returnedUnits: r?.returnedUnits ?? 0,
});

const net = (r: OrderRollup) => r.grossPaise - r.cancelledPaise - r.refundedPaise;

const byGross = (a: OrderRollup, b: OrderRollup) =>
  b.grossPaise > a.grossPaise ? 1 : b.grossPaise < a.grossPaise ? -1 : 0;

const merge = (a: OrderRollup, b: OrderRollup): OrderRollup => ({
  orders: a.orders + b.orders,
  units: a.units + b.units,
  cancelled: a.cancelled + b.cancelled,
  returns: a.returns + b.returns,
  returnedUnits: a.returnedUnits + b.returnedUnits,
  grossPaise: a.grossPaise + b.grossPaise,
  cancelledPaise: a.cancelledPaise + b.cancelledPaise,
  refundedPaise: a.refundedPaise + b.refundedPaise,
});
