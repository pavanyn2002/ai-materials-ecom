// Webhooks' pure rules (docs/design/seller-api.md §5; adaptability.md §6.3): the body, the
// signature (W2), the retry schedule (W3, §5.3) and the address and URL checks (W1). Shared by the
// seller API's webhooks and automations' `webhook_endpoint` items (editions.md §4.2).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isPublicAddress, publicUrlProblem } from '@platform/kernel/addresses';

/** The body a delivery sends: the event's id (a retry or replay keeps it), type, time, data. */
export const webhookBody = (input: {
  eventId: string;
  type: string;
  createdAt: Date;
  data: Record<string, unknown>;
}): Record<string, unknown> => ({
  id: input.eventId,
  type: input.type,
  createdAt: input.createdAt.toISOString(),
  data: input.data,
});

// ---- Signatures (W2, §5.2) ------------------------------------------------------------------

export const SIGNATURE_HEADER = 'webhook-signature';
/** Receivers refuse a timestamp further than this from their clock (the replay window). */
export const REPLAY_WINDOW_SECONDS = 300;

/** A new endpoint secret: `whsec_` and 32 random bytes. */
export const newWebhookSecret = (): string => `whsec_${randomBytes(32).toString('base64url')}`;

/** HMAC-SHA256 under the secret over `<timestamp>.<body>`, hex. */
export const signPayload = (secret: string, timestamp: number, body: string): string =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

/** `t=<timestamp>,v1=<hex>[,v1=<hex>]`: one signature per secret in use (a rotation's overlap). */
export function signatureHeader(
  secrets: readonly string[],
  timestamp: number,
  body: string,
): string {
  return [`t=${timestamp}`, ...secrets.map((s) => `v1=${signPayload(s, timestamp, body)}`)].join(
    ',',
  );
}

/**
 * What a receiver does (and the tests do): the header's timestamp within the replay window and
 * one of its `v1` signatures equal, in constant time, to ours under the secret.
 */
export function verifySignature(
  header: string,
  secret: string,
  body: string,
  nowSeconds: number,
  windowSeconds = REPLAY_WINDOW_SECONDS,
): boolean {
  const parts = header.split(',').map((p) => p.trim());
  const timestamp = Number(parts.find((p) => p.startsWith('t='))?.slice(2));
  if (!Number.isInteger(timestamp) || Math.abs(nowSeconds - timestamp) > windowSeconds) {
    return false;
  }
  const expected = Buffer.from(signPayload(secret, timestamp, body), 'hex');
  return parts
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const given = Buffer.from(p.slice(3), 'hex');
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
}

// ---- Retries (W3, §5.3) ---------------------------------------------------------------------

/** Attempts before a delivery is dead-lettered (Q6). */
export const MAX_ATTEMPTS = 10;
const FIRST_DELAY_MS = 60_000;
const JITTER = 0.2;

/** The wait after failed attempt `attempt` (1-based): 1 minute doubling, ±20% jitter. */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = FIRST_DELAY_MS * 2 ** Math.max(0, attempt - 1);
  return Math.round(base * (1 - JITTER + 2 * JITTER * random()));
}

/** The bounds `retryDelayMs` stays within, for the schedule's tests and the design's table. */
export const retryBounds = (attempt: number) => {
  const base = FIRST_DELAY_MS * 2 ** Math.max(0, attempt - 1);
  return { min: Math.round(base * (1 - JITTER)), max: Math.round(base * (1 + JITTER)) };
};

/** What a failed attempt leads to: another try after a delay, or the dead-letter list. */
export function afterFailure(
  attempts: number,
  now: Date,
  random: () => number = Math.random,
): { status: 'pending'; nextAttemptAt: Date } | { status: 'dead' } {
  if (attempts >= MAX_ATTEMPTS) return { status: 'dead' };
  return {
    status: 'pending',
    nextAttemptAt: new Date(now.getTime() + retryDelayMs(attempts, random)),
  };
}

// ---- Addresses and URLs (W1) ----------------------------------------------------------------

// Moved to @platform/kernel/addresses so provider adapters share them (adaptability.md §8).
export { isPublicAddress };

export type UrlCheck =
  | { ok: true; url: URL; insecure: boolean }
  | {
      ok: false;
      reason:
        'not_a_url' | 'not_https' | 'credentials' | 'local_host' | 'private_address' | 'too_long';
    };

/**
 * W1 at save time: an `https` URL without credentials whose host is not a local name or a
 * non-public address literal. `insecureHosts` (host:port, development only) may be plain HTTP and
 * local, so the local stack's receiver can be reached.
 */
export function checkWebhookUrl(raw: string, insecureHosts: readonly string[] = []): UrlCheck {
  if (raw.length > 500) return { ok: false, reason: 'too_long' };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'not_a_url' };
  }
  if (url.username || url.password) return { ok: false, reason: 'credentials' };
  if (insecureHosts.includes(url.host.toLowerCase()) && /^https?:$/.test(url.protocol)) {
    return { ok: true, url, insecure: true };
  }
  const problem = publicUrlProblem(url);
  return problem ? { ok: false, reason: problem } : { ok: true, url, insecure: false };
}

/** Words for a refused URL, for the seller. */
export const URL_REFUSALS: Record<Exclude<UrlCheck, { ok: true }>['reason'], string> = {
  not_a_url: 'This is not a web address.',
  not_https: 'Webhooks go only to https addresses.',
  credentials: 'Leave the user name and password out of the address.',
  local_host: 'The address must be a public internet name.',
  private_address: 'The address must not be a private or local network address.',
  too_long: 'The address is longer than 500 characters.',
};
