// Finance's view of bank escrow (docs/design/bank-escrow.md §6): each project's sub-account with
// what went in and out of it, as the books record it.
import type { Db } from '@platform/outbox';
import { and, desc, eq, inArray, sql, type Column } from 'drizzle-orm';
import {
  escrowAccounts,
  escrowCredits,
  escrowDeposits,
  escrowPlatformShares,
  holds,
  payouts,
  refunds,
} from '../db/schema';

/** `atBankPaise` is what the bank should hold for the project. */
export async function escrowAccountsView(db: Db) {
  const accounts = await db
    .select()
    .from(escrowAccounts)
    .orderBy(desc(escrowAccounts.createdAt))
    .limit(200);
  if (accounts.length === 0) return [];
  const ids = accounts.map((a) => a.id);
  const sum = (column: Column) => sql<string>`coalesce(sum(${column}), 0)`;
  const deposited = await db
    .select({ accountId: escrowDeposits.accountId, total: sum(escrowCredits.amountPaise) })
    .from(escrowCredits)
    .innerJoin(escrowDeposits, eq(escrowDeposits.intentId, escrowCredits.intentId))
    .where(inArray(escrowDeposits.accountId, ids))
    .groupBy(escrowDeposits.accountId);
  const paidOut = await db
    .select({ accountId: escrowDeposits.accountId, total: sum(payouts.amountPaise) })
    .from(payouts)
    .innerJoin(escrowDeposits, eq(escrowDeposits.holdId, payouts.holdId))
    .where(and(inArray(escrowDeposits.accountId, ids), eq(payouts.status, 'settled')))
    .groupBy(escrowDeposits.accountId);
  const shared = await db
    .select({
      accountId: escrowPlatformShares.accountId,
      total: sum(escrowPlatformShares.amountPaise),
    })
    .from(escrowPlatformShares)
    .where(
      and(inArray(escrowPlatformShares.accountId, ids), eq(escrowPlatformShares.status, 'settled')),
    )
    .groupBy(escrowPlatformShares.accountId);
  const refunded = await db
    .select({ accountId: escrowDeposits.accountId, total: sum(refunds.amountPaise) })
    .from(refunds)
    .innerJoin(escrowDeposits, eq(escrowDeposits.holdId, refunds.holdId))
    .where(and(inArray(escrowDeposits.accountId, ids), eq(refunds.status, 'completed')))
    .groupBy(escrowDeposits.accountId);
  const held = await db
    .select({
      accountId: escrowDeposits.accountId,
      total: sql<string>`coalesce(sum(${holds.amountPaise} - ${holds.refundedPaise}), 0)`,
      open: sql<number>`count(*)::int`,
    })
    .from(holds)
    .innerJoin(escrowDeposits, eq(escrowDeposits.holdId, holds.id))
    .where(and(inArray(escrowDeposits.accountId, ids), eq(holds.status, 'held')))
    .groupBy(escrowDeposits.accountId);
  const of = (rows: { accountId: string; total: string }[], id: string) =>
    BigInt(rows.find((r) => r.accountId === id)?.total ?? '0');
  return accounts.map((account) => {
    const totals = {
      depositedPaise: of(deposited, account.id),
      paidOutPaise: of(paidOut, account.id) + of(shared, account.id),
      refundedPaise: of(refunded, account.id),
      heldPaise: of(held, account.id),
      openHolds: held.find((r) => r.accountId === account.id)?.open ?? 0,
    };
    return {
      account,
      ...totals,
      atBankPaise: totals.depositedPaise - totals.paidOutPaise - totals.refundedPaise,
    };
  });
}
