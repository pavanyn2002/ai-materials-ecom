// A variant's buy box (docs/design/offers.md §1): its active offers with what Network, Reviews,
// Catalogue and Logistics say of them now, ranked by the pure rules in offer-rules.ts (O4, O5).
// Nothing is cached, so a seller turning ineligible or a location closing counts at once.
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq } from 'drizzle-orm';
import {
  compareOffers,
  couldSell,
  exclusionReasons,
  FREIGHT_QUOTES,
  landedPaise,
  MAX_BUY_BOX_CANDIDATES,
  MAX_FREIGHT_QUOTES,
  rankBuyBox,
  ratingTenths,
  type RatingRule,
  withGst,
  type BuyBox,
  type BuyBoxCandidate,
} from './offer-rules';
import type { CommercePorts, DeliveryEstimates } from './ports';
import type { PriceList } from './price-list';
import type { PriceUnit } from './rules';
import { commerceLocations, commercePriceItems, offerOnSale, onSale } from './schema';
import type { LevyCharge } from '../pricing';
import type { SettingsReader } from '../settings';
import { HOME_CITY } from './city-settings';
import { priceHistories } from './offer-prices';
import { priorPriceOf, type PricePoint, type PriorPrice } from './prior-price-rules';
import {
  BUY_BOX_MIN_REVIEWS,
  BUY_BOX_NEUTRAL_RATING,
  PRIOR_PRICE_BASIS,
  PRIOR_PRICE_WINDOW,
  stockFreshnessLimits,
} from './settings';
import { stockCountedAt, stockFreshness, type StockFreshness } from './stock-rules';

/** A candidate with what the storefront and Ops show of it. */
export interface BuyBoxOffer extends BuyBoxCandidate {
  variantId: string;
  locationId: string | null;
  city: string;
  unit: PriceUnit;
  mrpPaise: bigint | null;
  /** The variant's GST rate now; null when Pricing has none. */
  gstRateBps: number | null;
  /**
   * The levies besides GST on its HSN in the offer's unit now (adaptability.md §4.2, R3-16):
   * absent or [] when none; null when one cannot be priced, so the offer is not shown priced.
   */
  levies?: readonly LevyCharge[] | null;
  /** Where a located offer is collected from, for its freight; null for a city-wide offer. */
  pickupPincode: string | null;
  /**
   * offers.md §3.1 (plan TD-08b): how far its count can be trusted now, under the limits in
   * force, and when it was counted (null untracked or never counted). Shown, never ranked: a
   * stale count asks the seller to confirm when it accepts; it neither sells nor refuses.
   */
  stockFreshness: StockFreshness;
  stockCountedAt: Date | null;
}

export interface BuyBoxQuery {
  variantId: string;
  city: string;
  /** Transit days by PIN code (offers.md §6), and freight for the landed price (G4). */
  pincode: string | null;
  quantity: number;
}

/** What search lists of a product (storefront-gaps.md G1): its cheapest variant's winner's. */
export interface OfferFacts {
  productId: string;
  offered: boolean;
  /** Per unit with GST, as the card shows it; null when no offer can sell now. */
  pricePaise: bigint | null;
  inStock: boolean;
  dispatchDays: number | null;
  at: Date;
}

