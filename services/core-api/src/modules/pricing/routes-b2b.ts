// B2B price list routes (docs/design/supply-chain.md §4): a distributor's owners read and save
// their own lists, on their own organisation only. Dealers never read a list here; they see their
// own price in the upstream catalogue and the cart. Both routes are rate-limited per person.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import type { B2bList, B2bPriceLists } from './b2b-price-lists';

/** NET-3: per person, not per address; saving a list about one every two seconds at most. */
const perPerson = (request: FastifyRequest) => {
  const principal = request.principal as { userId?: string } | null;
  return principal?.userId ? `b2b:${principal.userId}` : request.ip;
};
const OWNER_AUTH = { permission: 'org:offers:manage', kinds: ['user'], orgScoped: true } as const;
const OWNER_READ = {
  auth: OWNER_AUTH,
  rateLimit: { max: 120, timeWindow: '1 minute', keyGenerator: perPerson },
} as const;
const OWNER_WRITE = {
  auth: OWNER_AUTH,
  rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: perPerson },
} as const;
const tags = ['supply-chain'];

const ulid = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const OrgParams = z.object({ orgId: ulid('org') });
const Bps = z.number().int().min(0).max(10_000);
/** A dealer tier as brands name it (network's DEALER_TIER). */
const Tier = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/, 'a tier name');

const ListDto = z.object({
  brandId: z.string(),
  tier: z.string(),
  /** Off the brand's products the list does not name; null leaves them at list price. */
  brandDiscountBps: z.number().int().nullable(),
  products: z.array(
    z.object({
      productId: z.string(),
      discountBps: z.number().int(),
      /** The product's page and title; null for a product no longer in the catalogue. */
      slug: z.string().nullable(),
      title: z.string().nullable(),
    }),
  ),
  effectiveFrom: z.iso.datetime(),
});

type Facts = ReadonlyMap<string, { slug: string; title: string }>;

const listOut = (l: B2bList, facts: Facts): z.infer<typeof ListDto> => ({
  ...l,
  products: l.products.map((p) => ({
    ...p,
    slug: facts.get(p.productId)?.slug ?? null,
    title: facts.get(p.productId)?.title ?? null,
  })),
  effectiveFrom: l.effectiveFrom.toISOString(),
});

const actorOf = (request: FastifyRequest) => ({
  userId: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});

export function registerB2bPriceListRoutes(app: ZodApp, lists: B2bPriceLists): void {
  /** Lists out, with their products' pages read once. */
  const listsOut = async (found: readonly B2bList[]) => {
    const facts = await lists.productFacts([
      ...new Set(found.flatMap((l) => l.products.map((p) => p.productId))),
    ]);
    return found.map((l) => listOut(l, facts));
  };

  app.get(
    '/v1/orgs/:orgId/b2b-price-lists',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'listB2bPriceLists',
        tags,
        params: OrgParams,
        response: { 200: z.object({ lists: z.array(ListDto) }) },
      },
    },
    async (request) => ({ lists: await listsOut(await lists.lists(request.params.orgId)) }),
  );

  app.put(
    '/v1/orgs/:orgId/b2b-price-lists/:brandId/:tier',
    {
      config: OWNER_WRITE,
      schema: {
        operationId: 'setB2bPriceList',
        tags,
        params: OrgParams.extend({ brandId: ulid('brn'), tier: Tier }),
        body: z.object({
          brandDiscountBps: Bps.nullable(),
          products: z
            .array(z.object({ productId: ulid('prd'), discountBps: Bps }))
            .max(500)
            .default([]),
        }),
        response: { 200: ListDto },
      },
    },
    async (request) => {
      const saved = await lists.setList(
        request.params.orgId,
        request.params.brandId,
        request.params.tier,
        request.body,
        actorOf(request),
      );
      return (await listsOut([saved]))[0]!;
    },
  );
}
