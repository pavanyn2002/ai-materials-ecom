// SMS and WhatsApp providers (docs/design/messaging.md §6). The procured provider (MSG91 or
// Gupshup) implements MessagingProvider; until then the mock stands in locally and in CI, and
// production refuses it (config.ts).
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Channel, OutboundMessage } from './channels';

export type PhoneChannel = 'sms' | 'whatsapp';
export type TemplateDecision = 'submitted' | 'approved' | 'rejected';

export interface TemplateSubmission {
  channel: PhoneChannel;
  /** A name the provider can show, e.g. `booking_confirmed_v3`. */
  name: string;
  /** The text with numbered placeholders (M2). */
  body: string;
  category: string;
}

/** What a provider webhook carries (M3). */
export type WebhookItem =
  | {
      kind: 'status';
      channel: PhoneChannel;
      providerMessageId: string;
      status: 'delivered' | 'read' | 'failed';
    }
  | { kind: 'template'; providerRef: string; status: 'approved' | 'rejected'; reason?: string }
  | {
      kind: 'inbound';
      channel: PhoneChannel;
      providerMessageId: string;
      from: string;
      text: string;
      at: string;
      /** A reply button or list row the customer tapped (whatsapp-onboarding.md §4). */
      replyId?: string | undefined;
      /** A photo or document; `text` is its caption, if any. */
      media?: { ref: string; contentType: string } | undefined;
    };

/**
 * A choice offered with a session message (whatsapp-onboarding.md §6.1): up to three become reply
 * buttons, up to ten a list. Titles are at most 24 characters.
 */
export interface SessionOption {
  id: string;
  title: string;
  description?: string | undefined;
}

export const MAX_SESSION_OPTIONS = 10;
export const MAX_OPTION_TITLE = 24;

export interface MessagingProvider {
  readonly name: string;
  /** DLT (SMS) and Meta (WhatsApp) only take registered templates (M1). */
  readonly requiresRegisteredTemplate: boolean;
  /** The provider seen as a Comms channel. */
  channel(kind: PhoneChannel): Channel;
  /** A free-form message inside WhatsApp's customer-service window (M5), with choices or not. */
  sendSession(input: {
    to: string;
    text: string;
    idempotencyKey: string;
    options?: readonly SessionOption[] | undefined;
  }): Promise<{
    providerMessageId: string;
  }>;
  /** An inbound photo or document's bytes, downloaded from the provider. */
  fetchMedia(ref: string): Promise<{ bytes: Uint8Array; contentType: string }>;
  submitTemplate(submission: TemplateSubmission): Promise<{ providerRef: string }>;
  templateStatus(providerRef: string): Promise<{ status: TemplateDecision; reason?: string }>;
  verifyWebhook(rawBody: string, headers: Record<string, string | string[] | undefined>): boolean;
  parseWebhook(rawBody: string): WebhookItem[];
}

export interface SentByProvider extends OutboundMessage {
  channel: PhoneChannel | 'session';
  providerMessageId: string;
  options?: readonly SessionOption[] | undefined;
}

/** A 1×1 PNG: what the mock gives for a media ref no test registered. */
const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * The stand-in provider: keeps what it sends, approves a submitted template on the next status
 * check unless its text contains REJECT, and signs webhooks with HMAC-SHA256 over the raw body.
 * `webhook()` builds a signed body, as the provider would post it.
 */
export function mockMessagingProvider(options: { secret: string; name?: string }) {
  const name = options.name ?? 'mock';
  const sent: SentByProvider[] = [];
  const templates = new Map<string, { body: string; status: TemplateDecision }>();
  /** Inbound media a test registered by ref; others are a 1×1 PNG. */
  const media = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const sign = (raw: string) => createHmac('sha256', options.secret).update(raw).digest('hex');
  const state = { down: false };

  const send = async (
    channel: SentByProvider['channel'],
    message: OutboundMessage,
    options?: readonly SessionOption[],
  ) => {
    if (state.down) throw new Error(`${name} provider unavailable`);
    if (channel !== 'session' && !message.providerTemplateRef) {
      throw new Error(`${name} refuses ${channel} without a registered template`);
    }
    if (
      options &&
      (options.length > MAX_SESSION_OPTIONS ||
        options.some((o) => o.title.length > MAX_OPTION_TITLE))
    ) {
      throw new Error(`${name} refuses more than ${MAX_SESSION_OPTIONS} options or long titles`);
    }
    const providerMessageId = `${name}-${randomUUID()}`;
    sent.push({ ...message, channel, providerMessageId, ...(options ? { options } : {}) });
    return { providerMessageId };
  };

  const provider = {
    name,
    requiresRegisteredTemplate: true,
    sent,
    templates,
    media,
    state,

    channel(kind: PhoneChannel): Channel {
      return {
        kind,
        provider: name,
        requiresRegisteredTemplate: true,
        send: (message) => send(kind, message),
      };
    },

    sendSession: (input: {
      to: string;
      text: string;
      idempotencyKey: string;
      options?: readonly SessionOption[] | undefined;
    }) =>
      send(
        'session',
        { to: input.to, body: input.text, idempotencyKey: input.idempotencyKey },
        input.options,
      ),

    async fetchMedia(ref: string) {
      if (state.down) throw new Error(`${name} provider unavailable`);
      return media.get(ref) ?? { bytes: new Uint8Array(PIXEL_PNG), contentType: 'image/png' };
    },

    async submitTemplate(submission: TemplateSubmission) {
      if (state.down) throw new Error(`${name} provider unavailable`);
      const providerRef = `${name}-tpl-${templates.size + 1}`;
      templates.set(providerRef, { body: submission.body, status: 'submitted' });
      return { providerRef };
    },

    async templateStatus(providerRef: string) {
      const template = templates.get(providerRef);
      if (!template) return { status: 'rejected' as const, reason: 'Unknown template.' };
      if (template.status === 'submitted') {
        template.status = /REJECT/.test(template.body) ? 'rejected' : 'approved';
      }
      return template.status === 'rejected'
        ? { status: template.status, reason: 'The provider rejected this text.' }
        : { status: template.status };
    },

    verifyWebhook(rawBody: string, headers: Record<string, string | string[] | undefined>) {
      const given = headers['x-mock-signature'];
      if (typeof given !== 'string') return false;
      const expected = Buffer.from(sign(rawBody), 'hex');
      const actual = Buffer.from(given, 'hex');
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    },

    parseWebhook(rawBody: string): WebhookItem[] {
      const parsed = JSON.parse(rawBody) as { items?: WebhookItem[] };
      return Array.isArray(parsed.items) ? parsed.items : [];
    },

    /** A signed webhook body and its headers, as the provider would post them. */
    webhook(items: WebhookItem[]) {
      const body = JSON.stringify({ items });
      return {
        body,
        headers: { 'content-type': 'application/json', 'x-mock-signature': sign(body) },
      };
    },

    reset() {
      sent.length = 0;
      templates.clear();
      media.clear();
      state.down = false;
    },
  } satisfies MessagingProvider & Record<string, unknown>;
  return provider;
}

export type MockMessagingProvider = ReturnType<typeof mockMessagingProvider>;
