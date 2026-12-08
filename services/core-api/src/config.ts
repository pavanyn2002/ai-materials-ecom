// core-api environment, parsed once at startup (plan §5.7).
import {
  DEFAULT_EDITION,
  DEFAULT_PLATFORM_MODE,
  PLATFORM_EDITIONS,
  PLATFORM_MODES,
} from '@platform/kernel';
import { z } from 'zod';

const Config = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4002),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /** Connection string for the `core_api_rw` role. */
    DATABASE_URL: z.url(),
    /** Identity's base URL, for JWKS and introspection (ADR-0005). */
    IDENTITY_URL: z.url(),
    /** core-api's service client at Identity (needs sessions:introspect). */
    CORE_API_CLIENT_ID: z.string().min(1),
    CORE_API_CLIENT_SECRET: z.string().min(20),
    /** Event fan-out for local and dev (see @platform/outbox sqsRoutes); unset means no relay. */
    EVENT_ROUTES: z.string().optional(),
    /** Bucket for every media object (docs/design/media.md); LocalStack locally. */
    MEDIA_BUCKET: z.string().min(3),
    /** Where public objects are served: CloudFront in AWS, the LocalStack bucket URL locally. */
    MEDIA_PUBLIC_BASE_URL: z.url(),
    /**
     * Where browsers and phones reach the storage for signed uploads and private reads, when
     * core-api reaches it at an inner address (`AWS_ENDPOINT_URL_S3` in a container install).
     * Unset in AWS, where both are S3's own address.
     */
    MEDIA_SIGNING_ENDPOINT: z.url().optional(),
    /** How often the media sweep runs (abandoned uploads, expired KYC files). */
    JOBS_INTERVAL_MS: z.coerce.number().int().min(1_000).default(60_000),
    /** Staging runs NODE_ENV=production; only APP_ENV=staging tells it apart from production. */
    APP_ENV: z.enum(['development', 'staging', 'production']).default('development'),
    /**
     * The deployment mode (docs/design/platform-mode.md, TV-01): `saas` (a marketplace for many
     * businesses) or `company` (one construction company owns it). Unset means `saas`. Set the
     * same value for every service; read once, here, at start.
     */
    PLATFORM_MODE: z.enum(PLATFORM_MODES).default(DEFAULT_PLATFORM_MODE),
    // editions.md E1: which product this deployment is; unset is the whole platform.
    PLATFORM_EDITION: z.enum(PLATFORM_EDITIONS).default(DEFAULT_EDITION),
    /** The image's version (as telemetry reads it); configuration packages name it. */
    SENTRY_RELEASE: z.string().trim().min(1).max(100).optional(),
    /**
     * Staging only (adaptability.md §10.4, ADR-0021): staff may run a request at another instant
     * (`x-staging-clock`) to try a dated change before its date. Refused anywhere else.
     */
    STAGING_CLOCK_HOOK: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Payments, for payout accounts (docs/design/network.md §6); unset means none open. */
    PAYMENTS_URL: z.url().optional(),
    /** PAN, GSTIN and background checks (docs/design/network.md §6). */
    VERIFICATION_PROVIDER: z.enum(['mock']).default('mock'),
    /** GSTIN lookups and sellers' e-way bills (gst-services.md, D36): the mock until procurement. */
    GST_PROVIDER: z.enum(['mock']).default('mock'),
    /** Seals and hashes personal data the CRM keeps (docs/design/crm.md L2); 32 bytes, base64. */
    CORE_API_DATA_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64'),
    CORE_API_HMAC_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64'),
    /** Comms, for the CRM's thread lookups (crm.md §4); unset means WhatsApp leads wait. */
    COMMS_URL: z.url().optional(),
    /** core-api's queue of subscribed events (Comms conversations); unset means none. */
    EVENTS_QUEUE_URL: z.url().optional(),
    /** Ad lead forms and call tracking (docs/design/crm.md §11); unset turns the webhook off. */
    LEAD_ADS_PROVIDER: z.enum(['mock']).optional(),
    LEAD_ADS_WEBHOOK_SECRET: z.string().min(20).optional(),
    CALL_PROVIDER: z.enum(['mock']).optional(),
    CALL_WEBHOOK_SECRET: z.string().min(20).optional(),
    /**
     * Signs and checks sponsored results' click tokens, shared with Search (sponsored-placement.md
     * §4); 32 bytes, base64. Unset: sponsored placement takes no click.
     */
    ADS_CLICK_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64')
      .optional(),
    /** Meetings for consultations and inspections (docs/design/video-meetings.md, D37). */
    VIDEO_PROVIDER: z.enum(['mock', 'google']).default('mock'),
    /** Where the mock's links point: the public site. */
    VIDEO_LINK_BASE_URL: z.url().default('http://localhost:3000'),
    /** The Workspace service account's `client_email` (video-meetings.md §6). */
    GOOGLE_CALENDAR_SA_EMAIL: z.email().optional(),
    /** Its PEM private key, from the secret store only; escaped newlines are accepted. */
    GOOGLE_CALENDAR_SA_PRIVATE_KEY: z.string().min(100).optional(),
    /** The Workspace user it acts as (domain-wide delegation): the meetings' organiser. */
    GOOGLE_CALENDAR_USER: z.email().optional(),
    /** The calendar the meetings live on; the organiser's own by default. */
    GOOGLE_CALENDAR_ID: z.string().min(1).default('primary'),
    /** Contract e-signature (docs/design/milestones.md §5); unset means contracts are not sent. */
    ESIGN_PROVIDER: z.enum(['mock']).optional(),
    ESIGN_WEBHOOK_SECRET: z.string().min(20).optional(),
    /**
     * The lending partner for project financing (docs/design/financing.md §6): the mock until
     * procurement (Q1); unset means financing is not offered (503) and its webhook 404.
     */
    LENDING_PROVIDER: z.enum(['mock']).optional(),
    /** Wage slips to workers' phones (wage-payouts.md W6): per company next version; the mock locally. */
    WAGE_SLIP_SENDER: z.enum(['mock']).optional(),
    LENDING_WEBHOOK_SECRET: z.string().min(20).optional(),
    /** Where the mock's signing links point: the public site. */
    ESIGN_LINK_BASE_URL: z.url().default('http://localhost:3000'),
    /**
     * The carrier (docs/design/logistics.md §6): the mock until a logistics partner is chosen at
     * procurement (Q1); unset turns logistics off (503, webhook 404).
     */
    LOGISTICS_PROVIDER: z.enum(['mock']).optional(),
    LOGISTICS_WEBHOOK_SECRET: z.string().min(20).optional(),
    /** The AI gateway's provider (docs/design/ai-gateway.md §6, D24); `off` answers no drafts. */
    AI_PROVIDER: z.enum(['mock', 'anthropic', 'bedrock', 'off']).default('mock'),
    ANTHROPIC_API_KEY: z.string().min(20).optional(),
    AI_AWS_REGION: z.string().min(1).default('ap-south-1'),
    /**
     * Speech to text for vendors' voice notes (docs/design/ai-quote-drafts.md §6, Q3): the mock
     * until Amazon Transcribe's adapter lands; `off` answers every voice note `unavailable`.
     * Unset: `off` when NODE_ENV is production (so production boots without it), else the mock.
     */
    TRANSCRIPTION_PROVIDER: z.enum(['mock', 'off']).optional(),
    /**
     * Where provider instances' secrets are read by name (adaptability.md §8, D-ADAPT-14): AWS
     * Secrets Manager, or environment variables named after them (`PROVIDER_SECRET_<NAME>`, local
     * and CI). Unset: `aws` when NODE_ENV is production (staging too), else `env`.
     */
    PROVIDER_SECRETS: z.enum(['env', 'aws']).optional(),
    /**
     * Development only (docs/design/seller-api.md W1): comma-separated host:port pairs a seller's
     * webhook may reach over plain HTTP and local addresses, for the local stack's receiver.
     */
    WEBHOOK_INSECURE_HOSTS: z
      .string()
      .regex(/^[A-Za-z0-9.-]+:\d{1,5}(,[A-Za-z0-9.-]+:\d{1,5})*$/, 'host:port pairs')
      .optional(),
  })
  .superRefine((config, ctx) => {
    // The mock clears every vendor, so production refuses it (D17); staging may use it (ADR-0021).
    const production = config.NODE_ENV === 'production' && config.APP_ENV !== 'staging';
    if (config.WAGE_SLIP_SENDER === 'mock' && production) {
      ctx.addIssue({
        code: 'custom',
        path: ['WAGE_SLIP_SENDER'],
        message: 'mock is not allowed in production',
      });
    }
    if (config.VERIFICATION_PROVIDER === 'mock' && production) {
      ctx.addIssue({
        code: 'custom',
        path: ['VERIFICATION_PROVIDER'],
        message: 'mock is not allowed in production',
      });
    }
    // A mock e-way bill is no bill at all: goods would move without one (gst-services.md §5).
    if (config.GST_PROVIDER === 'mock' && production) {
      ctx.addIssue({
        code: 'custom',
        path: ['GST_PROVIDER'],
        message: 'mock is not allowed in production',
      });
    }
    // Mock leads and calls are not real customers (crm.md §11); each mock needs its secret.
    // A mock signature binds nobody, so production waits for e-sign procurement (milestones.md §5).
    for (const [provider, secret] of [
      ['LEAD_ADS_PROVIDER', 'LEAD_ADS_WEBHOOK_SECRET'],
      ['CALL_PROVIDER', 'CALL_WEBHOOK_SECRET'],
      ['ESIGN_PROVIDER', 'ESIGN_WEBHOOK_SECRET'],
      // A mock delivery carries nothing (logistics.md §6).
      ['LOGISTICS_PROVIDER', 'LOGISTICS_WEBHOOK_SECRET'],
      // A mock lender lends nothing (financing.md §6).
      ['LENDING_PROVIDER', 'LENDING_WEBHOOK_SECRET'],
    ] as const) {
      if (config[provider] === 'mock' && production) {
        ctx.addIssue({
          code: 'custom',
          path: [provider],
          message: 'mock is not allowed in production',
        });
      }
      if (config[provider] && !config[secret]) {
        ctx.addIssue({ code: 'custom', path: [secret], message: `required with ${provider}` });
      }
    }
    // Production never runs at another time; only staging is the sandbox (ADR-0021).
    if (config.STAGING_CLOCK_HOOK && config.APP_ENV !== 'staging') {
      ctx.addIssue({
        code: 'custom',
        path: ['STAGING_CLOCK_HOOK'],
        message: 'allowed on staging only',
      });
    }
    // A webhook to a local address is an SSRF hole anywhere but a developer's machine (W1).
    if (config.WEBHOOK_INSECURE_HOSTS && config.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['WEBHOOK_INSECURE_HOSTS'],
        message: 'not allowed in production or staging',
      });
    }
    // Provider credentials live in Secrets Manager outside a developer's machine and CI
    // (D-ADAPT-14): never in a task definition's environment.
    if (config.PROVIDER_SECRETS === 'env' && config.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['PROVIDER_SECRETS'],
        message: 'env is not allowed in production or staging',
      });
    }
    // A mock draft is made up, so production uses a real model or none (ai-gateway.md §6).
    if (config.AI_PROVIDER === 'mock' && production) {
      ctx.addIssue({
        code: 'custom',
        path: ['AI_PROVIDER'],
        message: 'mock is not allowed in production',
      });
    }
    // A mock transcript is made up from the file's bytes (ai-quote-drafts.md §6).
    if (config.TRANSCRIPTION_PROVIDER === 'mock' && production) {
      ctx.addIssue({
        code: 'custom',
        path: ['TRANSCRIPTION_PROVIDER'],
        message: 'mock is not allowed in production',
      });
    }
    if (config.AI_PROVIDER === 'anthropic' && !config.ANTHROPIC_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['ANTHROPIC_API_KEY'],
        message: 'required with anthropic',
      });
    }
    // A mock link leads nowhere, so production uses Google Meet (video-meetings.md §6, D37).
    if (config.VIDEO_PROVIDER === 'mock' && production) {
      ctx.addIssue({
        code: 'custom',
        path: ['VIDEO_PROVIDER'],
        message: 'mock is not allowed in production',
      });
    }
    if (config.VIDEO_PROVIDER === 'google') {
      for (const name of [
        'GOOGLE_CALENDAR_SA_EMAIL',
        'GOOGLE_CALENDAR_SA_PRIVATE_KEY',
        'GOOGLE_CALENDAR_USER',
      ] as const) {
        if (!config[name]) {
          ctx.addIssue({ code: 'custom', path: [name], message: 'required with google' });
        }
      }
    }
  });

export type Config = Omit<z.infer<typeof Config>, 'TRANSCRIPTION_PROVIDER' | 'PROVIDER_SECRETS'> & {
  TRANSCRIPTION_PROVIDER: 'mock' | 'off';
  PROVIDER_SECRETS: 'env' | 'aws';
};

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = Config.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid core-api configuration:\n  ${problems.join('\n  ')}`);
  }
  const transcription =
    result.data.TRANSCRIPTION_PROVIDER ?? (result.data.NODE_ENV === 'production' ? 'off' : 'mock');
  const secrets =
    result.data.PROVIDER_SECRETS ?? (result.data.NODE_ENV === 'production' ? 'aws' : 'env');
  return { ...result.data, TRANSCRIPTION_PROVIDER: transcription, PROVIDER_SECRETS: secrets };
}
