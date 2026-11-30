// Whole-BOQ supplier ranking (docs/design/boq-ranking.md; TD-29): every live seller for
// every line of a BOQ, priced as the cart would price the line for this buyer (TD-28's level or the
// trade price), freight to the site estimated once per supplier location, delivery against the
// line's need-by, stock and rating, scored under the weights in force; each seller's reach across
// the BOQ; and the buyer's choice sent to the cart through the BOQ's own cart path. A fixed number
// of reads whatever the BOQ's size (R10).
import { AppError, istDate, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { addWorkingDays } from '../logistics';
import { priceGoodsLine } from '../pricing';
import type { SettingsReader } from '../settings';
import type { BoqAccess } from './boq-owners';
import type { BoqRow } from './boq-rules';
import {
  scoreLine,
  sellerReach,
  shareByValue,
  type LineState,
  type ScoreParts,
} from './boq-ranking-rules';
import {
  BOQ_RANKING_ENABLED,
  BOQ_RANKING_EXCLUDE_LATE,
  BOQ_RANKING_FREIGHT_QUOTES,
  BOQ_RANKING_MAX_LINES,
  BOQ_RANKING_OFFERS,
  rankWeights,
} from './boq-ranking-settings';
import { heldBack } from './boq-source-rules';
import type { CartedBoq } from './boq-cart';
import type { CartPlace } from './cart';
import type { CheckoutPricing, LineProblem, ResolvedLine, Site } from './checkout-pricing';
import type { MarketplaceLogistics } from './logistics-port';
import { ratingTenths } from './offer-rules';
import type { CommercePorts, DeliveryEstimates, TradeBuyer } from './ports';
import type { PriceBasis } from './price-level-rules';
import type { BoqImport } from './schema-boqs';
import { commerceLocations, commercePriceItems, offerOnSale } from './schema';
import { commerceNeedDates } from './schema-schedules';
import { BUY_BOX_MIN_REVIEWS, BUY_BOX_NEUTRAL_RATING, stockFreshnessLimits } from './settings';
import { stockFreshness, type StockFreshness } from './stock-rules';
import type { Actor } from './store';

/** G4's wait: a ranking does not wait longer for the carrier than a buy box does. */
const FREIGHT_DEADLINE_MS = 2_500;

/** Why a candidate is left out: a cart line's problem, or late against need-by (R2, R5). */
export type Exclusion = LineProblem | 'late';

export interface RankedCandidate {
  offerId: string;
  sellerOrgId: string;
  locationId: string | null;
  unit: string;
  /** The offer's price per unit before GST, and the line's one discount and why (R3). */
  listUnitPaise: bigint;
  priceBasis: PriceBasis;
  goodsPaise: bigint;
  freightPaise: bigint;
  freightEstimated: boolean;
  landedPaise: bigint;
  leadDays: number;
  transitDays: number;
  deliveryDays: number;
  promisedDate: string;
  onTime: boolean | null;
  stockTracked: boolean;
  available: number | null;
  stockFreshness: StockFreshness;
  rating: { average: number | null; count: number };
  ratingTenths: number;
  score: number;
  parts: ScoreParts;
}

export interface ExcludedCandidate {
  offerId: string;
  sellerOrgId: string;
  reasons: Exclusion[];
}

export interface RankedLine {
  variantId: string;
  rowNos: number[];
  quantity: number;
  /** The earliest of its rows' need-by dates (R5); null without one. */
  needBy: string | null;
  state: LineState;
  /** For a line held back: the first row's code (B5). */
  heldBack: string | null;
  ranked: RankedCandidate[];
  excluded: ExcludedCandidate[];
}

export interface Ranking {
  boqId: string;
  site: { city: string; pincode: string };
  lines: RankedLine[];
  sellers: ReturnType<typeof sellerReach>;
  weights: ReturnType<typeof rankWeights>;
  excludeLate: boolean;
}

/** What the cart is sent: one offer per line, or one seller for every line it can supply. */
export type RankingChoice =
  { lines: readonly { variantId: string; offerId: string }[] } | { sellerOrgId: string };

const choiceInvalid = (message: string) => new AppError('CHOICE_INVALID', 422, message);

/** The site ranked for and whom the cart buys for, read only once the BOQ is the caller's (R9). */
export type SiteAndBuyer = () => Promise<{ site: Site; buyer: TradeBuyer | null }>;

/** R1: a BOQ's lines: matched open rows by variant; the rest with their state. */
function linesOf(boq: BoqImport, ordered: ReadonlySet<number>) {
  const ranked = new Map<string, BoqRow[]>();
  const rest: {
    rowNo: number;
    state: LineState;
    heldBack: string | null;
    variantId: string | null;
  }[] = [];
  for (const row of boq.rows) {
    const variantId = row.match.status === 'matched' ? row.match.variantId : null;
    if (row.match.status === 'left_out') continue;
    if (!variantId) {
      rest.push({ rowNo: row.rowNo, state: 'not_matched', heldBack: null, variantId: null });
      continue;
    }
    if (ordered.has(row.rowNo)) {
      rest.push({ rowNo: row.rowNo, state: 'ordered', heldBack: null, variantId });
      continue;
    }
    const held = heldBack(row);
    if (held) {
      rest.push({ rowNo: row.rowNo, state: 'held_back', heldBack: held, variantId });
      continue;
    }
    ranked.set(variantId, [...(ranked.get(variantId) ?? []), row]);
  }
  return { ranked, rest };
}

export function createBoqRanking(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: Pick<CommercePorts, 'rating'>;
  pricing: Pick<CheckoutPricing, 'resolve'>;
  delivery: DeliveryEstimates;
  logistics?: MarketplaceLogistics | undefined;
  boqs: {
    ofAccess(access: BoqAccess, id: string, need?: 'read' | 'prepare'): Promise<BoqImport>;
    progress(boq: BoqImport): Promise<Map<number, string>>;
    toCart(
      access: BoqAccess,
      id: string,
      place: CartPlace,
      actor: Actor,
      rowNos?: number[],
      offers?: ReadonlyMap<string, string>,
    ): Promise<CartedBoq>;
  };
}) {
  const { db, clock, settings, ports, pricing, delivery, logistics, boqs } = deps;

  /** R2: the cheapest few offers on sale per variant, for the whole BOQ in one query. */
  async function candidatesOf(variantIds: readonly string[]) {
    if (variantIds.length === 0) return [];
    const perLine = settings.at(BOQ_RANKING_OFFERS);
    const ranked = db
      .select({
        id: commercePriceItems.id,
        n: sql<number>`row_number() over (partition by ${commercePriceItems.variantId} order by ${commercePriceItems.pricePaise}, ${commercePriceItems.id})`.as(
          'n',
        ),
      })
      .from(commercePriceItems)
      .where(and(inArray(commercePriceItems.variantId, [...variantIds]), offerOnSale()))
      .as('ranked');
    return db
      .select({ offer: commercePriceItems, location: commerceLocations })
      .from(ranked)
      .innerJoin(commercePriceItems, eq(commercePriceItems.id, ranked.id))
      .leftJoin(commerceLocations, eq(commerceLocations.id, commercePriceItems.locationId))
      .where(sql`${ranked.n} <= ${perLine}`)
      .orderBy(asc(commercePriceItems.variantId), asc(commercePriceItems.pricePaise));
  }

  /** R5: each row's need-by date (a business BOQ's schedule); none for a person's. */
  async function needDates(boq: BoqImport): Promise<Map<number, string>> {
    if (!boq.buyerOrgId) return new Map();
    const rows = await db
      .select({ rowNo: commerceNeedDates.rowNo, needBy: commerceNeedDates.needBy })
      .from(commerceNeedDates)
      .where(eq(commerceNeedDates.boqId, boq.id));
    return new Map(rows.map((r) => [r.rowNo, String(r.needBy)]));
  }

  /**
   * R4: each located supplier location quoted once for every line it could serve, its freight
   * with GST shared by goods value; keyed `offerId`. Locations past the cap, or whose quote failed,
   * are absent.
   */
  async function freightShares(
    site: Site,
    eligible: readonly { line: ResolvedLine; goodsPaise: bigint }[],
  ): Promise<Map<string, bigint>> {
    const shares = new Map<string, bigint>();
    const quotes = logistics?.provider ? settings.at(BOQ_RANKING_FREIGHT_QUOTES) : 0;
    if (quotes === 0) return shares;
    const byLocation = new Map<string, { line: ResolvedLine; goodsPaise: bigint }[]>();
    for (const e of eligible) {
      const id = e.line.location?.id;
      if (id) byLocation.set(id, [...(byLocation.get(id) ?? []), e]);
    }
    // The locations serving the most lines are quoted first.
    const chosen = [...byLocation.values()]
      .sort(
        (a, b) =>
          b.length - a.length || (a[0]!.line.location!.id < b[0]!.line.location!.id ? -1 : 1),
      )
      .slice(0, quotes);
    await Promise.all(
      chosen.map(async (group) => {
        const location = group[0]!.line.location!;
        const value = group.reduce((sum, g) => sum + g.goodsPaise, 0n);
        const quote = logistics!.quotes
          .quoteConsignment(site.pincode, {
            sellerOrgId: location.sellerOrgId,
            pickupPincode: location.pincode,
            leadDays: Math.max(...group.map((g) => g.line.offer!.leadDays)),
            declaredValuePaise: value,
            items: group.map((g) => ({ variantId: g.line.variantId, quantity: g.line.quantity })),
          })
          .then((q) =>
            q.serviceable && q.freight ? q.freight.freightPaise + q.freight.gstPaise : null,
          )
          .catch(() => null);
        const deadline = new Promise<null>((resolve) => {
          setTimeout(() => resolve(null), FREIGHT_DEADLINE_MS).unref?.();
        });
        const total = await Promise.race([quote, deadline]);
        if (total === null) return;
        const split = shareByValue(
          total,
          group.map((g) => g.goodsPaise),
        );
        group.forEach((g, i) => shares.set(g.line.offerId, split[i]!));
      }),
    );
    return shares;
  }

  async function rank(access: BoqAccess, id: string, at: SiteAndBuyer): Promise<Ranking> {
    if (!settings.at(BOQ_RANKING_ENABLED)) {
      throw new AppError('RANKING_OFF', 409, 'Ranking suppliers for a BOQ is switched off.');
    }
    const boq = await boqs.ofAccess(access, id, 'read');
    const input = await at();
    const progress = await boqs.progress(boq);
    const ordered = new Set(
      [...progress.entries()].filter(([, p]) => p === 'ordered').map(([r]) => r),
    );
    const { ranked: groups, rest } = linesOf(boq, ordered);
    if (groups.size > settings.at(BOQ_RANKING_MAX_LINES)) {
      throw new AppError(
        'RANKING_TOO_LARGE',
        422,
        `Rank at most ${settings.at(BOQ_RANKING_MAX_LINES)} products at once.`,
      );
    }
    const variantIds = [...groups.keys()];
    const [offers, needs] = await Promise.all([candidatesOf(variantIds), needDates(boq)]);
    const quantityOf = (variantId: string) =>
      groups.get(variantId)!.reduce((sum, r) => sum + r.cartQuantity!, 0);
    // R3: every candidate priced and checked as a cart line would be, in one resolution.
    const wanted = offers.map(({ offer }) => ({
      variantId: offer.variantId,
      offerId: offer.id,
      quantity: quantityOf(offer.variantId),
    }));
    const resolved = await pricing.resolve(input.buyer, wanted, input.site, access.customerId);
    // R2: the carrier's transit days for each located offer, in one call.
    const transit = await delivery.transitDays(
      offers.map(({ offer, location }) => ({
        key: offer.id,
        city: location?.city ?? offer.city,
        pincode: location?.pincode ?? null,
      })),
      { city: input.site.city, pincode: input.site.pincode },
    );
    const sellers = [...new Set(offers.map((o) => o.offer.sellerOrgId))];
    const ratings = new Map(
      await Promise.all(sellers.map(async (s) => [s, await ports.rating(s)] as const)),
    );
    const rule = {
      minReviews: settings.at(BUY_BOX_MIN_REVIEWS),
      neutralTenths: settings.at(BUY_BOX_NEUTRAL_RATING),
    };
    const now = clock.now();
    const today = istDate(now);
    const holidays = logistics ? await logistics.settings.holidaysFrom(today) : new Set<string>();
    const limits = stockFreshnessLimits(settings);
    const excludeLate = settings.at(BOQ_RANKING_EXCLUDE_LATE);
    const needOf = (variantId: string) =>
      groups
        .get(variantId)!
        .map((r) => needs.get(r.rowNo))
        .filter((d): d is string => d !== undefined)
        .sort()[0] ?? null;

    // Each candidate's problems, transit and goods; the eligible ones go on to freight.
    const judged = resolved.map((line) => {
      const days = transit.get(line.offerId);
      const problems: LineProblem[] = [...line.problems];
      if (
        line.location &&
        (days === null || days === undefined) &&
        !problems.includes('not_serviceable')
      ) {
        problems.push('not_serviceable');
      }
      const goodsPaise =
        problems.length === 0
          ? priceGoodsLine({
              unitPaise: line.offer!.pricePaise,
              quantity: line.quantity,
              gstRateBps: BigInt(line.gstRateBps!),
              tierDiscountBps: BigInt(line.tierDiscountBps),
              interstate: false,
              ...(line.levies?.length ? { levies: line.levies, uqc: line.offer!.unit } : {}),
            }).totalPaise
          : 0n;
      return { line, problems, transitDays: days ?? 0, goodsPaise };
    });
    const eligible = judged.filter((j) => j.problems.length === 0);
    const shares = await freightShares(input.site, eligible);
    // R4: an unquoted location takes the line's highest quoted share, marked estimated.
    const highest = new Map<string, bigint>();
    for (const e of eligible) {
      const share = shares.get(e.line.offerId);
      if (share === undefined) continue;
      const seen = highest.get(e.line.variantId);
      if (seen === undefined || share > seen) highest.set(e.line.variantId, share);
    }

    const lines: RankedLine[] = variantIds.map((variantId) => {
      const rows = groups.get(variantId)!;
      const needBy = needOf(variantId);
      const mine = judged.filter((j) => j.line.variantId === variantId);
      const excluded: ExcludedCandidate[] = [];
      const weighed: Omit<RankedCandidate, 'score' | 'parts'>[] = [];
      for (const j of mine) {
        const offer = j.line.offer!;
        if (j.problems.length > 0) {
          excluded.push({
            offerId: j.line.offerId,
            sellerOrgId: offer.sellerOrgId,
            reasons: j.problems,
          });
          continue;
        }
        const located = j.line.location !== null;
        const quoted = shares.get(j.line.offerId);
        const freightPaise = !located ? 0n : (quoted ?? highest.get(variantId) ?? 0n);
        const deliveryDays = offer.leadDays + j.transitDays;
        const promisedDate = addWorkingDays(today, deliveryDays, holidays);
        const onTime = needBy === null ? null : promisedDate <= needBy;
        if (onTime === false && excludeLate) {
          excluded.push({
            offerId: j.line.offerId,
            sellerOrgId: offer.sellerOrgId,
            reasons: ['late'],
          });
          continue;
        }
        const rating = ratings.get(offer.sellerOrgId) ?? { average: null, count: 0 };
        weighed.push({
          offerId: offer.id,
          sellerOrgId: offer.sellerOrgId,
          locationId: offer.locationId,
          unit: offer.unit,
          listUnitPaise: offer.pricePaise,
          priceBasis: j.line.priceBasis,
          goodsPaise: j.goodsPaise,
          freightPaise,
          freightEstimated: located && quoted === undefined,
          landedPaise: j.goodsPaise + freightPaise,
          leadDays: offer.leadDays,
          transitDays: j.transitDays,
          deliveryDays,
          promisedDate,
          onTime,
          stockTracked: offer.stockTracked,
          available: offer.stockTracked ? offer.stockOnHand - offer.stockReserved : null,
          stockFreshness: stockFreshness(offer, limits, now),
          rating,
          ratingTenths: ratingTenths(rating, rule),
        });
      }
      const scored = scoreLine(weighed, rankWeights(settings));
      return {
        variantId,
        rowNos: rows.map((r) => r.rowNo),
        quantity: quantityOf(variantId),
        needBy,
        state: (scored.length > 0
          ? 'ranked'
          : mine.length === 0
            ? 'not_offered'
            : 'none_can_supply') as LineState,
        heldBack: null,
        ranked: scored,
        excluded,
      };
    });
    // R1: rows not ranked, each with its state.
    const others: RankedLine[] = rest.map((r) => ({
      variantId: r.variantId ?? '',
      rowNos: [r.rowNo],
      quantity: 0,
      needBy: needs.get(r.rowNo) ?? null,
      state: r.state,
      heldBack: r.heldBack,
      ranked: [],
      excluded: [],
    }));
    return {
      boqId: boq.id,
      site: { city: input.site.city, pincode: input.site.pincode },
      lines: [...lines, ...others].sort((a, b) => a.rowNos[0]! - b.rowNos[0]!),
      sellers: sellerReach(lines),
      weights: rankWeights(settings),
      excludeLate,
    };
  }

  return {
    rank,

    /**
     * R8: the choice into the buyer's cart through the BOQ's own cart path, each chosen line from
     * its offer. One seller: its best candidate per line it can supply; the rest reported.
     */
    async toCart(
      access: BoqAccess,
      id: string,
      input: { at: SiteAndBuyer; choice: RankingChoice },
      actor: Actor,
    ): Promise<CartedBoq> {
      if (!settings.at(BOQ_RANKING_ENABLED)) {
        throw new AppError('RANKING_OFF', 409, 'Ranking suppliers for a BOQ is switched off.');
      }
      const boq = await boqs.ofAccess(access, id, 'prepare');
      const { site } = await input.at();
      const progress = await boqs.progress(boq);
      const ordered = new Set(
        [...progress.entries()].filter(([, p]) => p === 'ordered').map(([r]) => r),
      );
      const { ranked: groups } = linesOf(boq, ordered);
      const offers = new Map<string, string>();
      const notFromSeller: { rowNo: number; code: string }[] = [];
      if ('sellerOrgId' in input.choice) {
        const { sellerOrgId } = input.choice;
        const ranking = await rank(access, id, input.at);
        const reach = ranking.sellers.find((s) => s.sellerOrgId === sellerOrgId);
        for (const l of reach?.lines ?? []) offers.set(l.variantId, l.offerId);
        for (const line of ranking.lines) {
          if (line.state === 'ranked' && !offers.has(line.variantId)) {
            line.rowNos.forEach((rowNo) => notFromSeller.push({ rowNo, code: 'not_from_seller' }));
          }
        }
        if (offers.size === 0) {
          throw choiceInvalid('That seller can supply none of this BOQ’s lines.');
        }
      } else {
        for (const c of input.choice.lines) {
          if (!groups.has(c.variantId))
            throw choiceInvalid('A chosen line is not open in this BOQ.');
          if (offers.has(c.variantId)) throw choiceInvalid('Choose one seller per line.');
          offers.set(c.variantId, c.offerId);
        }
        if (offers.size === 0) throw choiceInvalid('Choose a seller for at least one line.');
      }
      const rowNos = [...offers.keys()].flatMap((v) => groups.get(v)!.map((r) => r.rowNo));
      const carted = await boqs.toCart(
        access,
        id,
        { city: site.city, pincode: site.pincode },
        actor,
        rowNos,
        offers,
      );
      return {
        ...carted,
        skipped: [...carted.skipped, ...notFromSeller].sort((a, b) => a.rowNo - b.rowNo),
      };
    },
  };
}

export type BoqRanking = ReturnType<typeof createBoqRanking>;
