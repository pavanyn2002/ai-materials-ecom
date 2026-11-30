// Takedown orders (docs/design/intermediary-takedowns.md): Support records an order, removes each
// piece of content through the module that owns it (the ports, wired in takedowns-wiring.ts), and
// records the reply; the sweep flags breaches and purges what the retention no longer covers.
// Every write is audited in its transaction, with ids and kinds only (T7).
import { auditLog, writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, count, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import {
  dueAt,
  FUTURE_SKEW_MS,
  isTargetRef,
  queueOrder,
  replyProblem,
  statusAfter,
  SWEEP_BATCH,
  TAKEDOWN,
  type Outcome,
  type RemovalResult,
  type TakedownKind,
  type TakedownStatus,
  type TargetKind,
} from './rules';
import { takedownOrders, takedownTargets, type TakedownOrder, type TakedownTarget } from './schema';
import { hoursFor, RETAIN_DAYS_SETTING } from './settings';

export interface Actor {
  type: 'staff' | 'system';
  id?: string | undefined;
  requestId?: string | undefined;
}

/** T2: each kind removed by its owning module; idempotent (T3). */
export interface TakedownPorts {
  remove(
    kind: TargetKind,
    ref: string,
    actor: { type: 'staff'; id: string; requestId?: string | undefined },
  ): Promise<RemovalResult>;
}

export interface TargetInput {
  kind: TargetKind;
  ref: string;
  locator?: string | undefined;
}

export interface OrderInput {
  kind: TakedownKind;
  source: string;
  reference: string;
  receivedAt: Date;
  requesterName: string;
  requesterContact: string;
  details?: string | undefined;
  targets: readonly TargetInput[];
}

export type QueueView = 'active' | 'closed';
const ACTIVE_LIMIT = 500;
const CLOSED_LIMIT = 100;
const DAY_MS = 86_400_000;
const AGGREGATE = 'takedown_order';

const notFound = () => new AppError('NOT_FOUND', 404, 'No such takedown order.');
const closed = () => new AppError('TAKEDOWN_CLOSED', 409, 'This order is closed.');

export function createTakedowns({
  db,
  clock,
  settings,
  ports,
  onBreach,
}: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: TakedownPorts;
  /** Told of each order the sweep finds past its deadline (the log's warning for the alarm). */
  onBreach?: ((order: Pick<TakedownOrder, 'id' | 'kind' | 'dueAt'>) => void) | undefined;
}) {
  const audit = (tx: Tx, actor: Actor, action: string, orderId: string, after: unknown) =>
    writeAudit(
      tx,
      {
        actor: { type: actor.type, ...(actor.id ? { id: actor.id } : {}) },
        action,
        aggregate: { type: AGGREGATE, id: orderId },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  const lockOrder = async (tx: Tx, id: string) => {
    const [row] = await tx
      .select()
      .from(takedownOrders)
      .where(eq(takedownOrders.id, id))
      .for('update');
    if (!row) throw notFound();
    return row;
  };

  const targetsOf = (exec: Db | Tx, orderId: string) =>
    exec
      .select()
      .from(takedownTargets)
      .where(eq(takedownTargets.orderId, orderId))
      .orderBy(asc(takedownTargets.createdAt), asc(takedownTargets.id));

  const checkTargets = (targets: readonly TargetInput[], existing: readonly TakedownTarget[]) => {
    const seen = new Set(existing.map((t) => `${t.kind}:${t.ref}`));
    for (const t of targets) {
      if (!isTargetRef(t.kind, t.ref)) {
        throw new AppError('VALIDATION', 422, `${t.ref} is not an id of a ${t.kind}.`);
      }
      const key = `${t.kind}:${t.ref}`;
      if (seen.has(key)) throw new AppError('TARGET_DUPLICATE', 409, `${t.ref} is already named.`);
      seen.add(key);
    }
  };

  const insertTargets = async (
    tx: Tx,
    orderId: string,
    targets: readonly TargetInput[],
    actor: Actor,
  ) => {
    const now = clock.now();
    const rows = targets.map((t) => ({
      id: newId('tdt'),
      orderId,
      kind: t.kind,
      ref: t.ref,
      locator: t.locator ?? null,
      status: 'pending' as const,
      createdBy: actor.id ?? 'system',
      createdAt: now,
    }));
    await tx.insert(takedownTargets).values(rows);
    return rows;
  };

  async function detail(id: string) {
    const [order] = await db.select().from(takedownOrders).where(eq(takedownOrders.id, id));
    if (!order) throw notFound();
    const trail = await db
      .select({
        action: auditLog.action,
        actorType: auditLog.actorType,
        actorId: auditLog.actorId,
        after: auditLog.after,
        createdAt: auditLog.createdAt,
      })
      .from(auditLog)
      .where(and(eq(auditLog.aggregateType, AGGREGATE), eq(auditLog.aggregateId, id)))
      .orderBy(asc(auditLog.createdAt), asc(auditLog.id));
    return { order, targets: await targetsOf(db, id), trail };
  }

  return {
    detail,

    /** T1: an order with its content; its deadline fixed from the setting in force at receipt. */
    async create(input: OrderInput, actor: Actor & { type: 'staff' }) {
      const now = clock.now();
      if (input.receivedAt.getTime() > now.getTime() + FUTURE_SKEW_MS) {
        throw new AppError(
          'RECEIVED_IN_FUTURE',
          422,
          'It cannot have been received later than now.',
        );
      }
      checkTargets(input.targets, []);
      const id = newId('tdo');
      await db.transaction(async (tx) => {
        await tx.insert(takedownOrders).values({
          id,
          kind: input.kind,
          source: input.source,
          reference: input.reference,
          receivedAt: input.receivedAt,
          dueAt: dueAt(input.receivedAt, hoursFor(settings, input.kind, input.receivedAt)),
          requesterName: input.requesterName,
          requesterContact: input.requesterContact,
          details: input.details ?? null,
          status: 'open',
          createdBy: actor.id!,
          createdAt: now,
          updatedAt: now,
        });
        const targets = await insertTargets(tx, id, input.targets, actor);
        await audit(tx, actor, 'takedowns.order.recorded', id, {
          kind: input.kind,
          targets: targets.map((t) => ({ id: t.id, kind: t.kind, ref: t.ref })),
        });
      });
      return detail(id);
    },

    /** The queue (§4): active ones overdue first; closed ones newest reply first. */
    async list(view: QueueView) {
      const now = clock.now();
      const rows = await db
        .select()
        .from(takedownOrders)
        .where(
          view === 'active'
            ? inArray(takedownOrders.status, ['open', 'actioned'])
            : eq(takedownOrders.status, 'closed'),
        )
        .orderBy(
          view === 'active' ? asc(takedownOrders.dueAt) : desc(takedownOrders.repliedAt),
          asc(takedownOrders.id),
        )
        .limit(view === 'active' ? ACTIVE_LIMIT : CLOSED_LIMIT);
      const ids = rows.map((r) => r.id);
      const counts =
        ids.length === 0
          ? []
          : await db
              .select({
                orderId: takedownTargets.orderId,
                total: count(),
                pending: sql<number>`count(*) filter (where ${takedownTargets.status} = 'pending')::int`,
              })
              .from(takedownTargets)
              .where(inArray(takedownTargets.orderId, ids))
              .groupBy(takedownTargets.orderId);
      const byOrder = new Map(counts.map((c) => [c.orderId, c]));
      return queueOrder(rows, now).map((order) => ({
        order,
        targets: Number(byOrder.get(order.id)?.total ?? 0),
        pending: Number(byOrder.get(order.id)?.pending ?? 0),
      }));
    },

    /** T5: more content under the same order and deadline; an actioned order waits again. */
    async addTargets(
      id: string,
      targets: readonly TargetInput[],
      actor: Actor & { type: 'staff' },
    ) {
      await db.transaction(async (tx) => {
        const order = await lockOrder(tx, id);
        if (order.status === 'closed') throw closed();
        checkTargets(targets, await targetsOf(tx, id));
        const added = await insertTargets(tx, id, targets, actor);
        if (order.status === 'actioned') TAKEDOWN.assert(order.status, 'open');
        await tx
          .update(takedownOrders)
          .set({ status: 'open', actionedAt: null, updatedAt: clock.now() })
          .where(eq(takedownOrders.id, id));
        await audit(tx, actor, 'takedowns.targets.added', id, {
          targets: added.map((t) => ({ id: t.id, kind: t.kind, ref: t.ref })),
        });
      });
      return detail(id);
    },

    /**
     * T2, T3: one piece removed through its module, outside this order's lock (the module opens
     * its own transaction); then recorded once under the lock. A concurrent second press finds the
     * target acted on and records nothing: the module's removal is idempotent.
     */
    async removeTarget(id: string, targetId: string, actor: Actor & { type: 'staff' }) {
      const [target] = await db
        .select()
        .from(takedownTargets)
        .where(and(eq(takedownTargets.id, targetId), eq(takedownTargets.orderId, id)));
      if (!target) throw notFound();
      const [order] = await db.select().from(takedownOrders).where(eq(takedownOrders.id, id));
      if (!order) throw notFound();
      if (order.status === 'closed') throw closed();
      if (target.status !== 'pending') {
        throw new AppError('TARGET_ALREADY_ACTED', 409, 'This content was already acted on.');
      }
      const result = await ports.remove(target.kind, target.ref, {
        type: 'staff',
        id: actor.id!,
        requestId: actor.requestId,
      });
      await db.transaction(async (tx) => {
        const locked = await lockOrder(tx, id);
        const [current] = await tx
          .select()
          .from(takedownTargets)
          .where(eq(takedownTargets.id, targetId))
          .for('update');
        if (!current || current.status !== 'pending') return;
        const now = clock.now();
        await tx
          .update(takedownTargets)
          .set({
            status: result.outcome,
            actedAt: now,
            actedBy: actor.id!,
            evidence: result.evidence,
          })
          .where(eq(takedownTargets.id, targetId));
        await audit(tx, actor, `takedowns.target.${result.outcome}`, id, {
          targetId,
          kind: current.kind,
          ref: current.ref,
          late: now.getTime() > locked.dueAt.getTime(),
        });
        const next = statusAfter(locked.status, await targetsOf(tx, id));
        if (next === locked.status) return;
        TAKEDOWN.assert(locked.status, next);
        await tx
          .update(takedownOrders)
          .set({ status: next, actionedAt: next === 'actioned' ? now : null, updatedAt: now })
          .where(eq(takedownOrders.id, id));
        if (next === 'actioned') {
          await audit(tx, actor, 'takedowns.order.actioned', id, {
            late: now.getTime() > locked.dueAt.getTime(),
          });
        }
      });
      return detail(id);
    },

    /** T5: the reply as sent to the requester; closes the order. */
    async reply(
      id: string,
      input: { outcome: Outcome; reply: string },
      actor: Actor & { type: 'staff' },
    ) {
      await db.transaction(async (tx) => {
        const order = await lockOrder(tx, id);
        const problem = replyProblem(order.status, input.outcome, await targetsOf(tx, id));
        if (problem === 'TAKEDOWN_CLOSED') throw closed();
        if (problem === 'TAKEDOWN_PENDING') {
          throw new AppError('TAKEDOWN_PENDING', 409, 'Some content still waits to be removed.');
        }
        if (problem === 'TAKEDOWN_REMOVED') {
          throw new AppError('TAKEDOWN_REMOVED', 409, 'Content was removed: the reply complies.');
        }
        TAKEDOWN.assert(order.status, 'closed');
        const now = clock.now();
        await tx
          .update(takedownOrders)
          .set({
            status: 'closed',
            outcome: input.outcome,
            reply: input.reply,
            repliedAt: now,
            repliedBy: actor.id!,
            updatedAt: now,
          })
          .where(eq(takedownOrders.id, id));
        await audit(tx, actor, 'takedowns.order.replied', id, { outcome: input.outcome });
      });
      return detail(id);
    },

    /** T6 and T4: flags breaches once, then purges closed orders past their retention. */
    async sweep(): Promise<number> {
      const now = clock.now();
      const system: Actor = { type: 'system' };
      const breached = await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(takedownOrders)
          .where(
            and(
              eq(takedownOrders.status, 'open' satisfies TakedownStatus),
              lte(takedownOrders.dueAt, now),
              isNull(takedownOrders.breachedAt),
            ),
          )
          .limit(SWEEP_BATCH)
          .for('update', { skipLocked: true });
        for (const row of rows) {
          await tx
            .update(takedownOrders)
            .set({ breachedAt: now, updatedAt: now })
            .where(eq(takedownOrders.id, row.id));
          await audit(tx, system, 'takedowns.order.breached', row.id, {
            dueAt: row.dueAt.toISOString(),
          });
        }
        return rows;
      });
      for (const row of breached) onBreach?.(row);
      const before = new Date(now.getTime() - settings.at(RETAIN_DAYS_SETTING, now) * DAY_MS);
      const purged = await db.transaction(async (tx) => {
        const rows = await tx
          .select({ id: takedownOrders.id })
          .from(takedownOrders)
          .where(
            and(
              eq(takedownOrders.status, 'closed'),
              lte(takedownOrders.repliedAt, before),
              isNull(takedownOrders.purgedAt),
            ),
          )
          .limit(SWEEP_BATCH)
          .for('update', { skipLocked: true });
        for (const { id } of rows) {
          await tx
            .update(takedownOrders)
            .set({
              requesterName: null,
              requesterContact: null,
              details: null,
              purgedAt: now,
              updatedAt: now,
            })
            .where(eq(takedownOrders.id, id));
          await tx
            .update(takedownTargets)
            .set({ evidence: null })
            .where(eq(takedownTargets.orderId, id));
          await audit(tx, system, 'takedowns.order.purged', id, {});
        }
        return rows.length;
      });
      return breached.length + purged;
    },
  };
}

export type Takedowns = ReturnType<typeof createTakedowns>;
