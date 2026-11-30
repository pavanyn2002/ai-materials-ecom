// The test connection for Payments' kinds (docs/design/adaptability.md §8): core-api's console
// asks here, where the adapters and the secrets are, and stores the answer. The answer is ok or
// a reason from the kernel's list, nothing else: never a secret, a setting or the provider's own
// words.
import type { ZodApp } from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import {
  ADAPTER_NAME,
  INSTANCE_NAME,
  PROVIDER_KINDS,
  SECRET_NAME,
  TEST_FAILURES,
  testInstance,
  type AdapterRegistry,
  type DeployEnv,
  type SecretsPort,
} from '@platform/kernel/providers';
import { z } from 'zod';

const tags = ['internal'];

const TestBody = z.object({
  kind: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  adapter: z.string().regex(ADAPTER_NAME),
  config: z.record(z.string(), z.unknown()).default({}),
  secretRef: z.string().regex(SECRET_NAME).optional(),
  webhookSecretRef: z.string().regex(SECRET_NAME).optional(),
  /** The instance's name: its secrets live under it (and only its). */
  name: z.string().regex(INSTANCE_NAME),
});

export function registerProviderRoutes(
  app: ZodApp,
  deps: {
    adapters: AdapterRegistry;
    secrets: SecretsPort;
    env: DeployEnv;
    production: boolean;
    clock: Clock;
    logger?: Logger | false | undefined;
  },
): void {
  app.post(
    '/internal/providers/test',
    {
      config: {
        auth: { permission: 'providers:internal:test', kinds: ['service'] },
        // core-api limits each person to a few a minute; this bounds the service's calls.
        rateLimit: { max: 60, timeWindow: '1 minute' },
      },
      schema: {
        operationId: 'testProviderInstanceInternal',
        tags,
        body: TestBody,
        response: {
          200: z.object({ ok: z.boolean(), reason: z.enum(TEST_FAILURES).nullable() }),
        },
      },
    },
    async (request) => {
      const spec = request.body;
      const owner = (PROVIDER_KINDS as Record<string, string | undefined>)[spec.kind];
      if (owner !== 'payments') {
        throw new AppError(
          'PROVIDER_KIND_NOT_HERE',
          422,
          'Payments has no providers of this kind.',
        );
      }
      const result = await testInstance(deps.adapters, spec, {
        secrets: deps.secrets,
        env: deps.env,
        production: deps.production,
        clock: deps.clock,
      });
      const reason = result.ok ? null : result.reason;
      if (deps.logger) {
        deps.logger.info(
          { kind: spec.kind, adapter: spec.adapter, reason },
          'provider instance tested',
        );
      }
      return { ok: result.ok, reason };
    },
  );
}
