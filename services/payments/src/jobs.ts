// Background sweeps (payments-ledger.md §9) that run inside the service until `services/workers`
// exists: expire unpaid intents, auto-release due holds, retry refund and payout instructions,
// retry parked webhooks, and import yesterday's settlement report and reconcile after 06:30 IST.
import { runUntilAborted, type Stoppable } from '@platform/outbox';
import type { PaymentServices } from './services';

export async function runJobsOnce(services: PaymentServices): Promise<number> {
  // First (adaptability.md §8, D41): which aggregator instances may take intents in this run.
  await services.readiness.check();
  const expired = await services.intents.expireDue();
  const closed = await services.intents.closeVirtualAccounts();
  const released = await services.releases.releaseDue();
  const refunded = await services.refunds.instructPending();
  const paid = await services.payouts.instructPending();
  // Bank escrow (bank-escrow.md §9): {Brand}'s shares, and deposits that ended closed at the bank.
  const shared = await services.escrow.instructPendingShares();
  const closedDeposits = await services.escrow.closeEndedDeposits();
  // A demo's mock aggregator says what it did (MOCK_AUTO_CONFIRM); 0 everywhere else.
  const confirmed = await services.mockConfirms.confirmInstructed();
  const processed = await services.webhooks.processPending();
  // E-invoices first (adaptability.md §4.4): a document registered now gets its PDF in this run.
  const einvoiced = await services.einvoices.processPending();
  const documents = await services.invoiceDocuments();
  // Last: an aggregator outage here must not hold up the sweeps above.
  const daily = await services.reconciliation.dailyIfDue();
  const statements = await services.escrowStatements.dailyIfDue();
  return (
    expired +
    closed +
    released +
    refunded +
    paid +
    shared +
    closedDeposits +
    confirmed +
    processed +
    einvoiced +
    documents +
    daily +
    statements
  );
}

export function startPaymentJobs(options: {
  services: PaymentServices;
  intervalMs: number;
  onError: (error: unknown) => void;
}): Stoppable {
  const controller = new AbortController();
  const running = runUntilAborted({
    signal: controller.signal,
    work: () => runJobsOnce(options.services),
    onError: options.onError,
    idleMs: options.intervalMs,
  });
  return {
    async stop() {
      controller.abort();
      await running;
    },
  };
}
