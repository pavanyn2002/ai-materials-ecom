// A purchase order's rows (docs/design/purchasing.md §9.2; plan TD-06): the head locked
// by its order, a revision written once, the business's next number taken under its series' row
// lock, and the supplier's acknowledgment of the revision in force. purchase-orders.ts says when
// each happens.
import { AppError, financialYear, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { ResolvedLine } from './checkout-pricing';
import {
  purchaseOrderNumber,
  seriesPeriod,
  type PoAcknowledgedVia,
  type PoPack,
  type PoPlacement,
  type PoRevisionBody,
} from './purchase-order-rules';
import {
  commercePurchaseOrderAcknowledgments,
  commercePurchaseOrderRevisions,
  commercePurchaseOrders,
  commercePurchaseOrderSeries,
  type PurchaseOrder,
  type PurchaseOrderAcknowledgment,
  type PurchaseOrderRevision,
} from './schema-purchase-orders';
import { PURCHASE_ORDER_DIGITS, PURCHASE_ORDER_FORMAT } from './settings';
import type { Actor, OrderStore } from './store';

const p = commercePurchaseOrders;
const r = commercePurchaseOrderRevisions;
const k = commercePurchaseOrderAcknowledgments;
const s = commercePurchaseOrderSeries;

/** A format changed mid-series may meet a number already used: this many are passed over. */
const NUMBER_TRIES = 100;

export const purchaseOrderNotFound = () =>
  new AppError('NOT_FOUND', 404, 'No such purchase order.');
export const purchaseOrderChanged = () =>
  new AppError(
    'PURCHASE_ORDER_CHANGED',
    409,
    'The purchase order has a later revision; read it again first.',
  );

/** A purchase order with its revisions and what the supplier acknowledged. */
export interface PurchaseOrderDetail {
  order: PurchaseOrder;
  revisions: PurchaseOrderRevision[];
  acknowledgments: PurchaseOrderAcknowledgment[];
}

/** The supplier and the packs of one seller's lines, as the checkout read them when it priced. */
export function placementOf(
  lines: readonly ResolvedLine[],
  sellerOrgId: string,
): PoPlacement | undefined {
  const own = lines.filter((l) => l.offer?.sellerOrgId === sellerOrgId);
  const seller = own.find((l) => l.seller)?.seller;
  if (!seller) return undefined;
  const packs: Record<string, PoPack> = {};
  for (const { variant } of own) {
    if (variant?.netQuantity && variant.netQuantityUnit) {
      packs[variant.id] = {
        netQuantity: variant.netQuantity,
        netQuantityUnit: variant.netQuantityUnit,
      };
    }
  }
  return {
    supplier: {
      orgId: sellerOrgId,
      legalName: seller.legalName,
      gstin: seller.gstin || null,
      address: seller.registeredAddress,
      stateCode: seller.gstStateCode,
    },
    packs,
  };
}

export function purchaseOrderStore(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  audit: OrderStore['audit'];
}) {
  const { db, clock, settings, audit } = deps;
  const aggregate = (id: string) => ({ type: 'purchase_order', id });

  /** The order's purchase order locked for a change; undefined for an order that has none. */
  async function lockOfOrder(tx: Tx, orderId: string): Promise<PurchaseOrder | undefined> {
    const [row] = await tx.select().from(p).where(eq(p.orderId, orderId)).for('update');
    return row;
  }

  async function bodyAt(
    exec: Db | Tx,
    purchaseOrderId: string,
    revision: number,
  ): Promise<PurchaseOrderRevision> {
    const [row] = await exec
      .select()
      .from(r)
      .where(and(eq(r.purchaseOrderId, purchaseOrderId), eq(r.revision, revision)));
    if (!row) throw new Error(`purchase order ${purchaseOrderId} lacks revision ${revision}`);
    return row;
  }

  /** The business's next free number, under its series' row lock (pos_series's way). */
  async function takeNumber(tx: Tx, buyerOrgId: string, at: Date): Promise<string> {
    const format = settings.at(PURCHASE_ORDER_FORMAT, at);
    const digits = settings.at(PURCHASE_ORDER_DIGITS, at);
    const fy = financialYear(at);
    const period = seriesPeriod(format, fy);
    for (let tries = 0; tries < NUMBER_TRIES; tries += 1) {
      const [row] = await tx
        .insert(s)
        .values({ buyerOrgId, period, nextNumber: 2 })
        .onConflictDoUpdate({
          target: [s.buyerOrgId, s.period],
          set: { nextNumber: sql`${s.nextNumber} + 1` },
        })
        .returning();
      const number = purchaseOrderNumber(format, digits, fy, row!.nextNumber - 1);
      // Only a format edited mid-series can meet a number of the business's again.
      const [taken] = await tx
        .select({ id: p.id })
        .from(p)
        .where(and(eq(p.buyerOrgId, buyerOrgId), eq(p.number, number)));
      if (!taken) return number;
    }
    throw new Error(`no free purchase order number for ${buyerOrgId} in ${NUMBER_TRIES} tries`);
  }

  async function revise(
    tx: Tx,
    row: PurchaseOrder,
    write: {
      kind: 'amended' | 'cancelled';
      body: PoRevisionBody;
      changed?: readonly string[] | undefined;
      set?: Partial<PurchaseOrder> | undefined;
    },
    actor: Actor | null,
  ): Promise<PurchaseOrder> {
    const now = clock.now();
    const revision = row.revision + 1;
    await tx.insert(r).values({
      purchaseOrderId: row.id,
      revision,
      kind: write.kind,
      body: write.body,
      changed: [...(write.changed ?? [])],
      createdBy: actor?.id ?? null,
      createdAt: now,
    });
    const [updated] = await tx
      .update(p)
      .set({ ...write.set, revision, version: row.version + 1, updatedAt: now })
      .where(eq(p.id, row.id))
      .returning();
    return updated!;
  }

  async function acknowledgeIn(
    tx: Tx,
    row: PurchaseOrder,
    via: PoAcknowledgedVia,
    actor: Actor,
  ): Promise<PurchaseOrder> {
    if (row.acknowledgedRevision === row.revision) return row;
    const now = clock.now();
    await tx.insert(k).values({
      purchaseOrderId: row.id,
      revision: row.revision,
      acknowledgedBy: actor.id,
      via,
      acknowledgedAt: now,
    });
    const [updated] = await tx
      .update(p)
      .set({ acknowledgedRevision: row.revision, version: row.version + 1, updatedAt: now })
      .where(eq(p.id, row.id))
      .returning();
    await audit(tx, actor, 'commerce.purchase_order.acknowledged', aggregate(row.id), {
      revision: row.revision,
      via,
    });
    return updated!;
  }

  /** The business's own purchase order, once issued; another's, or a draft, looks absent. */
  async function get(orgId: string, id: string, exec: Db | Tx = db): Promise<PurchaseOrder> {
    const [row] = await exec
      .select()
      .from(p)
      .where(and(eq(p.id, id), eq(p.buyerOrgId, orgId), ne(p.status, 'draft')));
    if (!row) throw purchaseOrderNotFound();
    return row;
  }

  async function detailOf(order: PurchaseOrder): Promise<PurchaseOrderDetail> {
    const [revisions, acknowledgments] = await Promise.all([
      db.select().from(r).where(eq(r.purchaseOrderId, order.id)).orderBy(asc(r.revision)),
      db.select().from(k).where(eq(k.purchaseOrderId, order.id)).orderBy(asc(k.revision)),
    ]);
    return { order, revisions, acknowledgments };
  }

  return { aggregate, lockOfOrder, bodyAt, takeNumber, revise, acknowledgeIn, get, detailOf };
}

export type PurchaseOrderStore = ReturnType<typeof purchaseOrderStore>;
