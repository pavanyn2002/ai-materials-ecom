// A cart priced for a site (docs/design/marketplace-orders.md §1, M1): each line's offer as it
// stands now (active, at an open location, from an eligible seller, of a sellable variant, within
// its limits and stock, with a GST rate), the lines grouped by seller and origin, each
// consignment's freight and promise from Logistics, and Pricing's goods-line formula over the lot.
// The cart's view shows each line's problems; the checkout refuses a cart that has any.
import { sameCity } from '@platform/contracts/cities';
import { AppError, istDate, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { inArray } from 'drizzle-orm';
import { addWorkingDays, type Load, type VehicleClass } from '../logistics';
import {
  gstStates,
  priceGoodsLine,
  sellerSharesOf,
  type LevyCharge,
  type SellerEvaluation,
  type SellerPromoLine,
} from '../pricing';
import type { SettingsReader } from '../settings';
import {
  lineKey,
  priceCheckout,
  type CheckoutLineInput,
  type ConsignmentFreight,
  type DeliveryMode,
  type PricedCheckout,
} from './checkout-rules';
import type { MarketplaceLogistics } from './logistics-port';
import { describe } from './orders';
import type {
  CommercePorts,
  Seller,
  SiteAddress,
  SupplyChain,
  SupplyChainTerms,
  TradeBuyer,
  TradePricing,
  VariantFacts,
} from './ports';
import type { PriceList } from './price-list';
import {
  choosePrice,
  levelOf,
  nextLevel,
  type FrozenPriceBasis,
  type NextLevel,
  type PriceBasis,
  type TradePrice,
} from './price-level-rules';
import type { PriceLevels } from './price-levels';
import { commissionScopes } from './rules';
import { explainFreight, type FreightExplained, type SiteFacts } from './fulfilment-rules';
import { unloadingRates } from './fulfilment-settings';
import type { BoqLineSource } from './boq-source-rules';
import { samplePromise, SAMPLE_UNIT } from './sample-rules';
import { commerceLocations, commercePriceItems, onSale, type Location, type Offer } from './schema';
import { commerceSampleOffers, type SampleOffer } from './schema-samples';
import { NEXT_DAY_SAMPLE_CITIES } from './city-settings';
import { CART_CONSIGNMENTS, CART_LINES, LINE_QUANTITY, SAMPLES_PER_ORDER } from './settings';
import type { Vehicles } from './vehicles';
import type { ConsignmentForTrip, SharedTransport, SharedTripOffer } from './shared-transport';
import type { ConsignmentTransport, Transport } from './transport';
import {
  pickOption,
  type TransportCard,
  type TransportChoice,
  type TransportOption,
} from './transport-rules';

/** Why a line cannot be bought now, in the order they are checked. */
export const LINE_PROBLEMS = [
  'offer_withdrawn',
  'location_closed',
  'seller_ineligible',
  'variant_unavailable',
  'below_minimum',
  'above_maximum',
  'out_of_stock',
  'tax_rate_missing',
  'pickup_contact_missing',
  'not_serviceable',
  // samples.md S1: the seller paused its samples or has none left.
  'sample_unavailable',
  // supply-chain.md S5: a brand's restricted line, and the buyer or seller is not its authorised
  // dealer or distributor where it is delivered.
  'brand_restricted',
] as const;
export type LineProblem = (typeof LINE_PROBLEMS)[number];

/** What a cart line asks for. */
export interface WantedLine {
  variantId: string;
  offerId: string;
  quantity: number;
  /** The project's list line it buys (procurement.md V3); none from the cart. */
  listItemId?: string | undefined;
  /** A sample of the variant from the offer's seller (samples.md S2): one, at its price. */
  sample?: boolean | undefined;
  /**
   * An accepted bid's unit price before GST (rfqs.md R5): the offer's terms, its quantities and
   * the trade tier do not apply; its stock does.
   */
  unitPricePaise?: bigint | undefined;
  /** The BOQ rows the cart line carries (boq.md B8), frozen into its order line. */
  sources?: readonly BoqLineSource[] | undefined;
}

/** A cart line with what its offer, seller and variant say of it now. */
export interface ResolvedLine extends WantedLine {
  offer: Offer | undefined;
  location: Location | null;
  variant: VariantFacts | undefined;
  seller: Seller | undefined;
  /** A sample line's sample offer (samples.md S1); null for goods. */
  sampleOffer: SampleOffer | null;
  gstRateBps: number | null;
  tierDiscountBps: number;
  /**
   * price-levels.md L4: why the line costs what it does (the seller's level, the trade price, an
   * agreed price, a sample, or the list price); `tierDiscountBps` is its discount.
   */
  priceBasis: PriceBasis;
  /** L7: the next level by quantity and what it saves; null without one. */
  nextLevel: NextLevel | null;
  /** L5: the buyer's spend with the seller the level read, when its ladder has spend slabs. */
  levelSpend?: { spendPaise: bigint; days: number } | undefined;
  problems: LineProblem[];
  /** The levies besides GST on its HSN and unit now (R3-15), only when one applies. */
  levies?: readonly LevyCharge[];
}

/** A consignment's freight and promise, as Logistics quoted it (or the seller's own delivery). */
export interface ConsignmentQuote {
  key: string;
  sellerOrgId: string;
  locationId: string | null;
  serviceable: boolean;
  freight: ConsignmentFreight | null;
  promisedDate: string | null;
  leadDays: number;
  /** Who carries it (trade-extras.md E4: the buyer, from a pickup location). */
  deliveryMode: DeliveryMode;
  /** The vehicle the carrier sends (pickup-otp.md P7); null when the seller delivers. */
  vehicleClass: VehicleClass | null;
  /**
   * Its freight explained with what the site adds (supplier-fulfilment.md F2): the carriage, the
   * unloading `freight` includes, and the site's facts it was quoted for. None for samples or a
   * consignment the carrier does not serve.
   */
  explained?: FreightExplained | undefined;
  /**
   * buyer-transport.md T10 (TD-30): a carded seller's ways, the one priced and a choice not on
   * offer; absent for a seller without a card in force, samples and a pickup.
   */
  transport?: ConsignmentTransport | undefined;
  /** T10: whether the buyer may collect it (E4): the card's say, or any located goods. */
  pickupOffered?: boolean | undefined;
}

/** The site a checkout delivers to, with its GST state (the place of supply). */
export type Site = SiteAddress & { siteStateCode: string };

export interface PricedCart {
  site: Site | null;
  /** The business it is priced for (trade-accounts.md T1); null for the customer themselves. */
  buyer: TradeBuyer | null;
  lines: ResolvedLine[];
  quotes: Map<string, ConsignmentQuote>;
  /** The checkout's money; null while a line has a problem or the cart is empty. */
  priced: PricedCheckout | null;
  /**
   * The sellers' own discounts in `priced` (seller-promotions.md §4), when the cart was priced for
   * a customer's promotions; null otherwise.
   */
  sellers?: SellerEvaluation | null;
  /**
   * shared-transport.md S10 (TD-24): the trip on offer for the cart, or why not, when asked;
   * `applied` when its consignments are priced with their shares. Null otherwise.
   */
  sharedTrip?: SharedTripOffer | null;
}

/** shared-transport.md S3, S10: whether to weigh a shared trip, and whether to price with it. */
export type SharedTripMode = 'offer' | 'apply';

/** Sellers' promotions, as checkout pricing asks them (Pricing's, wired through Commerce). */
export type SellerDiscounts = (input: {
  customerId: string;
  lines: readonly SellerPromoLine[];
  coupon: string | null;
}) => Promise<SellerEvaluation>;

/** Whose promotions a cart is priced with: the customer and the code in their cart. */
export interface PromotionsFor {
  customerId: string;
  coupon: string | null;
}

/** A line's seller order: its consignment, or that consignment's samples (samples.md S3). */
const keyOf = (line: ResolvedLine) =>
  lineKey({
    sellerOrgId: line.offer!.sellerOrgId,
    locationId: line.location?.id ?? null,
    sample: line.sample,
  });

export function createCheckoutPricing(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  priceList: PriceList;
  logistics?: MarketplaceLogistics | undefined;
  trade: TradePricing;
  /** Brands' restricted lines and distributors' B2B lists (supply-chain.md S5, S6). */
  supply: SupplyChain;
  settings: SettingsReader;
  /** Sellers' own promotions (seller-promotions.md); none without them. */
  sellerDiscounts?: SellerDiscounts | undefined;
  /** A site's own logistics facts by its address (supplier-fulfilment.md F1); none when unset. */
  siteFacts?: ((addressId: string) => Promise<SiteFacts | null>) | undefined;
  /** handover.md V7 (TD-19): each consignment's vehicle check; none when unset or off. */
  vehicleCheck?: Vehicles['forConsignment'] | undefined;
  /** shared-transport.md (TD-24): the trip on offer for a cart; none when unset. */
  sharedTransport?: Pick<SharedTransport, 'offer'> | undefined;
  /** buyer-transport.md (TD-30): sellers' cards and the ways they offer; none when unset. */
  transport?: Pick<Transport, 'cardsFor' | 'consider'> | undefined;
  /** price-levels.md (TD-28): sellers' ladders and the buyer's spend; none when unset. */
  priceLevels?: Pick<PriceLevels, 'forLines'> | undefined;
}) {
  const { db, clock, ports, priceList, logistics, trade, supply, settings } = deps;

  /**
   * The customer's own address, with its GST state; refused when it is not theirs. It does not
   * apply the launch gate (cities.md C4): work already contracted in a paused city still buys its
   * materials; new checkouts and RFQs gate themselves.
   */
  async function site(customerId: string, addressId: string): Promise<Site> {
    const [address] = await ports.addresses(customerId, [addressId]);
    if (!address) throw new AppError('SITE_NOT_FOUND', 422, 'Choose one of your own addresses.');
    return siteAt(address);
  }

  /**
   * An address the caller has checked is the buyer's to deliver to (their own above, or a
   * business's site: purchasing.md P6), with its GST state, the place of supply.
   */
  function siteAt(address: SiteAddress): Site {
    const siteStateCode = gstStates(settings).gstCode(address.stateCode);
    if (!siteStateCode) throw new AppError('SITE_STATE_UNKNOWN', 422, 'The state is unknown.');
    return { ...address, siteStateCode };
  }

  /** A line's trade discount (T4): its tier's, by seller, category upwards, then default. */
  const discountFor = (buyer: TradeBuyer | null, offer: Offer, variant: VariantFacts, at: Date) =>
    buyer?.tier
      ? trade.tierDiscountBps(
          buyer.tier,
          commissionScopes(offer.sellerOrgId, variant.categoryPath),
          at,
        )
      : Promise.resolve(0);

  /** L4: a line priced as it is, without a ladder: an agreed price, a sample, or the list. */
  const fixedBasis = (kind: 'agreed' | 'sample' | 'list'): PriceBasis => ({
    kind,
    name: null,
    discountBps: 0,
  });

  /** Each line's offer, location, variant, seller and rate now, with its problems (M1). */
  async function resolve(
    buyer: TradeBuyer | null,
    wanted: readonly WantedLine[],
    at: Site | null,
    /** price-levels.md L5: the customer, for a personal purchase's spend with each seller. */
    customerId: string | null = null,
  ): Promise<ResolvedLine[]> {
    if (wanted.length === 0) return [];
    const offers = new Map(
      (
        await db
          .select()
          .from(commercePriceItems)
          .where(inArray(commercePriceItems.id, [...new Set(wanted.map((w) => w.offerId))]))
      ).map((o) => [o.id, o]),
    );
    const locationIds = [...offers.values()].flatMap((o) => (o.locationId ? [o.locationId] : []));
    const locations = new Map(
      locationIds.length === 0
        ? []
        : (
            await db
              .select()
              .from(commerceLocations)
              .where(inArray(commerceLocations.id, [...new Set(locationIds)]))
          ).map((l) => [l.id, l]),
    );
    const sampleIds = [...new Set(wanted.filter((w) => w.sample).map((w) => w.offerId))];
    const [variants, sellers, samples] = await Promise.all([
      ports.variants([...new Set(wanted.map((w) => w.variantId))]),
      priceList.sellingSellers([...offers.values()].map((o) => o.sellerOrgId)),
      sampleIds.length === 0
        ? Promise.resolve([] as SampleOffer[])
        : db
            .select()
            .from(commerceSampleOffers)
            .where(inArray(commerceSampleOffers.offerId, sampleIds)),
    ]);
    const sampleOf = new Map(samples.map((s) => [s.offerId, s]));
    const byVariant = new Map(variants.map((v) => [v.id, v]));
    const now = clock.now();
    // S5, S6: each line's brand terms for this buyer where it is delivered, asked once.
    const known = wanted.flatMap((line, index) => {
      const offer = offers.get(line.offerId);
      const variant = byVariant.get(line.variantId);
      return offer && variant
        ? [
            {
              index,
              line: {
                sellerOrgId: offer.sellerOrgId,
                productId: variant.productId,
                brand: variant.brand,
              },
            },
          ]
        : [];
    });
    const decided = await supply.terms(
      buyer?.orgId ?? null,
      at?.siteStateCode ?? null,
      known.map((k) => k.line),
    );
    const termsOf = new Map<number, SupplyChainTerms>(
      known.map((k, i) => [k.index, decided[i]!] as const),
    );
    // L2, L3, L5: the goods lines' ladders and the buyer's spend with their sellers, asked once.
    const goodsKnown = known.filter(
      (k) => !wanted[k.index]!.sample && wanted[k.index]!.unitPricePaise === undefined,
    );
    const levels = deps.priceLevels
      ? await deps.priceLevels.forLines({
          buyerOrgId: buyer?.orgId ?? null,
          customerId,
          lines: goodsKnown.map((k) => k.line),
        })
      : null;
    const levelOfIndex = new Map(
      goodsKnown.map((k, i) => [k.index, { ladder: levels?.ladders[i], spend: levels?.spend[i] }]),
    );
    // A tier's discount by seller and category, asked once (a BOQ's ranking resolves many lines
    // of a few sellers and categories: boq-ranking.md R10).
    const tierDiscounts = new Map<string, Promise<number>>();
    const tierDiscount = (offer: Offer, variant: VariantFacts) => {
      const key = `${offer.sellerOrgId}|${variant.categoryPath.join('/')}`;
      if (!tierDiscounts.has(key)) tierDiscounts.set(key, discountFor(buyer, offer, variant, now));
      return tierDiscounts.get(key)!;
    };
    const rates = new Map<string, number | null>();
    for (const v of variants) {
      if (!rates.has(v.hsn)) rates.set(v.hsn, (await ports.gstRateBps(v.hsn, now)) ?? null);
    }
    // R3-15: each HSN's levies besides GST in the unit it is sold in, asked once; a levy that
    // cannot be priced in that unit is a missing tax rate. None while GST is the only levy.
    const levies = new Map<string, readonly LevyCharge[] | undefined>();
    const leviesOf = async (hsn: string, unit: string) => {
      const key = `${hsn}|${unit}`;
      if (!levies.has(key)) {
        levies.set(key, ports.levyCharges ? await ports.levyCharges(hsn, unit, now) : []);
      }
      return levies.get(key);
    };
    const resolved: ResolvedLine[] = [];
    for (const [index, line] of wanted.entries()) {
      const offer = offers.get(line.offerId);
      const location = offer?.locationId ? (locations.get(offer.locationId) ?? null) : null;
      const variant = byVariant.get(line.variantId);
      const seller = offer ? sellers.get(offer.sellerOrgId) : undefined;
      const rate = variant ? (rates.get(variant.hsn) ?? null) : null;
      const unit = line.sample ? SAMPLE_UNIT : offer?.unit;
      const lineLevies = variant && unit ? await leviesOf(variant.hsn, unit) : [];
      const problems: LineProblem[] = [];
      if (!offer || !onSale(offer) || offer.variantId !== line.variantId) {
        problems.push('offer_withdrawn');
      }
      if (location?.status === 'closed') problems.push('location_closed');
      if (!seller) problems.push('seller_ineligible');
      if (!variant?.sellable) problems.push('variant_unavailable');
      // A sample is one piece from its own stock (S1); the offer's quantities and stock are the
      // goods'.
      const sampleOffer = line.sample ? (sampleOf.get(line.offerId) ?? null) : null;
      if (line.sample) {
        if (!sampleOffer || sampleOffer.status !== 'active' || sampleOffer.stock < 1) {
          problems.push('sample_unavailable');
        }
      } else {
        // A bid was made for the quantity asked (rfqs.md Q6).
        const bid = line.unitPricePaise !== undefined;
        if (offer && !bid && line.quantity < offer.minQuantity) problems.push('below_minimum');
        const lineMax = settings.at(LINE_QUANTITY);
        if (offer && !bid && line.quantity > Math.min(offer.maxQuantity ?? lineMax, lineMax)) {
          problems.push('above_maximum');
        }
        if (offer?.stockTracked && offer.stockOnHand - offer.stockReserved < line.quantity) {
          problems.push('out_of_stock');
        }
      }
      if (rate === null || lineLevies === undefined) problems.push('tax_rate_missing');
      if (location && !(location.contactName && location.contactPhone)) {
        problems.push('pickup_contact_missing');
      }
      // A city-wide offer delivers within its own city (Q12, offers.md Q2).
      if (at && offer && !offer.locationId && !sameCity(offer.city, at.city)) {
        problems.push('not_serviceable');
      }
      const terms = termsOf.get(index);
      if (terms && !terms.allowed) problems.push('brand_restricted');
      // Trade tiers price goods; a sample is at the seller's sample price. A distributor's B2B
      // list for an authorised dealer's tier takes the trade tier's place (S6).
      const goods = variant && offer && !line.sample && line.unitPricePaise === undefined;
      const tradePrice: TradePrice | null = !goods
        ? null
        : terms?.discountBps != null
          ? { kind: 'b2b_list', name: null, discountBps: terms.discountBps }
          : {
              kind: 'trade_tier',
              name: buyer?.tier ?? null,
              discountBps: await tierDiscount(offer, variant),
            };
      // L4: one price, the larger of the seller's level and the trade price.
      const found = goods ? levelOfIndex.get(index) : undefined;
      const ladder = found?.ladder;
      const spendPaise = found?.spend ?? 0n;
      const slab = ladder ? levelOf(ladder.slabs, line.quantity, spendPaise) : null;
      const priceBasis = goods
        ? choosePrice(slab && ladder ? { ladderId: ladder.id, slab } : null, tradePrice)
        : fixedBasis(
            line.sample ? 'sample' : line.unitPricePaise !== undefined ? 'agreed' : 'list',
          );
      const tierDiscountBps = priceBasis.discountBps;
      // L7: the next level within what the line may buy (the offer's, the cart's and the stock).
      const lineMax = settings.at(LINE_QUANTITY);
      const next =
        goods && ladder && rate !== null && lineLevies !== undefined
          ? nextLevel({
              slabs: ladder.slabs,
              quantity: line.quantity,
              spendPaise,
              currentBps: tierDiscountBps,
              maxQuantity: Math.min(
                offer.maxQuantity ?? lineMax,
                lineMax,
                offer.stockTracked
                  ? offer.stockOnHand - offer.stockReserved
                  : Number.MAX_SAFE_INTEGER,
              ),
              unitPaise: offer.pricePaise,
              gstRateBps: rate,
              levies: lineLevies,
              unit: offer.unit,
            })
          : null;
      const spendRead = ladder?.slabs.some((s) => s.minSpendPaise > 0n) === true;
      resolved.push({
        ...line,
        offer,
        location,
        variant,
        seller,
        sampleOffer,
        gstRateBps: rate,
        tierDiscountBps,
        priceBasis,
        nextLevel: next,
        ...(spendRead && levels ? { levelSpend: { spendPaise, days: levels.spendDays } } : {}),
        problems,
        ...(lineLevies?.length ? { levies: lineLevies } : {}),
      });
    }
    return resolved;
  }

  /**
   * S3: the goods lines a seller's promotion may cover (not samples, not an accepted bid's), with
   * their value before GST after the trade tier, keyed as promotions key them.
   */
  const sellerLines = (lines: readonly ResolvedLine[]): SellerPromoLine[] =>
    lines
      .filter((l) => !l.sample && l.unitPricePaise === undefined)
      .map((l) => {
        const orderKey = keyOf(l);
        return {
          key: `${orderKey}|${l.variantId}`,
          orderKey,
          sellerOrgId: l.offer!.sellerOrgId,
          offerId: l.offer!.id,
          valuePaise: priceGoodsLine({
            unitPaise: l.offer!.pricePaise,
            quantity: l.quantity,
            gstRateBps: BigInt(l.gstRateBps!),
            tierDiscountBps: BigInt(l.tierDiscountBps),
            interstate: false,
          }).taxablePaise,
        };
      });

  /** Lines without problems, as Pricing's input, with the sellers' discounts when given (S5). */
  const inputs = (
    lines: readonly ResolvedLine[],
    sellers: SellerEvaluation | null = null,
  ): CheckoutLineInput[] =>
    lines.map((l) => ({
      sellerOrgId: l.offer!.sellerOrgId,
      locationId: l.location?.id ?? null,
      listItemId: l.listItemId ?? null,
      priceItemId: l.offer!.id,
      variantId: l.variantId,
      sku: l.variant!.sku,
      description: describe(l.variant!.title, l.variant!.sku, l.variant!.attributes),
      categoryId: l.variant!.categoryId,
      hsn: l.variant!.hsn,
      unit: l.sample ? SAMPLE_UNIT : l.offer!.unit,
      quantity: l.sample ? 1 : l.quantity,
      unitPricePaise: l.sample
        ? l.sampleOffer!.pricePaise
        : (l.unitPricePaise ?? l.offer!.pricePaise),
      gstRateBps: l.gstRateBps!,
      ...(l.tierDiscountBps ? { tierDiscountBps: l.tierDiscountBps } : {}),
      ...frozenBasis(l.priceBasis),
      ...sellerPart(sellers, `${keyOf(l)}|${l.variantId}`),
      ...(l.sample ? { sample: true } : {}),
      ...(l.levies?.length ? { levies: l.levies } : {}),
      ...(l.sources?.length && !l.sample ? { sources: l.sources } : {}),
    }));

  /** L6: the basis an order line keeps: a discount's only, with its name and ladder. */
  const frozenBasis = (basis: PriceBasis): { priceBasis?: FrozenPriceBasis } =>
    basis.discountBps > 0 &&
    (basis.kind === 'price_level' || basis.kind === 'trade_tier' || basis.kind === 'b2b_list')
      ? { priceBasis: { ...basis, kind: basis.kind } }
      : {};

  const sellerPart = (sellers: SellerEvaluation | null, key: string) => {
    const discount = sellers?.lineDiscounts.get(key) ?? 0n;
    if (discount <= 0n) return {};
    const shares = sellerSharesOf(sellers!, key);
    return { sellerDiscountPaise: discount, ...(shares ? { sellerShares: shares } : {}) };
  };

  const statesOf = (lines: readonly ResolvedLine[]) =>
    new Map(lines.map((l) => [l.offer!.sellerOrgId, l.seller!.gstStateCode]));

  /** T3: who carries a way: the platform's courier, or the seller (its own delivery or a truck). */
  const carrierOf = (option: TransportOption): 'platform' | 'seller' =>
    option.mode === 'courier' ? 'platform' : 'seller';

  /**
   * Each consignment's freight and promise. A platform consignment asks Logistics, its value
   * declared (L3); a seller's own delivery has no freight and arrives after its lead days (Q12).
   * A carded seller's consignment (buyer-transport.md, TD-30) comes the way the buyer chose, or
   * the default, priced by Logistics (the courier) or by the seller's card.
   */
  async function quote(
    at: Site,
    lines: readonly ResolvedLine[],
    pickup: ReadonlySet<string>,
    sellers: SellerEvaluation | null,
    buyerOrgId: string | null = null,
    shared?: SharedTripMode | undefined,
    choices?: ReadonlyMap<string, TransportChoice> | undefined,
  ): Promise<{ quotes: Map<string, ConsignmentQuote>; sharedTrip: SharedTripOffer | null }> {
    const quotes = new Map<string, ConsignmentQuote>();
    if (lines.length === 0) return { quotes, sharedTrip: null };
    // shared-transport.md S4: the platform's consignments that may share one vehicle.
    const candidates: ConsignmentForTrip[] = [];
    // The value declared to the carrier is the invoice's: after the sellers' discounts (L3).
    const goods = priceCheckout({
      lines: inputs(lines, sellers),
      siteStateCode: at.siteStateCode,
      sellerStateCodes: statesOf(lines),
      freight: new Map(),
      pickup,
      maxSamples: settings.at(SAMPLES_PER_ORDER),
      maxLines: settings.at(CART_LINES),
      maxConsignments: settings.at(CART_CONSIGNMENTS),
    });
    const today = istDate(clock.now());
    const holidays = logistics ? await logistics.settings.holidaysFrom(today) : new Set<string>();
    // F2: what the site says of itself, and the unloading rates in force, read once per cart.
    const facts = deps.siteFacts ? await deps.siteFacts(at.id) : null;
    const rates = unloadingRates(settings);
    // T1, T2: the cards in force of the cart's sellers, while buyers choose for this buyer.
    const cards: Map<string, TransportCard> = deps.transport
      ? await deps.transport.cardsFor(
          buyerOrgId,
          goods.orders.map((o) => o.sellerOrgId),
        )
      : new Map();
    for (const order of goods.orders) {
      const group = lines.filter((l) => keyOf(l) === order.key);
      const items = group.map((l) => ({ variantId: l.variantId, quantity: l.quantity }));
      const leadDays = Math.max(...group.map((l) => l.offer!.leadDays));
      if (order.sample) {
        // S3, S4: samples travel free, next day in the launch city where the seller can.
        const promise = samplePromise({
          nextDay: group.every((l) => l.sampleOffer?.nextDay === true),
          originCity: group[0]!.location?.city ?? group[0]!.offer!.city,
          siteCity: at.city,
          today,
          leadDays,
          holidays,
          nextDayCities: settings.at(NEXT_DAY_SAMPLE_CITIES),
        });
        quotes.set(order.key, {
          key: order.key,
          sellerOrgId: order.sellerOrgId,
          locationId: order.locationId,
          serviceable: true,
          freight: null,
          promisedDate: promise.promisedDate,
          leadDays: promise.nextDay ? 1 : leadDays,
          vehicleClass: null,
          deliveryMode: order.deliveryMode,
        });
        continue;
      }
      // handover.md V7: whether a vehicle carries it and reaches the site.
      const vehicleOf = (
        deliveryMode: DeliveryMode,
        carrierVehicle: VehicleClass | null,
        load?: Load | null,
      ) =>
        deps.vehicleCheck?.({
          deliveryMode,
          sellerOrgId: order.sellerOrgId,
          buyerOrgId,
          items,
          ...(load !== undefined ? { load } : {}),
          carrierVehicle,
          site: facts,
        });
      const card = cards.get(order.sellerOrgId);
      // T10: a carded seller's pickup only when its card offers one; else it comes another way.
      const pickupOffered = card ? card.pickup && order.locationId !== null : undefined;
      const collected = order.deliveryMode === 'pickup' && (card ? card.pickup : true);
      // A seller's own delivery, or the buyer collecting (E4): no carrier, no freight.
      if (collected || (!card && order.deliveryMode !== 'platform')) {
        const vehicle = await vehicleOf(order.deliveryMode, null);
        quotes.set(order.key, {
          key: order.key,
          sellerOrgId: order.sellerOrgId,
          locationId: order.locationId,
          serviceable: true,
          freight: null,
          promisedDate: addWorkingDays(today, leadDays, holidays),
          leadDays,
          vehicleClass: null,
          deliveryMode: order.deliveryMode,
          explained: {
            ...explainFreight({
              deliveryMode: order.deliveryMode,
              freight: null,
              weightGrams: null,
              vehicleClass: null,
              site: facts,
              rates,
            }),
            ...(vehicle ? { vehicle } : {}),
          },
          ...(pickupOffered !== undefined ? { pickupOffered } : {}),
        });
        continue;
      }
      if (!card && !logistics?.provider) {
        throw new AppError('LOGISTICS_UNAVAILABLE', 503, 'Delivery is unavailable; try again.');
      }
      const location = group[0]!.location;
      // The platform's carrier: Logistics' quote and TD-09's explanation (a carded seller's
      // courier only when it offers one, from a location, with a carrier to ask).
      const asksCarrier = card ? card.courier && location !== null && !!logistics?.provider : true;
      const result =
        asksCarrier && logistics
          ? await logistics.quotes.quoteConsignment(at.pincode, {
              sellerOrgId: order.sellerOrgId,
              pickupPincode: location!.pincode,
              leadDays,
              declaredValuePaise: order.priced.amountPaise,
              items,
            })
          : null;
      const carriage = result?.freight
        ? {
            freightPaise: result.freight.freightPaise,
            gstRateBps: Number(result.freight.gstRateBps),
            gstPaise: result.freight.gstPaise,
          }
        : null;
      // F2: a site whose supplier unloads pays for it in the freight, shown apart.
      const carried =
        result && carriage
          ? explainFreight({
              deliveryMode: 'platform',
              freight: carriage,
              weightGrams: result.weightGrams,
              vehicleClass: result.vehicleClass,
              site: facts,
              rates,
            })
          : undefined;
      // T3–T10: the ways the card offers, and the one asked for or the default.
      const considered = card
        ? await deps.transport!.consider({
            card,
            sellerOrgId: order.sellerOrgId,
            originPincode: location?.pincode ?? null,
            sitePincode: at.pincode,
            site: facts,
            leadDays,
            items,
            ...(result ? { load: result.load } : {}),
            courier:
              result && carried
                ? {
                    serviceable: result.serviceable,
                    freightPaise: carried.carriagePaise + carried.unloadingPaise,
                    gstPaise: carried.gstPaise,
                    promisedDate: result.promise?.promisedDate ?? null,
                  }
                : null,
            today,
            holidays,
          })
        : null;
      const transport: ConsignmentTransport | undefined = considered
        ? {
            band: considered.band,
            options: considered.options,
            ...pickOption(considered.options, choices?.get(order.key)),
          }
        : undefined;
      const chosen = transport?.chosen ?? null;
      const extra = {
        ...(transport ? { transport } : {}),
        ...(pickupOffered !== undefined ? { pickupOffered } : {}),
      };
      if (considered && chosen?.mode !== 'courier') {
        // T8: the seller carries it (its own delivery or a truck) at its rate, or nothing can.
        const freight = chosen
          ? {
              freightPaise: chosen.freightPaise!,
              gstRateBps: considered.gstRateBps,
              gstPaise: chosen.gstPaise!,
            }
          : null;
        const policy = chosen ? await vehicleOf('seller', null, considered.load) : undefined;
        // T7: a truck's own check stands for the vehicle that goes.
        const vehicle =
          policy && chosen?.mode === 'truck'
            ? { ...policy, vehicle: chosen.vehicleClass, status: chosen.check ?? policy.status }
            : policy;
        quotes.set(order.key, {
          key: order.key,
          sellerOrgId: order.sellerOrgId,
          locationId: order.locationId,
          serviceable: chosen !== null,
          freight,
          promisedDate: chosen?.earliestDate ?? null,
          leadDays,
          vehicleClass: chosen?.vehicleClass ?? null,
          deliveryMode: 'seller',
          ...(freight
            ? {
                explained: {
                  ...explainFreight({
                    deliveryMode: 'seller',
                    freight,
                    weightGrams: considered.load?.weightGrams ?? null,
                    vehicleClass: chosen?.vehicleClass ?? null,
                    site: facts,
                    rates,
                  }),
                  ...(vehicle ? { vehicle } : {}),
                },
              }
            : {}),
          ...extra,
        });
        continue;
      }
      const vehicle =
        result && carriage
          ? await vehicleOf('platform', result.vehicleClass, result.load)
          : undefined;
      const explained = carried ? { ...carried, ...(vehicle ? { vehicle } : {}) } : undefined;
      if (result?.serviceable && result.freight && location) {
        candidates.push({
          key: order.key,
          sellerOrgId: order.sellerOrgId,
          locationId: location.id,
          city: location.city,
          pincode: location.pincode,
          load: result.load,
          leadDays,
          valuePaise: order.priced.amountPaise,
          ownFreightPaise: result.freight.freightPaise,
          items,
        });
      }
      quotes.set(order.key, {
        key: order.key,
        sellerOrgId: order.sellerOrgId,
        locationId: location!.id,
        serviceable: result!.serviceable,
        freight:
          carriage && explained
            ? {
                freightPaise: explained.carriagePaise + explained.unloadingPaise,
                gstRateBps: carriage.gstRateBps,
                gstPaise: explained.gstPaise,
              }
            : carriage,
        explained,
        promisedDate: result!.promise?.promisedDate ?? null,
        leadDays,
        vehicleClass: result!.vehicleClass,
        deliveryMode: 'platform',
        ...extra,
      });
    }
    if (!shared || !deps.sharedTransport) return { quotes, sharedTrip: null };
    const offered = await deps.sharedTransport.offer({
      site: { city: at.city, pincode: at.pincode, largestVehicle: facts?.largestVehicle ?? null },
      buyerOrgId,
      consignments: candidates,
    });
    if (!offered || offered.status !== 'offered' || shared !== 'apply') {
      return { quotes, sharedTrip: offered };
    }
    // S3, S9: each stop's freight is its share, with its own unloading (F2) and the trip's vehicle.
    const { shape, price } = offered;
    const shareOf = new Map(price!.shares.map((s) => [s.key, s]));
    for (const stop of shape!.stops) {
      const share = shareOf.get(stop.key)!;
      const carriage = {
        freightPaise: share.sharePaise,
        gstRateBps: price!.gstRateBps,
        gstPaise: share.shareGstPaise,
      };
      const vehicle = await deps.vehicleCheck?.({
        deliveryMode: 'platform',
        sellerOrgId: stop.sellerOrgId,
        buyerOrgId,
        items: candidates.find((c) => c.key === stop.key)!.items,
        load: stop.load,
        carrierVehicle: shape!.vehicle,
        site: facts,
      });
      const explained = {
        ...explainFreight({
          deliveryMode: 'platform',
          freight: carriage,
          weightGrams: stop.load.weightGrams,
          vehicleClass: shape!.vehicle,
          site: facts,
          rates,
        }),
        ...(vehicle ? { vehicle } : {}),
      };
      quotes.set(stop.key, {
        ...quotes.get(stop.key)!,
        freight: {
          freightPaise: explained.carriagePaise + explained.unloadingPaise,
          gstRateBps: carriage.gstRateBps,
          gstPaise: explained.gstPaise,
        },
        explained,
        promisedDate: offered.promisedDate,
        vehicleClass: shape!.vehicle,
      });
    }
    return { quotes, sharedTrip: { ...offered, status: 'applied' } };
  }

  /** T3: who carries each consignment the buyer chose a way for, by its key. */
  const modesOf = (quotes: ReadonlyMap<string, ConsignmentQuote>) =>
    new Map(
      [...quotes.values()].flatMap((q) =>
        q.transport?.chosen ? [[q.key, carrierOf(q.transport.chosen)] as const] : [],
      ),
    );

  return {
    site,
    siteAt,
    resolve,
    inputs,

    /** The cart priced for a site, or without one (no freight, no promise), for its buyer. */
    async price(
      buyer: TradeBuyer | null,
      wanted: readonly WantedLine[],
      at: Site | null,
      /** The locations the buyer collects from (trade-extras.md E4). */
      pickup: ReadonlySet<string> = new Set(),
      /**
       * The customer whose cart this is, for the sellers' own discounts (seller-promotions.md
       * S4): taken off first, before {Brand}'s promotions see the lines. None without it.
       */
      promotionsFor?: PromotionsFor | undefined,
      /** shared-transport.md S3, S10 (TD-24): weigh a shared trip, or price the cart with it. */
      shared?: SharedTripMode | undefined,
      /** buyer-transport.md T10 (TD-30): the way the buyer chose per consignment, by its key. */
      choices?: ReadonlyMap<string, TransportChoice> | undefined,
      /**
       * price-levels.md L5: the customer, for a personal purchase's spend with each seller; the
       * promotions' customer when not given.
       */
      customerId?: string | undefined,
    ): Promise<PricedCart> {
      const lines = await resolve(
        buyer,
        wanted,
        at,
        customerId ?? promotionsFor?.customerId ?? null,
      );
      const fine = lines.filter((l) => l.problems.length === 0);
      const sellers =
        promotionsFor && deps.sellerDiscounts
          ? await deps.sellerDiscounts({
              customerId: promotionsFor.customerId,
              lines: sellerLines(fine),
              coupon: promotionsFor.coupon,
            })
          : null;
      const { quotes, sharedTrip } = at
        ? await quote(at, fine, pickup, sellers, buyer?.orgId ?? null, shared, choices)
        : { quotes: new Map<string, ConsignmentQuote>(), sharedTrip: null };
      for (const line of fine) {
        if (quotes.get(keyOf(line))?.serviceable === false) line.problems.push('not_serviceable');
      }
      const ready = lines.length > 0 && lines.every((l) => l.problems.length === 0);
      const priced = ready
        ? priceCheckout({
            lines: inputs(lines, sellers),
            siteStateCode: at?.siteStateCode ?? lines[0]!.seller!.gstStateCode,
            sellerStateCodes: statesOf(lines),
            freight: new Map(
              [...quotes.values()].flatMap((q) => (q.freight ? [[q.key, q.freight]] : [])),
            ),
            pickup,
            modes: modesOf(quotes),
            maxSamples: settings.at(SAMPLES_PER_ORDER),
            maxLines: settings.at(CART_LINES),
            maxConsignments: settings.at(CART_CONSIGNMENTS),
          })
        : null;
      return {
        site: at,
        buyer,
        lines,
        quotes,
        priced,
        sellers: priced ? sellers : null,
        sharedTrip: priced ? sharedTrip : null,
      };
    },
  };
}

export type CheckoutPricing = ReturnType<typeof createCheckoutPricing>;
