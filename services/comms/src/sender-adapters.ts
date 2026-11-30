// Comms' adapters (docs/design/adaptability.md §8, R3-33): the senders a `provider_instance` of
// kind email, sms, whatsapp or push may name. They wrap today's implementations unchanged: SES
// (the task role, no secret), the SMTP and log stand-ins, the SMS and WhatsApp mock and log
// stand-ins (refused in production, as config.ts refuses them), and Web Push with its VAPID keys.
// The names match the kernel's REMOTE_ADAPTERS. No procured SMS or WhatsApp provider ships yet:
// a switch works between differently configured instances of these, and the procured one is a
// release with its adapter.
import { createECDH } from 'node:crypto';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import {
  defineAdapter,
  ProviderTestError,
  type AnyAdapter,
  type ProviderKind,
} from '@platform/kernel/providers';
import { z } from 'zod';
import type { LiveText } from './brand';
import { logChannel, sesEmailChannel } from './channels';
import { mockMessagingProvider, type PhoneChannel } from './providers';
import { webPushChannel } from './push';
import type { Sender } from './senders';
import { smtpEmailChannel } from './smtp';
import { SNS_TOPIC_ARN } from './sns';

/** As config.ts asks of MESSAGING_WEBHOOK_SECRET. */
const MIN_WEBHOOK_SECRET = 24;
/** The VAPID keys, as config.ts takes them: both are read from the instance's secret. */
export const VAPID_SECRET_NAMES = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'] as const;
const VAPID_PUBLIC = /^[A-Za-z0-9_-]{80,100}$/;
const VAPID_PRIVATE = /^[A-Za-z0-9_-]{40,50}$/;
const PROVIDER_NAME = /^[a-z][a-z0-9-]{1,29}$/;

export interface SenderAdapterDeps {
  /** The sender email goes out under, read at each send (R2-75). */
  from: LiveText;
  /** An SES client for a region (tests give a fake). */
  ses?: ((region: string) => SESv2Client) | undefined;
  /** Web Push's send (tests give a fake). */
  webpushSend?: Parameters<typeof webPushChannel>[1] | undefined;
  /** Where the log stand-ins print. */
  write?: ((line: string) => unknown) | undefined;
}

/** Whether a VAPID private key is the pair of the public key (P-256, base64url). */
function vapidPairFits(publicKey: string, privateKey: string): boolean {
  try {
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.from(privateKey, 'base64url'));
    return ecdh.getPublicKey().toString('base64url') === publicKey;
  } catch {
    return false;
  }
}

function phoneAdapters(kind: PhoneChannel, deps: SenderAdapterDeps): AnyAdapter[] {
  const label = kind === 'sms' ? 'SMS' : 'WhatsApp';
  return [
    defineAdapter({
      kind: kind as ProviderKind,
      name: 'log',
      label: `${label} log (local)`,
      configSchema: z.strictObject({}),
      secretNames: [],
      webhooks: false,
      production: false,
      capabilities: [],
      create: (): Sender => ({ channel: logChannel(kind, deps.write), messaging: null }),
      async test() {},
    }),
    defineAdapter({
      kind: kind as ProviderKind,
      name: 'mock',
      label: `${label} mock provider`,
      // The mock's own label in its message ids; the instance's name is what Comms records.
      configSchema: z.strictObject({ name: z.string().regex(PROVIDER_NAME).optional() }),
      secretNames: [],
      webhooks: true,
      production: false,
      capabilities: ['registered_templates', 'webhooks', 'sessions'],
      create: ({ config, webhookSecret }): Sender => {
        const provider = mockMessagingProvider({
          secret: webhookSecret ?? '',
          ...(config.name ? { name: config.name } : {}),
        });
        return { channel: provider.channel(kind), messaging: provider };
      },
      // The webhooks' signing secret is all it has; nothing is sent.
      async test({ webhookSecret }) {
        if ((webhookSecret ?? '').length < MIN_WEBHOOK_SECRET) {
          throw new ProviderTestError('secret_missing');
        }
      },
    }),
  ] as AnyAdapter[];
}

