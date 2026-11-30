// Seller Hub's environment. Read on the server only; a missing value names itself.
import { z } from 'zod';

const Env = z.object({
  /** Where Seller Hub is reached: its route handlers answer this origin only (S7). */
  SELLER_URL: z.url(),
  /** The customer site, where the terms of use and the privacy notice live. */
  WEB_URL: z.url(),
  CORE_API_URL: z.url(),
  /** One-time codes, the seller's session and its organisations (identity.md). */
  IDENTITY_URL: z.url(),
  /** Notification preferences (docs/design/notification-preferences.md §7). */
  COMMS_URL: z.url(),
  APP_ENV: z.enum(['development', 'staging', 'production']).default('development'),
});

export type SellerEnv = z.infer<typeof Env>;

export function readEnv(source: Record<string, string | undefined> = process.env): SellerEnv {
  const parsed = Env.safeParse(source);
  if (!parsed.success) {
    const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`seller is missing configuration: ${names}`);
  }
  return parsed.data;
}

let cached: SellerEnv | undefined;
export const env = (): SellerEnv => (cached ??= readEnv());
