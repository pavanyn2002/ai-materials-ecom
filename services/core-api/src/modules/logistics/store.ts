// What shipments share (docs/design/logistics.md §3): reading and locking one, changing it with
// an audit row in the same transaction, moving it along its state machine, and publishing.
import type { EventDefinition } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import type { z } from 'zod';
import { SHIPMENT, type ShipmentStatus } from './rules';
import { logisticsShipments, type Shipment } from './schema';

/** Who acts: staff, a module acting for a signed-in user, the carrier, or the system. */
export interface Actor {
  type: 'user' | 'staff' | 'service' | 'system';
  id: string;
  requestId?: string | undefined;
}

export const SYSTEM: Actor = { type: 'system', id: 'logistics' };

export const shipmentNotFound = () => new AppError('NOT_FOUND', 404, 'No such shipment.');

/** The event data every shipment event carries. */
export const eventBase = (s: Shipment) => ({
  shipmentId: s.id,
  referenceKind: s.referenceKind,
  referenceId: s.referenceId,
  sellerOrgId: s.sellerOrgId,
});

export function shipmentStore(db: Db, clock: Clock) {
  const audit = (tx: Tx | Db, actor: Actor, action: string, id: string, after: unknown) =>
    writeAudit(
      tx,
      {
        actor: actor.type === 'system' ? { type: 'system' } : { type: actor.type, id: actor.id },
        action,
        aggregate: { type: 'logistics_shipment', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  async function get(id: string, exec: Db | Tx = db): Promise<Shipment> {
    const [row] = await exec.select().from(logisticsShipments).where(eq(logisticsShipments.id, id));
    if (!row) throw shipmentNotFound();
    return row;
  }

  async function lock(tx: Tx, id: string): Promise<Shipment> {
    const [row] = await tx
      .select()
      .from(logisticsShipments)
      .where(eq(logisticsShipments.id, id))
      .for('update');
    if (!row) throw shipmentNotFound();
    return row;
  }

  /** Changes columns, audited; the version goes up. */
  async function patch(
    tx: Tx,
    shipment: Shipment,
    actor: Actor,
    action: string,
    set: Partial<Shipment>,
    after: unknown = {},
  ): Promise<Shipment> {
    const [row] = await tx
      .update(logisticsShipments)
      .set({ ...set, version: shipment.version + 1, updatedAt: clock.now() })
      .where(eq(logisticsShipments.id, shipment.id))
      .returning();
    await audit(tx, actor, action, shipment.id, after);
    return row!;
  }

  /** One step along §3, audited as `logistics.shipment.<state>`; undeclared is `INVALID_TRANSITION`. */
  async function move(
    tx: Tx,
    shipment: Shipment,
    to: ShipmentStatus,
    actor: Actor,
    set: Partial<Shipment> = {},
    after: Record<string, unknown> = {},
  ): Promise<Shipment> {
    SHIPMENT.assert(shipment.status, to);
    return patch(
      tx,
      shipment,
      actor,
      `logistics.shipment.${to}`,
      { ...set, status: to },
      {
        from: shipment.status,
        ...after,
      },
    );
  }

  const publish = <TType extends string, TData extends z.ZodObject>(
    tx: Tx,
    definition: EventDefinition<TType, TData>,
    data: z.input<TData>,
    requestId?: string,
  ) =>
    enqueueEvent(
      tx,
      definition,
      { data, producer: 'core-api', ...(requestId ? { requestId } : {}) },
      clock,
    );

  return { db, clock, audit, get, lock, patch, move, publish };
}

export type ShipmentStore = ReturnType<typeof shipmentStore>;
