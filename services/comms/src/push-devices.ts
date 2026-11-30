// Devices per app and per session (docs/design/pwa.md §3): a notification's push goes to the
// person's devices for the app its link opens (A2), a push accepted marks the device used, and a
// session that ends takes the devices it registered with it (A4).
import { createHash } from 'node:crypto';
import type { AppDomains, KnownEvent } from '@platform/contracts';
import type { Db, Tx } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { pushSubscriptions, type PushApp } from './db/schema';

export const PUSH_APPS: readonly PushApp[] = ['web', 'pro', 'seller'];

/**
 * PWA-1: the devices one person keeps, across their apps: a phone and a laptop for each app, with
 * room to spare. The 11th is refused (409 `PUSH_DEVICES_FULL`) until one is removed, and a send
 * reads no more than this many.
 */
export const MAX_PUSH_DEVICES = 10;

/** A URL's origin, or null for anything not a URL. */
export const originOf = (value: string): string | null => {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
};

/**
 * Which app's devices a notification goes to: the app whose domain its link is on; every device
 * (`'any'`) without a link; none (`null`) for Ops' or an unknown origin. Without the domains
 * (a caller that does not route) every device.
 */
export function pushAppOf(link: unknown, domains?: AppDomains): PushApp | 'any' | null {
  if (typeof link !== 'string' || link === '' || !domains) return 'any';
  const origin = originOf(link);
  if (!origin) return null;
  return PUSH_APPS.find((app) => originOf(domains[app]) === origin) ?? null;
}

/**
 * A device's name in lists: SHA-256 of its endpoint, base64url, 22 characters. A page hashes its
 * own browser's endpoint the same way to find itself, so the endpoint never leaves Comms.
 */
export const deviceHash = (endpoint: string): string =>
  createHash('sha256').update(endpoint).digest('base64url').slice(0, 22);

/** A push the push service accepted (shown in the device list as the last notification). */
export async function markUsed(db: Db, id: string, at: Date): Promise<void> {
  await db.update(pushSubscriptions).set({ lastUsedAt: at }).where(eq(pushSubscriptions.id, id));
}

/**
 * A4: a session signed out, revoked by its person or by staff, suspended or removed takes the
 * devices it registered with it. Runs in the event consumer's transaction; returns how many.
 */
export async function forgetSessionDevices(tx: Tx, event: KnownEvent): Promise<number> {
  if (event.type !== 'identity.session.revoked.v1') return 0;
  const removed = await tx
    .delete(pushSubscriptions)
    .where(eq(pushSubscriptions.sessionId, event.data.sessionId))
    .returning({ id: pushSubscriptions.id });
  return removed.length;
}
