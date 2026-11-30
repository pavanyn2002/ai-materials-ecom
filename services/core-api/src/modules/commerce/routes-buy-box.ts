// The buy box (docs/design/offers.md §1, §4): the storefront's read (R1-16) without signing in,
// rate-limited, with who sells each offer (compliance.md K3); and Ops' read with the excluded
// offers and their reasons.
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import type { BuyBoxService } from './buy-box';
import { Id } from './dto';
import { OpsBuyBoxDto, opsBuyBoxOut, PublicOfferDto, publicOfferOut } from './offer-dto';
import type { CommercePorts, SupplyChain } from './ports';
import { LINE_QUANTITY_CEILING } from './rules';
import { sellerCards, SellerCardDto } from './seller-card';
import { createAlternatives } from './alternatives';
import type { SettingsReader } from '../settings';

/** As the catalogue's storefront routes (catalogue.md §4). */
const PUBLIC = { auth: { public: true }, rateLimit: { max: 240, timeWindow: '1 minute' } } as const;
/** Each answer weighs up to a dozen buy boxes, so fewer a minute (alternatives.md §3). */
const ALTERNATIVES = {
  auth: { public: true },
  rateLimit: { max: 60, timeWindow: '1 minute' },
} as const;
const READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const tags = ['offers'];

const Query = z.object({
  city: z.string().trim().min(2).max(100),
  /** For Logistics' serviceability once it lands (§6); the city decides until then. */
  pincode: z
    .string()
    .regex(/^[1-9]\d{5}$/, 'six digits')
    .optional(),
  quantity: z.coerce.number().int().min(1).max(LINE_QUANTITY_CEILING).default(1),
});

const BuyBoxDto = z.object({
  variantId: z.string(),
  city: z.string(),
  quantity: z.number().int(),
  /** Null when no offer can serve the quantity there. */
  winner: PublicOfferDto.nullable(),
  /** The other offers that can, in the same order. */
  others: z.array(PublicOfferDto),
  /** Who sells what the offers name, in the offers' order. */
  sellers: z.array(SellerCardDto),
  /**
   * The sellers the product's brand authorised (supply-chain.md S8), shown as an "authorised
   * distributor" or "authorised dealer" badge; a seller without one is absent.
   */
  authorised: z.array(
    z.object({
      sellerOrgId: z.string(),
      role: z.enum(['distributor', 'dealer']),
      brand: z.string(),
    }),
  ),
});

const FactsDto = z.object({
  facts: z.array(
    z.object({
      productId: z.string(),
      offered: z.boolean(),
      /** Per unit with GST; null when nothing can be bought now. */
      pricePaise: z.string().nullable(),
      inStock: z.boolean(),
      dispatchDays: z.number().int().nullable(),
      at: z.iso.datetime(),
    }),
  ),
});

