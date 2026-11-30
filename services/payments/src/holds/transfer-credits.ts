// A bank transfer's credits as its customer and Commerce read them (material-bank-transfer.md T12;
// plan TD-13): each credit the aggregator reported to the intent's account, what it funded,
// and what became of the rest: an excess, a short, a late or a second payment returned to the
// account it came from (bank-transfers.md B2, B3), with that return's state. Read only.
import type { Db } from '@platform/outbox';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { bankTransferCredits, refunds } from '../db/schema';
import type { Refund } from './refunds';

export const CREDIT_OUTCOMES = [
  'funded',
  'excess',
  'short',
  'late',
  'duplicate',
  'returned',
] as const;
export type CreditOutcome = (typeof CREDIT_OUTCOMES)[number];

/**
 * What became of a credit: `funded` (all of it applied), `excess` (the amount applied, the rest
 * returned), else returned in full for why (`short`, `late`, `duplicate`; `returned` for any other
 * reason, such as a payment off an EMI plan).
 */
export function creditOutcome(
  amountPaise: bigint,
  appliedPaise: bigint,
  returnReason: string | null,
): CreditOutcome {
  if (appliedPaise === amountPaise) return 'funded';
  if (appliedPaise > 0n) return 'excess';
  switch (returnReason) {
    case 'bank_transfer_short':
      return 'short';
    case 'late_payment':
      return 'late';
    case 'duplicate_payment':
      return 'duplicate';
    default:
      return 'returned';
  }
}

export interface TransferCredit {
  id: string;
  amountPaise: bigint;
  appliedPaise: bigint;
  outcome: CreditOutcome;
  receivedAt: Date;
  /** The sending bank's reference (UTR), where the aggregator gave one (FG-12, M3). */
  utr: string | null;
  /** The return of what was not applied (its excess-payment refund); null when all was applied. */
  refund: Refund | null;
}

/** The intent's credits, oldest first, each with its return when it has one. */
export async function creditsOf(db: Db, intentId: string): Promise<TransferCredit[]> {
  const rows = await db
    .select()
    .from(bankTransferCredits)
    .where(eq(bankTransferCredits.intentId, intentId))
    .orderBy(asc(bankTransferCredits.receivedAt), asc(bankTransferCredits.id));
  if (rows.length === 0) return [];
  const returns = await db
    .select()
    .from(refunds)
    .where(
      and(
        eq(refunds.kind, 'excess_payment'),
        inArray(
          refunds.providerPaymentRef,
          rows.map((r) => r.providerPaymentRef),
        ),
      ),
    );
  const byPayment = new Map(returns.map((r) => [r.providerPaymentRef, r as Refund]));
  return rows.map((row) => {
    const refund = byPayment.get(row.providerPaymentRef) ?? null;
    return {
      id: row.id,
      amountPaise: row.amountPaise,
      appliedPaise: row.appliedPaise,
      outcome: creditOutcome(row.amountPaise, row.appliedPaise, refund?.reason ?? null),
      receivedAt: row.receivedAt,
      utr: row.utr,
      refund,
    };
  });
}
