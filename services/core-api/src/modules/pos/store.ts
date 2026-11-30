// What the POS's services share (docs/design/seller-pos.md §2, §3): audit rows in the change's
// transaction, the series counters numbers are taken from under their row lock (P2), and reads
// that keep a seller to its own rows (P9).
import { writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, eq, sql } from 'drizzle-orm';
import { MAX_SEQ, type SeriesKind } from './rules';
import { posBills, posDevices, posSeries, type PosBill, type PosDevice } from './schema';
import type { Actor } from './ports';

export const notFound = (what: string) => new AppError('NOT_FOUND', 404, `No such ${what}.`);

export const isUniqueViolation = (error: unknown): boolean =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';

export function posStore(db: Db, clock: Clock) {
  const audit = (
    tx: Tx,
    actor: Actor,
    action: string,
    aggregate: { type: string; id: string },
    after: unknown,
  ) =>
    writeAudit(
      tx,
      {
        actor: { type: actor.type, id: actor.id },
        action,
        aggregate,
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /**
   * P2: `count` numbers from the series, consecutive, under the series row's lock: the first and
   * last taken. Fewer when the year's series is nearly used up; 409 `SERIES_FULL` when it is.
   */
  async function take(
    tx: Tx,
    key: { sellerOrgId: string; financialYear: string; prefix: string; kind: SeriesKind },
    count: number,
  ): Promise<{ first: number; last: number }> {
    const [current] = await tx
      .select()
      .from(posSeries)
      .where(
        and(
          eq(posSeries.sellerOrgId, key.sellerOrgId),
          eq(posSeries.financialYear, key.financialYear),
          eq(posSeries.prefix, key.prefix),
          eq(posSeries.kind, key.kind),
        ),
      )
      .for('update');
    const next = current?.nextNumber ?? 1;
    const n = Math.min(count, MAX_SEQ - next + 1);
    if (n < 1) {
      throw new AppError('SERIES_FULL', 409, 'This series has used every number this year.');
    }
    const [row] = await tx
      .insert(posSeries)
      .values({ ...key, nextNumber: 1 + n })
      .onConflictDoUpdate({
        target: [posSeries.sellerOrgId, posSeries.financialYear, posSeries.prefix, posSeries.kind],
        set: { nextNumber: sql`${posSeries.nextNumber} + ${n}` },
      })
      .returning();
    const after = row!.nextNumber;
    return { first: after - n, last: after - 1 };
  }

  /** The seller's own device (P9); another seller's is 404. */
  async function device(sellerOrgId: string, deviceId: string, exec: Db | Tx = db) {
    const [row] = await exec
      .select()
      .from(posDevices)
      .where(and(eq(posDevices.id, deviceId), eq(posDevices.sellerOrgId, sellerOrgId)));
    if (!row) throw notFound('device');
    return row;
  }

  async function lockDevice(tx: Tx, sellerOrgId: string, deviceId: string): Promise<PosDevice> {
    const [row] = await tx
      .select()
      .from(posDevices)
      .where(and(eq(posDevices.id, deviceId), eq(posDevices.sellerOrgId, sellerOrgId)))
      .for('update');
    if (!row) throw notFound('device');
    return row;
  }

  /** The seller's own bill (P9); another seller's is 404. */
  async function bill(sellerOrgId: string, billId: string, exec: Db | Tx = db): Promise<PosBill> {
    const [row] = await exec
      .select()
      .from(posBills)
      .where(and(eq(posBills.id, billId), eq(posBills.sellerOrgId, sellerOrgId)));
    if (!row) throw notFound('bill');
    return row;
  }

  async function lockBill(tx: Tx, sellerOrgId: string, billId: string): Promise<PosBill> {
    const [row] = await tx
      .select()
      .from(posBills)
      .where(and(eq(posBills.id, billId), eq(posBills.sellerOrgId, sellerOrgId)))
      .for('update');
    if (!row) throw notFound('bill');
    return row;
  }

  return { audit, take, device, lockDevice, bill, lockBill };
}

export type PosStore = ReturnType<typeof posStore>;
