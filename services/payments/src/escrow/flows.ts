// Journal flows on the escrow bank (docs/design/bank-escrow.md §5). F2/F3 (release), F6
// (refund instructed) and their reversals are the aggregator path's own; only the legs that move
// money at the bank differ: in (F1), to the vendor (F4, flows.ts with the escrow leg), to {Brand}
// (F5) and back to the customer (F7, flows.ts with the escrow leg).
import { Money } from '@platform/kernel';
import type { EntryInput } from '../ledger/journal';

const line = (account: string, amount: bigint, role: string, partyRef?: string) => ({
  account,
  amount: Money.ofPaise(amount),
  role,
  ...(partyRef ? { partyRef } : {}),
});

/** F1 at the bank: Dr funds_at_escrow_bank · Cr customer_holds[c]. Keyed by the bank's credit. */
export const escrowCreditEntry = (input: {
  intentId: string;
  customerRef: string;
  providerCreditRef: string;
  amountPaise: bigint;
  creditedAt: Date;
  createdBy: string;
}): EntryInput => ({
  idempotencyKey: `escrow-credit:${input.providerCreditRef}`,
  kind: 'escrow_deposit',
  source: { type: 'payment_intent', id: input.intentId },
  description: 'Customer payment credited to the project escrow account at the bank',
  lines: [
    line('funds_at_escrow_bank', input.amountPaise, 'deposited'),
    line('customer_holds', -input.amountPaise, 'held', input.customerRef),
  ],
  createdBy: input.createdBy,
  effectiveAt: input.creditedAt,
});

/** F5 at the bank: {Brand}'s share released to its bank. Dr platform_bank · Cr funds_at_escrow_bank. */
export const platformShareSettledEntry = (
  share: { id: string; amountPaise: bigint },
  settledAt: Date,
  createdBy: string,
): EntryInput => ({
  idempotencyKey: `escrow-share-settled:${share.id}`,
  kind: 'platform_settled',
  source: { type: 'escrow_platform_share', id: share.id },
  description: "The platform's share released from the escrow bank to the platform bank",
  lines: [
    line('platform_bank', share.amountPaise, 'settled'),
    line('funds_at_escrow_bank', -share.amountPaise, 'settled'),
  ],
  createdBy,
  effectiveAt: settledAt,
});
