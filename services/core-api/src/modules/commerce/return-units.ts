// What returns, credits and claims gave back per seller order line (docs/design/returns.md R8;
// plan TD-11), for budgets (purchasing.md B3, B4): read from their state on the caller's
// connection, so each unit refunded counts once however often it is read.
import type { Db, Tx } from '@platform/outbox';
import { and, inArray } from 'drizzle-orm';
import type { BudgetReceipts } from './budget-ledger';
import { CLOSED_REST_CREDIT } from './return-rules';
import { materialsOrderClaims } from './schema';
import { commerceReturns } from './schema-marketplace';

/** Refunded returns and credits; a claim refunded. */
const REFUNDED = ['refunded', 'settled'] as const;

/** What returns, credits and claims gave back of one order line. */
export interface ReturnedUnits {
  returned: number;
  credited: number;
  /** Of `credited`, the units of the sweep's closed-rest credit (review L2). */
  closedRestCredited: number;
}

/**
 * Per `orderId:lineNo`: units a refunded return took back (and a refunded claim), and units a
 * refunded shortfall credit paid back, with those of the closed rest's credit apart.
 */
export async function returnedUnitsOf(
  exec: Db | Tx,
  orderIds: readonly string[],
): Promise<Map<string, ReturnedUnits>> {
  const out = new Map<string, ReturnedUnits>();
  if (orderIds.length === 0) return out;
  const ids = [...new Set(orderIds)];
  // One query at a time: a transaction's client runs one.
  const returns = await exec
    .select({
      orderId: commerceReturns.orderId,
      kind: commerceReturns.kind,
      outcome: commerceReturns.outcome,
      authorisedBy: commerceReturns.authorisedBy,
      lines: commerceReturns.lines,
    })
    .from(commerceReturns)
    .where(
      and(inArray(commerceReturns.orderId, ids), inArray(commerceReturns.status, [...REFUNDED])),
    );
  const claims = await exec
    .select({ orderId: materialsOrderClaims.orderId, lines: materialsOrderClaims.refundLines })
    .from(materialsOrderClaims)
    .where(
      and(
        inArray(materialsOrderClaims.orderId, ids),
        inArray(materialsOrderClaims.status, [...REFUNDED]),
      ),
    );
  const add = (orderId: string, lineNo: number, field: keyof ReturnedUnits, n: number) => {
    const key = `${orderId}:${lineNo}`;
    const seen = out.get(key) ?? { returned: 0, credited: 0, closedRestCredited: 0 };
    out.set(key, { ...seen, [field]: seen[field] + n });
  };
  for (const r of returns) {
    if (r.outcome !== 'refund' || (r.kind !== 'return' && r.kind !== 'shortfall')) continue;
    for (const l of r.lines) {
      add(r.orderId, l.lineNo, r.kind === 'return' ? 'returned' : 'credited', l.quantity);
      if (r.kind === 'shortfall' && r.authorisedBy === CLOSED_REST_CREDIT) {
        add(r.orderId, l.lineNo, 'closedRestCredited', l.quantity);
      }
    }
  }
  for (const c of claims)
    for (const l of c.lines ?? []) add(c.orderId, l.lineNo, 'returned', l.quantity);
  return out;
}

/** B4 with R8: receiving's units, with what returns and credits gave back added to each line. */
export function withReturnedUnits(receipts: BudgetReceipts): BudgetReceipts {
  return {
    async receivedUnits(exec, lines) {
      const base = await receipts.receivedUnits(exec, lines);
      const back = await returnedUnitsOf(
        exec,
        lines.map((l) => l.orderId),
      );
      const out = new Map(base);
      for (const { orderId, lineNo } of lines) {
        const key = `${orderId}:${lineNo}`;
        const units = back.get(key);
        if (!units) continue;
        const seen = out.get(key) ?? { accepted: 0, notShipped: 0 };
        out.set(key, { ...seen, ...units });
      }
      return out;
    },
  };
}
