// What invoice discounting reads of other modules (docs/design/lender-financing.md §3, TX-05):
// Commerce's seller orders with how their checkout was paid, TD-16's balances and TD-15's
// matching holds, and Network's verification date. Wired in app.ts, so Financing imports no other
// module. Reading them sends nothing; an invoice leaves only after the consent (L1). TD-17's
// supplier credit is never read (§1: no shared exposure).
import { AppError } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import {
  commerceCheckouts,
  commerceInvoiceMatches,
  commerceOrderBalances,
  materialsOrders,
} from '../../modules/commerce';
import {
  tenureMonths,
  type InvoiceReceivablesPort,
  type Receivable,
} from '../../modules/financing';
import type { NetworkService } from '../../modules/network';

const CANDIDATES = 50;

export function invoiceReceivablesPort(deps: {
  db: Db;
  network: Pick<NetworkService, 'detail'>;
}): InvoiceReceivablesPort {
  const { db } = deps;

  const select = () =>
    db
      .select({
        id: materialsOrders.id,
        kind: materialsOrders.kind,
        status: materialsOrders.status,
        invoiceNumber: materialsOrders.invoiceNumber,
        dispatchedAt: materialsOrders.dispatchedAt,
        confirmedAt: materialsOrders.confirmedAt,
        amountPaise: materialsOrders.amountPaise,
        releaseAt: materialsOrders.releaseAt,
        payWith: commerceCheckouts.payWith,
        balanceStatus: commerceOrderBalances.status,
        matchHolds: commerceInvoiceMatches.holdsPayout,
      })
      .from(materialsOrders)
      .leftJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
      .leftJoin(commerceOrderBalances, eq(commerceOrderBalances.orderId, materialsOrders.id))
      .leftJoin(commerceInvoiceMatches, eq(commerceInvoiceMatches.orderId, materialsOrders.id));

  interface Row {
    id: string;
    kind: string;
    status: string;
    invoiceNumber: string | null;
    dispatchedAt: Date | null;
    confirmedAt: Date | null;
    amountPaise: bigint;
    releaseAt: Date | null;
    payWith: string | null;
    balanceStatus: string | null;
    matchHolds: boolean | null;
  }
  const receivableOf = (row: Row): Receivable => ({
    orderId: row.id,
    status: row.status,
    invoiceNumber: row.invoiceNumber,
    // The goods invoice is issued as the order is dispatched (invoices-and-tax.md).
    invoicedAt: row.dispatchedAt ?? row.confirmedAt,
    amountPaise: row.amountPaise,
    // A project order (R1-11) is paid into its hold as a checkout is.
    payWith: row.kind === 'project' ? 'checkout' : (row.payWith ?? 'unknown'),
    balanceDue: row.balanceStatus === 'due',
    matchHold: row.matchHolds === true,
    releaseAt: row.releaseAt,
  });

  return {
    async receivable(orgId, orderId) {
      const [row] = await select().where(
        and(eq(materialsOrders.id, orderId), eq(materialsOrders.sellerOrgId, orgId)),
      );
      return row ? receivableOf(row) : null;
    },

    async candidates(orgId) {
      const rows = await select()
        .where(
          and(
            eq(materialsOrders.sellerOrgId, orgId),
            eq(materialsOrders.status, 'delivered'),
            isNotNull(materialsOrders.invoiceNumber),
          ),
        )
        .orderBy(desc(materialsOrders.deliveredAt), desc(materialsOrders.id))
        .limit(CANDIDATES);
      return rows.map(receivableOf);
    },

    async statuses(orderIds) {
      if (orderIds.length === 0) return new Map();
      const rows = await db
        .select({ id: materialsOrders.id, status: materialsOrders.status })
        .from(materialsOrders)
        .where(inArray(materialsOrders.id, [...orderIds]));
      return new Map(rows.map((r) => [r.id, r.status]));
    },

    async tenureMonths(orgId, now) {
      try {
        const { party } = await deps.network.detail(orgId);
        return party?.status === 'verified' ? tenureMonths(party.verifiedAt ?? null, now) : 0;
      } catch (error) {
        if (error instanceof AppError && error.code === 'NOT_FOUND') return 0;
        throw error;
      }
    },
  };
}
