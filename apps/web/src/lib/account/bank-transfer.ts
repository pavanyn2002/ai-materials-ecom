// Large payments by bank transfer (docs/design/bank-transfers.md, plan D35): a milestone of at least
// `payments.bank_transfer.min_paise` (a public setting, ₹1 lakh as shipped) may be paid by NEFT,
// RTGS, IMPS or UPI into an account opened for that payment alone.
// What the funding page shows is read from core-api's funding route, never from the URL, and a
// checkout that is not a well-formed bank transfer shows nothing rather than half its details.
// A project under bank escrow (bank-escrow.md, D25) is paid the same way, into its escrow account
// at the bank: the account, IFSC and a reference, with no UPI QR.
import { z } from 'zod';
import { moment } from './format';
import type { FundingView } from './types';

export type FundMethod = 'checkout' | 'bank_transfer';

/**
 * Whether a payment of this amount may be made by bank transfer. The project home knows a pending
 * milestone's amount but not the fee core-api adds when it opens the payment, so a milestone of
 * `minPaise` (the setting) or more is always offered it; one just under whose fee carries it over
 * is not. core-api refuses less with BANK_TRANSFER_BELOW_MIN.
 */
export function canPayByBankTransfer(payPaise: string | bigint, minPaise: number): boolean {
  try {
    return BigInt(payPaise) >= BigInt(minPaise);
  } catch {
    return false;
  }
}

/**
 * The body of `POST /v1/projects/{id}/milestones/{milestoneId}/fund` for a form: a bank transfer
 * when it asks for one, else empty (the checkout, and an open payment stays as it was opened).
 */
export function fundBody(form: FormData): { method?: FundMethod } {
  return form.get('method') === 'bank_transfer' ? { method: 'bank_transfer' } : {};
}

/** The customer's funding page for a milestone (the transfer details while a transfer is open). */
export const fundingPath = (projectId: string, milestoneId: string) =>
  `/account/projects/${projectId}/milestones/${milestoneId}/funding`;

const Account = {
  beneficiaryName: z.string().trim().min(1).max(140),
  accountNumber: z.string().regex(/^[0-9A-Z]{6,40}$/),
  ifsc: z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/),
  closesAt: z.iso.datetime({ offset: true }).optional(),
};

const Details = z.object({
  kind: z.literal('bank_transfer'),
  ...Account,
  upiId: z.string().regex(/^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/),
  upiQr: z.string().startsWith('upi://pay?').max(1024),
});

/** A deposit into the project's escrow account at the bank (bank-escrow.md EB2). */
const EscrowDetails = z.object({
  kind: z.literal('bank_escrow'),
  ...Account,
  bankName: z.string().trim().min(1).max(140),
  reference: z.string().regex(/^[0-9A-Za-z-]{4,40}$/),
});

export interface TransferDetails {
  beneficiaryName: string;
  accountNumber: string;
  ifsc: string;
  /** A transfer's UPI; a deposit into escrow has none. */
  upiId?: string | undefined;
  upiQr?: string | undefined;
  /** Bank escrow: the bank holding the account, and the reference the deposit carries. */
  bankName?: string | undefined;
  reference?: string | undefined;
}

/** Where the payment stands: nothing in yet, some of it in, all of it in, or the window closed. */
export type TransferState = 'waiting' | 'part_paid' | 'paid' | 'closed';

export interface TransferView {
  details: TransferDetails;
  /** Paid into the project's escrow account at the bank, not the aggregator's (D25). */
  escrow: boolean;
  state: TransferState;
  amountPaise: bigint;
  paidPaise: bigint;
  /** What is still to send; never below nothing (anything over is refunded). */
  duePaise: bigint;
  /** When the account closes, as an instant and in IST words. */
  closesAt: string;
  closesAtText: string;
}

const paise = (value: string): bigint | null => {
  try {
    const n = BigInt(value);
    return n >= 0n ? n : null;
  } catch {
    return null;
  }
};

function stateOf(status: FundingView['status'], paid: bigint, amount: bigint): TransferState {
  if (status === 'captured' || paid >= amount) return 'paid';
  if (status === 'expired') return 'closed';
  return paid > 0n ? 'part_paid' : 'waiting';
}

/**
 * The bank-transfer view of an open funding, or null when it is a checkout or its details are not
 * well formed. The account closes when its checkout says, or else when the payment expires.
 */
export function transferView(
  funding: Pick<
    FundingView,
    'method' | 'checkout' | 'status' | 'amountPaise' | 'paidPaise' | 'expiresAt'
  >,
): TransferView | null {
  const escrow = funding.method === 'bank_escrow';
  if (funding.method !== 'bank_transfer' && !escrow) return null;
  const parsed = escrow
    ? EscrowDetails.safeParse(funding.checkout)
    : Details.safeParse(funding.checkout);
  const amount = paise(funding.amountPaise);
  const paid = paise(funding.paidPaise);
  if (!parsed.success || amount === null || paid === null) return null;
  const data = parsed.data;
  const { beneficiaryName, accountNumber, ifsc } = data;
  const details: TransferDetails =
    data.kind === 'bank_escrow'
      ? { beneficiaryName, accountNumber, ifsc, bankName: data.bankName, reference: data.reference }
      : { beneficiaryName, accountNumber, ifsc, upiId: data.upiId, upiQr: data.upiQr };
  const closesAt = data.closesAt ?? funding.expiresAt;
  const due = amount > paid ? amount - paid : 0n;
  return {
    details,
    escrow,
    state: stateOf(funding.status, paid, amount),
    amountPaise: amount,
    paidPaise: paid,
    duePaise: due,
    closesAt,
    closesAtText: moment(closesAt),
  };
}

/** A transfer still waiting for money, from a funding read that may have failed; else null. */
export function openTransfer(funding: FundingView | undefined): TransferView | null {
  const view = funding ? transferView(funding) : null;
  return view && (view.state === 'waiting' || view.state === 'part_paid') ? view : null;
}
