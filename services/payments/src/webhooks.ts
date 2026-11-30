// Aggregator webhooks (payments-ledger.md §6, §9, §10): verify, store, then process. Storing
// first means nothing is lost; duplicates are dropped by the unique event id; events that refer
// to something not recorded yet are parked and retried by the sweep.
// Providers from the console (adaptability.md §8, R3-33): `/v1/webhooks/<name>` takes an
// aggregator or escrow bank instance's name, or the environment's provider's name as before. Each
// is verified with that instance's own secret and acts only on that instance's records: an event
// about a record another instance holds is stored and not acted on.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { INSTANCE_KEY, type Selected } from '@platform/kernel/providers';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, isNull, lt, type SQL } from 'drizzle-orm';
import type { BillingService } from './billing/subscriptions';
import {
  escrowAccounts,
  escrowDeposits,
  escrowPlatformShares,
  holds,
  paymentIntents,
  paymentLinks,
  payouts,
  providerEvents,
  refunds,
  subMerchants,
} from './db/schema';
import type { EscrowService } from './escrow/escrow';
import { SHARE_PREFIX } from './escrow/shares';
import type { CaptureHandlers } from './holds/capture';
import type { LinkService } from './holds/links';
import type { RefundService } from './holds/refunds';
import type { Actor } from './holds/shared';
import { kindProviders, type KindProviders } from './provider-instances';
import {
  isEscrowEvent,
  type EscrowBankProvider,
  type EscrowEvent,
  type VerifiedEscrowWebhook,
} from './providers/escrow-bank';
import type { PaymentProvider, ProviderEvent, VerifiedWebhook } from './providers/types';
import type { PayoutService } from './releases/payouts';
import type { SubMerchantService } from './releases/submerchants';

const SWEEP_BATCH = 50;
/** Parked events are retried this many times (about 15 minutes at the sweep rate), then alarmed. */
export const MAX_EVENT_ATTEMPTS = 30;

export type WebhookOutcome = 'processed' | 'duplicate' | 'parked';

export interface WebhookDeps {
  db: Db;
  clock: Clock;
  provider: PaymentProvider;
  /** The aggregator's instances (adaptability.md §8); unset: the environment's alone. */
  providers?: KindProviders<PaymentProvider> | undefined;
  capture: CaptureHandlers;
  refunds: RefundService;
  payouts: PayoutService;
  subMerchants: SubMerchantService;
  links: LinkService;
  /** The Pro subscription's charges and states (pro-subscription.md §5). */
  billing: Pick<BillingService, 'onEvent'>;
  /**
   * The escrow bank's webhooks (bank-escrow.md §3), stored and swept with the aggregator's: the
   * environment's bank, or its instances (`banks`, §8) over it.
   */
  escrow?:
    | {
        provider?: EscrowBankProvider | undefined;
        banks?: KindProviders<EscrowBankProvider> | undefined;
        service: Pick<EscrowService, 'dispatch'>;
      }
    | undefined;
  logger?: Logger | false | undefined;
}

/** Where a stored event came from: an aggregator or a bank, and which instance (null: default). */
interface Source {
  bank: boolean;
  instance: string | null;
}

type Verified = VerifiedWebhook | VerifiedEscrowWebhook;

/** One provider that may sign at a webhook path, with its own secret (§8). */
interface Signer extends Source {
  verify(rawBody: Buffer, headers: Record<string, unknown>, now: Date): Verified;
}

/**
 * §8: the instance holding the record an aggregator's event is about; null for the environment's,
 * undefined when the record is not here (yet), and so no one's to refuse.
 */
