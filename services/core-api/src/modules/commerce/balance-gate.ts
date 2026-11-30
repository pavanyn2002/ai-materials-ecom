// What waits for an order's balance (docs/design/partial-payments.md P-I3, D3, D10; plan
// TD-16): nothing leaves the supplier under "before dispatch", and nothing is released, claimed
// or refunded in part, while the balance is owed. Read from the order's balance row alone, so the
// order's own steps ask it without a service; an order placed without a deposit has no row.
import { AppError } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { balanceOwed } from './deposit-rules';
import type { MaterialsOrder } from './schema';
import { commerceOrderBalances, type OrderBalance } from './schema-payments';

type Order = Pick<MaterialsOrder, 'id' | 'kind' | 'status'>;

export const balanceDue = (message: string) => new AppError('BALANCE_DUE', 409, message);

export async function balanceOf(exec: Db | Tx, orderId: string): Promise<OrderBalance | null> {
  const [row] = await exec
    .select()
    .from(commerceOrderBalances)
    .where(eq(commerceOrderBalances.orderId, orderId));
  return row ?? null;
}

/** The order's balance while it is owed; null with none, or once paid or cancelled. */
export async function owedBalance(exec: Db | Tx, order: Order): Promise<OrderBalance | null> {
  if (order.kind !== 'marketplace') return null;
  const row = await balanceOf(exec, order.id);
  return row && balanceOwed({ status: row.status, orderStatus: order.status }) ? row : null;
}

/** D3: 409 `BALANCE_DUE` while a balance due before dispatch is owed. */
export async function assertDispatchable(exec: Db | Tx, order: Order): Promise<void> {
  const row = await owedBalance(exec, order);
  if (row?.dueRule === 'before_dispatch') {
    throw balanceDue('The buyer has paid a deposit; this order leaves once its balance is paid.');
  }
}

/** D10: 409 `BALANCE_DUE` while any balance is owed (a claim, a return's or shortfall's refund). */
export async function assertBalancePaid(exec: Db | Tx, order: Order): Promise<void> {
  if (await owedBalance(exec, order)) {
    throw balanceDue('This order’s balance is still to pay; it comes first.');
  }
}
