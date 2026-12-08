// `web`'s environment. Read on the server only; a missing value names itself.
import { z } from 'zod';

const Env = z.object({
  /** Where the site is reached; canonical URLs, the sitemap and structured data use it. */
  WEB_URL: z.url(),
  /** The CMS's content API, read server-side without credentials (content.md §4). */
  CMS_URL: z.url(),
  CORE_API_URL: z.url(),
  /** One-time codes and the customer's session and addresses (R1-23). */
  IDENTITY_URL: z.url(),
  /** Notification preferences (docs/design/notification-preferences.md §7). */
  COMMS_URL: z.url(),
  /** Product search for the storefront's category and search pages (storefront.md §6). */
  SEARCH_URL: z.url(),
  /** Analytics events for consenting customers (storefront.md SF9); unset sends none. */
  WORKERS_URL: z.url().optional(),
  /**
   * The storefront's service client at Identity: it reports what pages showed, as counts, for
   * sellers' analytics (seller-analytics.md A3). Unset reports nothing.
   */
  WEB_CLIENT_ID: z.string().min(1).optional(),
  WEB_CLIENT_SECRET: z.string().min(20).optional(),
  /**
   * Development and CI only: `web` hosts the mock e-sign provider's and the mock aggregator's
   * pages, which post their signed webhooks (docs/design/project-home.md §6). Production refuses
   * them; the real providers' pages replace them after procurement.
   */
  PAYMENTS_URL: z.url().optional(),
  /**
   * Where vendors reach Pro: the mock signing page sends a vendor back there. Unset, it is the
   * brand's Pro domain for this environment; an install on other addresses (a demo) names its own.
   */
  PRO_URL: z.url().optional(),
  MOCK_ESIGN_WEBHOOK_SECRET: z.string().min(24).optional(),
  MOCK_PAYMENTS_WEBHOOK_SECRET: z.string().min(24).optional(),
  /** Shared with the CMS, which calls /api/revalidate when content is published (C4). */
  WEB_REVALIDATE_SECRET: z.string().min(24),
  APP_ENV: z.enum(['development', 'staging', 'production']).default('development'),
});

export type WebEnv = z.infer<typeof Env>;

export function readEnv(source: Record<string, string | undefined> = process.env): WebEnv {
  const parsed = Env.safeParse(source);
  if (!parsed.success) {
    const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`web is missing configuration: ${names}`);
  }
  const mocks = parsed.data.MOCK_ESIGN_WEBHOOK_SECRET ?? parsed.data.MOCK_PAYMENTS_WEBHOOK_SECRET;
  // Development (and CI) only: anyone with a link could sign or pay on these pages.
  if (mocks && parsed.data.APP_ENV !== 'development') {
    throw new Error('web allows the mock e-sign and payment pages in development only');
  }
  return parsed.data;
}

let cached: WebEnv | undefined;
export const env = (): WebEnv => (cached ??= readEnv());