async function aggregatorInstanceOf(
  tx: Tx,
  event: ProviderEvent,
): Promise<string | null | undefined> {
  const intentOf = async (ref: string) => {
    const [row] = await tx
      .select({ instance: paymentIntents.providerInstance })
      .from(paymentIntents)
      .where(eq(paymentIntents.providerOrderRef, ref));
    return row ? row.instance : undefined;
  };
  switch (event.type) {
    case 'payment.captured':
    case 'payment.failed':
      return intentOf(event.providerOrderRef);
    case 'virtual_account.credited':
      return intentOf(event.providerVaRef);
    // The record the handler acts on, found as it finds it: by our id first, then by the
    // provider's ref (refunds.ts, payouts.ts). Never "either", which could check one record and
    // let the handler act on another (R3-33 review).
    case 'refund.processed':
    case 'refund.failed': {
      const refundOn = async (where: SQL) => {
        const [row] = await tx
          .select({ instance: paymentIntents.providerInstance })
          .from(refunds)
          .innerJoin(holds, eq(holds.id, refunds.holdId))
          .innerJoin(paymentIntents, eq(paymentIntents.id, holds.paymentIntentId))
          .where(where);
        return row ? row.instance : undefined;
      };
      const byId = event.refundId ? await refundOn(eq(refunds.id, event.refundId)) : undefined;
      return byId !== undefined
        ? byId
        : refundOn(eq(refunds.providerRefundRef, event.providerRefundRef));
    }
    case 'transfer.settled':
    case 'transfer.failed': {
      const payoutOn = async (where: SQL) => {
        const [row] = await tx
          .select({ instance: paymentIntents.providerInstance })
          .from(payouts)
          .innerJoin(holds, eq(holds.id, payouts.holdId))
          .innerJoin(paymentIntents, eq(paymentIntents.id, holds.paymentIntentId))
          .where(where);
        return row ? row.instance : undefined;
      };
      const byId = event.payoutId ? await payoutOn(eq(payouts.id, event.payoutId)) : undefined;
      return byId !== undefined
        ? byId
        : payoutOn(eq(payouts.providerTransferRef, event.providerTransferRef));
    }
    case 'submerchant.updated': {
      const [row] = await tx
        .select({ instance: subMerchants.providerInstance })
        .from(subMerchants)
        .where(eq(subMerchants.providerAccountRef, event.providerAccountRef));
      return row ? row.instance : undefined;
    }
    case 'payment_link.paid': {
      const [row] = await tx
        .select({ instance: paymentLinks.providerInstance })
        .from(paymentLinks)
        .where(eq(paymentLinks.providerLinkRef, event.providerLinkRef));
      return row ? row.instance : undefined;
    }
    // The Pro subscription is the environment's aggregator's (pro-subscription.md).
    case 'subscription.authenticated':
    case 'subscription.charged':
    case 'subscription.halted':
    case 'subscription.cancelled':
      return null;
    default:
      return undefined;
  }
}

/** §8: the bank instance of the project account an escrow event is about (as above). */
async function bankInstanceOf(tx: Tx, event: EscrowEvent): Promise<string | null | undefined> {
  const accountOfHold = async (holdId: string | undefined) => {
    if (!holdId) return undefined;
    const [row] = await tx
      .select({ instance: escrowAccounts.providerInstance })
      .from(escrowDeposits)
      .innerJoin(escrowAccounts, eq(escrowAccounts.id, escrowDeposits.accountId))
      .where(eq(escrowDeposits.holdId, holdId));
    return row ? row.instance : undefined;
  };
  switch (event.type) {
    case 'escrow.deposit.credited': {
      const [row] = await tx
        .select({ instance: escrowAccounts.providerInstance })
        .from(paymentIntents)
        .innerJoin(escrowDeposits, eq(escrowDeposits.intentId, paymentIntents.id))
        .innerJoin(escrowAccounts, eq(escrowAccounts.id, escrowDeposits.accountId))
        .where(eq(paymentIntents.providerOrderRef, event.providerDepositRef));
      return row ? row.instance : undefined;
    }
    case 'escrow.release.settled':
    case 'escrow.release.failed': {
      if (event.instructionId.startsWith(SHARE_PREFIX)) {
        const [row] = await tx
          .select({ instance: escrowAccounts.providerInstance })
          .from(escrowPlatformShares)
          .innerJoin(escrowAccounts, eq(escrowAccounts.id, escrowPlatformShares.accountId))
          .where(eq(escrowPlatformShares.id, event.instructionId));
        return row ? row.instance : undefined;
      }
      const [payout] = await tx
        .select({ holdId: payouts.holdId })
        .from(payouts)
        .where(eq(payouts.id, event.instructionId.split(':')[0] ?? ''));
      return accountOfHold(payout?.holdId);
    }
    case 'escrow.refund.processed':
    case 'escrow.refund.failed': {
      const [refund] = await tx
        .select({ holdId: refunds.holdId })
        .from(refunds)
        .where(eq(refunds.id, event.instructionId));
      return accountOfHold(refund?.holdId);
    }
  }
}

