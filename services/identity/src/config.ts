// Environment is parsed once at startup; a missing or malformed value stops the process with a
// message that names the variable but never echoes its value (plan §5.7).
import { domainsWith, type BrandDomains } from '@brand/config';
import {
  DEFAULT_EDITION,
  DEFAULT_PLATFORM_MODE,
  PLATFORM_EDITIONS,
  PLATFORM_MODES,
} from '@platform/kernel';
import { z } from 'zod';
import type { OtpTestContacts } from './auth/challenges';
import type { StaffSsoConfig, StaffTestSignIn } from './staff/sso';

const key32 = z
  .string()
  .refine((value) => Buffer.from(value, 'base64').length === 32, 'must be 32 bytes, base64');

const Config = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4001),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /** Connection string for the `identity_rw` role. */
    DATABASE_URL: z.url(),
    /** Keyed hashes for lookups: contact values, OTP digests, IP addresses. */
    IDENTITY_HMAC_KEY: key32,
    /** AES-256-GCM key for contact values at rest. Comes from Secrets Manager in AWS. */
    IDENTITY_DATA_KEY: key32,
    /** P-256 private key, PKCS#8 PEM, base64-encoded; signs service tokens. */
    IDENTITY_SIGNING_KEY: z
      .string()
      .refine(
        (value) => Buffer.from(value, 'base64').toString('utf8').includes('BEGIN PRIVATE KEY'),
        'must be a base64-encoded PKCS#8 PEM private key',
      ),
    /** `log` prints codes to stdout for local work; `comms` sends them (R0-07). */
    OTP_SENDER: z.enum(['log', 'comms']).default('log'),
    /**
     * Codes per IP address per hour (default 20). Local development raises it: the smoke and
     * end-to-end suites sign in many times from one address. Production keeps the default.
     */
    OTP_IP_MAX_PER_HOUR: z.coerce.number().int().min(1).max(10_000).optional(),
    /** Staff sign-in (optional). Setting the issuer makes the other STAFF_SSO_* values required. */
    STAFF_SSO_ISSUER: z.url().optional(),
    STAFF_SSO_CLIENT_ID: z.string().optional(),
    STAFF_SSO_CLIENT_SECRET: z.string().optional(),
    STAFF_SSO_REDIRECT_URI: z.url().optional(),
    /** Comma-separated exact URLs Identity may redirect to after sign-in (Ops). */
    STAFF_SSO_RETURN_URLS: z.string().optional(),
    /** Comma-separated company email domains, e.g. example.in. */
    STAFF_EMAIL_DOMAINS: z.string().optional(),
    STAFF_SSO_REQUIRE_MFA: z.enum(['true', 'false']).default('true'),
    /**
     * The IdP's account chooser at every sign-in (R1-52). Only the local mock IdP turns it off: it
     * has no chooser and answers any prompt with a login form. Refused in production.
     */
    STAFF_SSO_ACCOUNT_CHOOSER: z.enum(['true', 'false']).default('true'),
    /** Which brand domains to use for links (development, staging, production). */
    APP_ENV: z.enum(['development', 'staging', 'production']).default('development'),
    /**
     * This deployment's own app addresses (FI-13): where the links in its messages open. Each one
     * unset means the brand's domain for APP_ENV, which suits only an install on those domains.
     */
    WEB_URL: z.url().optional(),
    PRO_URL: z.url().optional(),
    SELLER_URL: z.url().optional(),
    OPS_URL: z.url().optional(),
    /**
     * The deployment mode (docs/design/platform-mode.md, TV-01): `saas` (a marketplace for many
     * businesses) or `company` (one construction company owns it). Unset means `saas`. Set the
     * same value for every service; read once, here, at start.
     */
    PLATFORM_MODE: z.enum(PLATFORM_MODES).default(DEFAULT_PLATFORM_MODE),
    // editions.md E1: which product this deployment is; unset is the whole platform.
    PLATFORM_EDITION: z.enum(PLATFORM_EDITIONS).default(DEFAULT_EDITION),
    /** Communications base URL; required when OTP_SENDER=comms. */
    COMMS_URL: z.url().optional(),
    /**
     * core-api, for the settings Identity reads (configuration.md S3): an invitation's life, the
     * self-serve kinds, access-log retention, the privacy notice's version; and a vendor team's
     * seats on its plan (pro-subscription.md P8). Required in production; elsewhere unset means
     * shipped values and the team cap alone.
     */
    CORE_API_URL: z.url().optional(),
    /** Event fan-out for local and dev (see @platform/outbox sqsRoutes); unset means no relay. */
    EVENT_ROUTES: z.string().optional(),
    /** How often the retention purge runs (src/retention.ts); hourly by default. */
    RETENTION_INTERVAL_MS: z.coerce.number().int().min(1_000).default(3_600_000),
    /**
     * Smoke-suite hooks (R0-16): the OTP one in staging only; the staff one in staging and on the
     * local stack, whose mock IdP signs in one person, for a second staff member (R1-52).
     */
    OTP_TEST_CONTACTS: z.string().optional(),
    OTP_TEST_CODE: z
      .string()
      .regex(/^\d{6}$/, 'must be six digits')
      .optional(),
    STAFF_TEST_EMAIL: z.email().optional(),
    STAFF_TEST_SECRET: z.string().min(32).optional(),
  })
  .refine(
    (config) =>
      !config.STAFF_SSO_ISSUER ||
      Boolean(
        config.STAFF_SSO_CLIENT_ID &&
        config.STAFF_SSO_CLIENT_SECRET &&
        config.STAFF_SSO_REDIRECT_URI &&
        config.STAFF_SSO_RETURN_URLS &&
        config.STAFF_EMAIL_DOMAINS,
      ),
    {
      message: 'STAFF_SSO_ISSUER needs the other STAFF_SSO_* values and STAFF_EMAIL_DOMAINS',
      path: ['STAFF_SSO_ISSUER'],
    },
  )
  .refine((config) => config.OTP_SENDER !== 'comms' || Boolean(config.COMMS_URL), {
    message: 'OTP_SENDER=comms needs COMMS_URL',
    path: ['COMMS_URL'],
  })
  .refine((config) => config.NODE_ENV !== 'production' || Boolean(config.CORE_API_URL), {
    message: 'CORE_API_URL is required in production (settings and team seats)',
    path: ['CORE_API_URL'],
  })
  .refine((config) => config.NODE_ENV !== 'production' || config.OTP_SENDER !== 'log', {
    message: 'OTP_SENDER=log is not allowed in production',
    path: ['OTP_SENDER'],
  })
  .refine(
    (config) => config.NODE_ENV !== 'production' || !config.STAFF_SSO_ISSUER?.startsWith('http:'),
    { message: 'the staff IdP must use HTTPS in production', path: ['STAFF_SSO_ISSUER'] },
  )
  .refine(
    (config) => config.NODE_ENV !== 'production' || config.STAFF_SSO_ACCOUNT_CHOOSER === 'true',
    {
      message: 'STAFF_SSO_ACCOUNT_CHOOSER=false is not allowed in production',
      path: ['STAFF_SSO_ACCOUNT_CHOOSER'],
    },
  )
  .refine((config) => !config.OTP_TEST_CONTACTS === !config.OTP_TEST_CODE, {
    message: 'OTP_TEST_CONTACTS and OTP_TEST_CODE go together',
    path: ['OTP_TEST_CODE'],
  })
  .refine((config) => !config.STAFF_TEST_EMAIL === !config.STAFF_TEST_SECRET, {
    message: 'STAFF_TEST_EMAIL and STAFF_TEST_SECRET go together',
    path: ['STAFF_TEST_SECRET'],
  })
  .refine((config) => config.APP_ENV !== 'production' || !config.OTP_IP_MAX_PER_HOUR, {
    message: 'OTP_IP_MAX_PER_HOUR is not allowed in production',
    path: ['OTP_IP_MAX_PER_HOUR'],
  })
  .refine((config) => config.APP_ENV === 'staging' || !config.OTP_TEST_CONTACTS, {
    message: 'test sign-in hooks are only allowed in staging',
    path: ['APP_ENV'],
  })
  .refine(
    (config) =>
      !config.STAFF_TEST_EMAIL ||
      config.APP_ENV === 'staging' ||
      (config.APP_ENV === 'development' && config.NODE_ENV !== 'production'),
    {
      message: 'STAFF_TEST_EMAIL is only allowed in staging and on the local stack',
      path: ['STAFF_TEST_EMAIL'],
    },
  );

