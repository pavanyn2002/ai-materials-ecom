// A business's outside suppliers (docs/design/off-platform-purchases.md O-S1; FG-23): dealers it
// buys from outside the platform, private to it. Added and edited by members who prepare its
// purchases (on the version seen), one active supplier per GSTIN, archived once nothing is open
// to it; never deleted, and never a party of the platform. Each change is audited without words.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { OUTSIDE_ENABLED, OUTSIDE_MAX_SUPPLIERS } from './outside-purchase-settings';
import { invalid, supplierOf, type SupplierInput } from './outside-purchase-rules';
import {
  commerceOutsidePurchaseOrders,
  commerceOutsideSuppliers,
  type OutsideSupplier,
} from './schema-outside-purchases';
import { orderStore, type Actor } from './store';

const s = commerceOutsideSuppliers;
const po = commerceOutsidePurchaseOrders;
const UNIQUE = '23505';

const pgCode = (error: unknown): string | undefined => {
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  return typeof e?.code === 'string'
    ? e.code
    : typeof e?.cause?.code === 'string'
      ? e.cause.code
      : undefined;
};
const notFound = () => new AppError('NOT_FOUND', 404, 'No such supplier.');
const exists = () =>
  new AppError('SUPPLIER_EXISTS', 409, 'The business already keeps a supplier with this GSTIN.');
const changed = () =>
  new AppError('SUPPLIER_CHANGED', 409, 'The supplier changed since you read it; read it again.');

/** FG-23: whether the business may record new outside purchases (its switch). */
export function assertOutsideEnabled(settings: SettingsReader, clock: Clock, orgId: string) {
  if (!settings.at(OUTSIDE_ENABLED, clock.now(), `party:${orgId}`)) {
    throw new AppError(
      'OUTSIDE_PURCHASES_OFF',
      409,
      'Outside purchases are switched off for this business.',
    );
  }
}

export function createOutsideSuppliers(deps: { db: Db; clock: Clock; settings: SettingsReader }) {
  const { db, clock, settings } = deps;
  const { audit } = orderStore(db, clock);
  const target = (id: string) => ({ type: 'outside_supplier', id });

  async function get(orgId: string, id: string, exec: Db | Tx = db): Promise<OutsideSupplier> {
    const [row] = await exec
      .select()
      .from(s)
      .where(and(eq(s.id, id), eq(s.buyerOrgId, orgId)));
    if (!row) throw notFound();
    return row;
  }

  async function lock(tx: Tx, orgId: string, id: string): Promise<OutsideSupplier> {
    const [row] = await tx
      .select()
      .from(s)
      .where(and(eq(s.id, id), eq(s.buyerOrgId, orgId)))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  function checked(input: SupplierInput) {
    const { fields, problems } = supplierOf(input);
    if (problems.length > 0) throw invalid('SUPPLIER_INVALID', problems);
    return fields;
  }

  async function guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (pgCode(error) === UNIQUE) throw exists();
      throw error;
    }
  }

  return {
    get,

    /** The business's suppliers, active first by name; archived ones too when asked. */
    list: (orgId: string, withArchived = false) =>
      db
        .select()
        .from(s)
        .where(and(eq(s.buyerOrgId, orgId), withArchived ? undefined : eq(s.status, 'active')))
        .orderBy(asc(s.status), asc(s.name))
        .limit(1000),

    /** Several of the business's suppliers by id (another business's are left out). */
    async many(orgId: string, ids: readonly string[]): Promise<OutsideSupplier[]> {
      if (ids.length === 0) return [];
      return db
        .select()
        .from(s)
        .where(and(eq(s.buyerOrgId, orgId), inArray(s.id, [...new Set(ids)])));
    },

    /** O-S1: a new supplier. 422 `SUPPLIER_INVALID`; 409 `SUPPLIER_EXISTS`, `SUPPLIER_LIMIT`. */
    create: (orgId: string, input: SupplierInput, actor: Actor) =>
      guarded(async () => {
        assertOutsideEnabled(settings, clock, orgId);
        const fields = checked(input);
        return db.transaction(async (tx) => {
          // Review L2: a business's creates in turn, so the limit holds.
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.osp:${orgId}`}))`);
          const [kept] = await tx
            .select({ n: count() })
            .from(s)
            .where(and(eq(s.buyerOrgId, orgId), eq(s.status, 'active')));
          const most = settings.at(OUTSIDE_MAX_SUPPLIERS);
          if ((kept?.n ?? 0) >= most) {
            throw new AppError(
              'SUPPLIER_LIMIT',
              409,
              `A business keeps at most ${most} active outside suppliers; archive one first.`,
            );
          }
          const now = clock.now();
          const [row] = await tx
            .insert(s)
            .values({
              id: newId('osp'),
              buyerOrgId: orgId,
              ...fields,
              status: 'active',
              createdBy: actor.id,
              version: 1,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(tx, actor, 'commerce.outside_supplier.created', target(row!.id), {
            hasGstin: row!.gstin !== null,
            hasUdyam: row!.udyam !== null,
          });
          return row!;
        });
      }),

    /** O-S1: a supplier's fields again, on the version seen. */
    update: (orgId: string, id: string, input: SupplierInput & { version: number }, actor: Actor) =>
      guarded(() =>
        db.transaction(async (tx) => {
          const current = await lock(tx, orgId, id);
          if (current.version !== input.version) throw changed();
          if (current.status !== 'active') {
            throw new AppError('SUPPLIER_ARCHIVED', 409, 'An archived supplier is not edited.');
          }
          const fields = checked(input);
          const [row] = await tx
            .update(s)
            .set({ ...fields, version: current.version + 1, updatedAt: clock.now() })
            .where(eq(s.id, id))
            .returning();
          await audit(tx, actor, 'commerce.outside_supplier.changed', target(id), {
            version: row!.version,
          });
          return row!;
        }),
      ),

    /** O-S1: archived once no draft or issued order is open to it (409 `SUPPLIER_IN_USE`). */
    archive: (orgId: string, id: string, version: number, actor: Actor) =>
      db.transaction(async (tx) => {
        const current = await lock(tx, orgId, id);
        if (current.version !== version) throw changed();
        if (current.status === 'archived') return current;
        const [open] = await tx
          .select({ id: po.id })
          .from(po)
          .where(and(eq(po.supplierId, id), inArray(po.status, ['draft', 'issued'])))
          .limit(1);
        if (open) {
          throw new AppError(
            'SUPPLIER_IN_USE',
            409,
            'An order to this supplier is still open; close or cancel it first.',
          );
        }
        const [row] = await tx
          .update(s)
          .set({ status: 'archived', version: current.version + 1, updatedAt: clock.now() })
          .where(eq(s.id, id))
          .returning();
        await audit(tx, actor, 'commerce.outside_supplier.archived', target(id), {});
        return row!;
      }),
  };
}

export type OutsideSuppliers = ReturnType<typeof createOutsideSuppliers>;