export function createWebhookService(deps: WebhookDeps) {
  const { db, clock, provider } = deps;
  const providers = deps.providers ?? kindProviders('payments', provider, (p) => p.name);
  const banks =
    deps.escrow?.banks ??
    kindProviders('escrow_bank', deps.escrow?.provider, (p: EscrowBankProvider) => p.name);
  const actorOf = (name: string): Actor => ({
    ref: `provider:${name}`,
    type: 'system',
    permissions: [],
  });
  const actor = actorOf(provider.name);

  /**
   * Who may sign webhooks at `/v1/webhooks/<name>` (§8): the aggregator's and the bank's instance
   * of that name, and the environment's aggregator and bank by their names, the instance first.
   */
  function signersAt(name: string): Signer[] {
    const signers: Signer[] = [];
    const add = (bank: boolean, at: Selected<{ verifyWebhook: Signer['verify'] }> | null) => {
      if (!at) return;
      const { provider: signer } = at;
      signers.push({
        bank,
        instance: at.instance,
        verify: (rawBody, headers, now) => signer.verifyWebhook(rawBody, headers, now),
      });
    };
    const pa = providers.webhook(name);
    add(false, pa);
    // The kernel answers with the instance when one has the environment's provider's name.
    if (pa?.instance && providers.fallback?.name === name) {
      add(false, { instance: null, provider: providers.fallback });
    }
    if (deps.escrow) {
      const bank = banks.webhook(name);
      add(true, bank);
      if (bank?.instance && banks.fallback?.name === name) {
        add(true, { instance: null, provider: banks.fallback });
      }
    }
    return signers;
  }

  /** What a stored event's `provider` says of its source: an instance's key, else a name. */
  function sourceOf(from: string): Source {
    const key = INSTANCE_KEY.exec(from);
    if (key) return { bank: key[1] === 'escrow_bank', instance: from };
    return { bank: banks.fallback !== undefined && from === banks.fallback.name, instance: null };
  }

  async function dispatch(
    tx: Tx,
    event: ProviderEvent | EscrowEvent,
    from: string,
  ): Promise<string[]> {
    const source = sourceOf(from);
    // The bank's webhooks reach only the bank's handlers: one that is not escrow-shaped does
    // nothing, never an aggregator's handler (L1).
    if (source.bank) {
      if (!deps.escrow || !isEscrowEvent(event)) return [];
      if (!own(source, await bankInstanceOf(tx, event), event.type)) return [];
      return deps.escrow.service.dispatch(tx, event, actorOf(from));
    }
    // Only the escrow bank's own (verified) webhooks carry its events.
    if (isEscrowEvent(event)) return [];
    if (!own(source, await aggregatorInstanceOf(tx, event), event.type)) return [];
    switch (event.type) {
      case 'payment.captured':
        return deps.capture.onCaptured(tx, event, actor);
      case 'payment.failed':
        await deps.capture.onPaymentFailed(tx, event);
        return [];
      case 'refund.processed':
        await deps.refunds.complete(tx, event, actor);
        return [];
      case 'refund.failed':
        await deps.refunds.fail(tx, event, actor);
        return [];
      case 'transfer.settled':
        await deps.payouts.settle(tx, event, actor);
        return [];
      case 'transfer.failed':
        await deps.payouts.fail(tx, event);
        return [];
      case 'submerchant.updated':
        await deps.subMerchants.onUpdated(tx, event);
        return [];
      case 'payment_link.paid':
        return deps.links.onPaid(tx, event, actor);
      case 'virtual_account.credited':
        return deps.capture.onCredited(tx, event, actor);
      case 'subscription.authenticated':
      case 'subscription.charged':
      case 'subscription.halted':
      case 'subscription.cancelled':
        await deps.billing.onEvent(tx, event, actor);
        return [];
      case 'ignored':
        return [];
    }
  }

  /**
   * §8: whether the record is the source's (or not here yet). Another instance's record is left
   * alone, the event stored as received, and the mismatch logged by ids only.
   */
  function own(source: Source, holder: string | null | undefined, type: string): boolean {
    if (holder === undefined || holder === source.instance) return true;
    if (deps.logger) {
      deps.logger.warn(
        { from: source.instance ?? 'default', holder: holder ?? 'default', type },
        'webhook about another provider instance’s record ignored',
      );
    }
    return false;
  }

  async function processOne(id: string): Promise<WebhookOutcome> {
    let followUps: string[] = [];
    try {
      const handled = await db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(providerEvents)
          .where(and(eq(providerEvents.id, id), isNull(providerEvents.processedAt)))
          .for('update', { skipLocked: true });
        if (!row) return false;
        followUps = await dispatch(tx, row.event as ProviderEvent | EscrowEvent, row.provider);
        await tx
          .update(providerEvents)
          .set({ processedAt: clock.now(), attempts: row.attempts + 1, processingError: null })
          .where(eq(providerEvents.id, id));
        return true;
      });
      if (!handled) return 'duplicate';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const [row] = await db
        .select({ attempts: providerEvents.attempts })
        .from(providerEvents)
        .where(eq(providerEvents.id, id));
      const attempts = (row?.attempts ?? 0) + 1;
      await db
        .update(providerEvents)
        .set({ attempts, processingError: message })
        .where(eq(providerEvents.id, id));
      if (attempts >= MAX_EVENT_ATTEMPTS && deps.logger) {
        deps.logger.error({ providerEventId: id, err: error }, 'webhook parked too long');
      }
      return 'parked';
    }
    // Refund instructions call the aggregator, so they run after the commit.
    for (const refundId of followUps) await deps.refunds.instruct(refundId);
    return 'processed';
  }

  return {
    async receive(
      providerName: string,
      rawBody: Buffer,
      headers: Record<string, unknown>,
    ): Promise<WebhookOutcome> {
      // §8: who may sign at this path: an aggregator's or a bank's instance by its name, and the
      // environment's aggregator or bank by its name. Each checks with its own secret and the one
      // whose signature fits is the source, so an instance named as the environment's provider is
      // (`payments:razorpay` beside PAYMENTS_PROVIDER=razorpay) never takes the environment's
      // webhooks from it, nor one kind's instance another's of the same name.
      const signers = signersAt(providerName);
      if (signers.length === 0) {
        throw new AppError('NOT_FOUND', 404, 'Unknown payment provider.');
      }
      let refusal: string | undefined;
      let signed: { signer: Signer; verified: Extract<Verified, { valid: true }> } | undefined;
      for (const signer of signers) {
        const verified = signer.verify(rawBody, headers, clock.now());
        if (verified.valid) {
          signed = { signer, verified };
          break;
        }
        refusal ??= verified.reason;
      }
      if (!signed) {
        throw new AppError('WEBHOOK_SIGNATURE_INVALID', 401, 'Webhook signature check failed.', {
          reason: refusal,
        });
      }
      const { signer, verified } = signed;
      const fromBank = signer.bank;
      // Stored under the instance's key, or the environment's provider's name as before.
      const source = signer.instance ?? providerName;
      // The aggregator never speaks for the bank: an escrow-shaped event from it is ignored.
      const event: Record<string, unknown> =
        verified.event === null || (!fromBank && isEscrowEvent(verified.event))
          ? { type: 'ignored', rawType: verified.rawType }
          : (verified.event as Record<string, unknown>);
      const [stored] = await db
        .insert(providerEvents)
        .values({
          id: newId('pe'),
          provider: source,
          providerEventId: verified.eventId,
          eventType: verified.rawType,
          event,
          payload: verified.payload,
          receivedAt: clock.now(),
        })
        .onConflictDoNothing()
        .returning({ id: providerEvents.id });
      if (!stored) return 'duplicate';
      return processOne(stored.id);
    },

    /** Retries parked events oldest first; returns how many it processed. */
    async processPending(): Promise<number> {
      const pending = await db
        .select({ id: providerEvents.id })
        .from(providerEvents)
        .where(
          and(isNull(providerEvents.processedAt), lt(providerEvents.attempts, MAX_EVENT_ATTEMPTS)),
        )
        .orderBy(asc(providerEvents.receivedAt))
        .limit(SWEEP_BATCH);
      let processed = 0;
      for (const { id } of pending) {
        if ((await processOne(id)) === 'processed') processed += 1;
      }
      return processed;
    },
  };
}

export type WebhookService = ReturnType<typeof createWebhookService>;
