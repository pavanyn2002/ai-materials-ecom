// SES delivery events arrive through SNS (design §5, §10). Every message is checked against its
// RSA signature with AWS's certificate before anything is trusted; the certificate URL must be an
// SNS host, so a forged message cannot point verification at its own key. AWS signs messages from
// anyone's topic, so only the one configured topic is accepted, and nothing without one (SVC-14).
import { createVerify } from 'node:crypto';
import type { ProviderStatus } from './status';

export interface SnsMessage {
  Type: 'Notification' | 'SubscriptionConfirmation' | 'UnsubscribeConfirmation';
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: '1' | '2';
  Signature: string;
  SigningCertURL: string;
  Subject?: string;
  Token?: string;
  SubscribeURL?: string;
}

const SNS_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/;
/** Old messages are refused; status updates are idempotent, so this bounds abuse, not dupes. */
export const SNS_MAX_AGE_MS = 60 * 60_000;

export function isSnsUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && SNS_HOST.test(url.hostname);
  } catch {
    return false;
  }
}

/** `arn:<partition>:sns:<region>:<12-digit account>:<topic>`. */
export const SNS_TOPIC_ARN =
  /^arn:aws(-cn|-us-gov)?:sns:([a-z0-9-]+):(\d{12}):([A-Za-z0-9_-]{1,256}(?:\.fifo)?)$/;

export interface TopicArn {
  region: string;
  account: string;
  name: string;
}

/** The parts of an SNS topic ARN, or null when it is not one. */
export function parseTopicArn(value: string | undefined): TopicArn | null {
  const match = SNS_TOPIC_ARN.exec(value ?? '');
  return match ? { region: match[2]!, account: match[3]!, name: match[4]! } : null;
}

/** Whether a SubscribeURL confirms a subscription to exactly this topic, at SNS. */
export function isSubscribeUrlFor(value: string | undefined, topicArn: string): boolean {
  if (!value || !isSnsUrl(value)) return false;
  const params = new URL(value).searchParams;
  return params.get('Action') === 'ConfirmSubscription' && params.get('TopicArn') === topicArn;
}

/** Why a message's topic is not the configured one, or null when it is. */
function topicProblem(topicArn: string | undefined, received: string): string | null {
  if (!topicArn) return 'no_topic';
  if (received === topicArn) return null;
  return parseTopicArn(received)?.account === parseTopicArn(topicArn)?.account
    ? 'unexpected_topic'
    : 'unexpected_account';
}

/** The exact string AWS signs, per message type. */
export function canonicalString(message: SnsMessage): string {
  const keys =
    message.Type === 'Notification'
      ? [
          'Message',
          'MessageId',
          ...(message.Subject ? ['Subject'] : []),
          'Timestamp',
          'TopicArn',
          'Type',
        ]
      : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];
  return keys.map((key) => `${key}\n${String(message[key as keyof SnsMessage] ?? '')}\n`).join('');
}

export type SnsCheck = { ok: true } | { ok: false; reason: string };

export async function verifySns(
  message: SnsMessage,
  options: {
    fetchCert: (url: string) => Promise<string>;
    now: Date;
    /** The one topic accepted; without it every message is refused. */
    topicArn?: string | undefined;
  },
): Promise<SnsCheck> {
  if (!isSnsUrl(message.SigningCertURL) || !message.SigningCertURL.endsWith('.pem')) {
    return { ok: false, reason: 'bad_cert_url' };
  }
  const topic = topicProblem(options.topicArn, message.TopicArn);
  if (topic) return { ok: false, reason: topic };
  const age = options.now.getTime() - Date.parse(message.Timestamp);
  if (!(age < SNS_MAX_AGE_MS)) return { ok: false, reason: 'too_old' };
  const algorithm = message.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1';
  const verifier = createVerify(algorithm);
  verifier.update(canonicalString(message), 'utf8');
  const cert = await options.fetchCert(message.SigningCertURL);
  return verifier.verify(cert, message.Signature, 'base64')
    ? { ok: true }
    : { ok: false, reason: 'bad_signature' };
}

/** SES event publishing and notification formats both map to provider statuses per address. */
export function sesStatuses(message: string): ProviderStatus[] {
  const event = JSON.parse(message) as {
    eventType?: string;
    notificationType?: string;
    mail?: { messageId?: string };
    bounce?: { bounceType?: string; bouncedRecipients?: { emailAddress: string }[] };
    complaint?: { complainedRecipients?: { emailAddress: string }[] };
    delivery?: { recipients?: string[] };
  };
  const type = event.eventType ?? event.notificationType;
  const base = {
    channel: 'email' as const,
    source: 'ses',
    ...(event.mail?.messageId ? { providerMessageId: event.mail.messageId } : {}),
  };
  if (type === 'Bounce' && event.bounce?.bounceType === 'Permanent') {
    return (event.bounce.bouncedRecipients ?? []).map((r) => ({
      ...base,
      address: r.emailAddress,
      status: 'hard_bounce' as const,
    }));
  }
  if (type === 'Complaint') {
    return (event.complaint?.complainedRecipients ?? []).map((r) => ({
      ...base,
      address: r.emailAddress,
      status: 'complaint' as const,
    }));
  }
  if (type === 'Delivery') {
    return (event.delivery?.recipients ?? []).map((address) => ({
      ...base,
      address,
      status: 'delivered' as const,
    }));
  }
  // Transient bounces are retried by SES itself; other types carry nothing to act on.
  return [];
}

/** Production wiring: certificates are fetched once per URL; confirmation is a GET. */
export function httpSns(topicArn?: string): {
  fetchCert(url: string): Promise<string>;
  confirm(url: string): Promise<void>;
  topicArn?: string | undefined;
} {
  const certs = new Map<string, Promise<string>>();
  return {
    topicArn,
    fetchCert(url) {
      let cert = certs.get(url);
      if (!cert) {
        cert = fetch(url, { signal: AbortSignal.timeout(5_000) }).then((res) => {
          if (!res.ok) throw new Error(`certificate fetch failed with HTTP ${res.status}`);
          return res.text();
        });
        cert.catch(() => certs.delete(url));
        certs.set(url, cert);
      }
      return cert;
    },
    async confirm(url) {
      const res = await fetch(url, { signal: AbortSignal.timeout(5_000) });
      if (!res.ok) throw new Error(`subscription confirmation failed with HTTP ${res.status}`);
    },
  };
}
