// Communications environment, parsed once at startup (plan §5.7).
import { domainsWith, type BrandDomains } from '@brand/config';
import { DEFAULT_EDITION, PLATFORM_EDITIONS } from '@platform/kernel';
import { z } from 'zod';
import { SNS_TOPIC_ARN } from './sns';

const key32 = z
  .string()
  .refine((value) => Buffer.from(value, 'base64').length === 32, 'must be 32 bytes, base64');

const Config = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // editions.md E1: which product this deployment is; unset is the whole platform.
    PLATFORM_EDITION: z.enum(PLATFORM_EDITIONS).default(DEFAULT_EDITION),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4003),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /** Connection string for the `comms_rw` role. */
    DATABASE_URL: z.url(),
    IDENTITY_URL: z.url(),
    CORE_API_URL: z.url(),
    /** Communications' service client at Identity (sessions:introspect, templates:read). */
    COMMS_CLIENT_ID: z.string().min(1),
    COMMS_CLIENT_SECRET: z.string().min(20),
    COMMS_HMAC_KEY: key32,
    /** `smtp` sends to a local Mailpit (R0-14); only `ses` is allowed in production. */
    EMAIL_PROVIDER: z.enum(['log', 'smtp', 'ses']).default('log'),
    SMTP_HOST: z.string().default('localhost'),
    SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
    SES_REGION: z.string().default('ap-south-1'),
    SES_CONFIGURATION_SET: z.string().optional(),
    /**
     * The domain of the SES identity Comms sends from; `brand.email.from_address` outside it is
     * refused (configuration.md §7, R2-75). Required with SES; unchecked for local providers.
     */
    MAIL_DOMAIN: z
      .string()
      .regex(
        /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i,
        'must be a domain',
      )
      .optional(),
    /**
     * The SNS topic SES publishes delivery events to; other topics are refused. Required with SES:
     * without it, the webhook refuses everything (SVC-14).
     */
    SES_EVENTS_TOPIC_ARN: z.string().regex(SNS_TOPIC_ARN, 'must be an SNS topic ARN').optional(),
    /** Staff who get finance alerts such as reconciliation breaks, comma-separated. */
    FINANCE_ALERT_EMAILS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((email) => email.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.email())),
    /**
     * SMS and WhatsApp providers (docs/design/messaging.md §6): `log` prints locally, `mock` acts
     * like a provider that needs registered templates; the procured provider joins after R1
     * procurement. Neither stand-in runs in production.
     */
    SMS_PROVIDER: z.enum(['log', 'mock']).default('log'),
    /** Support leads who get missed-deadline alarms on tickets (docs/design/support.md S4). */
    SUPPORT_ALERT_EMAILS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((email) => email.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.email())),
    /** Presales leads who get first-response breach alarms (docs/design/crm.md L4). */
    PRESALES_ALERT_EMAILS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((email) => email.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.email())),
    WHATSAPP_PROVIDER: z.enum(['log', 'mock']).default('log'),
    /** Web push (messaging.md §6): off, or the Web Push protocol with VAPID keys. */
    PUSH_PROVIDER: z.enum(['none', 'webpush']).default('none'),
    VAPID_PUBLIC_KEY: z
      .string()
      .regex(/^[A-Za-z0-9_-]{80,100}$/)
      .optional(),
    VAPID_PRIVATE_KEY: z
      .string()
      .regex(/^[A-Za-z0-9_-]{40,50}$/)
      .optional(),
    VAPID_SUBJECT: z
      .string()
      .regex(/^(mailto:|https:\/\/)/)
      .optional(),
    /** Seals inbox phone numbers (messaging.md M4); required with a phone provider. */
    COMMS_DATA_KEY: key32.optional(),
    /**
     * Where provider instances' secrets are read by name (adaptability.md §8, R3-33): AWS Secrets
     * Manager, or the environment variable named after each secret (local runs and CI). Unset:
     * `aws` where NODE_ENV is production (staging too), else `env`.
     */
    PROVIDER_SECRETS: z.enum(['env', 'aws']).optional(),
    /** Signs the mock provider's webhooks (M3). */
    MESSAGING_WEBHOOK_SECRET: z.string().min(24).optional(),
    /** Picks the app domains for deep links (messaging.md M7); staging runs NODE_ENV=production. */
    APP_ENV: z.enum(['development', 'staging', 'production']).default('development'),
    /**
     * This deployment's own app addresses (FI-13): where the links in its messages open. Each one
     * unset means the brand's domain for APP_ENV, which suits only an install on those domains.
     */
    WEB_URL: z.url().optional(),
    PRO_URL: z.url().optional(),
    SELLER_URL: z.url().optional(),
    OPS_URL: z.url().optional(),
    /** This service's queue of subscribed events (Templates, Payments); unset means none. */
    EVENTS_QUEUE_URL: z.url().optional(),
    /** Event fan-out for local and dev (see @platform/outbox sqsRoutes); unset means no relay. */
    EVENT_ROUTES: z.string().optional(),
    JOBS_INTERVAL_MS: z.coerce.number().int().min(500).default(5_000),
    /** How often the inbox retention purge runs (src/retention.ts); hourly by default. */
    RETENTION_INTERVAL_MS: z.coerce.number().int().min(1_000).default(3_600_000),
  })
  .refine((config) => config.NODE_ENV !== 'production' || config.EMAIL_PROVIDER === 'ses', {
    message: 'only EMAIL_PROVIDER=ses is allowed in production',
    path: ['EMAIL_PROVIDER'],
  })
  .superRefine((config, ctx) => {
    if (config.EMAIL_PROVIDER === 'ses' && !config.SES_EVENTS_TOPIC_ARN) {
      // Bounces and complaints suppress addresses; only our own topic may report them.
      ctx.addIssue({
        code: 'custom',
        path: ['SES_EVENTS_TOPIC_ARN'],
        message: 'required with EMAIL_PROVIDER=ses',
      });
    }
    if (config.EMAIL_PROVIDER === 'ses' && !config.MAIL_DOMAIN) {
      // A sender outside the identity's domain would stop every email.
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_DOMAIN'],
        message: 'required with EMAIL_PROVIDER=ses',
      });
    }
    const production = config.NODE_ENV === 'production' && config.APP_ENV !== 'staging';
    for (const key of ['SMS_PROVIDER', 'WHATSAPP_PROVIDER'] as const) {
      // The stand-ins never reach real phones, so production waits for the procured provider.
      if (production) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${config[key]} is not allowed in production`,
        });
      }
      if (config[key] !== 'log' && !config.COMMS_DATA_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['COMMS_DATA_KEY'],
          message: 'required with a phone provider',
        });
      }
      if (config[key] === 'mock' && !config.MESSAGING_WEBHOOK_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['MESSAGING_WEBHOOK_SECRET'],
          message: 'required for the mock provider',
        });
      }
    }
    if (
      config.PUSH_PROVIDER === 'webpush' &&
      !(config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY && config.VAPID_SUBJECT)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['VAPID_PUBLIC_KEY'],
        message: 'web push needs VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT',
      });
    }
  });

export type Config = z.infer<typeof Config>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = Config.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid comms configuration:\n  ${problems.join('\n  ')}`);
  }
  return result.data;
}

/**
 * The addresses links are built on: each app's configured address, else the brand's domain for
 * the environment (FI-13).
 */
export const appDomains = (config: Config): BrandDomains =>
  domainsWith(config.APP_ENV, {
    web: config.WEB_URL,
    pro: config.PRO_URL,
    seller: config.SELLER_URL,
    ops: config.OPS_URL,
  });
