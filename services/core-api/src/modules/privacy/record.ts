// What the requests and the job share (docs/design/data-rights.md §2, I7): the audit row of each
// step, and loading a request with its parts. Audit rows carry ids, codes and counts only.
import { auditLog, writeAudit } from '@platform/db-kit';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq } from 'drizzle-orm';
import { privacyRequestParts, privacyRequests } from './schema';

export type DataRequest = typeof privacyRequests.$inferSelect;
export type DataRequestPart = typeof privacyRequestParts.$inferSelect;

export type Actor =
  { type: 'user'; id: string } | { type: 'staff'; id: string } | { type: 'system' };

/** One audit row for a step of request `id` (I7). */
export async function auditStep(
  db: Db | Tx,
  clock: Clock,
  step: {
    id: string;
    action: string;
    actor: Actor;
    after?: Record<string, unknown>;
    requestId?: string | undefined;
  },
): Promise<void> {
  await writeAudit(
    db,
    {
      actor: step.actor,
      action: step.action,
      aggregate: { type: 'data_request', id: step.id },
      ...(step.after ? { after: step.after } : {}),
      ...(step.requestId ? { requestId: step.requestId } : {}),
    },
    clock,
  );
}

export async function partsOf(db: Db | Tx, requestId: string): Promise<DataRequestPart[]> {
  return db
    .select()
    .from(privacyRequestParts)
    .where(eq(privacyRequestParts.requestId, requestId))
    .orderBy(asc(privacyRequestParts.position));
}

export async function requestById(db: Db | Tx, id: string): Promise<DataRequest | undefined> {
  const [row] = await db.select().from(privacyRequests).where(eq(privacyRequests.id, id));
  return row;
}

/** A request's audit trail, oldest first (the queue's detail). */
export async function trailOf(db: Db, id: string) {
  return db
    .select({
      action: auditLog.action,
      actorType: auditLog.actorType,
      actorId: auditLog.actorId,
      after: auditLog.after,
      createdAt: auditLog.createdAt,
    })
    .from(auditLog)
    .where(and(eq(auditLog.aggregateType, 'data_request'), eq(auditLog.aggregateId, id)))
    .orderBy(asc(auditLog.createdAt));
}