export function createBuyBox(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  priceList: PriceList;
  delivery: DeliveryEstimates;
  settings: SettingsReader;
}) {
  const { db, clock, ports, priceList, delivery } = deps;
  /** Q6's rating rule in force now: the product page and the listings rank alike. */
  const ratingRule = (): RatingRule => ({
    minReviews: deps.settings.at(BUY_BOX_MIN_REVIEWS),
    neutralTenths: deps.settings.at(BUY_BOX_NEUTRAL_RATING),
  });

  /** A variant's offers on sale with what the buy box weighs of them now. */
  async function candidatesFor(query: Omit<BuyBoxQuery, 'quantity'>): Promise<BuyBoxOffer[]> {
    {
      const rows = await db
        .select({ offer: commercePriceItems, location: commerceLocations })
        .from(commercePriceItems)
        .leftJoin(commerceLocations, eq(commerceLocations.id, commercePriceItems.locationId))
        .where(and(eq(commercePriceItems.variantId, query.variantId), offerOnSale()))
        .orderBy(asc(commercePriceItems.pricePaise), asc(commercePriceItems.id))
        .limit(MAX_BUY_BOX_CANDIDATES);
      if (rows.length === 0) return [];
      const orgIds = [...new Set(rows.map((r) => r.offer.sellerOrgId))];
      const [[variant], sellers, ratings, transit] = await Promise.all([
        ports.variants([query.variantId]),
        priceList.sellingSellers(orgIds),
        Promise.all(orgIds.map(async (id) => [id, await ports.rating(id)] as const)),
        delivery.transitDays(
          rows.map(({ offer, location }) => ({
            key: offer.id,
            city: location?.city ?? offer.city,
            pincode: location?.pincode ?? null,
          })),
          { city: query.city, pincode: query.pincode },
        ),
      ]);
      const ratingOf = new Map(ratings);
      const gstRateBps = variant
        ? ((await ports.gstRateBps(variant.hsn, clock.now())) ?? null)
        : null;
      // R3-16: the levies on the variant's HSN in each unit offered, asked once per unit.
      const leviesOf = new Map<string, readonly LevyCharge[] | null>();
      if (variant && ports.levyCharges) {
        for (const unit of new Set(rows.map((r) => r.offer.unit))) {
          leviesOf.set(unit, (await ports.levyCharges(variant.hsn, unit, clock.now())) ?? null);
        }
      }
      // §3.1: freshness is judged here, on the server, under the limits in force now.
      const limits = stockFreshnessLimits(deps.settings);
      const now = clock.now();
      const candidates = rows.map(({ offer, location }): BuyBoxOffer => ({
        offerId: offer.id,
        sellerOrgId: offer.sellerOrgId,
        pricePaise: offer.pricePaise,
        minQuantity: offer.minQuantity,
        maxQuantity: offer.maxQuantity,
        stockTracked: offer.stockTracked,
        available: offer.stockOnHand - offer.stockReserved,
        leadDays: offer.leadDays,
        transitDays: transit.get(offer.id) ?? null,
        offerActive: onSale(offer),
        locationActive: !location || location.status === 'active',
        sellerEligible: sellers.has(offer.sellerOrgId),
        variantSellable: variant?.sellable ?? false,
        rating: ratingOf.get(offer.sellerOrgId) ?? { average: null, count: 0 },
        variantId: offer.variantId,
        locationId: offer.locationId,
        city: offer.city,
        unit: offer.unit,
        mrpPaise: offer.mrpPaise,
        gstRateBps,
        ...(leviesOf.has(offer.unit) ? { levies: leviesOf.get(offer.unit) ?? null } : {}),
        pickupPincode: location?.pincode ?? null,
        stockFreshness: stockFreshness(offer, limits, now),
        stockCountedAt: stockCountedAt(offer),
      }));
      return candidates;
    }
  }

  /**
   * G4: freight for the offers that could serve, cheapest first, a batch at a time, until no
   * unquoted one could beat the best landed price (or the cap): a seller's own delivery carries
   * none. An offer left unquoted, or whose quote failed, ranks with the highest freight seen; when
   * no quote came back at all (the carrier down), every offer ranks by its price.
   */
  async function withFreight(
    candidates: BuyBoxOffer[],
    query: BuyBoxQuery,
  ): Promise<BuyBoxOffer[]> {
    if (!query.pincode || !delivery.freight) return candidates;
    const serving = candidates.filter((o) => exclusionReasons(o, query.quantity).length === 0);
    const freightOf = new Map<string, bigint | null>();
    for (const o of serving) if (!o.locationId) freightOf.set(o.offerId, 0n);
    let best: bigint | null = null;
    for (const o of serving) {
      if (o.locationId) continue;
      const landed = landedPaise({ pricePaise: o.pricePaise, freightPaise: 0n }, query.quantity);
      if (best === null || landed < best) best = landed;
    }
    const located = serving.filter((o) => o.locationId && o.pickupPincode);
    let asked = 0;
    for (let i = 0; i < located.length && asked < MAX_FREIGHT_QUOTES;) {
      if (best !== null && located[i]!.pricePaise >= best) break;
      const batch = located.slice(i, i + Math.min(FREIGHT_QUOTES, MAX_FREIGHT_QUOTES - asked));
      i += batch.length;
      asked += batch.length;
      const quotes = await delivery.freight(
        batch.map((o) => ({
          key: o.offerId,
          sellerOrgId: o.sellerOrgId,
          pickupPincode: o.pickupPincode!,
          leadDays: o.leadDays,
          variantId: o.variantId,
          quantity: query.quantity,
          declaredValuePaise: o.pricePaise * BigInt(query.quantity),
        })),
        query.pincode,
      );
      for (const o of batch) {
        const freight = quotes.get(o.offerId) ?? null;
        freightOf.set(o.offerId, freight);
        if (freight === null) continue;
        const landed = landedPaise(
          { pricePaise: o.pricePaise, freightPaise: freight },
          query.quantity,
        );
        if (best === null || landed < best) best = landed;
      }
    }
    const quoted = [...freightOf.entries()].filter(
      ([id, f]) => f !== null && f > 0n && located.some((o) => o.offerId === id),
    );
    const highest = quoted.reduce<bigint | undefined>(
      (max, [, f]) => (max === undefined || f! > max ? f! : max),
      undefined,
    );
    return candidates.map((o) => {
      const freight = freightOf.get(o.offerId);
      if (freight !== undefined && freight !== null) return { ...o, freightPaise: freight };
      // Located and left unquoted or failed: the highest freight seen ranks it (never shown).
      return o.locationId && highest !== undefined
        ? { ...o, freightPaise: null, estimatedFreightPaise: highest }
        : o;
    });
  }

  return {
    /** O4, O5 (and G4 with a PIN code): the winner, the others in order, and the excluded. */
    async forVariant(query: BuyBoxQuery): Promise<BuyBox<BuyBoxOffer>> {
      const candidates = await withFreight(await candidatesFor(query), query);
      return rankBuyBox(candidates, query.quantity, ratingRule());
    },

    /**
     * CP6 (consumer-protection-2026.md): each shown offer's reference price under the basis and
     * window in force, from its price history (one read for all of them, none unless the basis
     * is `lowest_in_window`).
     */
    async priorPrices(
      offers: readonly Pick<BuyBoxOffer, 'offerId' | 'pricePaise'>[],
    ): Promise<Map<string, PriorPrice>> {
      const rule = {
        basis: deps.settings.at(PRIOR_PRICE_BASIS),
        windowDays: deps.settings.at(PRIOR_PRICE_WINDOW),
      };
      const now = clock.now();
      const histories =
        rule.basis === 'lowest_in_window'
          ? await priceHistories(
              db,
              offers.map((o) => o.offerId),
              now,
              rule.windowDays,
            )
          : new Map<string, PricePoint[]>();
      return new Map(
        offers.map((o) => [
          o.offerId,
          priorPriceOf(histories.get(o.offerId) ?? [], { pricePaise: o.pricePaise, now }, rule),
        ]),
      );
    },

    /**
     * G1: per product, its cheapest variant's winner in the listing city, each offer judged at
     * its own minimum quantity; `offered` while any offer is on sale.
     */
    async facts(productIds: readonly string[]): Promise<OfferFacts[]> {
      const at = clock.now();
      const rule = ratingRule();
      const variantsOf = await ports.variantIdsOf(productIds);
      // One product at a time: a rebuild's pages must not crowd the pool live traffic shares.
      const out: OfferFacts[] = [];
      for (const productId of productIds) {
        out.push(
          await (async (): Promise<OfferFacts> => {
            const variantIds = variantsOf.get(productId) ?? [];
            let best: BuyBoxOffer | null = null;
            let offered = false;
            for (const variantId of variantIds) {
              const candidates = await candidatesFor({
                variantId,
                city: deps.settings.at(HOME_CITY),
                pincode: null,
              });
              if (candidates.some(couldSell)) offered = true;
              // A variant Pricing has no GST rate for cannot be priced, so it is not listed.
              const ranked = candidates
                .filter(
                  (o) =>
                    o.gstRateBps !== null &&
                    o.levies !== null &&
                    exclusionReasons(o, o.minQuantity).length === 0,
                )
                .map((o) => ({
                  ...o,
                  deliveryDays: o.leadDays + (o.transitDays ?? 0),
                  ratingTenths: ratingTenths(o.rating, rule),
                }))
                .sort(compareOffers);
              const winner = ranked[0];
              if (
                winner &&
                (!best ||
                  compareOffers(
                    { ...winner, deliveryDays: 0, ratingTenths: 0 },
                    { ...best, deliveryDays: 0, ratingTenths: 0 },
                  ) < 0)
              ) {
                best = winner;
              }
            }
            return {
              productId,
              offered,
              pricePaise: best
                ? (withGst(best.pricePaise, best.gstRateBps, 1, best.levies, best.unit)
                    ?.totalPaise ?? null)
                : null,
              inStock: best !== null,
              dispatchDays: best?.leadDays ?? null,
              at,
            };
          })(),
        );
      }
      return out;
    },
  };
}

export type BuyBoxService = ReturnType<typeof createBuyBox>;
