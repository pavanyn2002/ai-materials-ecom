// Where a hold's money sits (docs/design/bank-escrow.md EB1): the aggregator's escrow, or a
// project's sub-account at the escrow bank. Refunds and payouts ask the bank instead of the
// aggregator for escrow holds, and their settled entries leave `funds_at_escrow_bank`. Everything
// else about a hold (its states, disputes, auto-release, breakdowns) is the same on both.
// Providers from the console (adaptability.md §8, R3-33): an escrow hold's refund and release go
// to the bank instance its project account is at, never another.
import { AppError } from '@platform/kernel';
import { staticProviderSet, type ProviderSet } from '@platform/kernel/providers';
import type { Db, Tx } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { escrowAccounts, escrowDeposits, holds, type HoldCustody } from '../db/schema';
import type { CustodyLeg } from '../holds/flows';
import type { EscrowBankProvider, EscrowPayee } from '../providers/escrow-bank';
import { ProviderUnavailableError } from '../providers/types';

/** The ledger account a settled movement leaves; a supplier-credit hold has none (it posts nothing). */
export const CUSTODY_ACCOUNT = {
  pa: 'funds_at_pa',
  escrow_bank: 'funds_at_escrow_bank',
} as const satisfies Record<Exclude<HoldCustody, 'supplier_credit'>, string>;

/** A hold's custody and, for an escrow hold, the project sub-account it sits in. */
export interface Place {
  custody: HoldCustody;
  accountId: string | null;
  accountRef: string | null;
  /** The bank instance the sub-account is at (§8); null: the environment's bank. */
  instance?: string | null | undefined;
}

export async function placeOf(exec: Db | Tx, holdId: string): Promise<Place> {
  const [row] = await exec
    .select({
      custody: holds.custody,
      accountId: escrowAccounts.id,
      accountRef: escrowAccounts.providerAccountRef,
      instance: escrowAccounts.providerInstance,
    })
    .from(holds)
    .leftJoin(escrowDeposits, eq(escrowDeposits.holdId, holds.id))
    .leftJoin(escrowAccounts, eq(escrowAccounts.id, escrowDeposits.accountId))
    .where(eq(holds.id, holdId));
  if (!row) throw new AppError('NOT_FOUND', 404, 'Hold not found.');
  return {
    custody: row.custody,
    accountId: row.accountId,
    accountRef: row.accountRef,
    instance: row.instance,
  };
}

/** The account a settled movement of this hold leaves, at the bank's own time for escrow. */
export async function legOf(
  exec: Db | Tx,
  holdId: string,
  occurredAt?: string | undefined,
): Promise<CustodyLeg> {
  const { custody } = await placeOf(exec, holdId);
  if (custody !== 'escrow_bank') return {};
  const at = occurredAt ? new Date(occurredAt) : undefined;
  return {
    account: CUSTODY_ACCOUNT.escrow_bank,
    ...(at && !Number.isNaN(at.getTime()) ? { effectiveAt: at } : {}),
  };
}

/**
 * The escrow bank as refunds and payouts call it for escrow holds: the environment's bank, or its
 * instances (§8) with that bank as their default.
 */
export function createEscrowGateway(
  provider: EscrowBankProvider | undefined,
  banks: ProviderSet<EscrowBankProvider> = staticProviderSet('escrow_bank', provider),
) {
  const bankFor = (place: Place, operation: string) => {
    // Unconfigured, an escrow hold without its account, or its bank instance no longer in force:
    // retried by the sweeps, never paid through the aggregator or another bank instead.
    const bank = banks.of(place.instance);
    if (!bank || !place.accountRef) throw new ProviderUnavailableError(operation);
    return { bank, accountRef: place.accountRef };
  };
  return {
    /** The provider name escrow payouts are recorded under. */
    name: provider?.name ?? 'escrow_bank',
    provider,
    async refund(
      place: Place,
      input: { holdId: string; refundId: string; providerCreditRef: string; amountPaise: bigint },
    ): Promise<string> {
      const { bank, accountRef } = bankFor(place, 'escrow refund');
      const { providerRef } = await bank.instructRefund({
        accountRef,
        holdRef: input.holdId,
        instructionId: input.refundId,
        providerCreditRef: input.providerCreditRef,
        amountPaise: input.amountPaise,
      });
      return providerRef;
    },
    async release(
      place: Place,
      input: { holdId: string; instructionId: string; amountPaise: bigint; payee: EscrowPayee },
    ): Promise<string> {
      const { bank, accountRef } = bankFor(place, 'escrow release');
      const { providerRef } = await bank.instructRelease({
        accountRef,
        holdRef: input.holdId,
        instructionId: input.instructionId,
        amountPaise: input.amountPaise,
        payee: input.payee,
      });
      return providerRef;
    },
  };
}

export type EscrowGateway = ReturnType<typeof createEscrowGateway>;
