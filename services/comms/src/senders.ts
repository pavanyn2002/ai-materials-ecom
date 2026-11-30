// Comms' senders from the console (docs/design/adaptability.md §8, R3-33): for each channel the
// sender that takes new messages now, and for SMS and WhatsApp the provider a webhook or a
// template registration belongs to. With no `provider_instance` in force each channel is the
// environment's (EMAIL_PROVIDER, SMS_PROVIDER, WHATSAPP_PROVIDER, PUSH_PROVIDER), as before.
// An instance's sender goes by the instance's name: its deliveries, its breaker, its template
// registrations (DLT and Meta templates are per provider account) and its webhook path
// `/v1/webhooks/messaging/<name>` are its own.
import {
  INSTANCE_KEY,
  staticProviderSet,
  type ProviderSet,
  type Selected,
} from '@platform/kernel/providers';
import type { Channel } from './channels';
import type { ChannelKind } from './db/schema';
import type { MessagingProvider, PhoneChannel } from './providers';

/** What an instance of a Comms kind builds, and what the environment's channel is seen as. */
export interface Sender {
  channel: Channel;
  /** SMS and WhatsApp: the provider behind the channel (templates, webhooks); else null. */
  messaging: MessagingProvider | null;
  /** SES: the SNS topic its delivery events come on, when not the environment's. */
  eventsTopicArn?: string | undefined;
}

/** The channel a message goes out on and the instance to record on its delivery (null: default). */
export interface PickedChannel {
  channel: Channel;
  instance: string | null;
}

export type PhoneWebhook = Partial<
  Record<PhoneChannel, { instance: string | null; messaging: MessagingProvider }>
>;

export interface SenderSource {
  /** Whether the channel has a sender at all (the environment's, or an instance in force). */
  serves(kind: ChannelKind): boolean;
  /**
   * Where a new message goes now (§8: new work only, so a switch takes the next message); `key`
   * keeps a retried delivery on the same instance while shares split the work. Null: the instance
   * meant to take it is not ready, which the caller treats as that provider's outage.
   */
  pick(kind: ChannelKind, key?: string): PickedChannel | null;
  /** The phone provider taking new work on a channel (template submissions by default). */
  messaging(channel: PhoneChannel): MessagingProvider | undefined;
  /** A phone provider by its name: an instance in force, or the environment's. */
  named(channel: PhoneChannel, name: string): MessagingProvider | undefined;
  /** Every phone provider in force, the environment's included, each once. */
  all(): MessagingProvider[];
  /** Whose webhooks arrive at `/v1/webhooks/messaging/<name>`, by channel. */
  webhook(name: string): PhoneWebhook;
  /** An SES instance whose events come on its own topic, at `/v1/webhooks/ses/<name>`. */
  sesInstance(name: string): { instance: string; topicArn: string } | null;
  /** Whose emails' events come on the environment's topic: the default, and instances with none. */
  sesOnDefaultTopic(): (string | null)[];
}

export const PHONE: readonly PhoneChannel[] = ['sms', 'whatsapp'];
export const SENDER_KINDS: readonly ChannelKind[] = ['email', 'sms', 'whatsapp', 'push'];

const nameOfKey = (key: string) => INSTANCE_KEY.exec(key)?.[2] ?? key;

/** A phone provider under another name: the instance's, delegating everything else. */
function renamedMessaging(provider: MessagingProvider, name: string): MessagingProvider {
  return {
    name,
    requiresRegisteredTemplate: provider.requiresRegisteredTemplate,
    channel: (kind) => renamedChannel(provider.channel(kind), name),
    sendSession: (input) => provider.sendSession(input),
    fetchMedia: (ref) => provider.fetchMedia(ref),
    submitTemplate: (submission) => provider.submitTemplate(submission),
    templateStatus: (ref) => provider.templateStatus(ref),
    verifyWebhook: (raw, headers) => provider.verifyWebhook(raw, headers),
    parseWebhook: (raw) => provider.parseWebhook(raw),
  };
}

function renamedChannel(channel: Channel, name: string): Channel {
  return {
    kind: channel.kind,
    provider: name,
    ...(channel.requiresRegisteredTemplate !== undefined
      ? { requiresRegisteredTemplate: channel.requiresRegisteredTemplate }
      : {}),
    send: (message) => channel.send(message),
  };
}

