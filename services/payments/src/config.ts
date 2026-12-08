// Payments environment, parsed once at startup (plan §5.7).
import { DEFAULT_EDITION, PLATFORM_EDITIONS } from '@platform/kernel';
import { z } from 'zod';

const key32 = z
  .string()
  .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64');

const Config = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // editions.md E1: which product this deployment is; unset is the whole platform.
    PLATFORM_EDITION: z.enum(PLATFORM_EDITIONS).default(DEFAULT_EDITION),
    /** Staging runs NODE_ENV=production; only APP_ENV=staging tells it apart from production. */
    APP_ENV: z.enum(['development', 'staging', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4004),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /** Connection string for the `payments_rw` role. */
    DATABASE_URL: z.url(),
    IDENTITY_URL: z.url(),
    /** Payments' service client at Identity (needs sessions:introspect). */
    PAYMENTS_CLIENT_ID: z.string().min(1),
    PAYMENTS_CLIENT_SECRET: z.string().min(20),
    /** Event fan-out for local and dev (see @platform/outbox sqsRoutes); unset means no relay. */
    EVENT_ROUTES: z.string().optional(),
    /** The payment aggregator adapter (ADR-0012). */
    PAYMENTS_PROVIDER: z.enum(['mock', 'razorpay']).default('mock'),
    RAZORPAY_KEY_ID: z.string().min(1).optional(),
    RAZORPAY_KEY_SECRET: z.string().min(1).optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().min(16).optional(),
    /** The account's bank offers as JSON (financing.md §6); Razorpay has no API listing them. */
    RAZORPAY_OFFERS: z.string().min(2).optional(),
    /** Signs the mock aggregator's webhooks. */
    MOCK_WEBHOOK_SECRET: z.string().min(16).optional(),
    /**
     * Launch rehearsals on a local stack (docs/rehearsals/): Finance may import and reconcile
     * today, which is otherwise still filling. Refused wherever NODE_ENV is production.
     */
    RECONCILE_TODAY: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /**
     * A demo install on the mock aggregator, which has no desk and sends no news by itself: a
     * payee's account is activated as it is opened, and the jobs have the mock announce each
     * instructed transfer as settled and each instructed refund as processed (mock-confirms.ts).
     * Refused with any other aggregator (and the mock itself is refused in production).
     */
    MOCK_AUTO_CONFIRM: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /**
     * The escrow bank for large projects (bank-escrow.md, D11, D25): `none` until the owner signs
     * a bank escrow partner; `mock` for local runs and tests.
     */
    ESCROW_BANK_PROVIDER: z.enum(['none', 'mock']).default('none'),
    /** Workers' wage payouts (wage-payouts.md §6): none until a company's provider; `mock` locally. */
    WAGE_PAYOUT_PROVIDER: z.enum(['none', 'mock']).default('none'),
    /** Signs the mock escrow bank's webhooks. */
    ESCROW_MOCK_WEBHOOK_SECRET: z.string().min(16).optional(),
    /**
     * E-invoicing's provider (adaptability.md §4.4, D39): `none` until the owner chooses a GSP
     * (documents that need an IRN then wait on Finance's queue); `mock` for local runs and tests;
     * `gsp` for the NIC-shaped GSP adapter, its credentials read from the service's secret by
     * name (`EINVOICE_GSP_CLIENT_ID`, `EINVOICE_GSP_CLIENT_SECRET`, `EINVOICE_GSP_USERS`).
     */
    EINVOICE_PROVIDER: z.enum(['none', 'mock', 'gsp']).default('none'),
    /** Signs the mock IRP's QR codes and invoices. */
    EINVOICE_MOCK_SIGNING_KEY: z.string().min(16).optional(),
    /** The GSP's API base, for `gsp`. */
    EINVOICE_GSP_BASE_URL: z.url().optional(),
    /**
     * Where provider instances' secrets are read by name (adaptability.md §8, R3-32): AWS Secrets
     * Manager, or the environment variable named after each secret (local runs and CI). Unset:
     * `aws` where NODE_ENV is production (staging too), else `env`.
     */
    PROVIDER_SECRETS: z.enum(['env', 'aws']).optional(),
    /** core-api, for invoice PDFs (Documents & Media); unset means invoices without PDFs. */
    CORE_API_URL: z.url().optional(),
    INTENT_TTL_MINUTES: z.coerce
      .number()
      .int()
      .min(5)
      .max(24 * 60)
      .default(30),
    /** A bank transfer's window, in hours (bank-transfers.md Q1). */
    BANK_TRANSFER_WINDOW_HOURS: z.coerce
      .number()
      .int()
      .min(1)
      .max(14 * 24)
      .default(72),
    JOBS_INTERVAL_MS: z.coerce.number().int().min(1_000).default(30_000),
    /** Seals payees' PANs (SVC-13); 32 bytes, base64. */
    PAYMENTS_DATA_KEY: key32,
    /** Keys the hash of onboarding requests, which carry bank details (SVC-13); 32 bytes, base64. */
    PAYMENTS_HMAC_KEY: key32,
    /** How often raw webhook bodies past retention are erased (src/retention.ts); hourly by default. */
    RETENTION_INTERVAL_MS: z.coerce.number().int().min(1_000).default(3_600_000),
  })
  .superRefine((config, ctx) => {
    // Staging may run the mock until Razorpay test keys exist (ADR-0021); production never may.
    const production = config.NODE_ENV === 'production' && config.APP_ENV !== 'staging';
    if (config.RECONCILE_TODAY && config.NODE_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['RECONCILE_TODAY'],
        message: 'only for local rehearsals, never where NODE_ENV is production',
      });
    }
    if (config.MOCK_AUTO_CONFIRM && config.PAYMENTS_PROVIDER !== 'mock') {
      ctx.addIssue({
        code: 'custom',
        path: ['MOCK_AUTO_CONFIRM'],
        message: 'only with the mock aggregator',
      });
    }
    if (config.PAYMENTS_PROVIDER === 'mock' && production) {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENTS_PROVIDER'],
        message: 'mock is not allowed in production',
      });
    }
    if (config.PAYMENTS_PROVIDER === 'razorpay') {
      for (const key of [
        'RAZORPAY_KEY_ID',
        'RAZORPAY_KEY_SECRET',
        'RAZORPAY_WEBHOOK_SECRET',
      ] as const) {
        if (!config[key]) {
          ctx.addIssue({ code: 'custom', path: [key], message: 'required for razorpay' });
        }
      }
    }
    if (config.WAGE_PAYOUT_PROVIDER === 'mock' && production) {
      ctx.addIssue({
        code: 'custom',
        path: ['WAGE_PAYOUT_PROVIDER'],
        message: 'mock is not allowed in production',
      });
    }
    if (config.ESCROW_BANK_PROVIDER === 'mock' && production) {
      ctx.addIssue({
        code: 'custom',
        path: ['ESCROW_BANK_PROVIDER'],
        message: 'mock is not allowed in production',
      });
    }
    if (config.ESCROW_BANK_PROVIDER === 'mock' && !config.ESCROW_MOCK_WEBHOOK_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['ESCROW_MOCK_WEBHOOK_SECRET'],
        message: 'required for the mock escrow bank',
      });
    }
    if (config.EINVOICE_PROVIDER === 'mock' && production) {
      ctx.addIssue({
        code: 'custom',
        path: ['EINVOICE_PROVIDER'],
        message: 'mock is not allowed in production',
      });
    }
    if (config.EINVOICE_PROVIDER === 'mock' && !config.EINVOICE_MOCK_SIGNING_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['EINVOICE_MOCK_SIGNING_KEY'],
        message: 'required for the mock IRP',
      });
    }
    if (config.EINVOICE_PROVIDER === 'gsp' && !config.EINVOICE_GSP_BASE_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['EINVOICE_GSP_BASE_URL'],
        message: 'required for the GSP',
      });
    }
    // The GSP's client secret and IRP passwords travel in headers: HTTPS only.
    if (config.EINVOICE_GSP_BASE_URL && !config.EINVOICE_GSP_BASE_URL.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['EINVOICE_GSP_BASE_URL'],
        message: 'must be an https:// URL',
      });
    }
    if (config.PAYMENTS_PROVIDER === 'mock' && !config.MOCK_WEBHOOK_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['MOCK_WEBHOOK_SECRET'],
        message: 'required for the mock provider',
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
  });

export type Config = z.infer<typeof Config>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = Config.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid payments configuration:\n  ${problems.join('\n  ')}`);
  }
  return result.data;
}
