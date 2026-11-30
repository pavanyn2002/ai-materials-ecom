// Response shapes and access checks shared by the hold, intent and refund routes.
import { requirePrincipal, type Permission } from '@platform/authz';
import { Paise, PositivePaise, type FastifyRequest } from '@platform/http';
import { AppError, Money, MoneyWire } from '@platform/kernel';
import { z } from 'zod';
import type { Intent } from '../holds/intents';
import type { Refund } from '../holds/refunds';
import {
  actorOf,
  holdMachine,
  intentMachine,
  refundMachine,
  type Actor,
  type Hold,
} from '../holds/shared';

export const Id = z.string().max(64);
export const PaiseInput = PositivePaise;
/** Zero or more paise (a contribution, promotions.md §5). */
export const PaiseOrZero = Paise;
export const IdempotencyHeaders = z.object({ 'idempotency-key': z.uuid() });

export const wire = (paise: bigint) => Money.toWire(Money.ofPaise(paise));
export const iso = (date: Date | null) => date?.toISOString() ?? null;

export const HoldDto = z.object({
  id: z.string(),
  customerRef: z.string(),
  purpose: z.enum([
    'order',
    'milestone',
    'quick_job',
    'payment_link',
    'enquiry_booking',
    'inspection',
    'design_fee',
  ]),
  purposeRef: z.string(),
  amount: MoneyWire,
  refunded: MoneyWire,
  /**
   * What part releases paid out while the hold stays held (money-edges.md M1): what is left to
   * release or refund is the amount less refunded less this.
   */
  releasedInParts: MoneyWire,
  /** What {Brand} paid into the hold for a promotion, and how much of it has gone back. */
  contribution: MoneyWire,
  contributionReturned: MoneyWire,
  status: z.enum(holdMachine.states),
  disputed: z.boolean(),
  disputeRef: z.string().nullable(),
  paymentIntentId: z.string(),
  /**
   * Where the money sits: the aggregator, or the project's escrow bank account (bank-escrow.md);
   * `supplier_credit`: nowhere, the supplier's own credit (supplier-credit.md D1).
   */
  custody: z.enum(['pa', 'escrow_bank', 'supplier_credit']),
  heldAt: z.iso.datetime().nullable(),
  autoReleaseAt: z.iso.datetime().nullable(),
  autoReleaseError: z.string().nullable(),
  releasedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const holdOut = (h: Hold): z.infer<typeof HoldDto> => ({
  id: h.id,
  customerRef: h.customerRef,
  purpose: h.purpose,
  purposeRef: h.purposeRef,
  amount: wire(h.amountPaise),
  refunded: wire(h.refundedPaise),
  releasedInParts: wire(h.releasedInPartsPaise),
  contribution: wire(h.contributionPaise),
  contributionReturned: wire(h.contributionReturnedPaise),
  status: h.status,
  disputed: h.disputed,
  disputeRef: h.disputeRef,
  paymentIntentId: h.paymentIntentId,
  custody: h.custody,
  heldAt: iso(h.heldAt),
  autoReleaseAt: iso(h.autoReleaseAt),
  autoReleaseError: h.autoReleaseError,
  releasedAt: iso(h.releasedAt),
  createdAt: h.createdAt.toISOString(),
  updatedAt: h.updatedAt.toISOString(),
});

export const RefundDto = z.object({
  id: z.string(),
  kind: z.enum(['hold', 'excess_payment', 'platform']),
  holdId: z.string(),
  customerRef: z.string(),
  amount: MoneyWire,
  /** {Brand}'s contribution returned with this refund (promotions.md P5). */
  contribution: MoneyWire,
  status: z.enum(refundMachine.states),
  reason: z.string(),
  requestedBy: z.string(),
  approvedBy: z.string().nullable(),
  failureCode: z.string().nullable(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
});

export const refundOut = (r: Refund): z.infer<typeof RefundDto> => ({
  id: r.id,
  kind: r.kind,
  holdId: r.holdId,
  customerRef: r.customerRef,
  amount: wire(r.amountPaise),
  contribution: wire(r.contributionPaise),
  status: r.status,
  reason: r.reason,
  requestedBy: r.requestedBy,
  approvedBy: r.approvedBy,
  failureCode: r.failureCode,
  createdAt: r.createdAt.toISOString(),
  completedAt: iso(r.completedAt),
});

export const IntentDto = z.object({
  id: z.string(),
  holdId: z.string(),
  customerRef: z.string(),
  amount: MoneyWire,
  captured: MoneyWire.nullable(),
  status: z.enum(intentMachine.states),
  provider: z.string(),
  providerOrderRef: z.string(),
  checkout: z.record(z.string(), z.unknown()),
  /**
   * How the customer pays; a bank transfer's credits so far (bank-transfers.md); `bank_escrow`, a
   * deposit into the project's escrow account at the bank (bank-escrow.md).
   */
  methodRequested: z.enum(['checkout', 'bank_transfer', 'bank_escrow', 'supplier_credit']),
  paid: MoneyWire,
  /** A no-cost EMI checkout's plan (financing.md F3), and the offer the capture used. */
  emiPlan: z.object({ tenureMonths: z.number().int(), issuer: z.string().optional() }).nullable(),
  offerRef: z.string().nullable(),
  lastFailureCode: z.string().nullable(),
  expiresAt: z.iso.datetime(),
  capturedAt: z.iso.datetime().nullable(),
  /** A top-up (partial-payments.md D4): the held hold this later payment adds to; else null. */
  topUpHoldId: z.string().nullable(),
});

export const intentOut = (i: Intent): z.infer<typeof IntentDto> => ({
  id: i.id,
  holdId: i.holdId,
  customerRef: i.customerRef,
  amount: wire(i.amountPaise),
  captured: i.capturedPaise === null ? null : wire(i.capturedPaise),
  status: i.status,
  provider: i.provider,
  providerOrderRef: i.providerOrderRef,
  checkout: i.checkout,
  methodRequested: i.methodRequested,
  paid: wire(i.paidPaise),
  emiPlan: i.emiPlan,
  offerRef: i.offerRef,
  lastFailureCode: i.lastFailureCode,
  expiresAt: i.expiresAt.toISOString(),
  capturedAt: iso(i.capturedAt),
  topUpHoldId: i.topUpHoldId,
});

export const actor = (request: FastifyRequest): Actor =>
  actorOf(requirePrincipal(request), request.id);

/**
 * Customers see their own records; anyone else needs the permission. A customer asking for
 * someone else's record gets 404, so record ids reveal nothing.
 */
export function assertCanRead(
  request: FastifyRequest,
  customerRef: string,
  permission: Permission,
): void {
  const principal = requirePrincipal(request);
  if (principal.kind === 'user') {
    if (principal.userId === customerRef) return;
    throw new AppError('NOT_FOUND', 404, 'Not found.');
  }
  if (!principal.permissions.includes(permission)) {
    throw new AppError('FORBIDDEN', 403, 'You do not have access to this.', { permission });
  }
}
