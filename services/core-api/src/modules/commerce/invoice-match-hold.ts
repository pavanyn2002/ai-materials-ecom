// What the invoice match asks of others (docs/design/invoice-matching.md M10, M12; plan
// TD-15): receiving holds the supplier's payout while the order's latest match says so (its own
// dispute, lock and sweep, goods-receiving.md R10), and Ops' workspace refuses to close a match's
// exception by hand while a blocking finding stands. Read on the caller's connection.
import { AppError } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import type { OrderExceptionRow } from './schema-fulfilment';
import { commerceInvoiceMatches } from './schema-matching';

/** M10: whether the order's latest match holds the supplier's payout. */
export async function matchHoldsPayout(exec: Db | Tx, orderId: string): Promise<boolean> {
  const [row] = await exec
    .select({ holds: commerceInvoiceMatches.holdsPayout })
    .from(commerceInvoiceMatches)
    .where(eq(commerceInvoiceMatches.orderId, orderId));
  return row?.holds ?? false;
}

/**
 * M12: an `invoice_mismatch` exception closes by itself once nothing counts; by hand only when no
 * blocking finding stands un-overridden (409 `MATCH_FINDINGS_OPEN`). Other kinds pass.
 */
export async function assertMatchResolvable(tx: Tx, row: OrderExceptionRow): Promise<void> {
  if (row.kind !== 'invoice_mismatch') return;
  const [match] = await tx
    .select({ findings: commerceInvoiceMatches.findings })
    .from(commerceInvoiceMatches)
    .where(eq(commerceInvoiceMatches.orderId, row.orderId));
  if (match?.findings.some((f) => f.blocks && f.overridden === null)) {
    throw new AppError(
      'MATCH_FINDINGS_OPEN',
      409,
      'A blocking finding stands: override it on the order’s invoice matching, or have the documents put right.',
    );
  }
}
