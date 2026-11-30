// Definitions for other services (docs/design/adaptability.md §3): Payments and Comms read the
// items of their kinds in force, cached 30 seconds on their side, and drop the cache when
// `config.item.activated.v1` names one of their kinds.
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import { KIND_PATTERN } from './kinds';
import type { Customise, InForceItem } from './service';

const INTERNAL = { auth: { permission: 'config:internal:read', kinds: ['service'] } } as const;
const MAX_KINDS = 20;

const Item = z.object({
  kind: z.string(),
  key: z.string(),
  itemId: z.string(),
  revision: z.number().int(),
  validFrom: z.iso.datetime(),
  body: z.unknown(),
});

const itemOut = (item: InForceItem) => ({
  kind: item.kind,
  key: item.key,
  itemId: item.itemId,
  revision: item.revision,
  validFrom: item.validFrom.toISOString(),
  body: item.body,
});

export function registerCustomiseRoutes(app: ZodApp, customise: Customise): void {
  app.get(
    '/internal/customise/items',
    {
      config: INTERNAL,
      schema: {
        operationId: 'getInternalItems',
        tags: ['internal'],
        querystring: z.object({
          kinds: z
            .string()
            .max(1000)
            .transform((s) => [...new Set(s.split(',').filter(Boolean))])
            .refine(
              (kinds) =>
                kinds.length > 0 &&
                kinds.length <= MAX_KINDS &&
                kinds.every((k) => KIND_PATTERN.test(k)),
              `1 to ${MAX_KINDS} kinds`,
            ),
          at: z.iso.datetime({ offset: true }).optional(),
        }),
        response: {
          200: z.object({
            items: z.array(
              Item.extend({
                /** A dated item's next revision and when it starts, when one is scheduled. */
                next: Item.optional(),
              }),
            ),
            /** Kinds this release does not know (a caller a version apart); the rest answered. */
            unknown: z.array(z.string()),
          }),
        },
      },
    },
    async (request) => {
      const { kinds, at } = request.query;
      const answer = await customise.forServices(kinds, at ? new Date(at) : undefined);
      return {
        items: answer.items.map((item) =>
          'next' in item && item.next
            ? { ...itemOut(item), next: itemOut(item.next) }
            : itemOut(item),
        ),
        unknown: answer.unknown,
      };
    },
  );
}