/** Every adapter Comms ships, built with the brand's sender and the clients it needs. */
export function senderAdapters(deps: SenderAdapterDeps): AnyAdapter[] {
  const ses = deps.ses ?? ((region: string) => new SESv2Client({ region }));
  return [
    defineAdapter({
      kind: 'email',
      name: 'log',
      label: 'Email log (local)',
      configSchema: z.strictObject({}),
      secretNames: [],
      webhooks: false,
      production: false,
      capabilities: [],
      create: (): Sender => ({ channel: logChannel('email', deps.write), messaging: null }),
      async test() {},
    }),
    defineAdapter({
      kind: 'email',
      name: 'smtp',
      label: 'SMTP (local Mailpit)',
      configSchema: z.strictObject({
        host: z.string().regex(/^[A-Za-z0-9.-]{1,253}$/),
        port: z.number().int().min(1).max(65_535),
      }),
      secretNames: [],
      webhooks: false,
      production: false,
      capabilities: [],
      create: ({ config }): Sender => ({
        channel: smtpEmailChannel({ host: config.host, port: config.port, from: deps.from }),
        messaging: null,
      }),
      async test() {},
    }),
    defineAdapter({
      kind: 'email',
      name: 'ses',
      label: 'Amazon SES',
      configSchema: z.strictObject({
        region: z.string().regex(/^[a-z]{2}(-[a-z]+)+-\d$/),
        configurationSet: z
          .string()
          .regex(/^[A-Za-z0-9_-]{1,64}$/)
          .optional(),
        /** The SNS topic its configuration set publishes to; unset: the environment's. */
        eventsTopicArn: z.string().regex(SNS_TOPIC_ARN).optional(),
      }),
      // The task role sends; the identity and the configuration set are Terraform's.
      secretNames: [],
      webhooks: false,
      production: true,
      capabilities: ['bounces'],
      create: ({ config }): Sender => ({
        channel: sesEmailChannel({
          client: ses(config.region),
          from: deps.from,
          ...(config.configurationSet ? { configurationSet: config.configurationSet } : {}),
        }),
        messaging: null,
        ...(config.eventsTopicArn ? { eventsTopicArn: config.eventsTopicArn } : {}),
      }),
      // The settings only, as Bedrock's: a call would need a grant the task role does not hold,
      // and a test email would reach someone.
      async test() {},
    }),
    defineAdapter({
      kind: 'push',
      name: 'webpush',
      label: 'Web Push (VAPID)',
      configSchema: z.strictObject({
        subject: z.string().regex(/^(mailto:|https:\/\/)\S{3,200}$/),
      }),
      secretNames: [...VAPID_SECRET_NAMES],
      webhooks: false,
      production: true,
      capabilities: [],
      create: ({ config, secrets }): Sender => {
        const vapid = {
          publicKey: secrets.VAPID_PUBLIC_KEY ?? '',
          privateKey: secrets.VAPID_PRIVATE_KEY ?? '',
          subject: config.subject,
        };
        return {
          channel: deps.webpushSend
            ? webPushChannel(vapid, deps.webpushSend)
            : webPushChannel(vapid),
          messaging: null,
        };
      },
      // The key pair checked here, nothing sent: a push service accepts any well-formed one.
      async test({ secrets }) {
        const publicKey = secrets.VAPID_PUBLIC_KEY ?? '';
        const privateKey = secrets.VAPID_PRIVATE_KEY ?? '';
        if (!VAPID_PUBLIC.test(publicKey) || !VAPID_PRIVATE.test(privateKey)) {
          throw new ProviderTestError('secret_unreadable');
        }
        if (!vapidPairFits(publicKey, privateKey)) {
          throw new ProviderTestError('credentials_refused');
        }
      },
    }),
    ...phoneAdapters('sms', deps),
    ...phoneAdapters('whatsapp', deps),
  ] as AnyAdapter[];
}
