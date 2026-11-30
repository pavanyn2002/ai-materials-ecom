// Search environment, parsed once at startup (plan §5.7, docs/design/search.md).
import { DEFAULT_EDITION, PLATFORM_EDITIONS } from '@platform/kernel';
import { z } from 'zod';

const Config = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // editions.md E1: which product this deployment is; unset is the whole platform.
    PLATFORM_EDITION: z.enum(PLATFORM_EDITIONS).default(DEFAULT_EDITION),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4006),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    IDENTITY_URL: z.url(),
    /** Search's service client at Identity (sessions:introspect, catalogue:export). */
    SEARCH_CLIENT_ID: z.string().min(1),
    SEARCH_CLIENT_SECRET: z.string().min(20),
    /** core-api: the search export and the public category tree. */
    CORE_API_URL: z.url(),
    /** The local container, or the AWS domain's HTTPS endpoint (requests then need SigV4). */
    OPENSEARCH_URL: z.url(),
    /** The alias queries read; versioned indexes `<alias>-<n>` sit behind it (S3). */
    SEARCH_INDEX_ALIAS: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,39}$/, 'lowercase letters, digits and underscores')
      .default('products'),
    /** Catalogue events; unset means no indexer runs in this process. */
    SEARCH_EVENTS_QUEUE_URL: z.url().optional(),
    /**
     * Image embeddings for search by photo (visual-search.md §6): `off` (no vectors, the photo
     * route answers 503), `mock` (local and CI), or `bedrock` (Titan Multimodal Embeddings).
     */
    IMAGE_EMBEDDINGS_PROVIDER: z.enum(['off', 'mock', 'bedrock']).default('off'),
    IMAGE_EMBEDDINGS_MODEL: z.string().min(1).max(100).default('amazon.titan-embed-image-v1'),
    /** Titan's vector length; changing it needs a rebuild (visual-search.md §2). */
    IMAGE_EMBEDDINGS_DIMENSION: z.coerce
      .number()
      .refine((n) => [256, 384, 1024].includes(n), 'one of 256, 384 or 1024')
      .default(256),
    IMAGE_EMBEDDINGS_REGION: z.string().min(1).default('ap-south-1'),
    /** Where the catalogue's public images are served; the only place images are read (V5). */
    MEDIA_PUBLIC_BASE_URL: z.url().optional(),
    /**
     * Signs sponsored results' click tokens, shared with core-api (sponsored-placement.md §4); 32
     * bytes, base64. Unset: no sponsored results.
     */
    ADS_CLICK_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64')
      .optional(),
  })
  .refine(
    (config) => config.NODE_ENV !== 'production' || config.OPENSEARCH_URL.startsWith('https://'),
    {
      message: 'the OpenSearch domain is reached over HTTPS in production',
      path: ['OPENSEARCH_URL'],
    },
  )
  .refine(
    (config) => config.IMAGE_EMBEDDINGS_PROVIDER === 'off' || Boolean(config.MEDIA_PUBLIC_BASE_URL),
    { message: 'required unless IMAGE_EMBEDDINGS_PROVIDER=off', path: ['MEDIA_PUBLIC_BASE_URL'] },
  )
  .refine(
    (config) => config.NODE_ENV !== 'production' || config.IMAGE_EMBEDDINGS_PROVIDER !== 'mock',
    { message: 'the mock is for local use only', path: ['IMAGE_EMBEDDINGS_PROVIDER'] },
  );

export type Config = z.infer<typeof Config>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = Config.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid search configuration:\n  ${problems.join('\n  ')}`);
  }
  return result.data;
}
