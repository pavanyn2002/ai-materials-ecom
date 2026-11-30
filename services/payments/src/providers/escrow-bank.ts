// Bank escrow for large projects (decision D11, D25; docs/design/bank-escrow.md). A project at or
// above the threshold funds its milestones into a sub-account of an escrow account at a bank,
// opened under a tripartite agreement (customer, vendor, the bank as escrow agent), instead of a
// hold at the payment aggregator. The ledger posts to `funds_at_escrow_bank`; holds, releases,
// refunds and disputes keep their rules. Adapters translate one bank's (or escrow trustee's) API
// and webhooks into these provider-neutral shapes; the mock is `escrow-bank-mock.ts`.
import { z } from 'zod';

/** A webhook from the bank, parsed into what the ledger acts on. Amounts are paise strings. */
export type EscrowEvent =
  /** Money reached a deposit opened for one milestone (EB2). */
  | {
      type: 'escrow.deposit.credited';
      providerDepositRef: string;
      providerCreditRef: string;
      amountPaise: string;
      /** When the bank booked it; the entry is effective then, as the statement shows it. */
      occurredAt?: string | undefined;
    }
  /** A release instruction was paid out of the escrow account (to the vendor or {Brand}). */
  | {
      type: 'escrow.release.settled';
      instructionId: string;
      providerRef: string;
      occurredAt?: string | undefined;
    }
  | {
      type: 'escrow.release.failed';
      instructionId: string;
      providerRef: string;
      failureCode: string;
    }
  /** A refund instruction reached the account the credit came from. */
  | {
      type: 'escrow.refund.processed';
      instructionId: string;
      providerRef: string;
      occurredAt?: string | undefined;
    }
  | {
      type: 'escrow.refund.failed';
      instructionId: string;
      providerRef: string;
      failureCode: string;
    };

export type EscrowEventType = EscrowEvent['type'];

export const ESCROW_EVENT_TYPES: readonly EscrowEventType[] = [
  'escrow.deposit.credited',
  'escrow.release.settled',
  'escrow.release.failed',
  'escrow.refund.processed',
  'escrow.refund.failed',
];

export const isEscrowEvent = (event: { type: string }): event is EscrowEvent =>
  (ESCROW_EVENT_TYPES as readonly string[]).includes(event.type);

const Paise = z.string().regex(/^[1-9]\d{0,17}$/, 'a positive whole number of paise');
const Ref = z.string().min(1).max(128);
const At = z.iso.datetime({ offset: true }).optional();

/** An escrow event as an adapter must hand it over: anything else is refused, not acted on. */
export const EscrowEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('escrow.deposit.credited'),
    providerDepositRef: Ref,
    providerCreditRef: Ref,
    amountPaise: Paise,
    occurredAt: At,
  }),
  z.object({
    type: z.literal('escrow.release.settled'),
    instructionId: Ref,
    providerRef: Ref,
    occurredAt: At,
  }),
  z.object({
    type: z.literal('escrow.release.failed'),
    instructionId: Ref,
    providerRef: Ref,
    failureCode: Ref,
  }),
  z.object({
    type: z.literal('escrow.refund.processed'),
    instructionId: Ref,
    providerRef: Ref,
    occurredAt: At,
  }),
  z.object({
    type: z.literal('escrow.refund.failed'),
    instructionId: Ref,
    providerRef: Ref,
    failureCode: Ref,
  }),
]);

export type VerifiedEscrowWebhook =
  | { valid: false; reason: string }
  | {
      valid: true;
      eventId: string;
      rawType: string;
      /** Null for a genuine event the ledger does not act on. */
      event: EscrowEvent | null;
      payload: unknown;
    };

/** Where the customer pays one milestone in: the project's escrow sub-account and a reference. */
export interface EscrowDepositDetails {
  providerDepositRef: string;
  bankName: string;
  beneficiaryName: string;
  accountNumber: string;
  ifsc: string;
  /** What the bank matches the credit by (the deposit's virtual account, or a narration). */
  reference: string;
}

/** Who a release pays: the project's vendor (its payout) or {Brand}'s own bank (its share). */
export type EscrowPayee = { kind: 'vendor'; partyRef: string } | { kind: 'platform' };

export type EscrowLineKind = 'deposit' | 'release' | 'refund' | 'charge' | 'other';

/** One movement on the escrow account's statement. Amounts are positive; `direction` signs them. */
export interface EscrowStatementLine {
  /** The bank's reference: a credit's ref, or a release or refund's ref. Unique per movement. */
  providerRef: string;
  /** The project sub-account it moved in. */
  accountRef: string;
  direction: 'credit' | 'debit';
  kind: EscrowLineKind;
  amountPaise: bigint;
  occurredAt: Date;
}

/** One IST day of the escrow programme's statement (every project sub-account together). */
export interface EscrowStatement {
  date: string;
  openingBalancePaise: bigint;
  closingBalancePaise: bigint;
  lines: EscrowStatementLine[];
}

export interface EscrowBankProvider {
  readonly name: string;
  /**
   * Opens a sub-account for one project under the tripartite agreement. Idempotent on
   * `projectRef`: asking again returns the same account.
   */
  openProjectAccount(input: {
    projectRef: string;
    customerRef: string;
    vendorRef: string;
  }): Promise<{ accountRef: string }>;
  /**
   * Deposit: where one milestone's money is paid in, closing itself at `closeBy`. Idempotent on
   * `depositId` (the payment intent).
   */
  openDeposit(input: {
    accountRef: string;
    depositId: string;
    amountPaise: bigint;
    closeBy: Date;
  }): Promise<EscrowDepositDetails>;
  /** Closes a deposit so nothing more is credited to it; closing twice is fine. */
  closeDeposit(providerDepositRef: string): Promise<void>;
  /**
   * Hold: the bank marks the credited money held for this milestone (the hold id) until a release
   * or refund instruction names it. Idempotent on `holdRef`.
   */
  holdFunds(input: {
    accountRef: string;
    providerCreditRef: string;
    amountPaise: bigint;
    holdRef: string;
  }): Promise<{ providerHoldRef: string }>;
  /**
   * Release: pays an amount of a hold out of the escrow account. `instructionId` is the payout id
   * (`:retryN` after a manual retry) or the platform share's id. A payout is paid once: while an
   * instruction for the same payout has not failed, that one is returned, whatever the key.
   */
  instructRelease(input: {
    accountRef: string;
    holdRef: string;
    instructionId: string;
    amountPaise: bigint;
    payee: EscrowPayee;
  }): Promise<{ providerRef: string }>;
  /** Refund: back to the account a credit came from. Idempotent on `instructionId` (the refund). */
  instructRefund(input: {
    accountRef: string;
    holdRef: string;
    instructionId: string;
    providerCreditRef: string;
    amountPaise: bigint;
  }): Promise<{ providerRef: string }>;
  /** The programme's statement for one IST day (`YYYY-MM-DD`) that is over. */
  fetchStatement(date: string): Promise<EscrowStatement>;
  /** Checks the signature (and replay window) before anything is parsed. */
  verifyWebhook(
    rawBody: Buffer,
    headers: Record<string, unknown>,
    now: Date,
  ): VerifiedEscrowWebhook;
}
