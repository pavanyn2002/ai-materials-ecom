// Whole-BOQ supplier ranking over HTTP (docs/design/boq-ranking.md §4; TD-29). A signed-in
// buyer ranks the sellers for a BOQ they may read (B11) and sends the choice to their cart for one
// they may prepare; anyone else is told it does not exist (404). The site is one of the buyer's
// own addresses, or an open site of the business they act for. Limited per person.
import type { FastifyRequest, ZodApp } from '@platform/http';
import { Paise } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { withAccess } from './routes-boqs';
import type { BoqAccess } from './boq-owners';
import { LINE_STATES } from './boq-ranking-rules';
import { BOQ_RANKING_PER_HOUR } from './boq-ranking-settings';
import type { BoqRanking, Ranking } from './boq-ranking';
import type { CartBuyers } from './cart-buyer';
import { LINE_PROBLEMS, type CheckoutPricing } from './checkout-pricing';
import { actorOf, Id } from './dto';
import { PriceBasisDto } from './price-level-dto';
import type { ProcurementContexts } from './procurement-contexts';
import { memberOrgIds } from './routes-marketplace';
import { STOCK_FRESHNESS } from './stock-rules';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const tags = ['boqs'];

const BoqParams = z.object({ id: Id('boq') });
const SiteQuery = z.object({
  /** One of the buyer's own addresses. */
  addressId: Id('adr').optional(),
  /** An open site of the business the buyer acts for (purchasing.md P2). */
  contextId: Id('pcx').optional(),
});

const CandidateDto = z.object({
  offerId: z.string(),
  sellerOrgId: z.string(),
  sellerName: z.string().nullable(),
  locationId: z.string().nullable(),
  unit: z.string(),
  listUnitPaise: Paise,
  priceBasis: PriceBasisDto,
  /** The line's goods with GST at this seller's price for this buyer (R3). */
  goodsPaise: Paise,
  /** Its share of the location's freight with GST (R4); `freightEstimated` when not quoted. */
  freightPaise: Paise,
  freightEstimated: z.boolean(),
  landedPaise: Paise,
  leadDays: z.number().int(),
  transitDays: z.number().int(),
  promisedDate: z.iso.date(),
  /** Against the line's need-by: true on time, false late, null without one (R5). */
  onTime: z.boolean().nullable(),
  stockTracked: z.boolean(),
  available: z.number().int().nullable(),
  stockFreshness: z.enum(STOCK_FRESHNESS).describe('How far its stock count can be trusted now'),
  rating: z.object({ average: z.number().nullable(), count: z.number().int() }),
  /** R6: 0–10,000, and its parts. */
  score: z.number().int(),
  parts: z.object({
    cost: z.number().int(),
    delivery: z.number().int(),
    rating: z.number().int(),
    stock: z.number().int(),
  }),
});

const RankingDto = z.object({
  boqId: z.string(),
  site: z.object({ city: z.string(), pincode: z.string() }),
  lines: z.array(
    z.object({
      variantId: z.string().nullable(),
      title: z.string().nullable(),
      rowNos: z.array(z.number().int()),
      quantity: z.number().int(),
      needBy: z.iso.date().nullable(),
      state: z
        .enum(LINE_STATES)
        .describe(
          'Ranked; or why not: no product matched, held back for review, already ordered, no seller offers it, or none can supply it here',
        ),
      /** For a row held back: its code (boq.md B5). */
      heldBack: z.string().nullable(),
      ranked: z.array(CandidateDto),
      excluded: z.array(
        z.object({
          offerId: z.string(),
          sellerOrgId: z.string(),
          sellerName: z.string().nullable(),
          reasons: z.array(
            z.enum([...LINE_PROBLEMS, 'late']).describe('Why the seller is left out of this line'),
          ),
        }),
      ),
    }),
  ),
  /** R7: each seller's reach across the BOQ, for "one seller for all". */
  sellers: z.array(
    z.object({
      sellerOrgId: z.string(),
      sellerName: z.string().nullable(),
      lines: z.number().int(),
      landedPaise: Paise,
      coversAll: z.boolean(),
    }),
  ),
  weights: z.object({
    costBps: z.number().int(),
    deliveryBps: z.number().int(),
    ratingBps: z.number().int(),
    stockBps: z.number().int(),
  }),
  excludeLate: z.boolean(),
});

const ChoiceBody = SiteQuery.extend({
  lines: z
    .array(z.object({ variantId: Id('var'), offerId: Id('cpi') }))
    .max(1000)
    .optional(),
  sellerOrgId: Id('org').optional(),
});

