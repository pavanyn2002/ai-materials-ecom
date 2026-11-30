// Recommendations' routes (docs/design/recommendations.md §4): the storefront's rails (public) and
// Ops' view of the numbers behind a product's bought-together rail.
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import { MAX_ASKED_PRODUCTS, RECOMMENDATION_KINDS } from './recommend-rules';
import type { Recommendations } from './recommendations';

const PUBLIC = { auth: { public: true }, rateLimit: { max: 240, timeWindow: '1 minute' } } as const;
const READ = { auth: { permission: 'growth:read', kinds: ['staff'] } } as const;
const tags = ['growth'];

const ProductId = z.string().regex(/^prd_[0-9A-HJKMNP-TV-Z]{26}$/, 'a product id');
const list = (s: string) => [...new Set(s.split(',').filter(Boolean))];

const Card = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  brand: z.string(),
  image: z
    .object({
      id: z.string(),
      url: z.string(),
      thumb: z.string().nullable(),
      medium: z.string().nullable(),
    })
    .nullable(),
  variantCount: z.number().int(),
});

export function registerRecommendationRoutes(app: ZodApp, recommendations: Recommendations): void {
  app.get(
    '/v1/recommendations',
    {
      config: PUBLIC,
      schema: {
        operationId: 'getRecommendations',
        tags,
        description:
          'Frequently bought together and complete the look for up to 20 products (comma-separated), each card active, offered and in stock now.',
        querystring: z.object({
          productIds: z
            .string()
            .transform(list)
            .pipe(z.array(ProductId).min(1).max(MAX_ASKED_PRODUCTS)),
          kinds: z
            .string()
            .default(RECOMMENDATION_KINDS.join(','))
            .transform(list)
            .pipe(z.array(z.enum(RECOMMENDATION_KINDS)).min(1)),
        }),
        response: { 200: z.object({ together: z.array(Card), look: z.array(Card) }) },
      },
    },
    async (request) => recommendations.recommend(request.query.productIds, request.query.kinds),
  );

  app.get(
    '/admin/growth/fbt',
    {
      config: READ,
      schema: {
        operationId: 'getFrequentlyBoughtTogether',
        tags,
        querystring: z.object({ productId: ProductId }),
        response: {
          200: z.object({
            /** The latest finished count; null before the first. */
            run: z
              .object({
                day: z.iso.date(),
                windowFrom: z.iso.date(),
                /** Exclusive. */
                windowTo: z.iso.date(),
                baskets: z.number().int(),
                pairs: z.number().int(),
                finishedAt: z.iso.datetime(),
              })
              .nullable(),
            pairs: z.array(
              z.object({
                productId: z.string(),
                together: z.number().int(),
                baskets: z.number().int(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const { run, pairs } = await recommendations.pairsOf(request.query.productId);
      return {
        run: run && {
          day: run.day,
          windowFrom: run.windowFrom,
          windowTo: run.windowTo,
          baskets: run.baskets,
          pairs: run.pairs,
          finishedAt: run.finishedAt!.toISOString(),
        },
        pairs: pairs.map((p) => ({
          productId: p.otherProductId,
          together: p.together,
          baskets: p.baskets,
        })),
      };
    },
  );
}
