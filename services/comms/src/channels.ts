// Channel adapters (communications.md §5) and a per-provider circuit breaker. SES is live for
// email; SMS and WhatsApp providers are chosen in R1 procurement, so they run as log or memory
// adapters behind the same interface until then.
import { SendEmailCommand, type SESv2Client } from '@aws-sdk/client-sesv2';
import { randomUUID } from 'node:crypto';
import type { Clock } from '@platform/kernel';
import type { ChannelKind } from './db/schema';
import { textNow, type LiveText } from './brand';

export interface OutboundMessage {
  to: string;
  body: string;
  subject?: string;
  title?: string;
  providerTemplateRef?: string;
  /** Where a push notification opens (messaging.md M7). */
  link?: string;
  /** The value of each numbered placeholder in the registered template (messaging.md M2). */
  parameters?: string[];
  /** Stable per delivery, so a provider can drop duplicates. */
  idempotencyKey: string;
}

export interface Channel {
  readonly kind: ChannelKind;
  readonly provider: string;
  /** Sends only registered templates (DLT SMS, WhatsApp); messaging.md M1. */
  readonly requiresRegisteredTemplate?: boolean;
  send(message: OutboundMessage): Promise<{ providerMessageId: string }>;
}

export interface MemoryChannel extends Channel {
  readonly sent: OutboundMessage[];
  /** Number of send attempts, including failed ones. */
  readonly calls: number;
  failNext(): void;
  reset(): void;
}

/** For tests: records messages and fails on request. */
export function memoryChannel(kind: ChannelKind): MemoryChannel {
  const sent: OutboundMessage[] = [];
  let calls = 0;
  let failures = 0;
  return {
    kind,
    provider: `memory-${kind}`,
    sent,
    get calls() {
      return calls;
    },
    failNext: () => {
      failures += 1;
    },
    reset: () => {
      sent.length = 0;
      calls = 0;
      failures = 0;
    },
    async send(message) {
      calls += 1;
      if (failures > 0) {
        failures -= 1;
        throw new Error(`${kind} provider unavailable`);
      }
      sent.push(message);
      return { providerMessageId: `${kind}-${randomUUID()}` };
    },
  };
}

/** Local development: prints the message. Config refuses it in production. */
export function logChannel(
  kind: ChannelKind,
  write: (line: string) => unknown = (line) => process.stdout.write(line),
): Channel {
  return {
    kind,
    provider: `log-${kind}`,
    async send(message) {
      write(
        `[dev ${kind}] to ${message.to}${message.subject ? ` | ${message.subject}` : ''} | ${message.body}\n`,
      );
      return { providerMessageId: `log-${randomUUID()}` };
    },
  };
}

/** Amazon SES (v2). Bounces and complaints come back through SNS to the status webhook. */
export function sesEmailChannel(options: {
  client: SESv2Client;
  /** The sender, read at each send (R2-75: a setting). */
  from: LiveText;
  configurationSet?: string;
}): Channel {
  return {
    kind: 'email',
    provider: 'ses',
    async send(message) {
      const result = await options.client.send(
        new SendEmailCommand({
          FromEmailAddress: textNow(options.from),
          Destination: { ToAddresses: [message.to] },
          Content: {
            Simple: {
              Subject: { Data: message.subject ?? '', Charset: 'UTF-8' },
              Body: { Html: { Data: message.body, Charset: 'UTF-8' } },
            },
          },
          ...(options.configurationSet ? { ConfigurationSetName: options.configurationSet } : {}),
        }),
      );
      if (!result.MessageId) throw new Error('SES returned no MessageId');
      return { providerMessageId: result.MessageId };
    },
  };
}

export interface Breaker {
  /** Whether calls to this provider should be attempted now. */
  allows(provider: string): boolean;
  succeeded(provider: string): void;
  failed(provider: string): void;
  reset(): void;
}

/** Opens after `threshold` consecutive failures and lets one call through after `openMs`. */
export function createBreaker({
  clock,
  threshold = 5,
  openMs = 60_000,
}: {
  clock: Clock;
  threshold?: number;
  openMs?: number;
}): Breaker {
  const state = new Map<string, { failures: number; openUntil: number }>();
  return {
    allows(provider) {
      const entry = state.get(provider);
      return !entry || entry.openUntil <= clock.now().getTime();
    },
    succeeded(provider) {
      state.delete(provider);
    },
    failed(provider) {
      const entry = state.get(provider) ?? { failures: 0, openUntil: 0 };
      entry.failures += 1;
      if (entry.failures >= threshold) entry.openUntil = clock.now().getTime() + openMs;
      state.set(provider, entry);
    },
    reset: () => state.clear(),
  };
}

/** Rejects if the provider takes longer than `ms` (direct sends must answer quickly). */
export async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
