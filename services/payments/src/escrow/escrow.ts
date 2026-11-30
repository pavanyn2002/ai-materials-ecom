// Bank escrow (docs/design/bank-escrow.md, D11, D25, U7): a project at or above the threshold
// funds each milestone into its sub-account at the escrow bank (deposits.ts); a release pays the
// vendor (its payout) and {Brand}'s share (shares.ts) out of the escrow account; refunds come back
// from the bank. Holds keep every rule they have at the aggregator. This module puts the parts
// together and routes the bank's webhooks.
import type { Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db, Tx } from '@platform/outbox';
import type { Actor } from '../holds/shared';
import type { RefundService } from '../holds/refunds';
import type { KindProviders } from '../provider-instances';
import type { EscrowBankProvider, EscrowEvent } from '../providers/escrow-bank';
import type { PayoutService } from '../releases/payouts';
import type { EscrowGateway } from './custody';
import { createEscrowDeposits } from './deposits';
import { createPlatformShares, SHARE_PREFIX } from './shares';
import { escrowAccountsView } from './views';

export {
  depositMachine,
  type DepositInput,
  type EscrowAccount,
  type EscrowDeposit,
  type PreparedDeposit,
} from './deposits';
export { MAX_SHARE_ATTEMPTS, shareMachine, type PlatformShare } from './shares';

export function createEscrowService(deps: {
  db: Db;
  clock: Clock;
  provider: EscrowBankProvider | undefined;
  /** The escrow bank's instances (adaptability.md §8); unset: the environment's alone. */
  banks?: KindProviders<EscrowBankProvider> | undefined;
  gateway: EscrowGateway;
  refunds: RefundService;
  payouts: PayoutService;
  logger?: Logger | false | undefined;
}) {
  const deposits = createEscrowDeposits(deps);
  const shares = createPlatformShares(deps);
  /** A payout's id from the bank's instruction id (`pay_…` or `pay_…:retryN`). */
  const payoutIdOf = (instructionId: string) => instructionId.split(':')[0];

  return {
    configured: deposits.configured,
    prepareDeposit: deposits.prepareDeposit,
    recordDeposit: deposits.recordDeposit,
    onCredited: deposits.onCredited,
    closeEndedDeposits: deposits.closeEndedDeposits,
    recordShare: shares.recordShare,
    instructShare: shares.instructShare,
    instructSharesOf: shares.instructSharesOf,
    instructPendingShares: shares.instructPendingShares,
    requestShareRetry: shares.requestRetry,
    approveShareRetry: shares.approveRetry,
    rejectShareRetry: shares.rejectRetry,
    /** {Brand}'s shares by status, newest first. */
    shares: shares.list,
    /** Finance's view of every project account (§6). */
    accounts: () => escrowAccountsView(deps.db),

    /** The bank's webhooks (§4), in the webhook's transaction; returns refunds to instruct. */
    async dispatch(tx: Tx, event: EscrowEvent, actor: Actor): Promise<string[]> {
      switch (event.type) {
        case 'escrow.deposit.credited':
          return deposits.onCredited(tx, event, actor);
        case 'escrow.release.settled':
          if (event.instructionId.startsWith(SHARE_PREFIX)) {
            await shares.settleShare(tx, event, actor);
          } else {
            await deps.payouts.settle(
              tx,
              {
                payoutId: payoutIdOf(event.instructionId),
                providerTransferRef: event.providerRef,
                occurredAt: event.occurredAt,
              },
              actor,
            );
          }
          return [];
        case 'escrow.release.failed':
          if (event.instructionId.startsWith(SHARE_PREFIX)) {
            await shares.failShare(tx, event);
          } else {
            await deps.payouts.fail(tx, {
              payoutId: payoutIdOf(event.instructionId),
              providerTransferRef: event.providerRef,
              failureCode: event.failureCode,
            });
          }
          return [];
        case 'escrow.refund.processed':
          await deps.refunds.complete(
            tx,
            {
              refundId: event.instructionId,
              providerRefundRef: event.providerRef,
              occurredAt: event.occurredAt,
            },
            actor,
          );
          return [];
        case 'escrow.refund.failed':
          await deps.refunds.fail(
            tx,
            {
              refundId: event.instructionId,
              providerRefundRef: event.providerRef,
              failureCode: event.failureCode,
            },
            actor,
          );
          return [];
      }
    },
  };
}

export type EscrowService = ReturnType<typeof createEscrowService>;
