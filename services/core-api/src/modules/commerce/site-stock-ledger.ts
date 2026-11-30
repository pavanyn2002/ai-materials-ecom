// A business's site stock, its ledger (docs/design/site-inventory.md S2; plan TD-26): a site's
// lock, its balance rows found or opened under it, and one movement posted with its balance's
// change in the same transaction. A movement that would leave a bucket below nothing is refused
// before anything is written; the database's check refuses it too.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, eq, sql } from 'drizzle-orm';
import {
  commerceSiteStock,
  commerceSiteStockMovements,
  type SiteStock,
  type SiteStockMovement,
} from './schema-site-stock';
import {
  belowNothing,
  moved,
  type Bucket,
  type Buckets,
  type MovementKind,
  type WasteReason,
} from './site-stock-rules';

const b = commerceSiteStock;
const m = commerceSiteStockMovements;

/** 409 when goods asked for are no longer in the bucket (issued, sent or used already). */
export const inUse = (
  message = 'Those goods are no longer in the store: they were issued, sent or used.',
) => new AppError('SITE_STOCK_IN_USE', 409, message);

/** What identifies a balance: the site, the variant, its unit and lot. */
export interface BalanceKey {
  orgId: string;
  contextId: string;
  variantId: string;
  unit: string;
  lot: string;
  /** The order line's description, kept when the balance is first opened. */
  name: string;
}

/** A movement to post, beyond its balance and its way. */
export interface MovementFields {
  kind: MovementKind;
  from: Bucket;
  to: Bucket;
  quantity: number;
  orderId?: string | null;
  /** FG-23 (O-R2): the outside order whose line fed it. */
  outsidePoId?: string | null;
  lineNo?: number | null;
  issueId?: string | null;
  transferId?: string | null;
  returnId?: string | null;
  reversesId?: string | null;
  crew?: string | null;
  workPackage?: string | null;
  reason?: WasteReason | null;
  note?: string | null;
  expected?: number | null;
  counted?: number | null;
  occurredAt?: Date;
  recordedBy: string;
  requestKey?: string | null;
  requestHash?: string | null;
}

export const bucketsOf = (row: SiteStock): Buckets => ({
  available: row.available,
  issued: row.issued,
  inTransit: row.inTransit,
  consumed: row.consumed,
  wasted: row.wasted,
  returned: row.returned,
  lost: row.lost,
  received: row.received,
  adjusted: row.adjusted,
  transferredIn: row.transferredIn,
  transferredOut: row.transferredOut,
});

export function createSiteStockLedger(deps: { db: Db; clock: Clock }) {
  const { clock } = deps;

  /** S2: one site's stock changes in turn (two sites: in id order, `lockSites`). */
  const lockSite = (tx: Tx, contextId: string) =>
    tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.sst:${contextId}`}))`);

  async function lockSites(tx: Tx, contextIds: readonly string[]) {
    for (const id of [...new Set(contextIds)].sort()) await lockSite(tx, id);
  }

  /** A balance of the site by id, locked; undefined when it is not this business's site's. */
  async function balanceById(tx: Tx, orgId: string, contextId: string, id: string) {
    const [row] = await tx
      .select()
      .from(b)
      .where(and(eq(b.id, id), eq(b.buyerOrgId, orgId), eq(b.contextId, contextId)))
      .for('update');
    return row;
  }

  /** The balance for a key, opened empty when the site never held it; locked. */
  async function balanceFor(tx: Tx, key: BalanceKey): Promise<SiteStock> {
    const now = clock.now();
    await tx
      .insert(b)
      .values({
        id: newId('ssb'),
        buyerOrgId: key.orgId,
        contextId: key.contextId,
        variantId: key.variantId,
        unit: key.unit,
        lot: key.lot,
        name: key.name.slice(0, 300) || key.variantId,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(b)
      .where(
        and(
          eq(b.contextId, key.contextId),
          eq(b.variantId, key.variantId),
          eq(b.unit, key.unit),
          eq(b.lot, key.lot),
        ),
      )
      .for('update');
    return row!;
  }

  /**
   * S2: posts one movement and its balance's change. Refused (409 `SITE_STOCK_IN_USE`) when a
   * bucket would go below nothing. Answers the movement and the balance after it.
   */
  async function post(
    tx: Tx,
    balance: SiteStock,
    f: MovementFields,
    refusal?: AppError,
  ): Promise<{ movement: SiteStockMovement; balance: SiteStock }> {
    const next = moved(bucketsOf(balance), f.from, f.to, f.quantity);
    if (belowNothing(next)) throw refusal ?? inUse();
    const now = clock.now();
    const [after] = await tx
      .update(b)
      .set({ ...next, version: balance.version + 1, updatedAt: now })
      .where(eq(b.id, balance.id))
      .returning();
    const [movement] = await tx
      .insert(m)
      .values({
        id: newId('ssm'),
        buyerOrgId: balance.buyerOrgId,
        contextId: balance.contextId,
        balanceId: balance.id,
        kind: f.kind,
        fromBucket: f.from,
        toBucket: f.to,
        quantity: f.quantity,
        orderId: f.orderId ?? null,
        outsidePoId: f.outsidePoId ?? null,
        lineNo: f.lineNo ?? null,
        issueId: f.issueId ?? null,
        transferId: f.transferId ?? null,
        returnId: f.returnId ?? null,
        reversesId: f.reversesId ?? null,
        crew: f.crew ?? null,
        workPackage: f.workPackage ?? null,
        reason: f.reason ?? null,
        note: f.note ?? null,
        expected: f.expected ?? null,
        counted: f.counted ?? null,
        occurredAt: f.occurredAt ?? now,
        recordedBy: f.recordedBy,
        recordedAt: now,
        requestKey: f.requestKey ?? null,
        requestHash: f.requestHash ?? null,
      })
      .returning();
    return { movement: movement!, balance: after! };
  }

  return { lockSite, lockSites, balanceById, balanceFor, post };
}

export type SiteStockLedger = ReturnType<typeof createSiteStockLedger>;
