// Workers environment, parsed once at startup (plan §5.7).
import { DEFAULT_EDITION, PLATFORM_EDITIONS } from '@platform/kernel';
import { z } from 'zod';

const Config = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // editions.md E1: which product this deployment is; unset is the whole platform.
    PLATFORM_EDITION: z.enum(PLATFORM_EDITIONS).default(DEFAULT_EDITION),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4005),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    IDENTITY_URL: z.url(),
    /** Workers' service client at Identity (sessions:introspect). */
    WORKERS_CLIENT_ID: z.string().min(1),
    WORKERS_CLIENT_SECRET: z.string().min(20),
    /** `jsonl` writes files locally; `firehose` feeds the S3 lake in AWS. */
    ANALYTICS_SINK: z.enum(['jsonl', 'firehose']).default('jsonl'),
    ANALYTICS_DIR: z.string().default('.local/analytics'),
    FIREHOSE_STREAM: z.string().optional(),
    /** The analytics queue every producer fans out to; unset means no consumer. */
    ANALYTICS_QUEUE_URL: z.url().optional(),
    /** Media jobs (image variants, PDF rendering); unset means no consumer. */
    MEDIA_QUEUE_URL: z.url().optional(),
    MEDIA_BUCKET: z.string().min(3).optional(),
    /** core-api, where media jobs record their results. */
    CORE_API_URL: z.url().optional(),
    /**
     * Surface finding on customers' room photos (own-photo-visualiser.md §5): `mock` locally and
     * in tests; `off` (nothing found, customers mark by hand) until a provider is procured.
     */
    SEGMENTATION_PROVIDER: z.enum(['off', 'mock']).default('off'),
  })
  .refine(
    (config) => !config.MEDIA_QUEUE_URL || Boolean(config.MEDIA_BUCKET && config.CORE_API_URL),
    { message: 'MEDIA_QUEUE_URL needs MEDIA_BUCKET and CORE_API_URL', path: ['MEDIA_QUEUE_URL'] },
  )
  .refine((config) => config.ANALYTICS_SINK !== 'firehose' || Boolean(config.FIREHOSE_STREAM), {
    message: 'required when ANALYTICS_SINK=firehose',
    path: ['FIREHOSE_STREAM'],
  })
  .refine((config) => config.NODE_ENV !== 'production' || config.SEGMENTATION_PROVIDER !== 'mock', {
    message: 'the mock segmentation provider is not allowed in production',
    path: ['SEGMENTATION_PROVIDER'],
  })
  .refine((config) => config.NODE_ENV !== 'production' || config.ANALYTICS_SINK === 'firehose', {
    message: 'only firehose is allowed in production',
    path: ['ANALYTICS_SINK'],
  });

export type Config = z.infer<typeof Config>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = Config.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid workers configuration:\n  ${problems.join('\n  ')}`);
  }
  return result.data;
}