/** The same built sender always gives the same renamed one, so its identity is stable. */
const renamed = new WeakMap<Sender, Sender>();
function asInstance(sender: Sender, key: string): Sender {
  const known = renamed.get(sender);
  if (known) return known;
  const name = nameOfKey(key);
  const messaging = sender.messaging ? renamedMessaging(sender.messaging, name) : null;
  const named: Sender = {
    channel: messaging
      ? messaging.channel(sender.channel.kind as PhoneChannel)
      : renamedChannel(sender.channel, name),
    messaging,
    ...(sender.eventsTopicArn ? { eventsTopicArn: sender.eventsTopicArn } : {}),
  };
  renamed.set(sender, named);
  return named;
}

/** An instance set whose instances' senders go by their instance names. */
export function namedSet(set: ProviderSet<Sender>): ProviderSet<Sender> {
  const map = (s: Selected<Sender> | null): Selected<Sender> | null =>
    s && s.instance ? { instance: s.instance, provider: asInstance(s.provider, s.instance) } : s;
  return {
    kind: set.kind,
    current: (hint) => map(set.current(hint)),
    of: (instance) => {
      const sender = set.of(instance);
      return sender && instance ? asInstance(sender, instance) : sender;
    },
    webhook: (name) => map(set.webhook(name)),
  };
}

/** How the environment's sender is named at its webhook path: its provider's name. */
export const senderName = (sender: Sender) => sender.messaging?.name ?? sender.channel.provider;

/** The environment's senders, from today's channels and phone providers. */
export function environmentSenders(
  channels: Partial<Record<ChannelKind, Channel>>,
  messaging: Partial<Record<PhoneChannel, MessagingProvider>> = {},
): Partial<Record<ChannelKind, Sender>> {
  const senders: Partial<Record<ChannelKind, Sender>> = {};
  for (const kind of SENDER_KINDS) {
    const channel = channels[kind];
    const provider = kind === 'sms' || kind === 'whatsapp' ? messaging[kind] : undefined;
    if (channel) {
      senders[kind] = { channel, messaging: provider ?? null };
    } else if (provider) {
      senders[kind] = { channel: provider.channel(kind as PhoneChannel), messaging: provider };
    }
  }
  return senders;
}

/**
 * The senders over per-kind sets. `keys` names the instances in force (any kind), for the lists
 * (webhook candidates, template refreshes); without sets, the environment's senders alone.
 */
export function senderSource(
  sets: Partial<Record<ChannelKind, ProviderSet<Sender>>>,
  keys: () => readonly string[] = () => [],
): SenderSource {
  const ofKind = (kind: ChannelKind) => keys().filter((key) => key.startsWith(`${kind}:`));
  return {
    serves: (kind) => Boolean(sets[kind]?.of(null)) || ofKind(kind).length > 0,
    pick(kind, key) {
      const chosen = sets[kind]?.current(key ? { key } : undefined);
      return chosen ? { channel: chosen.provider.channel, instance: chosen.instance } : null;
    },
    messaging: (channel) => sets[channel]?.current()?.provider.messaging ?? undefined,
    named: (channel, name) => sets[channel]?.webhook(name)?.provider.messaging ?? undefined,
    all() {
      const found = new Set<MessagingProvider>();
      for (const channel of PHONE) {
        const set = sets[channel];
        if (!set) continue;
        for (const instance of [null, ...ofKind(channel)]) {
          const provider = set.of(instance)?.messaging;
          if (provider) found.add(provider);
        }
      }
      return [...found];
    },
    webhook(name) {
      const found: PhoneWebhook = {};
      for (const channel of PHONE) {
        const chosen = sets[channel]?.webhook(name);
        if (chosen?.provider.messaging) {
          found[channel] = { instance: chosen.instance, messaging: chosen.provider.messaging };
        }
      }
      return found;
    },
    sesInstance(name) {
      const chosen = sets.email?.webhook(name);
      const topicArn = chosen?.provider.eventsTopicArn;
      return chosen?.instance && topicArn ? { instance: chosen.instance, topicArn } : null;
    },
    sesOnDefaultTopic: () => [
      null,
      ...ofKind('email').filter((key) => !sets.email?.of(key)?.eventsTopicArn),
    ],
  };
}

/** Today's behaviour: the environment's channels and phone providers alone (C10: unchanged). */
export function environmentSource(
  channels: Partial<Record<ChannelKind, Channel>>,
  messaging: Partial<Record<PhoneChannel, MessagingProvider>> = {},
): SenderSource {
  const senders = environmentSenders(channels, messaging);
  const sets: Partial<Record<ChannelKind, ProviderSet<Sender>>> = {};
  for (const kind of SENDER_KINDS) {
    sets[kind] = staticProviderSet<Sender>(kind, senders[kind], senderName);
  }
  return senderSource(sets);
}
