// Providers in the Customise console (docs/design/adaptability.md §8): the adapters this release
// ships with their settings' schemas and the secret keys they read, the instances running here,
// and the test connection (rate limited, audited; ok or a safe reason, never a secret or the
// provider's answer). Instances are drafted and activated through the register's own routes.
import type { FastifyRequest, ZodApp } from '@platform/http';
import {
  PROVIDER_KINDS,
  REMOTE_ADAPTERS,
  TEST_FAILURES,
  type AdapterRegistry,
  type InstanceState,
} from '@platform/kernel/providers';
import { z } from 'zod';
import { settingsActorOf } from '../settings';
import type { TestOutcome, ProviderTests } from './service';

const tags = ['customise'];
/** Tests a person may run a minute: each reads secrets and calls a provider. */
export const PROVIDER_TESTS_PER_MINUTE = 10;

const TestDto = z.object({
  itemId: z.string(),
  revision: z.number().int(),
  ok: z.boolean(),
  reason: z.enum(TEST_FAILURES).nullable(),
  /** The reason in words; null when it passed. */
  message: z.string().nullable(),
  testedAt: z.iso.datetime(),
});

const AdapterDto = z.object({
  kind: z.string(),
  name: z.string(),
  label: z.string(),
  /** The settings' JSON Schema, for the console's form; null when it cannot be said. */
  configSchema: z.unknown(),
  /** The keys the adapter reads from the secret `secretRef` names. */
  secretNames: z.array(z.string()),
  webhooks: z.boolean(),
  /** False for a stand-in, refused in production. */
  production: z.boolean(),
  capabilities: z.array(z.string()),
});

const InstanceDto = z.object({
  key: z.string(),
  itemId: z.string(),
  revision: z.number().int(),
  kind: z.string(),
  adapter: z.string(),
  active: z.boolean(),
  /** Built here with its secrets; false with the reason while it cannot be. */
  ready: z.boolean(),
  problem: z.enum(TEST_FAILURES).nullable(),
});

const testOut = (t: TestOutcome): z.infer<typeof TestDto> => ({
  ...t,
  testedAt: t.testedAt.toISOString(),
});

const schemaOf = (schema: z.ZodType): unknown => {
  try {
    return z.toJSONSchema(schema, { unrepresentable: 'any' });
  } catch {
    return null;
  }
};

export function registerProviderRoutes(
  app: ZodApp,
  deps: {
    adapters: AdapterRegistry;
    tests: ProviderTests;
    /** The instances running here; none where the register's instances are not built. */
    states: () => InstanceState[];
    testsPerMinute?: number | undefined;
  },
): void {
  app.get(
    '/admin/customise/providers',
    {
      config: { auth: { permission: 'customise:read', kinds: ['staff'] } },
      schema: {
        operationId: 'listProviders',
        tags,
        response: {
          200: z.object({
            adapters: z.array(AdapterDto),
            /** Other services' kinds and their adapters' names (configured and tested there). */
            remote: z.array(
              z.object({ kind: z.string(), service: z.string(), adapters: z.array(z.string()) }),
            ),
            instances: z.array(InstanceDto),
            /** Each running instance's latest test. */
            tests: z.array(TestDto),
          }),
        },
      },
    },
    async () => {
      const instances = deps.states();
      return {
        adapters: deps.adapters.all().map((a) => ({
          kind: a.kind,
          name: a.name,
          label: a.label,
          configSchema: schemaOf(a.configSchema),
          secretNames: [...a.secretNames],
          webhooks: a.webhooks,
          production: a.production,
          capabilities: [...a.capabilities],
        })),
        remote: Object.entries(REMOTE_ADAPTERS).map(([kind, adapters]) => ({
          kind,
          service: PROVIDER_KINDS[kind as keyof typeof PROVIDER_KINDS],
          adapters: [...(adapters ?? [])],
        })),
        instances,
        tests: (await deps.tests.latest(instances.map((i) => i.itemId))).map(testOut),
      };
    },
  );

  app.post(
    '/admin/customise/providers/:itemId/test',
    {
      config: {
        auth: { permission: 'providers:manage', kinds: ['staff'] },
        rateLimit: {
          max: deps.testsPerMinute ?? PROVIDER_TESTS_PER_MINUTE,
          timeWindow: '1 minute',
          keyGenerator: (request: FastifyRequest) => {
            const principal = request.principal as { userId?: string } | null;
            return principal?.userId ? `provider-test:${principal.userId}` : request.ip;
          },
        },
      },
      schema: {
        operationId: 'testProviderInstance',
        tags,
        params: z.object({ itemId: z.string().regex(/^cfi_[0-9A-HJKMNP-TV-Z]{26}$/) }),
        response: { 200: TestDto },
      },
    },
    async (request) =>
      testOut(await deps.tests.test(request.params.itemId, settingsActorOf(request))),
  );
}