export function registerBoqRankingRoutes(
  app: ZodApp,
  deps: {
    ranking: BoqRanking;
    pricing: Pick<CheckoutPricing, 'site' | 'siteAt'>;
    buyers: Pick<CartBuyers, 'current'>;
    contexts?: Pick<ProcurementContexts, 'siteOf'> | undefined;
    names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
    titles: (variantIds: readonly string[]) => Promise<Map<string, string>>;
    settings: SettingsReader;
  },
): void {
  const { ranking, pricing, buyers, settings } = deps;
  const rateLimit = {
    max: () => settings.at(BOQ_RANKING_PER_HOUR),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `boq-ranking:${principal.userId}` : request.ip;
    },
  };

  /** R9: the site to rank for, and whom the cart is bought for (its prices). */
  async function siteAndBuyer(
    request: FastifyRequest,
    access: BoqAccess,
    at: z.infer<typeof SiteQuery>,
  ) {
    const current = await buyers.current(access.customerId, memberOrgIds(request));
    if (at.addressId) {
      return { site: await pricing.site(access.customerId, at.addressId), buyer: current.buyer };
    }
    if (at.contextId && access.org && deps.contexts) {
      const { address } = await deps.contexts.siteOf(access.org.id, at.contextId);
      return { site: pricing.siteAt(address), buyer: current.buyer };
    }
    if (at.contextId)
      throw new AppError('CONTEXT_INVALID', 422, 'Choose an open site of the business.');
    throw new AppError('SITE_REQUIRED', 422, 'Choose where the goods go.');
  }

  async function rankingOut(r: Ranking): Promise<z.infer<typeof RankingDto>> {
    const sellerIds = [
      ...new Set(r.lines.flatMap((l) => [...l.ranked, ...l.excluded].map((c) => c.sellerOrgId))),
    ];
    const [names, titles] = await Promise.all([
      deps.names(sellerIds),
      deps.titles([...new Set(r.lines.map((l) => l.variantId).filter(Boolean))]),
    ]);
    const name = (id: string) => names.get(id) ?? null;
    return {
      boqId: r.boqId,
      site: r.site,
      lines: r.lines.map((l) => ({
        variantId: l.variantId || null,
        title: l.variantId ? (titles.get(l.variantId) ?? null) : null,
        rowNos: l.rowNos,
        quantity: l.quantity,
        needBy: l.needBy,
        state: l.state,
        heldBack: l.heldBack,
        ranked: l.ranked.map((c) => ({
          offerId: c.offerId,
          sellerOrgId: c.sellerOrgId,
          sellerName: name(c.sellerOrgId),
          locationId: c.locationId,
          unit: c.unit,
          listUnitPaise: String(c.listUnitPaise),
          priceBasis: {
            kind: c.priceBasis.kind,
            name: c.priceBasis.name,
            discountBps: c.priceBasis.discountBps,
            spend: null,
          },
          goodsPaise: String(c.goodsPaise),
          freightPaise: String(c.freightPaise),
          freightEstimated: c.freightEstimated,
          landedPaise: String(c.landedPaise),
          leadDays: c.leadDays,
          transitDays: c.transitDays,
          promisedDate: c.promisedDate,
          onTime: c.onTime,
          stockTracked: c.stockTracked,
          available: c.available,
          stockFreshness: c.stockFreshness,
          rating: c.rating,
          score: c.score,
          parts: c.parts,
        })),
        excluded: l.excluded.map((e) => ({ ...e, sellerName: name(e.sellerOrgId) })),
      })),
      sellers: r.sellers.map((s) => ({
        sellerOrgId: s.sellerOrgId,
        sellerName: name(s.sellerOrgId),
        lines: s.lines.length,
        landedPaise: String(s.landedPaise),
        coversAll: s.coversAll,
      })),
      weights: r.weights,
      excludeLate: r.excludeLate,
    };
  }

  app.get(
    '/v1/boqs/:id/ranking',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'rankBoqSuppliers',
        tags,
        params: BoqParams,
        querystring: SiteQuery,
        response: { 200: RankingDto },
      },
    },
    async (request) =>
      withAccess(request, async (access) => {
        const at = () => siteAndBuyer(request, access, request.query);
        return rankingOut(await ranking.rank(access, request.params.id, at));
      }),
  );

  app.post(
    '/v1/boqs/:id/ranking/cart',
    {
      config: { ...USER, rateLimit },
      schema: {
        operationId: 'cartBoqRanking',
        tags,
        params: BoqParams,
        body: ChoiceBody,
        response: {
          200: z.object({
            added: z.array(
              z.object({
                rowNo: z.number().int(),
                variantId: z.string(),
                quantity: z.number().int(),
              }),
            ),
            /** Rows held back or refused, with their code; `not_from_seller` for one seller's. */
            skipped: z.array(z.object({ rowNo: z.number().int(), code: z.string() })),
            remaining: z.array(z.number().int()),
            cartLimit: z.number().int(),
          }),
        },
      },
    },
    async (request) =>
      withAccess(request, async (access) => {
        const { lines, sellerOrgId } = request.body;
        if ((lines === undefined) === (sellerOrgId === undefined)) {
          throw new AppError('CHOICE_INVALID', 422, 'Choose sellers per line, or one seller.');
        }
        const at = () => siteAndBuyer(request, access, request.body);
        const done = await ranking.toCart(
          access,
          request.params.id,
          { at, choice: sellerOrgId ? { sellerOrgId } : { lines: lines! } },
          actorOf(request),
        );
        return {
          added: done.added,
          skipped: done.skipped,
          remaining: done.remaining,
          cartLimit: done.cartLimit,
        };
      }),
  );
}
