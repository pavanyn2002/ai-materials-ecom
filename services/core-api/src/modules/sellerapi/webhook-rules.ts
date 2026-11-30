// Sellers' webhooks' rules (docs/design/seller-api.md §5): which events become which webhook. The
// body, signature (W2), retries (W3) and URL checks (W1) are the shared sender's, in automations
// (editions.md §4.2), and re-exported here for the seller API's callers.
export {
  afterFailure,
  checkWebhookUrl,
  isPublicAddress,
  MAX_ATTEMPTS,
  newWebhookSecret,
  REPLAY_WINDOW_SECONDS,
  retryBounds,
  retryDelayMs,
  SIGNATURE_HEADER,
  signatureHeader,
  signPayload,
  URL_REFUSALS,
  verifySignature,
  webhookBody,
  type UrlCheck,
} from '../automations';

/** The webhook types a seller subscribes to (§5.1), and `ping` for a test send. */
export const WEBHOOK_TYPES = [
  'order.created',
  'order.accepted',
  'order.dispatched',
  'order.delivered',
  'order.cancelled',
  'return.requested',
  'refund.started',
  'payout.released',
  'payout.settled',
  'payout.failed',
] as const;
export type WebhookType = (typeof WEBHOOK_TYPES)[number];

/** The domain events that become webhooks, and whose organisation each names (§5.1). */
const FROM_EVENT: Record<string, { type: WebhookType; seller: 'sellerOrgId' | 'payeeRef' }> = {
  'commerce.seller_order.paid.v1': { type: 'order.created', seller: 'sellerOrgId' },
  'commerce.seller_order.accepted.v1': { type: 'order.accepted', seller: 'sellerOrgId' },
  'commerce.seller_order.dispatched.v1': { type: 'order.dispatched', seller: 'sellerOrgId' },
  'commerce.seller_order.delivered.v1': { type: 'order.delivered', seller: 'sellerOrgId' },
  'commerce.seller_order.cancelled.v1': { type: 'order.cancelled', seller: 'sellerOrgId' },
  'commerce.seller_order.return_requested.v1': {
    type: 'return.requested',
    seller: 'sellerOrgId',
  },
  'commerce.seller_order.refund_started.v1': { type: 'refund.started', seller: 'sellerOrgId' },
  'commerce.seller_order.released.v1': { type: 'payout.released', seller: 'sellerOrgId' },
  'payments.payout.settled.v1': { type: 'payout.settled', seller: 'payeeRef' },
  'payments.payout.failed.v1': { type: 'payout.failed', seller: 'payeeRef' },
};

/** Ids the receiver has no use for: who the customer is, and the seller itself (Q5). */
const LEFT_OUT = new Set(['customerId', 'sellerOrgId', 'payeeRef']);

export interface WebhookFromEvent {
  sellerOrgId: string;
  type: WebhookType;
  data: Record<string, unknown>;
}

/** The webhook a domain event makes, or null when it makes none. */
export function webhookFromEvent(event: {
  type: string;
  data: Record<string, unknown>;
}): WebhookFromEvent | null {
  const rule = FROM_EVENT[event.type];
  if (!rule) return null;
  const sellerOrgId = event.data[rule.seller];
  if (typeof sellerOrgId !== 'string' || !sellerOrgId.startsWith('org_')) return null;
  const data = Object.fromEntries(Object.entries(event.data).filter(([k]) => !LEFT_OUT.has(k)));
  return { sellerOrgId, type: rule.type, data };
}
