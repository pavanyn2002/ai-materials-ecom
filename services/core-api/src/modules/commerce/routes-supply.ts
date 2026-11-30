// The dealer's upstream catalogue (docs/design/supply-chain.md §4, S9): its own organisation only,
// with the prices of the distributors authorised for it at its tier. Orders go through the cart.
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import type { Upstream } from './upstream';

/**
 * NET-3: a call reads up to 2,000 offers, so a person reads it at most twice a second; per person,
 * not per address (people on mobile networks share addresses).
 */
const DEALER = {
  auth: { permission: 'org:network:read', kinds: ['user'], orgScoped: true },
  rateLimit: {
    max: 120,
    timeWindow: '1 minute',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `upstream:${principal.userId}` : request.ip;
    },
  },
} as const;

const ItemDto = z.object({
  offerId: z.string(),
  variantId: z.string(),
  productId: z.string(),
  productSlug: z.string(),
  title: z.string(),
  sku: z.string(),
  unit: z.string(),
  city: z.string(),
  minQuantity: z.number().int(),
  distributor: z.object({ orgId: z.string(), legalName: z.string() }),
  /** Per unit before GST: the distributor's offer price. */
  pricePaise: z.string(),
  /** The dealer's tier on the distributor's B2B list; 0 when it prices none. */
  discountBps: z.number().int(),
  /** Per unit before GST at that discount; the cart works it out on each line's total. */
  dealerPricePaise: z.string(),
  /** One of the brand's restricted lines, sold only through its authorised channel. */
  restricted: z.boolean(),
});

const BrandDto = z.object({
  brandId: z.string(),
  brandName: z.string(),
  tier: z.string().nullable(),
  stateCodes: z.array(z.string()),
  distributors: z.array(
    z.object({ orgId: z.string(), legalName: z.string(), stateCodes: z.array(z.string()) }),
  ),
  items: z.array(ItemDto),
});

export function registerSupplyRoutes(app: ZodApp, upstream: Upstream): void {
  app.get(
    '/v1/orgs/:orgId/supply/catalogue',
    {
      config: DEALER,
      schema: {
        operationId: 'getUpstreamCatalogue',
        tags: ['supply-chain'],
        params: z.object({ orgId: z.string().regex(/^org_[0-9A-HJKMNP-TV-Z]{26}$/) }),
        response: { 200: z.object({ brands: z.array(BrandDto) }) },
      },
    },
    async (request) => ({
      brands: (await upstream.catalogue(request.params.orgId)).map((b) => ({
        ...b,
        items: b.items.map((i) => ({
          ...i,
          pricePaise: i.pricePaise.toString(),
          dealerPricePaise: i.dealerPricePaise.toString(),
        })),
      })),
    }),
  );
}
