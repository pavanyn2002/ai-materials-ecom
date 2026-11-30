// One signed attempt of a webhook (docs/design/seller-api.md W1, W2, §5.3), generalised so that
// sellers' endpoints and the platform's own (automations' `webhook_endpoint` items,
// adaptability.md §6.3, D-ADAPT-11) leave core-api the same way: the URL checked again at send
// (W1), signed with every secret in use (W2), sent through the pinned transport, and the answer or
// the failure's code returned for the caller's log and retry schedule (`afterFailure`).
import { performance } from 'node:perf_hooks';
import { WebhookSendError, type WebhookTransport } from './webhook-transport';
import { checkWebhookUrl, signatureHeader } from './webhook-signing';

const TIMEOUT_MS = 10_000;
const USER_AGENT = 'Marketplace-Webhooks/1';

export interface DeliveryAttempt {
  url: string;
  /** The secrets to sign with: the current, then the previous in its overlap (W2). */
  secrets: readonly string[];
  /** The JSON body, as sent and signed. */
  body: string;
  /** `webhook-id`: kept by every retry and replay, so receivers drop repeats. */
  id: string;
  /** `webhook-event`. */
  type: string;
  now: Date;
  transport: WebhookTransport;
  /** Development only: host:port pairs reachable over plain HTTP. */
  insecureHosts?: readonly string[] | undefined;
  /**
   * A further check on the host (a platform endpoint's allow-list): false refuses the attempt with
   * `host_not_allowed`, before any request.
   */
  hostAllowed?: ((host: string) => boolean) | undefined;
  timeoutMs?: number | undefined;
}

export interface DeliveryOutcome {
  statusCode: number | null;
  snippet: string | null;
  /** Null when the receiver answered 2xx; else `http_<code>` or a failure's code. */
  error: string | null;
  durationMs: number;
}

/** One attempt; never throws for the receiver's sake, so a caller always logs an outcome. */
export async function attemptDelivery(input: DeliveryAttempt): Promise<DeliveryOutcome> {
  const checked = checkWebhookUrl(input.url, input.insecureHosts ?? []);
  const timestamp = Math.floor(input.now.getTime() / 1000);
  const started = performance.now();
  let statusCode: number | null = null;
  let snippet: string | null = null;
  let error: string | null = null;
  if (!checked.ok) {
    error = 'refused_address';
  } else if (input.hostAllowed && !input.hostAllowed(checked.url.hostname.toLowerCase())) {
    error = 'host_not_allowed';
  } else {
    try {
      const answer = await input.transport({
        url: input.url,
        body: input.body,
        timeoutMs: input.timeoutMs ?? TIMEOUT_MS,
        insecure: checked.insecure,
        headers: {
          'content-type': 'application/json',
          'user-agent': USER_AGENT,
          'webhook-id': input.id,
          'webhook-timestamp': String(timestamp),
          'webhook-signature': signatureHeader(input.secrets, timestamp, input.body),
          'webhook-event': input.type,
        },
      });
      statusCode = answer.statusCode;
      snippet = answer.snippet;
      if (statusCode < 200 || statusCode > 299) error = `http_${statusCode}`;
    } catch (failure) {
      error = failure instanceof WebhookSendError ? failure.code : 'connection_failed';
    }
  }
  return {
    statusCode,
    snippet,
    error,
    durationMs: Math.max(0, Math.round(performance.now() - started)),
  };
}
