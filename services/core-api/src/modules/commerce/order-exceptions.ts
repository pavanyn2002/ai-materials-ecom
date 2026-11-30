// The order exception workspace (docs/design/supplier-fulfilment.md F7 to F10; plan TD-09):
// each marketplace order's trouble is one stored exception with an accountable owner at Ops, a
// next step, a response and a resolve deadline, its escalation, the buyer's notice and a history
// kept as written. Ops' derived board (marketplace-operations.md M5) is where most are found; a
// supplier's own report (a delay, a failed attempt) opens the rest. Nothing here moves an order,
// restricts a supplier or decides money: people do, on the order's own routes.
import { SellerOrderTroubleRaisedV1, type KnownEvent } from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, notExists, or, sql } from 'drizzle-orm';
import type { PlaceFilter } from '../cities';
import type { SettingsReader } from '../settings';
import type { Exceptions } from './exceptions';
import {
  assertClosure,
  deadlinesFrom,
  escalationDue,
  FIRST_STEP,
  NEXT_STEPS,
  recurs,
  SUPPLIER_FAULT_KINDS,
  tellsBuyer,
  TROUBLE_OVER,
  type ExceptionAction,
  type ExceptionSource,
  type NextStep,
  type OrderExceptionKind,
  type Resolution,
} from './fulfilment-rules';
import {
  EXCEPTION_RESOLVE_HOURS,
  EXCEPTION_RESPOND_HOURS,
  EXCEPTION_REVIEW_DAYS,
} from './fulfilment-settings';
import { materialsOrders, type MaterialsOrder } from './schema';
import {
  commerceOrderExceptionActions,
  commerceOrderExceptions,
  type OrderExceptionActionRow,
  type OrderExceptionRow,
} from './schema-fulfilment';
import { EXCEPTION_RETURNED_DAYS } from './settings';
import type { Actor, OrderStore } from './store';

const DAY_MS = 86_400_000;
const LIST_LIMIT = 200;
const SWEEP_BATCH = 100;
/** The derived board's own limit: at it, an absent row proves nothing. */
const DERIVED_LIMIT = 200;
const NOTE_MAX = 500;
/** Kinds found from a shipment: left alone when Logistics could not be read. */
const SHIPMENT_KINDS: readonly OrderExceptionKind[] = [
  'delivery_failed',
  'proof_pending',
  'pickup_unconfirmed',
  'return_stuck',
];
/** A supplier's reports that end with the order's delivery or cancellation. */
const REPORTED_UNTIL_OVER: readonly OrderExceptionKind[] = [
  'supplier_delay',
  'recipient_unavailable',
  'delivery_failed',
];

/** Postgres' errors when two servers meet: unique, serialization, deadlock, lock not available. */
const CLASH_CODES = ['23505', '40001', '40P01', '55P03'];

const t = commerceOrderExceptions;
const a = commerceOrderExceptionActions;

const notFound = () => new AppError('NOT_FOUND', 404, 'No such exception.');
const closed = () => new AppError('EXCEPTION_CLOSED', 409, 'The exception is closed.');
const notOwner = () =>
  new AppError('NOT_EXCEPTION_OWNER', 403, 'Only its owner does this; take it over first.');
const clip = (text: string | null | undefined) => {
  const trimmed = text?.trim();
  return trimmed ? trimmed.slice(0, NOTE_MAX) : null;
};

/** What opening needs of the order: whose it is, and whom to tell. */
export type ExceptionOrder = Pick<
  MaterialsOrder,
  'id' | 'sellerOrgId' | 'checkoutId' | 'customerId'
>;

export interface OpenException {
  order: ExceptionOrder;
  kind: OrderExceptionKind;
  source: ExceptionSource;
  /** When the trouble began. */
  since: Date;
  shipmentId?: string | null | undefined;
  note?: string | null | undefined;
  /** A delay's new date, for the buyer's notice. */
  expectedDate?: string | null | undefined;
  actor: Actor | null;
}

