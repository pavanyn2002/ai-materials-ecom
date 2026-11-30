// A material checkout paid by the buyer's bank transfer (docs/design/material-bank-transfer.md T2
// to T6; plan TD-13): who may choose it, how long its account stays open and its stock is
// held, and Payments' intent checked before its account is ever shown. Pure: unit-tested.
import { AppError } from '@platform/kernel';

/**
 * T4: the longest a transfer's stock reservation may hold: the longest window (72 hours) and the
 * longest grace (120 minutes). Other reservations keep `commerce.stock.hold_max_minutes`.
 */
export const TRANSFER_HOLD_CEILING_MINUTES = 72 * 60 + 120;

/** T2: refused before anything is priced or held. */
export function assertTransferAllowed(input: {
  enabled: boolean;
  minPaise: bigint;
  payPaise: bigint;
  /** A no-cost EMI plan was chosen. */
  emi: boolean;
}): void {
  if (!input.enabled) {
    throw new AppError(
      'BANK_TRANSFER_UNAVAILABLE',
      422,
      'Paying by bank transfer is not available for this order; pay at checkout instead.',
    );
  }
  if (input.emi) {
    throw new AppError(
      'BANK_TRANSFER_EMI',
      422,
      'A no-cost EMI plan is paid at checkout, not by bank transfer.',
    );
  }
  if (input.payPaise < input.minPaise) {
    throw new AppError(
      'BANK_TRANSFER_BELOW_MIN',
      422,
      'This order is below the smallest amount paid by bank transfer; pay at checkout instead.',
      { minPaise: input.minPaise.toString() },
    );
  }
}

/**
 * T3, T4: when the account closes, and how long the stock is held: the whole window and the
 * grace, or only the card's time to pay and the grace (a later credit takes it again, TD-07 R2).
 */
export function transferTimes(input: {
  opened: Date;
  windowHours: number;
  holdStock: boolean;
  cardWindowMinutes: number;
  graceMinutes: number;
}): { payBy: Date; holdMinutes: number } {
  const payBy = new Date(input.opened.getTime() + input.windowHours * 3_600_000);
  const held = input.holdStock ? input.windowHours * 60 : input.cardWindowMinutes;
  return {
    payBy,
    holdMinutes: Math.min(held + input.graceMinutes, TRANSFER_HOLD_CEILING_MINUTES),
  };
}

export type TransferStatus = 'waiting' | 'paid' | 'lapsed';

/** The checkout's state as its buyer's transfer reads it. */
export function transferStatus(status: 'pending_payment' | 'paid' | 'lapsed'): TransferStatus {
  return status === 'pending_payment' ? 'waiting' : status;
}

/**
 * T5: Payments has closed the account: the intent was just paid, or it expired, and Commerce has
 * not heard yet. No account is shown, yet nothing failed a check: the buyer is told the account
 * has closed, not to stop sending money. Any other state that is not open is a failed check.
 */
export const closedAtPayments = (status: string): boolean =>
  status === 'captured' || status === 'expired';

/** What the buyer sends money to; UPI when Payments gives it. */
export interface TransferAccount {
  beneficiaryName: string;
  accountNumber: string;
  ifsc: string;
  upiId: string | null;
  upiQr: string | null;
}

/** The checkout as it was committed. */
export interface TransferCheckoutFacts {
  intentId: string;
  /** What its parts cost the buyer less {Brand}'s promotions, plus its installations. */
  payPaise: bigint;
  expiresAt: Date;
}

/** The checkout's intent as Payments has it now. */
export interface TransferIntentFacts {
  id: string;
  status: string;
  methodRequested: string;
  amountPaise: bigint;
  providerOrderRef: string;
  expiresAt: Date;
  checkout: Record<string, unknown>;
}

export type VerifyFailure =
  'intent' | 'method' | 'kind' | 'account_ref' | 'amount' | 'status' | 'closes' | 'details';

const ACCOUNT = /^[0-9A-Z]{6,40}$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const UPI = /^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/;
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The account's details, well formed, or null (the web's own parse agrees: bank-transfer.ts). */
function accountOf(details: Record<string, unknown>): TransferAccount | null {
  const beneficiaryName = text(details.beneficiaryName)?.trim() ?? '';
  const accountNumber = text(details.accountNumber) ?? '';
  const ifsc = text(details.ifsc) ?? '';
  const upiId = text(details.upiId);
  const upiQr = text(details.upiQr);
  if (beneficiaryName.length < 1 || beneficiaryName.length > 140) return null;
  if (!ACCOUNT.test(accountNumber) || !IFSC.test(ifsc)) return null;
  if ((upiId === null) !== (upiQr === null)) return null;
  if (upiId !== null && !UPI.test(upiId)) return null;
  if (upiQr !== null && (!upiQr.startsWith('upi://pay?') || upiQr.length > 1024)) return null;
  return { beneficiaryName, accountNumber, ifsc, upiId, upiQr };
}

/**
 * T5: Payments' intent passes every check, in this order, before its account is shown: it is the
 * checkout's, a bank transfer, its account is the intent's own, for exactly what the checkout's
 * parts cost, still open, closing when the checkout lapses, and well formed.
 */
export function verifyTransfer(
  checkout: TransferCheckoutFacts,
  intent: TransferIntentFacts,
): { ok: true; account: TransferAccount } | { ok: false; failed: VerifyFailure } {
  const fail = (failed: VerifyFailure) => ({ ok: false as const, failed });
  if (intent.id !== checkout.intentId) return fail('intent');
  if (intent.methodRequested !== 'bank_transfer') return fail('method');
  if (intent.checkout.kind !== 'bank_transfer') return fail('kind');
  if (intent.checkout.vaRef !== intent.providerOrderRef) return fail('account_ref');
  if (intent.amountPaise !== checkout.payPaise) return fail('amount');
  if (intent.status !== 'created') return fail('status');
  if (intent.expiresAt.getTime() !== checkout.expiresAt.getTime()) return fail('closes');
  const account = accountOf(intent.checkout);
  return account ? { ok: true, account } : fail('details');
}
