// Bank escrow's deposits (docs/design/bank-escrow.md EB1–EB3, D11, D25): the project's
// sub-account at the escrow bank, a deposit per milestone opened with its intent, and the bank's
// credit funding the hold (F1 on funds_at_escrow_bank) once the bank has marked the money held.
// A credit in time but processed late is still in time: intents.ts does not expire an intent
// while a credit for it waits to be processed (M2).
// Providers from the console (adaptability.md §8, R3-33): a project's sub-account is opened at the
// escrow bank instance taking new work and keeps it; its deposits, liens and closings stay there.
import { HoldHeldV1, PaymentCapturedV1 } from '@platform/contracts';
import { AppError, newId, stateMachine, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
  escrowAccounts,
  escrowCredits,
  escrowDeposits,
  paymentIntents,
  type EscrowDepositStatus,
} from '../db/schema';
import { ParkedEventError, type RefundService } from '../holds/refunds';
import { audit, lockHold, openBreak, updateHold, type Actor } from '../holds/shared';
import { postEntry } from '../ledger/journal';
import { kindProviders, type KindProviders } from '../provider-instances';
import type { EscrowBankProvider, EscrowEvent } from '../providers/escrow-bank';
import { ProviderUnavailableError } from '../providers/types';
import { escrowCreditEntry } from './flows';

export type EscrowAccount = typeof escrowAccounts.$inferSelect;
export type EscrowDeposit = typeof escrowDeposits.$inferSelect;

/** §5.3: a bank-escrow deposit waits for its credit, then is held, or lapses with its intent. */
export const depositMachine = stateMachine<EscrowDepositStatus>('escrow deposit', {
  awaiting: ['held', 'expired'],
  held: [],
  expired: [],
});

const BATCH = 50;

type Credited = Extract<EscrowEvent, { type: 'escrow.deposit.credited' }>;

export interface DepositInput {
  intentId: string;
  customerRef: string;
  projectRef: string;
  vendorRef: string;
  amountPaise: bigint;
  closeBy: Date;
}

/** What an escrow intent records: the deposit's details as its checkout. */
export interface PreparedDeposit {
  accountId: string;
  providerOrderRef: string;
  checkout: Record<string, unknown>;
}

const notConfigured = () =>
  new AppError(
    'ESCROW_BANK_NOT_CONFIGURED',
    422,
    'Bank escrow is not set up yet; this project cannot be funded until it is.',
  );
const bankDown = () =>
  new AppError('PROVIDER_UNAVAILABLE', 503, 'The escrow bank is briefly unavailable. Retry.');