export function registerBuyBoxRoutes(
  app: ZodApp,
  deps: {
    buyBox: BuyBoxService;
    ports: CommercePorts;
    settings: SettingsReader;
    supply: SupplyChain;
  },
): void {
  const alternatives = createAlternatives(deps);

  app.get(
    '/v1/commerce/variants/:variantId/alternatives',
    {
      config: ALTERNATIVES,
      schema: {
        operationId: 'getAlternatives',
        tags,
        params: z.object({ variantId: Id('var') }),
        querystring: Query,
        response: {
          200: z.object({
            variantId: z.string(),
            alternatives: z.array(
              z.object({
                variantId: z.string(),
                productId: z.string(),
                slug: z.string(),
                title: z.string(),
                brand: z.string(),
                image: z
                  .object({
                    url: z.string().nullable(),
                    variants: z.record(z.string(), z.string()),
                  })
                  .nullable(),
                offer: PublicOfferDto,
              }),
            ),
          }),
        },
      },
    },
    // alternatives.md §3: what can stand in for an item that cannot be bought here now.
    async (request) => {
      const { city, pincode, quantity } = request.query;
      const found = await alternatives.for({
        variantId: request.params.variantId,
        city,
        pincode: pincode ?? null,
        quantity,
      });
      return {
        variantId: request.params.variantId,
        alternatives: found.map(({ variant, offer }) => ({
          variantId: variant.variantId,
          productId: variant.productId,
          slug: variant.slug,
          title: variant.title,
          brand: variant.brand,
          image: variant.image
            ? { url: variant.image.url, variants: variant.image.variants }
            : null,
          offer: publicOfferOut(offer, quantity),
        })),
      };
    },
  );
  const { buyBox, ports, supply } = deps;

  /** S8: the badges of the shown sellers for the variant's brand. */
  async function authorised(variantId: string, sellerOrgIds: readonly string[]) {
    const [variant] = await ports.variants([variantId]);
    if (!variant || sellerOrgIds.length === 0) return [];
    const badges = await supply.badges(variant.brand, [...new Set(sellerOrgIds)]);
    return [...badges].map(([sellerOrgId, role]) => ({ sellerOrgId, role, brand: variant.brand }));
  }

  app.get(
    '/v1/commerce/variants/:variantId/buy-box',
    {
      config: PUBLIC,
      schema: {
        operationId: 'getBuyBox',
        tags,
        params: z.object({ variantId: Id('var') }),
        querystring: Query,
        response: { 200: BuyBoxDto },
      },
    },
    async (request) => {
      const { city, pincode, quantity } = request.query;
      const box = await buyBox.forVariant({
        variantId: request.params.variantId,
        city,
        pincode: pincode ?? null,
        quantity,
      });
      const shown = [box.winner, ...box.others].filter((o) => o !== null);
      // CP6 (consumer-protection-2026.md): each shown offer's reference price.
      const prior = await buyBox.priorPrices(shown);
      return {
        variantId: request.params.variantId,
        city,
        quantity,
        winner: box.winner
          ? publicOfferOut(box.winner, quantity, prior.get(box.winner.offerId))
          : null,
        others: box.others.map((o) => publicOfferOut(o, quantity, prior.get(o.offerId))),
        sellers: await sellerCards(
          ports,
          shown.map((o) => o.sellerOrgId),
        ),
        authorised: await authorised(
          request.params.variantId,
          shown.map((o) => o.sellerOrgId),
        ),
      };
    },
  );

  // Search lists each product's facts (storefront-gaps.md §3), with the catalogue export's client.
  app.get(
    '/internal/commerce/offer-facts',
    {
      config: { auth: { permission: 'catalogue:export', kinds: ['service'] } },
      schema: {
        operationId: 'offerFacts',
        tags: ['internal'],
        querystring: z.object({
          productIds: z
            .string()
            .transform((s) => [...new Set(s.split(',').filter(Boolean))])
            .pipe(z.array(Id('prd')).min(1).max(100)),
        }),
        response: { 200: FactsDto },
      },
    },
    async (request) => ({
      facts: (await buyBox.facts(request.query.productIds)).map((f) => ({
        productId: f.productId,
        offered: f.offered,
        pricePaise: f.pricePaise === null ? null : String(f.pricePaise),
        inStock: f.inStock,
        dispatchDays: f.dispatchDays,
        at: f.at.toISOString(),
      })),
    }),
  );

  app.get(
    '/admin/commerce/buy-box',
    {
      config: READ,
      schema: {
        operationId: 'adminBuyBox',
        tags,
        querystring: Query.extend({ variantId: Id('var') }),
        response: { 200: OpsBuyBoxDto },
      },
    },
    async (request) => {
      const { variantId, city, pincode, quantity } = request.query;
      const box = await buyBox.forVariant({ variantId, city, pincode: pincode ?? null, quantity });
      return opsBuyBoxOut(box, { variantId, city, quantity });
    },
  );
}
