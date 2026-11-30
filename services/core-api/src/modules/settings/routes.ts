// Settings for the apps and other services (docs/design/configuration.md §4): the public keys the
// apps show, and values with their rows for Payments, Comms, Identity and Search.
import { createHash } from 'node:crypto';
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import { DEFAULT_EDITION, type Edition, type PlatformMode } from '@platform/kernel';
import type { FeatureEntry } from './features';
import { PlatformDto, platformOf, viewsNow } from './routes-platform';
import type { Settings } from './service';

const INTERNAL = { auth: { permission: 'config:internal:read', kinds: ['service'] } } as const;
/** §4: the apps revalidate every 60 seconds; a value changes at most that late for them. */
const PUBLIC_MAX_AGE_S = 60;
const MAX_KEYS = 100;

const At = z.iso.datetime({ offset: true }).optional();
const Ref = z.object({ key: z.string(), rowId: z.string().nullable(), value: z.unknown() });

export function registerSettingsRoutes(
  app: ZodApp,
  settings: Settings,
  mode: PlatformMode = 'saas',
  catalogue: readonly FeatureEntry[] = [],
  edition: Edition = DEFAULT_EDITION,
): void {
  app.get(
    '/v1/settings/public',
    {
      config: { auth: { public: true }, rateLimit: { max: 240, timeWindow: '1 minute' } },
      schema: {
        operationId: 'getPublicSettings',
        tags: ['settings'],
        querystring: z.object({ at: At }),
        response: {
          200: z.object({
            values: z.record(z.string(), z.unknown()),
            /** C7: each published policy's version and the IST date (`YYYY-MM-DD`) it took effect. */
            policies: z.record(
              z.string(),
              z.object({ version: z.string(), effective: z.string() }),
            ),
            /** The deployment mode and what it turns on (platform-mode.md §4): the apps hide the rest. */
            platform: PlatformDto,
            /** TP-00: each optional feature on or off for the deployment now; the apps hide what is off. */
            features: z.record(z.string(), z.boolean()),
          }),
          304: z.null(),
        },
      },
    },
    async (request, reply) => {
      const at = request.query.at ? new Date(request.query.at) : undefined;
      // publicValues refuses a future instant first, so no scheduled version is announced early.
      const body = {
        values: settings.publicValues(at),
        policies: settings.policyVersions(at),
        platform: platformOf(mode, edition),
        // The deployment's own value (a business's own is answered where it acts); `at` aside.
        features: Object.fromEntries(viewsNow(settings, catalogue, mode).map((f) => [f.key, f.on])),
      };
      const etag = `"${createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 27)}"`;
      reply.header('cache-control', `public, max-age=${PUBLIC_MAX_AGE_S}`).header('etag', etag);
      if (request.headers['if-none-match'] === etag) return reply.code(304).send(null);
      return body;
    },
  );

  app.get(
    '/internal/settings/values',
    {
      config: INTERNAL,
      schema: {
        operationId: 'getInternalSettingValues',
        tags: ['internal'],
        querystring: z.object({
          keys: z
            .string()
            .max(5000)
            .transform((s) => [...new Set(s.split(',').filter(Boolean))])
            .refine((keys) => keys.length > 0 && keys.length <= MAX_KEYS, `1 to ${MAX_KEYS} keys`),
          at: At,
          scope: z.string().max(200).optional(),
        }),
        response: {
          200: z.object({
            values: z.array(
              Ref.extend({
                /** The value scheduled next and when it starts, when a later row is. */
                next: z.object({ validFrom: z.iso.datetime(), value: z.unknown() }).optional(),
              }),
            ),
            /** Keys this register does not know (a caller a version apart); the rest answered. */
            unknown: z.array(z.string()),
          }),
        },
      },
    },
    async (request) => {
      const { keys, at, scope } = request.query;
      const answer = settings.forServices(keys, at ? new Date(at) : undefined, scope);
      return {
        values: answer.values.map(({ next, ...ref }) =>
          next ? { ...ref, next: { ...next, validFrom: next.validFrom.toISOString() } } : ref,
        ),
        unknown: answer.unknown,
      };
    },
  );

  // An active row by id; 404 for any other. A row a caller may cache forever is one whose
  // `validFrom` is at or before now: until then it may still be withdrawn (§3).
  app.get(
    '/internal/settings/rows/:id',
    {
      config: INTERNAL,
      schema: {
        operationId: 'getInternalSettingRow',
        tags: ['internal'],
        params: z.object({ id: z.string().regex(/^cfv_[0-9A-HJKMNP-TV-Z]{26}$/) }),
        response: {
          200: z.object({
            id: z.string(),
            key: z.string(),
            scope: z.string(),
            value: z.unknown(),
            validFrom: z.iso.datetime(),
            status: z.literal('active'),
          }),
        },
      },
    },
    async (request) => {
      const row = await settings.row(request.params.id);
      return { ...row, validFrom: row.validFrom.toISOString(), status: 'active' as const };
    },
  );
}