export function createEscrowDeposits(deps: {
  db: Db;
  clock: Clock;
  provider: EscrowBankProvider | undefined;
  /** The escrow bank's instances (adaptability.md §8); unset: the environment's alone. */
  banks?: KindProviders<EscrowBankProvider> | undefined;
  refunds: RefundService;
}) {
  const { db, clock, provider } = deps;
  const banks = deps.banks ?? kindProviders('escrow_bank', provider, (p) => p.name);
  /** A bank escrow can be funded: the environment's bank, or an instance in force. */
  const configured = () => provider !== undefined || banks.inForce().length > 0;
  /** The bank a project's account is at; one no longer in force is an outage for it. */
  const bankOf = (account: EscrowAccount): EscrowBankProvider => {
    const bank = banks.of(account.providerInstance);
    if (!bank) throw new ProviderUnavailableError('escrow bank');
    return bank;
  };

  async function bankCall<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof ProviderUnavailableError) throw bankDown();
      throw error;
    }
  }

  /** The project's sub-account, opened at the bank the first time a milestone is funded. */
  async function accountFor(input: DepositInput, actor: Actor): Promise<EscrowAccount> {
    const find = async () =>
      (
        await db
          .select()
          .from(escrowAccounts)
          .where(eq(escrowAccounts.projectRef, input.projectRef))
      )[0];
    let account = await find();
    if (!account) {
      // §8: a new project's account goes to the bank instance taking new work, and stays there.
      const at = banks.current({ key: input.projectRef });
      if (!at) throw bankDown();
      const bank = at.provider;
      const { accountRef } = await bankCall(() =>
        bank.openProjectAccount({
          projectRef: input.projectRef,
          customerRef: input.customerRef,
          vendorRef: input.vendorRef,
        }),
      );
      await db.transaction(async (tx) => {
        const [opened] = await tx
          .insert(escrowAccounts)
          .values({
            id: newId('eba'),
            projectRef: input.projectRef,
            customerRef: input.customerRef,
            vendorRef: input.vendorRef,
            provider: bank.name,
            providerInstance: at.instance,
            providerAccountRef: accountRef,
            createdBy: actor.ref,
            createdAt: clock.now(),
          })
          .onConflictDoNothing()
          .returning();
        if (opened) {
          await audit(
            tx,
            actor,
            'escrow_account.opened',
            { type: 'escrow_account', id: opened.id },
            { projectRef: input.projectRef, vendorRef: input.vendorRef },
            clock,
          );
        }
      });
      account = await find();
    }
    // The agreement names its customer and vendor; another pair is another agreement.
    if (
      !account ||
      account.customerRef !== input.customerRef ||
      account.vendorRef !== input.vendorRef
    ) {
      throw new AppError(
        'ESCROW_ACCOUNT_MISMATCH',
        409,
        "This project's escrow account is for another customer or vendor.",
      );
    }
    return account;
  }

  /** The funding credit's hold: the intent paid, the hold held, as a capture does (F1). */
  async function fund(tx: Tx, intent: typeof paymentIntents.$inferSelect, creditRef: string) {
    const now = clock.now();
    await tx
      .update(paymentIntents)
      .set({
        status: 'captured',
        capturedPaise: intent.amountPaise,
        providerPaymentRef: creditRef,
        method: 'bank_escrow',
        paidPaise: intent.amountPaise,
        capturedAt: now,
        updatedAt: now,
      })
      .where(eq(paymentIntents.id, intent.id));
    const hold = await lockHold(tx, intent.holdId);
    await updateHold(
      tx,
      hold,
      { status: 'held', amountPaise: intent.amountPaise, heldAt: now },
      clock,
    );
    await enqueueEvent(
      tx,
      PaymentCapturedV1,
      {
        data: {
          intentId: intent.id,
          holdId: hold.id,
          customerRef: hold.customerRef,
          purpose: hold.purpose,
          purposeRef: hold.purposeRef,
          amountPaise: intent.amountPaise.toString(),
        },
        producer: 'payments',
      },
      clock,
    );
    await enqueueEvent(
      tx,
      HoldHeldV1,
      {
        data: { holdId: hold.id, purpose: hold.purpose, purposeRef: hold.purposeRef },
        producer: 'payments',
      },
      clock,
    );
  }

  const service = {
    /** Whether a bank is configured; without one, escrow intents are refused. */
    configured,

    /**
     * The deposit for one milestone (EB2): the project's sub-account (opened the first time) and a
     * deposit at the bank for this intent alone, before the intent's transaction.
     */
    async prepareDeposit(input: DepositInput, actor: Actor): Promise<PreparedDeposit> {
      if (!configured()) throw notConfigured();
      const account = await accountFor(input, actor);
      const details = await bankCall(() =>
        bankOf(account).openDeposit({
          accountRef: account.providerAccountRef,
          depositId: input.intentId,
          amountPaise: input.amountPaise,
          closeBy: input.closeBy,
        }),
      );
      return {
        accountId: account.id,
        providerOrderRef: details.providerDepositRef,
        checkout: {
          kind: 'bank_escrow',
          bankName: details.bankName,
          beneficiaryName: details.beneficiaryName,
          accountNumber: details.accountNumber,
          ifsc: details.ifsc,
          reference: details.reference,
          amountPaise: input.amountPaise.toString(),
          closesAt: input.closeBy.toISOString(),
        },
      };
    },

    /** The deposit's row, in the intent's transaction. */
    async recordDeposit(
      tx: Tx,
      input: { intentId: string; holdId: string; accountId: string },
      actor: Actor,
    ): Promise<void> {
      const now = clock.now();
      await tx.insert(escrowDeposits).values({
        ...input,
        status: 'awaiting',
        createdAt: now,
        updatedAt: now,
      });
      await audit(
        tx,
        actor,
        'escrow_deposit.opened',
        { type: 'escrow_deposit', id: input.intentId },
        { holdId: input.holdId, accountId: input.accountId },
        clock,
      );
    },

    /**
     * A credit to a deposit (EB2, EB3): F1 on funds_at_escrow_bank for what arrived. While the
     * intent is open, a credit of at least its amount funds the hold once the bank has marked
     * that much held, and the excess goes back; a short one goes back whole (the customer sends
     * the amount in one transfer, as for bank transfers); a late one goes back with a break.
     * Returns the refunds to instruct after the commit.
     */
    async onCredited(tx: Tx, event: Credited, actor: Actor): Promise<string[]> {
      const [intent] = await tx
        .select()
        .from(paymentIntents)
        .where(eq(paymentIntents.providerOrderRef, event.providerDepositRef))
        .for('update');
      if (!intent) {
        throw new ParkedEventError(`No escrow deposit ${event.providerDepositRef} yet.`);
      }
      const [seen] = await tx
        .select({ id: escrowCredits.id })
        .from(escrowCredits)
        .where(eq(escrowCredits.providerCreditRef, event.providerCreditRef));
      if (seen) return [];
      const [deposit] = await tx
        .select()
        .from(escrowDeposits)
        .where(eq(escrowDeposits.intentId, intent.id))
        .for('update');
      if (!deposit) throw new ParkedEventError(`No escrow deposit for ${intent.id} yet.`);
      const amount = BigInt(event.amountPaise);
      const at = event.occurredAt ? new Date(event.occurredAt) : clock.now();
      const creditedAt = Number.isNaN(at.getTime()) ? clock.now() : at;
      const entry = await postEntry(
        tx,
        escrowCreditEntry({
          intentId: intent.id,
          customerRef: intent.customerRef,
          providerCreditRef: event.providerCreditRef,
          amountPaise: amount,
          creditedAt,
          createdBy: actor.ref,
        }),
        clock,
      );
      const open = intent.status === 'created';
      const funds = open && amount >= intent.amountPaise;
      const applied = funds ? intent.amountPaise : 0n;
      await tx.insert(escrowCredits).values({
        id: newId('ebc'),
        intentId: intent.id,
        providerCreditRef: event.providerCreditRef,
        amountPaise: amount,
        appliedPaise: applied,
        entryId: entry.id,
        creditedAt,
        receivedAt: clock.now(),
      });
      const giveBack = (amountPaise: bigint, reason: string) =>
        deps.refunds.refundExcess(
          tx,
          {
            holdId: intent.holdId,
            customerRef: intent.customerRef,
            providerPaymentRef: event.providerCreditRef,
            amountPaise,
            reason,
          },
          actor,
        );
      if (!open) {
        const kind = intent.status === 'captured' ? 'DUPLICATE_PAYMENT' : 'LATE_PAYMENT';
        await openBreak(
          tx,
          {
            kind,
            amountPaise: amount,
            holdId: intent.holdId,
            ledgerRef: entry.id,
            providerRef: event.providerCreditRef,
            note: `Escrow bank: a credit to a ${intent.status} deposit; refunded automatically.`,
          },
          clock,
        );
        const refund = await giveBack(
          amount,
          kind === 'DUPLICATE_PAYMENT' ? 'duplicate_payment' : 'late_payment',
        );
        return [refund.id];
      }
      if (!funds) {
        const refund = await giveBack(amount, 'bank_escrow_short');
        await tx
          .update(paymentIntents)
          .set({ lastFailureCode: 'bank_escrow_short', updatedAt: clock.now() })
          .where(eq(paymentIntents.id, intent.id));
        return [refund.id];
      }
      // Hold: the bank marks the milestone's money held before the books say it is (EB3). A bank
      // that cannot answer parks the credit, which is retried; nothing is half-recorded.
      const [account] = await tx
        .select()
        .from(escrowAccounts)
        .where(eq(escrowAccounts.id, deposit.accountId));
      if (!account) throw new ProviderUnavailableError('escrow hold');
      const { providerHoldRef } = await bankOf(account).holdFunds({
        accountRef: account.providerAccountRef,
        providerCreditRef: event.providerCreditRef,
        amountPaise: intent.amountPaise,
        holdRef: intent.holdId,
      });
      await fund(tx, intent, event.providerCreditRef);
      depositMachine.assert(deposit.status, 'held');
      await tx
        .update(escrowDeposits)
        .set({ status: 'held', providerHoldRef, heldAt: clock.now(), updatedAt: clock.now() })
        .where(eq(escrowDeposits.intentId, intent.id));
      await audit(
        tx,
        actor,
        'escrow_deposit.held',
        { type: 'escrow_deposit', id: intent.id },
        { holdId: intent.holdId, providerHoldRef, amountPaise: intent.amountPaise.toString() },
        clock,
      );
      if (applied < amount) return [(await giveBack(amount - applied, 'bank_escrow_excess')).id];
      return [];
    },
    /** Closes deposits that ended (paid or lapsed) at the bank, and marks lapsed ones expired. */
    async closeEndedDeposits(): Promise<number> {
      if (!configured()) return 0;
      const ended = await db
        .select({ deposit: escrowDeposits, intent: paymentIntents, account: escrowAccounts })
        .from(escrowDeposits)
        .innerJoin(paymentIntents, eq(paymentIntents.id, escrowDeposits.intentId))
        .innerJoin(escrowAccounts, eq(escrowAccounts.id, escrowDeposits.accountId))
        .where(
          and(
            isNull(escrowDeposits.closedAt),
            inArray(paymentIntents.status, ['captured', 'expired']),
          ),
        )
        .orderBy(asc(escrowDeposits.updatedAt))
        .limit(BATCH);
      let closed = 0;
      for (const { deposit, intent, account } of ended) {
        let ok = true;
        try {
          await bankOf(account).closeDeposit(intent.providerOrderRef);
        } catch {
          ok = false;
        }
        await db.transaction(async (tx) => {
          const lapsed = intent.status === 'expired' && deposit.status === 'awaiting';
          if (lapsed) depositMachine.assert(deposit.status, 'expired');
          await tx
            .update(escrowDeposits)
            .set({
              ...(lapsed ? { status: 'expired' as const } : {}),
              ...(ok ? { closedAt: clock.now() } : {}),
              updatedAt: clock.now(),
            })
            .where(eq(escrowDeposits.intentId, deposit.intentId));
          if (lapsed) {
            await audit(
              tx,
              { ref: 'svc_payments', type: 'system', permissions: [] },
              'escrow_deposit.expired',
              { type: 'escrow_deposit', id: deposit.intentId },
              null,
              clock,
            );
          }
        });
        if (ok) closed += 1;
      }
      return closed;
    },
  };
  return service;
}

export type EscrowDeposits = ReturnType<typeof createEscrowDeposits>;