export interface ExceptionFilter {
  status?: 'open' | 'resolved' | undefined;
  /** `mine`: the caller's; `unassigned`: nobody's. */
  owner?: 'mine' | 'unassigned' | undefined;
  escalated?: boolean | undefined;
  orderId?: string | undefined;
  kind?: OrderExceptionKind | undefined;
}

export function createOrderExceptions(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  /** Ops' derived board (marketplace-operations.md M5). */
  derived: Pick<Exceptions, 'list'>;
  /**
   * goods-receiving.md R10 (TD-10): after a person closes a `shortage` or `quality_hold`, the
   * order's money is brought in line at once (the sweep is the fallback).
   */
  onResolved?: ((row: OrderExceptionRow) => Promise<unknown>) | undefined;
  /**
   * invoice-matching.md M12 (TD-15): asked under the exception's lock before a person closes one;
   * it refuses a close the order's own state does not allow.
   */
  beforeResolve?: ((tx: Tx, row: OrderExceptionRow) => Promise<void>) | undefined;
}) {
  const { db, clock, settings, store } = deps;
  const { audit, publish } = store;
  const target = (id: string) => ({ type: 'order_exception', id });

  /** One more line of an exception's history; the caller holds its row's lock (or just made it). */
  async function act(
    tx: Tx,
    exceptionId: string,
    action: ExceptionAction,
    actor: Actor | null,
    detail: Record<string, string | number | null>,
  ) {
    const [last] = await tx
      .select({ seq: sql<number>`coalesce(max(${a.seq}), 0)` })
      .from(a)
      .where(eq(a.exceptionId, exceptionId));
    await tx.insert(a).values({
      exceptionId,
      seq: Number(last?.seq ?? 0) + 1,
      action,
      actorType: actor?.type ?? 'system',
      actorId: actor?.id ?? null,
      detail,
      at: clock.now(),
    });
  }

  async function lock(tx: Tx, id: string): Promise<OrderExceptionRow> {
    const [row] = await tx.select().from(t).where(eq(t.id, id)).for('update');
    if (!row) throw notFound();
    return row;
  }

  async function patch(tx: Tx, row: OrderExceptionRow, set: Partial<OrderExceptionRow>) {
    const [next] = await tx
      .update(t)
      .set({ ...set, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(t.id, row.id))
      .returning();
    return next!;
  }

  /** F7: the buyer is told once per report; the event's id is kept to show a failed delivery. */
  async function notify(
    tx: Tx,
    row: OrderExceptionRow,
    order: ExceptionOrder,
    expectedDate: string | null,
  ): Promise<OrderExceptionRow> {
    if (!tellsBuyer(row.kind) || !order.checkoutId) return row;
    const envelope = await publish(tx, SellerOrderTroubleRaisedV1, {
      orderId: order.id,
      checkoutId: order.checkoutId,
      customerId: order.customerId,
      sellerOrgId: order.sellerOrgId,
      exceptionId: row.id,
      kind: row.kind,
      expectedDate,
    });
    const next = await patch(tx, row, { noticeEventId: envelope.id, noticeFailedAt: null });
    await act(tx, row.id, 'buyer_notified', null, { eventId: envelope.id, expectedDate });
    return next;
  }

  /**
   * F7: the order's exception of this kind, opened unless one is open already or the trouble is
   * the one a person closed. Run under the order's lock for a report; the unique indexes settle
   * two sweeps at once.
   */
  async function open(
    tx: Tx,
    input: OpenException,
  ): Promise<{ row: OrderExceptionRow; opened: boolean }> {
    const { order, kind } = input;
    const [latest] = await tx
      .select()
      .from(t)
      .where(and(eq(t.orderId, order.id), eq(t.kind, kind)))
      .orderBy(desc(t.occurrence))
      .limit(1);
    if (latest && (latest.status === 'open' || !recurs(input.since, latest.resolvedAt))) {
      return { row: latest, opened: false };
    }
    const now = clock.now();
    const deadlines = deadlinesFrom(
      now,
      settings.at(EXCEPTION_RESPOND_HOURS),
      settings.at(EXCEPTION_RESOLVE_HOURS),
    );
    const [inserted] = await tx
      .insert(t)
      .values({
        id: newId('oex'),
        orderId: order.id,
        sellerOrgId: order.sellerOrgId,
        kind,
        occurrence: (latest?.occurrence ?? 0) + 1,
        source: input.source,
        status: 'open',
        since: input.since,
        shipmentId: input.shipmentId ?? null,
        note: clip(input.note),
        nextStep: FIRST_STEP[kind],
        ...deadlines,
        escalationLevel: 0,
        openedAt: now,
        version: 1,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (!inserted) {
      // Another sweep opened it between the read and the insert.
      const [other] = await tx
        .select()
        .from(t)
        .where(and(eq(t.orderId, order.id), eq(t.kind, kind)))
        .orderBy(desc(t.occurrence))
        .limit(1);
      if (!other) throw notFound();
      return { row: other, opened: false };
    }
    await act(tx, inserted.id, 'opened', input.actor, {
      kind,
      source: input.source,
      nextStep: inserted.nextStep,
    });
    await audit(tx, input.actor, 'commerce.order_exception.opened', target(inserted.id), {
      orderId: order.id,
      kind,
      source: input.source,
    });
    const row = await notify(tx, inserted, order, input.expectedDate ?? null);
    return { row, opened: true };
  }

  async function close(
    tx: Tx,
    row: OrderExceptionRow,
    resolution: Resolution,
    evidence: string | null,
    actor: Actor | null,
  ) {
    const now = clock.now();
    const next = await patch(tx, row, {
      status: 'resolved',
      resolution,
      evidence,
      resolvedBy: actor?.id ?? null,
      resolvedAt: now,
    });
    await act(tx, row.id, 'resolved', actor, { resolution });
    await audit(tx, actor, 'commerce.order_exception.resolved', target(row.id), {
      orderId: row.orderId,
      kind: row.kind,
      resolution,
    });
    return next;
  }

  /** Open exceptions of these ids, closed by the system as `cleared`; each in its own transaction. */
  async function clear(ids: readonly string[]): Promise<number> {
    let cleared = 0;
    for (const id of ids) {
      cleared += await db.transaction(async (tx) => {
        const row = await lock(tx, id);
        if (row.status !== 'open') return 0;
        await close(tx, row, 'cleared', null, null);
        return 1;
      });
    }
    return cleared;
  }

  /** F7: orders their supplier declined, cancelled or let lapse, not yet given an exception. */
  async function supplierCancelled(now: Date) {
    const since = new Date(now.getTime() - settings.at(EXCEPTION_RETURNED_DAYS) * DAY_MS);
    return db
      .select()
      .from(materialsOrders)
      .where(
        and(
          eq(materialsOrders.kind, 'marketplace'),
          inArray(materialsOrders.status, ['cancelled', 'refunding', 'refunded']),
          or(
            eq(materialsOrders.cancelledBy, 'seller'),
            and(
              eq(materialsOrders.cancelledBy, 'system'),
              eq(materialsOrders.cancelReason, 'not_accepted'),
            ),
          ),
          gte(materialsOrders.updatedAt, since),
          notExists(
            db
              .select({ id: t.id })
              .from(t)
              .where(and(eq(t.orderId, materialsOrders.id), eq(t.kind, 'supplier_cancelled'))),
          ),
        ),
      )
      .orderBy(asc(materialsOrders.updatedAt))
      .limit(SWEEP_BATCH);
  }

  /**
   * The sweep's opening of one exception, in its own transaction. One order's failure must not
   * stop the rest, so it is kept in `failed` and the sweep goes on; a clash with another server
   * (a unique, serialization, deadlock or lock error) is expected and left for the next sweep.
   * Anything else is raised by the sweep once it has done everything else, with the order and
   * kind, so a failure that repeats is seen where the job's errors are.
   */
  async function opening(input: OpenException, failed: string[]): Promise<boolean> {
    try {
      return (await db.transaction((tx) => open(tx, input))).opened;
    } catch (error) {
      const code = ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string }))
        .code;
      if (!code || !CLASH_CODES.includes(code)) {
        const why = error instanceof Error ? error.message : String(error);
        failed.push(`${input.order.id} ${input.kind}: ${why}`);
      }
      return false;
    }
  }

  const api = {
    open,

    /** goods-receiving.md R10 (TD-10, L4): words put first on the order's open exception, once. */
    async noteOpen(tx: Tx, orderId: string, kind: OrderExceptionKind, text: string): Promise<void> {
      const [found] = await tx
        .select({ id: t.id })
        .from(t)
        .where(and(eq(t.orderId, orderId), eq(t.kind, kind), eq(t.status, 'open')));
      if (!found) return;
      const row = await lock(tx, found.id);
      if (row.status !== 'open' || row.note?.startsWith(text)) return;
      await patch(tx, row, { note: clip(`${text} ${row.note ?? ''}`) });
    },

    /**
     * goods-receiving.md R7 (TD-10): the order's open exception of this kind closed by the system
     * as `cleared` (held goods all decided), in the caller's transaction; none open, nothing.
     */
    async clearOpen(tx: Tx, orderId: string, kind: OrderExceptionKind): Promise<boolean> {
      const [found] = await tx
        .select({ id: t.id })
        .from(t)
        .where(and(eq(t.orderId, orderId), eq(t.kind, kind), eq(t.status, 'open')));
      if (!found) return false;
      const row = await lock(tx, found.id);
      if (row.status !== 'open') return false;
      await close(tx, row, 'cleared', null, null);
      return true;
    },

    /**
     * TD-12 (payment-visibility.md Y6, Y7): the order's open exception of this kind checked again
     * (by Ops, or a stuck refund handed back by the system), one more line of its history, its
     * note brought up to date, in the caller's transaction. Its id, or null when none is open.
     */
    async retried(
      tx: Tx,
      orderId: string,
      kind: OrderExceptionKind,
      actor: Actor | null,
      detail: Record<string, string | number | null>,
      note?: string | undefined,
    ): Promise<string | null> {
      const [found] = await tx
        .select({ id: t.id })
        .from(t)
        .where(and(eq(t.orderId, orderId), eq(t.kind, kind), eq(t.status, 'open')));
      if (!found) return null;
      const row = await lock(tx, found.id);
      if (row.status !== 'open') return null;
      if (note !== undefined && clip(note) !== row.note) await patch(tx, row, { note: clip(note) });
      await act(tx, row.id, 'retried', actor, detail);
      return row.id;
    },

    /** F7: a delay's date moved on its open exception: the buyer is told of the new date. */
    async renotify(
      tx: Tx,
      order: ExceptionOrder,
      kind: OrderExceptionKind,
      expectedDate: string | null,
    ): Promise<void> {
      const [found] = await tx
        .select({ id: t.id })
        .from(t)
        .where(and(eq(t.orderId, order.id), eq(t.kind, kind), eq(t.status, 'open')));
      if (!found) return;
      const row = await lock(tx, found.id);
      if (row.status === 'open') await notify(tx, row, order, expectedDate);
    },

    /**
     * F7, F8: the sweep. Opens an exception for each kind Ops' board derives and for each order
     * its supplier cancelled; closes as `cleared` those whose trouble ended by itself; escalates
     * those past a deadline, one level a pass. Each step is its own transaction and is safe to
     * run twice or on two servers.
     */
    async sweep(): Promise<number> {
      const now = clock.now();
      let changed = 0;
      const failed: string[] = [];
      const listed = await deps.derived.list();
      const live = new Set<string>();
      for (const found of listed.exceptions) {
        for (const kind of found.kinds) {
          live.add(`${found.order.id}|${kind}`);
          const shipment = SHIPMENT_KINDS.includes(kind);
          const opened = await opening(
            {
              order: found.order,
              kind,
              source: 'derived',
              since: found.sinceByKind[kind] ?? found.since,
              shipmentId: shipment ? found.shipmentId : null,
              note: shipment ? found.note : null,
              actor: null,
            },
            failed,
          );
          if (opened) changed += 1;
        }
      }
      for (const order of await supplierCancelled(now)) {
        const opened = await opening(
          {
            order,
            kind: 'supplier_cancelled',
            source: 'derived',
            since: order.refundRequestedAt ?? order.updatedAt,
            note: order.cancelReason,
            actor: null,
          },
          failed,
        );
        if (opened) changed += 1;
      }

      // Derived kinds no longer found ended by themselves; a full or partial board proves nothing.
      if (listed.exceptions.length < DERIVED_LIMIT) {
        const openDerived = await db
          .select({ id: t.id, orderId: t.orderId, kind: t.kind })
          .from(t)
          .where(
            and(eq(t.status, 'open'), eq(t.source, 'derived'), ne(t.kind, 'supplier_cancelled')),
          )
          .orderBy(asc(t.openedAt))
          .limit(SWEEP_BATCH * 5);
        changed += await clear(
          openDerived
            .filter(
              (e) =>
                !live.has(`${e.orderId}|${e.kind}`) &&
                !(listed.partial && SHIPMENT_KINDS.includes(e.kind)),
            )
            .map((e) => e.id),
        );
      }
      // A supplier's report ends when its order is delivered, in a claim or return, or cancelled.
      const over = await db
        .select({ id: t.id })
        .from(t)
        .innerJoin(materialsOrders, eq(materialsOrders.id, t.orderId))
        .where(
          and(
            eq(t.status, 'open'),
            eq(t.source, 'reported'),
            inArray(t.kind, [...REPORTED_UNTIL_OVER]),
            inArray(materialsOrders.status, [...TROUBLE_OVER]),
          ),
        )
        .limit(SWEEP_BATCH);
      changed += await clear(over.map((e) => e.id));

      // F8: a missed response, then a missed resolution.
      const due = await db
        .select({ id: t.id })
        .from(t)
        .where(
          and(
            eq(t.status, 'open'),
            or(
              and(lt(t.escalationLevel, 1), isNull(t.respondedAt), lt(t.respondBy, now)),
              and(lt(t.escalationLevel, 2), lt(t.resolveBy, now)),
            ),
          ),
        )
        .orderBy(asc(t.respondBy))
        .limit(SWEEP_BATCH);
      for (const { id } of due) {
        changed += await db.transaction(async (tx) => {
          const row = await lock(tx, id);
          if (row.status !== 'open') return 0;
          const step = escalationDue(row, now);
          if (!step) return 0;
          await patch(tx, row, {
            escalationLevel: step.level,
            escalatedAt: now,
            escalationReason: step.reason,
          });
          await act(tx, row.id, 'escalated', null, { level: step.level, reason: step.reason });
          await audit(tx, null, 'commerce.order_exception.escalated', target(row.id), {
            orderId: row.orderId,
            level: step.level,
            reason: step.reason,
          });
          return 1;
        });
      }
      if (failed.length > 0) {
        // Everything else is done; the job reports this, and the next sweep tries them again.
        throw new Error(
          `order exceptions: ${failed.length} could not be opened: ${failed.slice(0, 5).join('; ')}`,
        );
      }
      return changed;
    },

    /** Ops' workspace: escalated first, then the nearest response deadline. At most 200. */
    async list(filter: ExceptionFilter, me: string, place?: PlaceFilter | undefined) {
      return db
        .select({ exception: t, order: materialsOrders })
        .from(t)
        .innerJoin(materialsOrders, eq(materialsOrders.id, t.orderId))
        .where(
          and(
            eq(t.status, filter.status ?? 'open'),
            filter.owner === 'mine' ? eq(t.ownerId, me) : undefined,
            filter.owner === 'unassigned' ? isNull(t.ownerId) : undefined,
            filter.escalated === undefined
              ? undefined
              : filter.escalated
                ? gte(t.escalationLevel, 1)
                : eq(t.escalationLevel, 0),
            filter.orderId ? eq(t.orderId, filter.orderId) : undefined,
            filter.kind ? eq(t.kind, filter.kind) : undefined,
            // Staff scoped to cities see theirs only, kept in the query before the limit.
            place ? place(materialsOrders.city, materialsOrders.pincode) : undefined,
          ),
        )
        .orderBy(desc(t.escalationLevel), asc(t.respondBy), asc(t.id))
        .limit(LIST_LIMIT);
    },

    /** One exception with its order and its history, oldest first. */
    async get(id: string) {
      const [found] = await db
        .select({ exception: t, order: materialsOrders })
        .from(t)
        .innerJoin(materialsOrders, eq(materialsOrders.id, t.orderId))
        .where(eq(t.id, id));
      if (!found) throw notFound();
      const actions: OrderExceptionActionRow[] = await db
        .select()
        .from(a)
        .where(eq(a.exceptionId, id))
        .orderBy(asc(a.seq));
      return { ...found, actions };
    },

    /** The open exceptions of these orders (the supplier's queue, the buyer's order). */
    async openOf(orderIds: readonly string[]): Promise<OrderExceptionRow[]> {
      if (orderIds.length === 0) return [];
      return db
        .select()
        .from(t)
        .where(and(eq(t.status, 'open'), inArray(t.orderId, [...new Set(orderIds)])))
        .orderBy(asc(t.openedAt));
    },

    /**
     * F10: the orders of each supplier that went wrong by its own doing in the review window,
     * for Ops to weigh; a count, never a decision.
     */
    async faults(sellerOrgIds: readonly string[]): Promise<Map<string, number>> {
      if (sellerOrgIds.length === 0) return new Map();
      const since = new Date(clock.now().getTime() - settings.at(EXCEPTION_REVIEW_DAYS) * DAY_MS);
      const rows = await db
        // An order delayed and then late is one order that went wrong, not two.
        .select({
          sellerOrgId: t.sellerOrgId,
          faults: sql<number>`count(distinct ${t.orderId})::int`,
        })
        .from(t)
        .where(
          and(
            inArray(t.sellerOrgId, [...new Set(sellerOrgIds)]),
            inArray(t.kind, [...SUPPLIER_FAULT_KINDS]),
            gte(t.openedAt, since),
          ),
        )
        .groupBy(t.sellerOrgId);
      return new Map(rows.map((r) => [r.sellerOrgId, Number(r.faults)]));
    },

    /**
     * F8: its accountable owner, taken or given. Giving it to another when it has an owner needs
     * the reason. 409 `EXCEPTION_CLOSED`; 422 `REASON_REQUIRED`.
     */
    async assign(
      id: string,
      input: { ownerId: string; reason?: string | undefined },
      actor: Actor,
    ) {
      return db.transaction(async (tx) => {
        const row = await lock(tx, id);
        if (row.status !== 'open') throw closed();
        if (row.ownerId === input.ownerId) return row;
        const reason = clip(input.reason);
        if (row.ownerId !== null && (!reason || reason.length < 3)) {
          throw new AppError('REASON_REQUIRED', 422, 'Say why it changes hands.');
        }
        const next = await patch(tx, row, { ownerId: input.ownerId, assignedAt: clock.now() });
        const action = row.ownerId === null ? 'assigned' : 'reassigned';
        await act(tx, row.id, action, actor, { from: row.ownerId, to: input.ownerId, reason });
        await audit(tx, actor, `commerce.order_exception.${action}`, target(row.id), {
          orderId: row.orderId,
          from: row.ownerId,
          to: input.ownerId,
        });
        return next;
      });
    },

    /** F8: its owner's answer: the next step, a note and when it falls due. Owner only. */
    async respond(
      id: string,
      input: { nextStep: NextStep; note: string; dueAt?: Date | undefined },
      actor: Actor,
    ) {
      if (!(NEXT_STEPS as readonly string[]).includes(input.nextStep)) {
        throw new AppError('NEXT_STEP_INVALID', 422, 'Choose the next step.');
      }
      const note = clip(input.note);
      if (!note || note.length < 3) {
        throw new AppError('NOTE_INVALID', 422, 'Write a note of 3 to 500 characters.');
      }
      return db.transaction(async (tx) => {
        const row = await lock(tx, id);
        if (row.status !== 'open') throw closed();
        if (row.ownerId !== actor.id) throw notOwner();
        const now = clock.now();
        if (input.dueAt && input.dueAt <= now) {
          throw new AppError('DUE_INVALID', 422, 'The next step falls due later than now.');
        }
        const next = await patch(tx, row, {
          nextStep: input.nextStep,
          nextStepNote: note,
          nextStepDue: input.dueAt ?? null,
          respondedAt: row.respondedAt ?? now,
        });
        await act(tx, row.id, 'responded', actor, {
          nextStep: input.nextStep,
          dueAt: input.dueAt?.toISOString() ?? null,
          noteLength: note.length,
        });
        await audit(tx, actor, 'commerce.order_exception.responded', target(row.id), {
          orderId: row.orderId,
          nextStep: input.nextStep,
        });
        return next;
      });
    },

    /** F9: closed by its owner with how and the evidence in words. Owner only. */
    async resolve(id: string, input: { resolution: string; evidence: string }, actor: Actor) {
      const evidence = assertClosure(input.resolution, input.evidence);
      const done = await db.transaction(async (tx) => {
        const row = await lock(tx, id);
        if (row.status !== 'open') throw closed();
        if (row.ownerId !== actor.id) throw notOwner();
        await deps.beforeResolve?.(tx, row);
        return close(tx, row, input.resolution as Resolution, evidence, actor);
      });
      if (done.kind === 'shortage' || done.kind === 'quality_hold') {
        // H1: the money follows at once; a failure is the sweep's to finish.
        await deps.onResolved?.(done).catch(() => undefined);
      }
      return done;
    },

    /**
     * F9: Communications could not deliver the buyer's notice on a channel: shown on the
     * exception, once per failed delivery. Other templates' failures are not ours.
     */
    async noticeFailed(event: KnownEvent, tx?: Tx): Promise<void> {
      if (event.type !== 'comms.delivery.failed.v1') return;
      const sourceEventId = event.data.sourceEventId;
      if (!sourceEventId) return;
      const run = async (exec: Tx) => {
        // Every notice sent is in the history with its event's id: the latest is on the row, an
        // earlier one (a delay whose date moved since) only there.
        const [found] = await exec
          .select({ id: a.exceptionId })
          .from(a)
          .where(
            and(eq(a.action, 'buyer_notified'), sql`${a.detail}->>'eventId' = ${sourceEventId}`),
          )
          .limit(1);
        if (!found) return;
        const row = await lock(exec, found.id);
        if (row.noticeFailedAt === null) await patch(exec, row, { noticeFailedAt: clock.now() });
        await act(exec, row.id, 'notice_failed', null, {
          channel: event.data.channel,
          errorCode: event.data.lastErrorCode,
          deliveryId: event.data.deliveryId,
        });
      };
      await (tx ? run(tx) : db.transaction(run));
    },
  };
  return api;
}

export type OrderExceptions = ReturnType<typeof createOrderExceptions>;
