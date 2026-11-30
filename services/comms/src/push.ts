// Web push (docs/design/messaging.md §6, M6): the standard Web Push protocol with VAPID keys,
// browsers registered per signed-in user, and subscriptions the push service reports gone removed.
// Comms POSTs to a browser-supplied URL from inside the VPC, so only the browsers' push services
// are allowed, at registration and again at send (SVC-15), and only keys the protocol can encrypt
// for (RFC 8291), so a made-up browser is refused before it is ever pushed to.
import { ECDH } from 'node:crypto';
import { isIP } from 'node:net';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, count, desc, eq, ne, or, sql, type SQL } from 'drizzle-orm';
import webpush from 'web-push';
import type { Channel, OutboundMessage } from './channels';
import { pushSubscriptions, type PushApp } from './db/schema';
import { deviceHash, MAX_PUSH_DEVICES } from './push-devices';

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

/** What `to` carries for push: the browser's subscription, as JSON. */
export interface BrowserSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** A browser registering: its subscription, the app it subscribed in, and what to call it. */
export interface DeviceRegistration extends BrowserSubscription {
  app: PushApp;
  label?: string | undefined;
}

/** Who registers: the person and the session that ends the device with it (pwa.md A4). */
export interface DeviceOwner {
  userId: string;
  sessionId: string;
  /** The request, for the audit row (PWA-3). */
  requestId?: string | undefined;
}

/** Thrown when the push service says the subscription no longer exists (404, 410). */
export class SubscriptionGoneError extends Error {
  constructor(message = 'push subscription gone') {
    super(message);
  }
}

// Chrome (FCM), Firefox (Mozilla autopush), Edge (WNS) and Safari (Apple).
const PUSH_HOSTS = new Set(['fcm.googleapis.com', 'web.push.apple.com']);
const PUSH_HOST_SUFFIXES = ['.push.services.mozilla.com', '.notify.windows.com'];

/** Whether an endpoint is https on a browser push service: no IP literal, port or credentials. */
export function isPushServiceEndpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  if (isIP(host) !== 0) return false;
  return PUSH_HOSTS.has(host) || PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/** The browser's P-256 public key (65 bytes) and its auth secret (16 bytes), base64url. */
export const P256DH_PATTERN = /^[A-Za-z0-9_-]{87}$/;
export const AUTH_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/**
 * Whether a browser's keys are ones Web Push can encrypt for (RFC 8291 §3.2): `p256dh` an
 * uncompressed point on P-256 (0x04 then 64 bytes), `auth` 16 bytes, both unpadded base64url.
 */
export function isPushKeys(keys: { p256dh: string; auth: string }): boolean {
  if (!P256DH_PATTERN.test(keys.p256dh) || !AUTH_PATTERN.test(keys.auth)) return false;
  const point = Buffer.from(keys.p256dh, 'base64url');
  if (point.length !== 65 || point[0] !== 0x04) return false;
  if (Buffer.from(keys.auth, 'base64url').length !== 16) return false;
  try {
    // Throws for bytes that are not a point on the curve.
    ECDH.convertKey(point, 'prime256v1');
    return true;
  } catch {
    return false;
  }
}

export interface Vapid {
  publicKey: string;
  privateKey: string;
  /** `mailto:` or an https URL the push service can contact. */
  subject: string;
}

/** Web Push through the browser's push service. The payload is encrypted for that browser. */
export function webPushChannel(vapid: Vapid, send = webpush.sendNotification): Channel {
  return {
    kind: 'push',
    provider: 'webpush',
    async send(message: OutboundMessage) {
      const subscription = JSON.parse(message.to) as BrowserSubscription;
      if (!isPushServiceEndpoint(subscription.endpoint)) {
        // Never contacted; the dispatcher forgets it like a subscription that has gone.
        throw new SubscriptionGoneError('push endpoint is not a browser push service');
      }
      if (!isPushKeys(subscription.keys)) {
        // Nothing can be encrypted for it: forgotten, never counted as the push service failing.
        throw new SubscriptionGoneError('push keys are not a browser key pair');
      }
      const payload = JSON.stringify({
        title: message.title ?? '',
        body: message.body,
        ...(message.link ? { link: message.link } : {}),
      });
      try {
        const result = await send(subscription, payload, {
          vapidDetails: vapid,
          TTL: 24 * 60 * 60,
          topic: message.idempotencyKey.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32),
        });
        return {
          providerMessageId: result.headers['location'] ?? `push-${message.idempotencyKey}`,
        };
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) throw new SubscriptionGoneError();
        throw error;
      }
    },
  };
}

