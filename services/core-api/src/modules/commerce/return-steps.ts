// A return's people (docs/design/returns.md R3, R6, R7; plan TD-11): the supplier answers a
// return it authorises (accept or refuse with a reason) and inspects what came back (resaleable
// units restocked only when it says so, damaged never; an objection holds the refund for Ops);
// Ops authorise or reject a return refused or unanswered, let a refund go after an objection,
// and ask again a refund that failed. Every step locks the return, checks its state again under
// the lock, and is audited with ids, never notes.
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, inArray } from 'drizzle-orm';
import type { Orders } from './orders';
import {
  assertInspection,
  type InspectedLine,
  type OpsReturnDecision,
  type SupplierReturnResponse,
} from './return-rules';
import { PAID_OUT, type Returns } from './returns';
import { commercePriceItems, type MaterialsOrder } from './schema';
import { commerceReturns, type Return } from './schema-marketplace';
import type { Stock } from './stock';
import type { Actor } from './store';

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const notFound = () => new AppError('NOT_FOUND', 404, 'No such return.');
const answered = () =>
  refused('RETURN_ANSWERED', 409, 'This return needs no answer now: it was answered or decided.');
const decided = () => refused('RETURN_DECIDED', 409, 'This return was decided meanwhile.');

export function createReturnSteps(deps: {
  db: Db;
  clock: Clock;
  orders: Orders;
  stock: Stock;
  returns: Returns;
}) {
  const { db, clock, orders, stock, returns } = deps;
  const { audit } = orders.store;
  const target = (id: string) => ({ type: 'return', id });

  /** A customer return or credit of this order; another order's (or a warranty one) is absent. */
  async function rowOf(orderId: string, returnId: string): Promise<Return> {
    const [row] = await db
      .select()
      .from(commerceReturns)
      .where(
        and(
          eq(commerceReturns.id, returnId),
          eq(commerceReturns.orderId, orderId),
          inArray(commerceReturns.kind, ['return', 'shortfall']),
        ),
      );
    if (!row) throw notFound();
    return row;
  }

  /** Waiting for an answer: requested, not authorised, nobody answered or decided yet. */
  const waiting = (row: Return) =>
    row.status === 'requested' &&
    row.authorisedAt === null &&
    row.respondBy !== null &&
    row.supplierResponse === null &&
    row.opsDecision === null;

  return {
    rowOf,

    /**
     * R3: the supplier accepts (the pickup is booked, or a credit refunded) or refuses with its
     * reason (Ops' exception opens; the return waits for Ops). The same answer again is the same
     * answer; another is refused.
     */
    async respond(
      order: MaterialsOrder,
      returnId: string,
      input: { decision: SupplierReturnResponse; note?: string | null | undefined },
      actor: Actor,
    ): Promise<Return> {
      const row = await rowOf(order.id, returnId);
      if (row.supplierResponse === input.decision) {
        // Accepted, but its pickup could not be booked then: booked now.
        return input.decision === 'accept' && row.status === 'requested' && !row.authorisedAt
          ? returns.authorise(row, 'supplier', actor)
          : row;
      }
      if (!waiting(row)) throw answered();
      const note = input.note?.trim() || null;
      if (input.decision === 'refuse' && (!note || note.length < 3)) {
        throw refused('NOTE_REQUIRED', 422, 'Say why the return is refused.');
      }
      const now = clock.now();
      const updated = await db.transaction(async (tx) => {
        const locked = await returns.lockReturn(tx, row.id);
        if (!waiting(locked)) throw answered();
        const [next] = await tx
          .update(commerceReturns)
          .set({
            supplierResponse: input.decision,
            supplierRespondedBy: actor.id,
            supplierRespondedAt: now,
            supplierNote: note?.slice(0, 500) ?? null,
            version: locked.version + 1,
            updatedAt: now,
          })
          .where(eq(commerceReturns.id, locked.id))
          .returning();
        await audit(
          tx,
          actor,
          input.decision === 'accept'
            ? 'commerce.return.supplier_accepted'
            : 'commerce.return.supplier_refused',
          target(row.id),
          {},
        );
        if (input.decision === 'refuse') {
          await returns.openException(
            tx,
            order,
            'return_response',
            `The supplier refused return ${row.id}.`,
            actor,
          );
        }
        return next!;
      });
      return input.decision === 'accept' ? returns.authorise(updated, 'supplier', actor) : updated;
    },

    /**
     * R3, R6: Ops decide. `authorise` a return not yet authorised (its pickup booked, a credit
     * refunded), or let the refund of one the supplier objected to go; `reject` a return not yet
     * authorised (withdrawn, the order delivered again and its dispute cleared). Each with a
     * reason and who decided; Ops' exception on it closes.
     */
    async decide(
      order: MaterialsOrder,
      returnId: string,
      input: { decision: OpsReturnDecision; note: string },
      actor: Actor,
    ): Promise<Return> {
      const row = await rowOf(order.id, returnId);
      const now = clock.now();
      const decision = {
        opsDecision: input.decision,
        decidedBy: actor.id,
        decidedAt: now,
        decisionNote: input.note.trim().slice(0, 500),
      };
      // Waiting for authorisation (R3); a return from before TD-11 was authorised with its request.
      const unauthorised =
        row.status === 'requested' && row.authorisedAt === null && row.respondBy !== null;
      if (input.decision === 'reject') {
        if (!unauthorised || row.opsDecision) throw decided();
        if ((await returns.returnOf(order.id))?.id !== row.id) throw decided();
        await returns.withdraw(order, actor, decision);
        return rowOf(order.id, returnId);
      }
      // R6: an objection is decided on its own (review H2): Ops may have authorised the pickup
      // (R3) before the goods came back and the supplier objected to them.
      const objection = (r: Return) =>
        r.status === 'received' && r.objection && r.objectionDecidedAt === null;
      if (!(unauthorised && row.opsDecision === null) && !objection(row)) throw decided();
      const updated = await db.transaction(async (tx) => {
        const locked = await returns.lockReturn(tx, row.id);
        const pickup =
          locked.opsDecision === null &&
          locked.status === 'requested' &&
          locked.authorisedAt === null &&
          locked.respondBy !== null;
        if (!pickup && !objection(locked)) throw decided();
        const [next] = await tx
          .update(commerceReturns)
          .set({
            ...decision,
            ...(pickup ? {} : { objectionDecidedAt: now }),
            version: locked.version + 1,
            updatedAt: now,
          })
          .where(eq(commerceReturns.id, locked.id))
          .returning();
        await audit(tx, actor, 'commerce.return.ops_authorised', target(row.id), {
          objection: !pickup,
        });
        await returns.clearException(tx, order.id, 'return_response');
        return next!;
      });
      if (updated.status === 'requested') return returns.authorise(updated, 'ops', actor);
      // The objection decided: the refund goes now; Payments down, the sweep asks again.
      return returns.proceed(updated).catch(() => updated);
    },

    /**
     * R6: the supplier's inspection of goods come back: each line's resaleable and damaged units
     * (adding up to what came back), once. Resaleable units go back on sale only with `restock`
     * (a stock adjustment on the line's offer, in this transaction); damaged ones never. An
     * objection (with a reason) holds a refund not yet asked for Ops.
     */
    async inspect(
      order: MaterialsOrder,
      returnId: string,
      input: {
        lines: InspectedLine[];
        restock: boolean;
        objection: boolean;
        note?: string | null | undefined;
      },
      actor: Actor,
    ): Promise<Return> {
      const row = await rowOf(order.id, returnId);
      if (row.kind !== 'return') {
        throw refused('NOTHING_TO_INSPECT', 409, 'A shortfall credit has no goods to inspect.');
      }
      if (row.inspectedAt) throw refused('RETURN_INSPECTED', 409, 'This return was inspected.');
      if (
        !['received', 'refunding', 'refunded', 'replacing', 'replaced', 'settled'].includes(
          row.status,
        )
      ) {
        throw refused('RETURN_NOT_BACK', 409, 'The goods are not back with you yet.');
      }
      assertInspection(row.lines, input.lines);
      const note = input.note?.trim() || null;
      if (input.objection) {
        if (!note || note.length < 3) {
          throw refused('NOTE_REQUIRED', 422, 'Say what is wrong with what came back.');
        }
        if (row.status !== 'received' || row.refundFailedAt) {
          throw refused(
            'REFUND_UNDER_WAY',
            409,
            'The refund was already asked for; raise it with Ops instead.',
          );
        }
      }
      const now = clock.now();
      const updated = await db.transaction(async (tx) => {
        const locked = await returns.lockReturn(tx, row.id);
        if (locked.inspectedAt)
          throw refused('RETURN_INSPECTED', 409, 'This return was inspected.');
        if (input.objection && locked.status !== 'received') {
          throw refused('REFUND_UNDER_WAY', 409, 'The refund was already asked for.');
        }
        let restocked = false;
        if (input.restock) {
          for (const line of input.lines) {
            if (line.resaleable < 1) continue;
            const offerId = order.lines.find((l) => l.lineNo === line.lineNo)!.priceItemId;
            // An offer that keeps no count has nothing to put them back into.
            const [offer] = await tx
              .select({ tracked: commercePriceItems.stockTracked })
              .from(commercePriceItems)
              .where(eq(commercePriceItems.id, offerId));
            if (!offer?.tracked) continue;
            await stock.adjustIn(
              tx,
              order.sellerOrgId,
              offerId,
              {
                kind: 'received',
                quantity: line.resaleable,
                reason: `Returned goods, resaleable (return ${locked.id})`,
              },
              actor,
            );
            restocked = true;
          }
        }
        const [next] = await tx
          .update(commerceReturns)
          .set({
            inspection: input.lines,
            inspectedBy: actor.id,
            inspectedAt: now,
            inspectionNote: note?.slice(0, 500) ?? null,
            objection: input.objection,
            restocked,
            version: locked.version + 1,
            updatedAt: now,
          })
          .where(eq(commerceReturns.id, locked.id))
          .returning();
        await audit(tx, actor, 'commerce.return.inspected', target(row.id), {
          objection: input.objection,
          restocked,
        });
        if (input.objection) {
          await returns.openException(
            tx,
            order,
            'return_response',
            `The supplier objects to what came back on return ${row.id}.`,
            actor,
          );
        }
        return next!;
      });
      // The refund waited for this inspection: it goes now (the sweep if Payments is down).
      if (!input.objection && updated.status === 'received' && updated.inspectBy) {
        return returns.proceed(updated).catch(() => updated);
      }
      return updated;
    },

    /**
     * R7: Ops ask again a refund that failed (after the sweep's tries, or before them), under a
     * new key. One its supplier was already paid for is not asked from the order's money: Ops
     * recover it from the supplier and close the exception.
     */
    async retryRefund(order: MaterialsOrder, returnId: string, actor: Actor): Promise<Return> {
      const row = await rowOf(order.id, returnId);
      if (row.status !== 'received' || row.outcome !== 'refund' || !row.refundFailedAt) {
        throw refused('REFUND_NOT_FAILED', 409, 'This return’s refund has not failed.');
      }
      if (row.refundFailureCode === PAID_OUT) {
        throw refused(
          'ORDER_RELEASED',
          409,
          'Its supplier was already paid: recover the amount from the supplier and close the exception.',
        );
      }
      await db.transaction((tx) =>
        audit(tx, actor, 'commerce.return.refund_retried', target(row.id), {
          attempt: row.refundAttempt,
        }),
      );
      return returns.proceed(row);
    },
  };
}

export type ReturnSteps = ReturnType<typeof createReturnSteps>;
