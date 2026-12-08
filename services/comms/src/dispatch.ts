// Delivery worker (design §5, §9, §10): sends queued deliveries, retries with backoff, and after
// the last attempt marks the delivery failed, emits comms.delivery.failed.v1 and a metric (the
// dead-letter signal the alarm watches). Addresses are looked up per attempt and never stored.
import { DeliveryFailedV1, MessageContent } from '@platform/contracts';
import type { Clock, ContactKind } from '@platform/kernel';
import { emitMetric, reportPurgeSkipped, type Logger } from '@platform/kernel/logger';
import { enqueueEvent, type Db } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { addressHash, normaliseAddress } from './address';
import { withTimeout, type Breaker, type Channel, type OutboundMessage } from './channels';
import { channelDeliveries, notifications, suppressions } from './db/schema';
import { currentTemplate } from './read-model';
import type { AppDomains } from '@platform/contracts';
import { asTarget, SubscriptionGoneError, subscriptionsOf } from './push';
import { markUsed, pushAppOf } from './push-devices';
import { pushSubscriptions } from './db/schema';
import { isConsentChannel, numberStopped } from './consent';
import { channelsOff } from './preferences';
import { quietUntil, releaseAt } from './quiet-hours';
import { approvedRegistration, registeredParts } from './registrations';
import { environmentSource, type SenderSource } from './senders';
import type { Recipient, RecipientResolver } from './recipients';
import { render } from './send';
import { textNow, type LiveText } from './brand';
import { fillSettings, type PublicSettings } from './template-settings';
import { confirmedRetention, shippedCommsSettings, type CommsSettings } from './settings';

/** Waits before attempts 2 to 5 (design §5); the fifth failure is final. */
export const BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
export const MAX_ATTEMPTS = BACKOFF_MS.length + 1;
const BREAKER_WAIT_MS = 60_000;
const SEND_TIMEOUT_MS = 10_000;
const BATCH = 50;
/**
 * How long a claimed delivery is held for the instance that claimed it. Every attempt sets its
 * next time itself; this only matters when the instance dies mid-send, and it outlasts a staff
 * list's sends at their timeout.
 */
export const CLAIM_MS = 15 * 60_000;

type Delivery = typeof channelDeliveries.$inferSelect;
/** One target's send: accepted, gone (forgotten), resting behind its breaker, or failed. */
type SendResult =
  | { outcome: 'sent'; providerMessageId: string }
  | { outcome: 'gone' }
  | { outcome: 'held' }
  | { outcome: 'failed'; error: string };
type Outcome = {
  status: 'sent' | 'retry' | 'failed' | 'suppressed';
  error?: string;
  /** The sender this attempt went to (§8): recorded on the delivery for its receipts. */
  sender?: { provider: string; instance: string | null };
  /** The provider's id for the message sent, so receipts can find the delivery. */
  providerMessageId?: string;
  /** Quiet hours (notification-preferences.md N4): not an attempt; tried again then. */
  heldUntil?: Date;
};

export interface DispatcherDeps {
  db: Db;
  clock: Clock;
  hmacKey: string;
  /** The product's name for `{{brand.name}}`, read at each send (R2-75). */
  brandName: LiveText;
  channels: Partial<Record<Delivery['channel'], Channel>>;
  /**
   * Providers from the console (adaptability.md §8, R3-33): each attempt goes through the sender
   * taking new messages then. Unset: the channels above alone, as before.
   */
  senders?: SenderSource | undefined;
  breaker: Breaker;
  resolver: RecipientResolver;
  logger?: Logger | false | undefined;
  /** The public settings `{{settings.<key>}}` reads (configuration.md §10 S3). */
  settings?: PublicSettings | undefined;
  /** `privacy.retention.message_payloads_days` on core-api's register (configuration.md S3). */
  register?: CommsSettings | undefined;
  /** This environment's app domains: a push goes to the devices of its link's app (pwa.md A2). */
  domains?: AppDomains | undefined;
}

