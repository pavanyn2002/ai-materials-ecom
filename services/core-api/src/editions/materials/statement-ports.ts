// Materials' part of a customer's statement (TF-UI-11; src/statement-wiring.ts puts the parts
// together): the customer's own orders, by id AND customer.
import type { Db } from '@platform/outbox';
import { and, eq, inArray } from 'drizzle-orm';
import { materialsOrders } from '../../modules/commerce';
import {
  subjectKey,
  type HoldPurpose,
  type HoldRef,
  type StatementPorts,
  type StatementSubject,
} from '../../modules/statement';

/** The customer's own orders among the references; a project's order names its project's id. */
export function materialsStatementSubjects(db: Db): StatementPorts['subjects'] {
  return async (customerId, refs) => {
    const idsOf = (purpose: HoldPurpose) =>
      refs.filter((r: HoldRef) => r.purpose === purpose).map((r) => r.purposeRef);
    const found = new Map<string, StatementSubject>();
    const put = (purpose: HoldPurpose, ref: string, subject: StatementSubject) =>
      found.set(subjectKey(purpose, ref), subject);

    const orders = idsOf('order');
    if (orders.length > 0) {
      const rows = await db
        .select({
          id: materialsOrders.id,
          kind: materialsOrders.kind,
          checkoutId: materialsOrders.checkoutId,
          projectId: materialsOrders.projectId,
        })
        .from(materialsOrders)
        .where(
          and(inArray(materialsOrders.id, orders), eq(materialsOrders.customerId, customerId)),
        );
      for (const r of rows) {
        const shop = r.kind === 'marketplace';
        // The project and its service are Projects' to name, the customer's own only (shared).
        put('order', r.id, {
          kind: 'order',
          orderId: r.id,
          checkoutId: shop ? r.checkoutId : null,
          projectId: shop ? null : r.projectId,
          serviceCode: null,
        });
      }
    }
    return found;
  };
}
