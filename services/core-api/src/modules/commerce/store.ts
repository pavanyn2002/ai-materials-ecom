// What materials orders share (docs/design/materials-orders.md §3): reading and locking an order,
// moving it along its state machine with an audit row in the same transaction, and publishing.
import type { EventDefinition } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import type { z } from 'zod';
import { assertDispatchable } from './balance-gate';
import { ORDER, type OrderStatus } from './rules';
import { materialsOrderClaims, materialsOrders, type Claim, type MaterialsOrder } from './schema';

/**
 * Who acts: a signed-in user (customer or seller), staff, or the system; `service` is a seller's
 * API key acting for its organisation (docs/design/seller-api.md K5), its id the key's.
 */
export interface Actor {
  type: 'user' | 'staff' | 'service';
  id: string;
  requestId?: string | undefined;
}

export const orderNotFound = () => new AppError('NOT_FOUND', 404, 'No such order.');

export const wrongState = (order: MaterialsOrder, doing: string) =>
  new AppError('ORDER_INVALID_STATE', 409, `A ${order.status} order cannot be ${doing}.`);

export function orderStore(db: Db, clock: Clock) {
  const audit = (
    tx: Tx,
    actor: Actor | null,
    action: string,
    aggregate: { type: string; id: string },
    after: unknown,
  ) =>
    writeAudit(
      tx,
      {
        actor: actor ? { type: actor.type, id: actor.id } : { type: 'system' },
        action,
        aggregate,
        after,
        ...(actor?.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  async function get(id: string, exec: Db | Tx = db): Promise<MaterialsOrder> {
    const [row] = await exec.select().from(materialsOrders).where(eq(materialsOrders.id, id));
    if (!row) throw orderNotFound();
    return row;
  }

  async function lock(tx: Tx, id: string): Promise<MaterialsOrder> {
    const [row] = await tx
      .select()
      .from(materialsOrders)
      .where(eq(materialsOrders.id, id))
      .for('update');
    if (!row) throw orderNotFound();
    return row;
  }

  /** Changes columns without a state change (the invoice, a credit note), audited. */
  async function patch(
    tx: Tx,
    order: MaterialsOrder,
    actor: Actor | null,
    action: string,
    set: Partial<MaterialsOrder>,
    after: unknown = {},
  ): Promise<MaterialsOrder> {
    const [row] = await tx
      .update(materialsOrders)
      .set({ ...set, version: order.version + 1, updatedAt: clock.now() })
      .where(eq(materialsOrders.id, order.id))
      .returning();
    await audit(tx, actor, action, { type: 'materials_order', id: order.id }, after);
    return row!;
  }

  /** One step along §3, with its audit row; an undeclared move is `INVALID_TRANSITION`. */
  async function move(
    tx: Tx,
    order: MaterialsOrder,
    to: OrderStatus,
    actor: Actor | null,
    set: Partial<MaterialsOrder> = {},
    note?: string,
  ): Promise<MaterialsOrder> {
    ORDER.assert(order.status, to);
    // partial-payments.md P-I3 (TD-16): whatever dispatches it, nothing leaves the supplier while
    // a balance due before dispatch is owed; asked here, under the order's lock.
    if (to === 'dispatched') await assertDispatchable(tx, order);
    return patch(
      tx,
      order,
      actor,
      `commerce.materials_order.${to}`,
      { ...set, status: to },
      {
        from: order.status,
        ...(note ? { note } : {}),
      },
    );
  }

  async function claimOf(orderId: string, exec: Db | Tx = db): Promise<Claim | undefined> {
    const [row] = await exec
      .select()
      .from(materialsOrderClaims)
      .where(eq(materialsOrderClaims.orderId, orderId));
    return row;
  }

  async function lockClaim(tx: Tx, orderId: string): Promise<Claim | undefined> {
    const [row] = await tx
      .select()
      .from(materialsOrderClaims)
      .where(eq(materialsOrderClaims.orderId, orderId))
      .for('update');
    return row;
  }

  /** Changes a claim, audited as `commerce.claim.<its new status>` unless `step` names the change. */
  async function patchClaim(
    tx: Tx,
    claim: Claim,
    actor: Actor | null,
    set: Partial<Claim>,
    after: unknown = {},
    step?: string,
  ): Promise<Claim> {
    const [row] = await tx
      .update(materialsOrderClaims)
      .set({ ...set, updatedAt: clock.now() })
      .where(eq(materialsOrderClaims.id, claim.id))
      .returning();
    await audit(
      tx,
      actor,
      `commerce.claim.${step ?? set.status ?? 'updated'}`,
      { type: 'materials_order_claim', id: claim.id },
      { from: claim.status, ...(after as object) },
    );
    return row!;
  }

  const publish = <TType extends string, TData extends z.ZodObject>(
    tx: Tx,
    definition: EventDefinition<TType, TData>,
    data: z.input<TData>,
  ) => enqueueEvent(tx, definition, { data, producer: 'core-api' }, clock);

  return { db, clock, audit, get, lock, patch, move, claimOf, lockClaim, patchClaim, publish };
}

export type OrderStore = ReturnType<typeof orderStore>;