export type Config = z.infer<typeof Config>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = Config.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid identity configuration:\n  ${problems.join('\n  ')}`);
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

const list = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

/** Staff sign-in settings, or undefined when staff sign-in is not configured. */
export function staffSsoConfig(config: Config): StaffSsoConfig | undefined {
  if (!config.STAFF_SSO_ISSUER) return undefined;
  return {
    issuer: config.STAFF_SSO_ISSUER,
    clientId: config.STAFF_SSO_CLIENT_ID as string,
    clientSecret: config.STAFF_SSO_CLIENT_SECRET as string,
    redirectUri: config.STAFF_SSO_REDIRECT_URI as string,
    allowedReturnUrls: list(config.STAFF_SSO_RETURN_URLS),
    emailDomains: list(config.STAFF_EMAIL_DOMAINS).map((domain) => domain.toLowerCase()),
    requireMfa: config.STAFF_SSO_REQUIRE_MFA === 'true',
    accountChooser: config.STAFF_SSO_ACCOUNT_CHOOSER === 'true',
  };
}

/** Staging smoke-suite hooks (R0-16), or undefined when not configured. */
export function testHooks(config: Config): {
  otpTestContacts?: OtpTestContacts;
  staffTestSignIn?: StaffTestSignIn;
} {
  return {
    ...(config.OTP_TEST_CONTACTS && config.OTP_TEST_CODE
      ? {
          otpTestContacts: {
            values: new Set(list(config.OTP_TEST_CONTACTS).map((v) => v.toLowerCase())),
            code: config.OTP_TEST_CODE,
          },
        }
      : {}),
    ...(config.STAFF_TEST_EMAIL && config.STAFF_TEST_SECRET
      ? { staffTestSignIn: { email: config.STAFF_TEST_EMAIL, secret: config.STAFF_TEST_SECRET } }
      : {}),
  };
}
