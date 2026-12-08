// A demo install on the mock aggregator (config's MOCK_AUTO_CONFIRM). The real aggregator tells
// Payments when a transfer settled and a refund reached the customer; the mock says so only when a
// script tells it to, so on a demo a payout stayed "sent" and a split's refund never finished,
// which holds back the vendor's part. With the switch on, the jobs ask the mock to announce what it
// was instructed to do. Each announcement is the mock's own signed webhook through the public
// path (`webhooks.receive`), so nothing here moves money by another road. Off by default; the
// mock itself is refused in production.
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { payouts, refunds } from './db/schema';
import { MockProvider } from './providers/mock';
import type { PaymentProvider } from './providers/types';
import type { WebhookService } from './webhooks';

/** Announcements in one run of the jobs; the rest wait for the next. */
const BATCH = 50;

export function createMockConfirmer(deps: {
  db: Db;
  clock: Clock;
  provider: PaymentProvider;
  webhooks: Pick<WebhookService, 'receive'>;
  enabled: boolean;
}) {
  const { db, clock, provider, webhooks } = deps;
  return {
    /** Settles instructed payouts and completes instructed refunds at the mock; returns how many. */
    async confirmInstructed(): Promise<number> {
      if (!deps.enabled || !(provider instanceof MockProvider)) return 0;
      const announce = async (event: Parameters<MockProvider['webhook']>[0], eventId: string) => {
        const { body, headers } = provider.webhook(event, { eventId, at: clock.now() });
        return (await webhooks.receive(provider.name, Buffer.from(body), headers)) === 'processed';
      };
      let confirmed = 0;
      const sent = await db
        .select({ id: payouts.id, ref: payouts.providerTransferRef })
        .from(payouts)
        .where(and(eq(payouts.status, 'instructed'), isNotNull(payouts.providerTransferRef)))
        .orderBy(asc(payouts.createdAt))
        .limit(BATCH);
      for (const { id, ref } of sent) {
        if (!ref) continue;
        const event = { type: 'transfer.settled' as const, providerTransferRef: ref, payoutId: id };
        // One announcement per transfer: a rerun is a duplicate the webhook path drops.
        if (await announce(event, `evt_auto_${ref}`)) confirmed += 1;
      }
      const asked = await db
        .select({ id: refunds.id, ref: refunds.providerRefundRef })
        .from(refunds)
        .where(and(eq(refunds.status, 'instructed'), isNotNull(refunds.providerRefundRef)))
        .orderBy(asc(refunds.createdAt))
        .limit(BATCH);
      for (const { id, ref } of asked) {
        if (!ref) continue;
        const event = { type: 'refund.processed' as const, providerRefundRef: ref, refundId: id };
        if (await announce(event, `evt_auto_${ref}`)) confirmed += 1;
      }
      return confirmed;
    },
  };
}