export function createDispatcher(deps: DispatcherDeps) {
  const { db, clock } = deps;
  const senders = deps.senders ?? environmentSource(deps.channels);

  const addressFor = (recipient: Recipient, channel: Delivery['channel']) =>
    channel === 'email' ? recipient.email : channel === 'push' ? null : recipient.phone;

  async function isSuppressed(hash: string, delivery: Delivery, security: boolean) {
    const [row] = await db
      .select({ reason: suppressions.reason })
      .from(suppressions)
      .where(and(eq(suppressions.addressHash, hash), eq(suppressions.channel, delivery.channel)));
    // Security email honours hard bounces only (ADR-0008).
    return Boolean(
      row && !(security && delivery.channel === 'email' && row.reason !== 'hard_bounce'),
    );
  }

  /** Recomputes the notification from its deliveries once none is still queued. */
  async function settleNotification(notificationId: string) {
    const rows = await db
      .select({ status: channelDeliveries.status })
      .from(channelDeliveries)
      .where(eq(channelDeliveries.notificationId, notificationId));
    const statuses = rows.map((r) => r.status);
    const status = statuses.some((s) => s === 'sent' || s === 'delivered')
      ? 'dispatched'
      : statuses.includes('queued')
        ? null
        : statuses.every((s) => s === 'suppressed')
          ? 'suppressed'
          : 'failed';
    if (!status) return;
    await db
      .update(notifications)
      .set({ status, updatedAt: clock.now() })
      .where(eq(notifications.id, notificationId));
  }

  /**
   * Where to send: email and phone addresses from Identity, or for push each browser the
   * recipient registered (messaging.md M6). Hashes stand in for addresses everywhere else.
   */
  async function targetsFor(recipients: Recipient[], channel: Delivery['channel'], link: unknown) {
    if (channel === 'push') {
      const userIds = [...new Set(recipients.flatMap((r) => (r.userId ? [r.userId] : [])))];
      const app = pushAppOf(link, deps.domains);
      const rows = (await Promise.all(userIds.map((id) => subscriptionsOf(db, id, app)))).flat();
      return rows.map((row) => ({
        to: asTarget(row),
        hash: addressHash(deps.hmacKey, 'push', row.endpoint),
        subscriptionId: row.id,
      }));
    }
    const kind: ContactKind = channel === 'email' ? 'email' : 'phone';
    return recipients.flatMap((r) => {
      const value = addressFor(r, channel);
      if (!value) return [];
      const address = normaliseAddress(kind, value);
      return [
        { to: address, hash: addressHash(deps.hmacKey, kind, address), subscriptionId: undefined },
      ];
    });
  }

  async function attempt(delivery: Delivery): Promise<Outcome & { hash?: string; ref?: string }> {
    const [notification] = await db
      .select()
      .from(notifications)
      .where(eq(notifications.id, delivery.notificationId));
    const ref = notification?.recipientRef;
    if (!notification || !ref) return { status: 'failed', error: 'NOTIFICATION_MISSING' };
    if (!notification.payload) return { status: 'failed', error: 'PAYLOAD_PURGED' };
    // A held or retried message goes only while the person still wants it (N3); staff lists have
    // no preferences, and transactional keeps its fallback (N2), so only these two are re-read.
    const { recipientUserId: userId, category } = notification;
    if (
      userId &&
      (category === 'lifecycle' || category === 'marketing') &&
      (await channelsOff(db, userId, category)).has(delivery.channel)
    ) {
      return { status: 'suppressed', error: 'OPTED_OUT' };
    }
    // A retry or a backlog can reach the quiet hours after the notifier queued the delivery.
    const heldUntil = quietUntil(clock.now(), notification.category);
    if (heldUntil) return { status: 'retry', heldUntil };
    const template = await currentTemplate(db, notification.templateKey);
    if (!template) return { status: 'retry', error: 'TEMPLATE_NOT_FOUND' };
    const content = MessageContent.parse(template.content);
    if (!content.channels[delivery.channel] || !senders.serves(delivery.channel)) {
      return { status: 'failed', error: 'CHANNEL_UNAVAILABLE' };
    }
    // §8: the sender taking new messages now (a switch takes the next attempt); keyed by the
    // delivery, so shares keep its retries on one instance. None ready is that provider's outage.
    const picked = senders.pick(delivery.channel, delivery.id);
    if (!picked) return { status: 'retry', error: 'PROVIDER_UNAVAILABLE' };
    const channel = picked.channel;
    const sender = { provider: channel.provider, instance: picked.instance };

    let recipients: Recipient[];
    try {
      recipients = await deps.resolver.resolve([ref]);
    } catch (error) {
      return {
        sender,
        status: 'retry',
        error: `RECIPIENT_LOOKUP_FAILED: ${(error as Error).message}`,
      };
    }
    const targets = await targetsFor(recipients, delivery.channel, notification.payload['link']);
    if (targets.length === 0) {
      return { sender, status: 'suppressed', error: 'RECIPIENT_UNRESOLVED' };
    }
    // Push devices each have their own breaker (below); every other channel shares its provider's.
    if (delivery.channel !== 'push' && !deps.breaker.allows(channel.provider)) {
      return { sender, status: 'retry', error: 'BREAKER_OPEN' };
    }

    const variables: Record<string, unknown> = {
      ...notification.payload,
      brand: { name: textNow(deps.brandName) },
    };
    // A message naming a setting core-api has not answered for waits, never sends a blank.
    const filled = fillSettings(content, variables, deps.settings);
    if (!filled.ok) {
      const error = `SETTINGS_UNAVAILABLE: ${filled.missing.join(', ')}`;
      return { sender, status: 'retry', error };
    }
    let registered = {};
    if (channel.requiresRegisteredTemplate) {
      const registration = await approvedRegistration(db, {
        templateKey: notification.templateKey,
        version: template.version,
        channel: delivery.channel,
        provider: channel.provider,
      });
      // M1: never sent unregistered; the notification still went by its other channels.
      if (!registration) return { sender, status: 'suppressed', error: 'TEMPLATE_NOT_APPROVED' };
      registered = registeredParts(registration, filled.variables);
    }
    const link = typeof variables['link'] === 'string' ? { link: variables['link'] } : {};
    const message = {
      ...render(content, delivery.channel, filled.variables),
      ...registered,
      ...link,
    };
    let sent = 0;
    let suppressed = 0;
    let gone = 0;
    let held = 0;
    let providerMessageId: string | undefined;
    let lastError = '';
    let hash = '';
    for (const target of targets) {
      hash = target.hash;
      if (await isSuppressed(hash, delivery, content.category === 'security')) {
        suppressed += 1;
        continue;
      }
      // MC4: the number sent STOP on SMS or WhatsApp: no marketing to it on either.
      if (
        content.category === 'marketing' &&
        isConsentChannel(delivery.channel) &&
        (await numberStopped(db, hash, delivery.channel))
      ) {
        suppressed += 1;
        continue;
      }
      const result = await sendTo(channel, target, {
        to: target.to,
        idempotencyKey: `${delivery.id}:${hash}`,
        ...message,
      });
      if (result.outcome === 'sent') {
        providerMessageId ??= result.providerMessageId;
        sent += 1;
      }
      if (result.outcome === 'gone') gone += 1;
      if (result.outcome === 'held') held += 1;
      if (result.outcome === 'failed') lastError = result.error;
    }
    // A staff list counts as reached when anyone on it got the message.
    if (sent > 0) {
      const id = providerMessageId ? { providerMessageId } : {};
      return { sender, status: 'sent', hash, ref, ...id };
    }
    if (suppressed + gone === targets.length) {
      const error = gone ? 'RECIPIENT_UNRESOLVED' : 'SUPPRESSED';
      return { sender, status: 'suppressed', error, hash };
    }
    // Every device left to try is resting after its own failures: not an attempt.
    if (held > 0 && suppressed + gone + held === targets.length) {
      return { sender, status: 'retry', error: 'BREAKER_OPEN', hash };
    }
    return { sender, status: 'retry', error: lastError, hash };
  }

  /**
   * One send to one address or device. A push device's failures count against that device alone
   * (`webpush:psb_…`), so one browser that keeps failing, or a made-up one, never holds back
   * everyone's pushes; other channels count against their provider. A push the push service
   * accepted is marked used afterwards, outside the send: failing to mark it never sends it again.
   */
  async function sendTo(
    channel: Channel,
    target: { subscriptionId: string | undefined },
    outbound: OutboundMessage,
  ): Promise<SendResult> {
    const breaker = target.subscriptionId
      ? `${channel.provider}:${target.subscriptionId}`
      : channel.provider;
    if (target.subscriptionId && !deps.breaker.allows(breaker)) return { outcome: 'held' };
    let providerMessageId: string;
    try {
      ({ providerMessageId } = await withTimeout(
        channel.send(outbound),
        SEND_TIMEOUT_MS,
        channel.provider,
      ));
    } catch (error) {
      if (error instanceof SubscriptionGoneError && target.subscriptionId) {
        // M6: the browser unsubscribed or the subscription expired; forget it.
        await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, target.subscriptionId));
        return { outcome: 'gone' };
      }
      deps.breaker.failed(breaker);
      return {
        outcome: 'failed',
        error: (error instanceof Error ? error.message : 'unknown').slice(0, 200),
      };
    }
    deps.breaker.succeeded(breaker);
    if (target.subscriptionId) {
      await markUsed(db, target.subscriptionId, clock.now()).catch((error: unknown) => {
        if (deps.logger) {
          deps.logger.warn(
            { err: error, subscriptionId: target.subscriptionId },
            'push sent; device not marked used',
          );
        }
      });
    }
    return { outcome: 'sent', providerMessageId };
  }

  /**
   * Takes a due delivery for this instance, or finds another took it first. Every Comms instance
   * runs the job over the same queue; without the claim each would send the same message. The
   * conditional update is atomic: of two instances, only one sees the row still queued and due.
   */
  async function claim(delivery: Delivery): Promise<Delivery | undefined> {
    const now = clock.now();
    const [claimed] = await db
      .update(channelDeliveries)
      .set({ nextAttemptAt: new Date(now.getTime() + CLAIM_MS) })
      .where(
        and(
          eq(channelDeliveries.id, delivery.id),
          eq(channelDeliveries.status, 'queued'),
          lte(channelDeliveries.nextAttemptAt, now),
        ),
      )
      .returning();
    return claimed;
  }

  async function process(delivery: Delivery): Promise<Outcome['status']> {
    const outcome = await attempt(delivery);
    const now = clock.now();
    const base = {
      updatedAt: now,
      // §8: the sender this attempt went to, and its instance; before one is picked, as before.
      ...(outcome.sender
        ? { provider: outcome.sender.provider, providerInstance: outcome.sender.instance }
        : { provider: deps.channels[delivery.channel]?.provider ?? delivery.provider }),
      ...(outcome.hash ? { addressHash: outcome.hash } : {}),
    };
    if (outcome.error === 'BREAKER_OPEN' || outcome.heldUntil) {
      // Not the recipient's fault and not an attempt: wait for the breaker or the morning.
      await db
        .update(channelDeliveries)
        .set({
          ...base,
          nextAttemptAt: outcome.heldUntil
            ? releaseAt(outcome.heldUntil, delivery.id)
            : new Date(now.getTime() + BREAKER_WAIT_MS),
        })
        .where(eq(channelDeliveries.id, delivery.id));
      return 'retry';
    }
    const attempts = delivery.attempts + 1;
    const final =
      outcome.status === 'retry' && attempts >= MAX_ATTEMPTS ? 'failed' : outcome.status;
    await db.transaction(async (tx) => {
      await tx
        .update(channelDeliveries)
        .set({
          ...base,
          attempts,
          lastErrorCode: outcome.error ?? null,
          status: final === 'retry' ? 'queued' : final,
          nextAttemptAt:
            final === 'retry' ? new Date(now.getTime() + (BACKOFF_MS[attempts - 1] ?? 0)) : null,
          ...(final === 'sent'
            ? { sentAt: now, providerMessageId: outcome.providerMessageId ?? null }
            : {}),
        })
        .where(eq(channelDeliveries.id, delivery.id));
      if (final !== 'failed') return;
      const [notification] = await tx
        .select({
          templateKey: notifications.templateKey,
          sourceEventId: notifications.sourceEventId,
        })
        .from(notifications)
        .where(eq(notifications.id, delivery.notificationId));
      await enqueueEvent(
        tx,
        DeliveryFailedV1,
        {
          data: {
            notificationId: delivery.notificationId,
            deliveryId: delivery.id,
            templateKey: notification?.templateKey ?? 'unknown',
            channel: delivery.channel,
            attempts,
            lastErrorCode: outcome.error ?? null,
            // Its producer shows the failure beside what it told (supplier-fulfilment.md F9).
            sourceEventId: notification?.sourceEventId ?? null,
          },
          producer: 'comms',
        },
        clock,
      );
    });
    if (final === 'failed' && deps.logger) {
      emitMetric(
        deps.logger,
        {
          namespace: 'platform/comms',
          name: 'DeliveryFailed',
          dimensions: { channel: delivery.channel },
        },
        now,
      );
      deps.logger.error(
        { deliveryId: delivery.id, channel: delivery.channel, attempts, code: outcome.error },
        'delivery failed after the last attempt',
      );
    }
    if (final !== 'retry') await settleNotification(delivery.notificationId);
    return final;
  }

  return {
    /**
     * Sends what is due, security and money messages first so a morning's backlog of held ones
     * never delays them; returns how many deliveries reached a final state.
     */
    async dispatchDue(): Promise<number> {
      const due = await db
        .select({ delivery: channelDeliveries })
        .from(channelDeliveries)
        .innerJoin(notifications, eq(notifications.id, channelDeliveries.notificationId))
        .where(
          and(
            eq(channelDeliveries.status, 'queued'),
            lte(channelDeliveries.nextAttemptAt, clock.now()),
          ),
        )
        .orderBy(
          sql`case ${notifications.category} when 'security' then 0 when 'transactional' then 1 when 'lifecycle' then 2 else 3 end`,
          asc(channelDeliveries.nextAttemptAt),
        )
        .limit(BATCH);
      let settled = 0;
      for (const { delivery } of due) {
        const claimed = await claim(delivery);
        if (!claimed) continue;
        if ((await process(claimed)) !== 'retry') settled += 1;
      }
      return settled;
    },

    /**
     * Drops template variables after their retention, 90 days (design §2); metadata stays a year.
     * server.ts runs it on the retention loop, so a stalled core-api never holds up deliveries.
     */
    async purgePayloads(): Promise<number> {
      const key = 'privacy.retention.message_payloads_days';
      const days = await confirmedRetention(deps.register ?? shippedCommsSettings, key);
      if (days === null) {
        if (deps.logger) {
          reportPurgeSkipped(deps.logger, { namespace: 'platform/comms', key }, clock.now());
        }
        return 0;
      }
      const cutoff = new Date(clock.now().getTime() - days * 24 * 60 * 60_000);
      const purged = await db
        .update(notifications)
        .set({ payload: null })
        .where(
          and(
            lte(notifications.createdAt, cutoff),
            isNotNull(notifications.payload),
            inArray(notifications.status, ['dispatched', 'failed', 'suppressed']),
          ),
        )
        .returning({ id: notifications.id });
      return purged.length;
    },
  };
}

export type Dispatcher = ReturnType<typeof createDispatcher>;