export function createPushSubscriptions({ db, clock }: { db: Db; clock: Clock }) {
  /**
   * PWA-3: a device registered or removed, with its id, app and session; never its endpoint,
   * which is a capability to push to that browser.
   */
  const audit = (
    tx: Tx,
    owner: DeviceOwner,
    verb: 'registered' | 'removed',
    row: Pick<PushSubscriptionRow, 'id' | 'app' | 'sessionId'>,
  ) => {
    const device = { subscriptionId: row.id, app: row.app, sessionId: row.sessionId };
    return writeAudit(
      tx,
      {
        actor: { type: 'user', id: owner.userId },
        action: `comms.push_device.${verb}`,
        aggregate: { type: 'push_subscription', id: row.id },
        ...(verb === 'registered' ? { after: device } : { before: device }),
        ...(owner.requestId ? { requestId: owner.requestId } : {}),
      },
      clock,
    );
  };

  /** The person's own devices that `which` names, removed and audited in one transaction. */
  const removeWhere = (owner: DeviceOwner, which: SQL) =>
    db.transaction(async (tx) => {
      const removed = await tx
        .delete(pushSubscriptions)
        .where(and(eq(pushSubscriptions.userId, owner.userId), which))
        .returning({
          id: pushSubscriptions.id,
          app: pushSubscriptions.app,
          sessionId: pushSubscriptions.sessionId,
        });
      for (const row of removed) await audit(tx, owner, 'removed', row);
      return removed.length > 0;
    });

  return {
    /**
     * Registers this browser for the user. An endpoint another user holds moves only when the
     * request carries that browser's keys (a shared device): knowing the URL is not enough (SVC-15).
     * At most `MAX_PUSH_DEVICES` per person (PWA-1), counted under a per-person advisory lock held
     * to the commit, so two registrations at once cannot both take the last place.
     */
    async register(owner: DeviceOwner, device: DeviceRegistration) {
      if (!isPushServiceEndpoint(device.endpoint)) {
        throw new AppError(
          'PUSH_ENDPOINT_NOT_ALLOWED',
          400,
          'This is not a browser push service address.',
        );
      }
      if (!isPushKeys(device.keys)) {
        throw new AppError('PUSH_KEYS_INVALID', 400, 'These are not a browser’s push keys.');
      }
      const now = clock.now();
      const { userId, sessionId } = owner;
      const fields = {
        userId,
        sessionId,
        app: device.app,
        label: device.label ?? null,
        p256dh: device.keys.p256dh,
        auth: device.keys.auth,
        createdAt: now,
      };
      return db.transaction(async (tx) => {
        // PWA-1: one registration of the person's at a time.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`comms.push_devices:${userId}`}, 0))`,
        );
        // This browser registering again is not another device.
        const [held] = await tx
          .select({ n: count() })
          .from(pushSubscriptions)
          .where(
            and(
              eq(pushSubscriptions.userId, userId),
              ne(pushSubscriptions.endpoint, device.endpoint),
            ),
          );
        if ((held?.n ?? 0) >= MAX_PUSH_DEVICES) {
          throw new AppError(
            'PUSH_DEVICES_FULL',
            409,
            `You have ${MAX_PUSH_DEVICES} devices getting notifications. Remove one to add this one.`,
            { max: MAX_PUSH_DEVICES },
          );
        }
        const [row] = await tx
          .insert(pushSubscriptions)
          .values({ id: newId('psb'), endpoint: device.endpoint, ...fields })
          .onConflictDoUpdate({
            target: pushSubscriptions.endpoint,
            set: fields,
            // Checked in the same statement, so two people registering at once cannot race it.
            setWhere: or(
              eq(pushSubscriptions.userId, userId),
              and(
                eq(pushSubscriptions.p256dh, device.keys.p256dh),
                eq(pushSubscriptions.auth, device.keys.auth),
              ),
            ),
          })
          .returning();
        if (!row) {
          throw new AppError(
            'PUSH_SUBSCRIPTION_TAKEN',
            409,
            'This browser is registered to someone else.',
          );
        }
        await audit(tx, owner, 'registered', row);
        return row;
      });
    },

    /** The person's own devices, newest first, with the one this session registered marked. */
    async list(owner: DeviceOwner) {
      const rows = await db
        .select()
        .from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, owner.userId))
        .orderBy(desc(pushSubscriptions.createdAt), desc(pushSubscriptions.id));
      return rows.map((row) => ({
        id: row.id,
        app: row.app,
        label: row.label,
        device: deviceHash(row.endpoint),
        thisSession: row.sessionId === owner.sessionId,
        createdAt: row.createdAt.toISOString(),
        lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      }));
    },

    /** One of the person's own devices, by id; another person's is not found (pwa.md A1). */
    async removeById(owner: DeviceOwner, id: string): Promise<boolean> {
      return removeWhere(owner, eq(pushSubscriptions.id, id));
    },

    /** M6: a user removes only their own browsers. */
    async remove(owner: DeviceOwner, endpoint: string): Promise<boolean> {
      return removeWhere(owner, eq(pushSubscriptions.endpoint, endpoint));
    },
  };
}

/**
 * The person's devices for one app, or all of them (`'any'`); none for `null` (pwa.md A2). The
 * newest `MAX_PUSH_DEVICES` only (PWA-1): a send never loads an unbounded list.
 */
export async function subscriptionsOf(
  db: Db | Tx,
  userId: string,
  app: PushApp | 'any' | null = 'any',
): Promise<PushSubscriptionRow[]> {
  if (app === null) return [];
  const mine = eq(pushSubscriptions.userId, userId);
  return db
    .select()
    .from(pushSubscriptions)
    .where(app === 'any' ? mine : and(mine, eq(pushSubscriptions.app, app)))
    .orderBy(desc(pushSubscriptions.createdAt), desc(pushSubscriptions.id))
    .limit(MAX_PUSH_DEVICES);
}

export const asTarget = (row: PushSubscriptionRow): string =>
  JSON.stringify({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } });
