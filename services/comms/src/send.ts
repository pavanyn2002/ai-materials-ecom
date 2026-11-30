// Direct send (communications.md §4.2): render a template for one address and send it now, with
// fallback between phone channels. Used for OTP codes and invitations. Every attempt is recorded;
// message bodies are never stored, and OTP variables are not stored at all.
import { MessageContent } from '@platform/contracts';
import { AppError, newId, type Clock, type ContactKind } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { compileTemplate, validateVariables } from '@platform/templating';
import { and, eq, inArray } from 'drizzle-orm';
import { addressHash, normaliseAddress } from './address';
import { withTimeout, type Breaker, type Channel, type OutboundMessage } from './channels';
import { channelDeliveries, notifications, suppressions, type ChannelKind } from './db/schema';
import { currentTemplate, templateIn } from './read-model';
import { approvedRegistration, registeredParts } from './registrations';
import { environmentSource, type SenderSource } from './senders';
import { textNow, type LiveText } from './brand';
import { fillSettings, settingsUnavailable, type PublicSettings } from './template-settings';

const SEND_TIMEOUT_MS = 3_000;
const PHONE_CHANNELS: ChannelKind[] = ['sms', 'whatsapp'];
const EPHEMERAL_PREFIX = 'otp.';

export interface SendInput {
  templateKey: string;
  to: { kind: ContactKind; value: string };
  variables: Record<string, unknown>;
  dedupeKey?: string | undefined;
  recipientUserId?: string | undefined;
  /** The recipient's language (`hi-IN`, `kn`, …): its template when published, else English. */
  locale?: string | undefined;
}

export interface SendResult {
  notificationId: string;
  channel: ChannelKind | null;
  status: 'sent' | 'suppressed';
}

export interface SenderDeps {
  db: Db;
  clock: Clock;
  hmacKey: string;
  /** The product's name for `{{brand.name}}`, read at each send (R2-75). */
  brandName: LiveText;
  channels: Partial<Record<ChannelKind, Channel>>;
  /**
   * Providers from the console (adaptability.md §8, R3-33): the sender each channel's next
   * message goes through. Unset: the channels above alone, as before.
   */
  senders?: SenderSource | undefined;
  breaker: Breaker;
  /** The public settings `{{settings.<key>}}` reads (configuration.md §10 S3). */
  settings?: PublicSettings | undefined;
}

/** Renders one channel of a message template; email bodies are HTML-escaped. */
export function render(
  content: MessageContent,
  channel: ChannelKind,
  variables: Record<string, unknown>,
) {
  const plain = (source: string) => compileTemplate(source, { escape: 'none' })(variables);
  switch (channel) {
    case 'email': {
      const email = content.channels.email as NonNullable<MessageContent['channels']['email']>;
      return {
        subject: plain(email.subject),
        body: compileTemplate(email.body, { escape: 'html' })(variables),
      };
    }
    case 'push': {
      const push = content.channels.push as NonNullable<MessageContent['channels']['push']>;
      return { title: plain(push.title), body: plain(push.body) };
    }
    default: {
      const phone = content.channels[channel] as { body: string; providerTemplateRef?: string };
      return {
        body: plain(phone.body),
        ...(phone.providerTemplateRef ? { providerTemplateRef: phone.providerTemplateRef } : {}),
      };
    }
  }
}

export function createSender(deps: SenderDeps) {
  const { db, clock, breaker } = deps;
  const senders = deps.senders ?? environmentSource(deps.channels);

  async function suppressedChannels(
    hash: string,
    candidates: ChannelKind[],
    securityEmail: boolean,
  ) {
    const rows = await db
      .select({ channel: suppressions.channel, reason: suppressions.reason })
      .from(suppressions)
      .where(and(eq(suppressions.addressHash, hash), inArray(suppressions.channel, candidates)));
    // Security email honours hard bounces only; everything else honours any suppression.
    return new Set(
      rows
        .filter(
          (row) => !(securityEmail && row.channel === 'email' && row.reason !== 'hard_bounce'),
        )
        .map((row) => row.channel),
    );
  }

  /** Whether a registered-only channel takes this template's current version (M1). */
  async function registeredOn(
    template: { templateKey: string; version: number },
    kind: ChannelKind,
  ) {
    const channel = senders.pick(kind)?.channel;
    if (!channel?.requiresRegisteredTemplate) return true;
    const key = { templateKey: template.templateKey, version: template.version, channel: kind };
    return Boolean(await approvedRegistration(db, { ...key, provider: channel.provider }));
  }

  /**
   * The template in the asked language, as the notifier picks it (i18n.md §9 Q6): English when the
   * language's text cannot be sent (its content or variables invalid), or when a phone channel
   * takes English's text but not yet the language's, so nobody loses a sign-in code to a
   * registration still under review.
   */
  async function inLanguage(key: string, locale: string | undefined, variables: object) {
    const chosen = await templateIn(db, key, locale);
    if (!chosen || chosen.templateKey === key) return chosen;
    const english = await currentTemplate(db, key);
    if (!english) return chosen;
    const parsed = MessageContent.safeParse(chosen.content);
    // A schema the validator cannot even compile is as unusable as variables that fail it.
    let valid: boolean;
    try {
      valid = validateVariables(chosen.variablesSchema, variables, { trust: 'trusted' }).ok;
    } catch {
      valid = false;
    }
    if (!parsed.success || !valid) return english;
    const englishChannels = MessageContent.parse(english.content).channels;
    for (const kind of Object.keys(parsed.data.channels) as ChannelKind[]) {
      if (!englishChannels[kind] || (await registeredOn(chosen, kind))) continue;
      if (await registeredOn(english, kind)) return english;
    }
    return chosen;
  }

  return {
    async send(input: SendInput): Promise<SendResult> {
      const variables = { ...input.variables, brand: { name: textNow(deps.brandName) } };
      const template = await inLanguage(input.templateKey, input.locale, variables);
      if (!template)
        throw new AppError(
          'TEMPLATE_NOT_FOUND',
          404,
          `No published template "${input.templateKey}".`,
        );
      const content = MessageContent.parse(template.content);
      // The read model holds platform templates only; validators are cached by schema content.
      const check = validateVariables(template.variablesSchema, variables, { trust: 'trusted' });
      if (!check.ok) {
        throw new AppError('VARIABLES_INVALID', 422, 'The variables do not match the template.', {
          errors: check.errors,
        });
      }
      const address = normaliseAddress(input.to.kind, input.to.value);
      const hash = addressHash(deps.hmacKey, input.to.kind, address);
      const dedupeKey = input.dedupeKey ?? newId('ntf');
      const [existing] = await db
        .select()
        .from(notifications)
        .where(eq(notifications.dedupeKey, dedupeKey));
      if (existing) {
        // A replay reports the original outcome; it never sends twice.
        if (existing.status === 'suppressed') {
          throw new AppError(
            'RECIPIENT_SUPPRESSED',
            409,
            'This address has opted out or bounced on every channel.',
          );
        }
        if (existing.status === 'failed') {
          throw new AppError(
            'DELIVERY_FAILED',
            502,
            'The message could not be delivered. Try again.',
          );
        }
        const [sent] = await db
          .select({ channel: channelDeliveries.channel })
          .from(channelDeliveries)
          .where(
            and(
              eq(channelDeliveries.notificationId, existing.id),
              eq(channelDeliveries.status, 'sent'),
            ),
          );
        return { notificationId: existing.id, channel: sent?.channel ?? null, status: 'sent' };
      }
      // After the replay check: a repeat reports its outcome even while settings cannot be read.
      const filled = fillSettings(content, variables, deps.settings);
      if (!filled.ok) throw settingsUnavailable(filled.missing);

      const wanted: ChannelKind[] = input.to.kind === 'email' ? ['email'] : PHONE_CHANNELS;
      const candidates = wanted.filter(
        (channel) => content.channels[channel] && senders.serves(channel),
      );
      if (candidates.length === 0) {
        throw new AppError(
          'NO_CHANNEL_FOR_RECIPIENT',
          422,
          'This template cannot reach that kind of address.',
        );
      }

      const now = clock.now();
      const notificationId = newId('ntf');
      await db.insert(notifications).values({
        id: notificationId,
        recipientUserId: input.recipientUserId ?? null,
        recipientHash: hash,
        category: content.category,
        templateKey: template.templateKey,
        templateVersion: template.version,
        payload: input.templateKey.startsWith(EPHEMERAL_PREFIX) ? null : input.variables,
        dedupeKey,
        status: 'created',
        createdAt: now,
        updatedAt: now,
      });

      // §8: each delivery keeps the instance that sent it, so its receipts are that instance's.
      const record = (
        kind: ChannelKind,
        sender: { channel: Channel; instance: string | null } | null,
        values: Partial<typeof channelDeliveries.$inferInsert>,
      ) =>
        db.insert(channelDeliveries).values({
          id: newId('dlv'),
          notificationId,
          channel: kind,
          provider: sender?.channel.provider ?? 'unavailable',
          providerInstance: sender?.instance ?? null,
          addressHash: hash,
          status: 'queued',
          createdAt: clock.now(),
          updatedAt: clock.now(),
          ...values,
        });
      const finish = (status: 'dispatched' | 'failed' | 'suppressed') =>
        db
          .update(notifications)
          .set({ status, updatedAt: clock.now() })
          .where(eq(notifications.id, notificationId));

      const suppressed = await suppressedChannels(
        hash,
        candidates,
        content.category === 'security',
      );
      for (const kind of candidates) {
        const deliveryKey = `${notificationId}:${kind}`;
        // §8: the sender taking new messages now; none ready is that provider's outage.
        const picked = senders.pick(kind, deliveryKey);
        if (suppressed.has(kind)) {
          await record(kind, picked, { status: 'suppressed' });
          continue;
        }
        if (!picked) continue;
        const channel = picked.channel;
        if (!breaker.allows(channel.provider)) continue;
        // M1: a provider that takes only registered templates is skipped until approved.
        const registration = channel.requiresRegisteredTemplate
          ? await approvedRegistration(db, {
              templateKey: template.templateKey,
              version: template.version,
              channel: kind,
              provider: channel.provider,
            })
          : undefined;
        if (channel.requiresRegisteredTemplate && !registration) continue;
        try {
          const message: OutboundMessage = {
            to: address,
            idempotencyKey: deliveryKey,
            ...render(content, kind, filled.variables),
            ...(registration ? registeredParts(registration, filled.variables) : {}),
          };
          const { providerMessageId } = await withTimeout(
            channel.send(message),
            SEND_TIMEOUT_MS,
            channel.provider,
          );
          breaker.succeeded(channel.provider);
          await record(kind, picked, {
            status: 'sent',
            attempts: 1,
            providerMessageId,
            sentAt: clock.now(),
          });
          await finish('dispatched');
          return { notificationId, channel: kind, status: 'sent' };
        } catch (error) {
          breaker.failed(channel.provider);
          await record(kind, picked, {
            status: 'failed',
            attempts: 1,
            lastErrorCode: (error instanceof Error ? error.message : 'unknown').slice(0, 200),
          });
        }
      }

      if (suppressed.size === candidates.length) {
        await finish('suppressed');
        throw new AppError(
          'RECIPIENT_SUPPRESSED',
          409,
          'This address has opted out or bounced on every channel.',
        );
      }
      await finish('failed');
      throw new AppError('DELIVERY_FAILED', 502, 'The message could not be delivered. Try again.');
    },
  };
}

export type Sender = ReturnType<typeof createSender>;
