// Delegations (docs/design/adaptability.md §6.2): a staff member lets another decide their
// approval steps for a while, for one process or all; each decision so made is recorded as
// "X for Y". What the delegator could decide is kept as it was when they delegated: core-api cannot
// read another staff member's permissions and cities now (only the caller's own session), so a
// delegation ends within 7 days of being made (and so starts within them), and decides nothing
// once it is older; for longer its delegator makes another. They or an admin revoke it. Audited in
// its transaction.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, count, desc, eq, gt, isNull, lte, or } from 'drizzle-orm';
import type { ActiveDelegation, ApprovalPerson } from './approval-rules';
import { approvalDelegations, type ApprovalDelegation } from './approval-schema';

/** The longest a delegation lasts. */
export const MAX_DELEGATION_DAYS = 90;
/**
 * How long what the delegator could decide, as kept when they delegated, stands for them: a
 * delegator who left, or lost a permission or a city since, decides nothing through a delegate
 * past it.
 */
export const DELEGATION_FRESH_DAYS = 7;
/** Delegations one person has running or waiting to start at once. */
export const MAX_OPEN_DELEGATIONS = 20;
const DAY_MS = 86_400_000;

export interface DelegationInput {
  delegateId: string;
  process: string | null;
  startsAt?: Date | undefined;
  endsAt: Date;
  note?: string | undefined;
}

export interface DelegationActor extends ApprovalPerson {
  requestId?: string | undefined;
}

const invalid = (message: string) => new AppError('DELEGATION_INVALID', 422, message);

export function createDelegations(deps: {
  db: Db;
  clock: Clock;
  /** The processes this release declares. */
  isProcess: (name: string) => boolean;
}) {
  const { db, clock } = deps;

  const audit = (tx: Tx, actor: DelegationActor, action: string, row: ApprovalDelegation) =>
    writeAudit(
      tx,
      {
        actor: { type: 'staff', id: actor.id },
        action: `approvals.delegation.${action}`,
        aggregate: { type: 'approval_delegation', id: row.id },
        after: {
          delegatorId: row.delegatorId,
          delegateId: row.delegateId,
          process: row.process,
          startsAt: row.startsAt.toISOString(),
          endsAt: row.endsAt.toISOString(),
        },
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  return {
    /** The delegator's own: to another staff member, from now or later, for at most 90 days. */
    async create(input: DelegationInput, actor: DelegationActor): Promise<ApprovalDelegation> {
      const now = clock.now();
      const startsAt = input.startsAt ?? now;
      if (input.delegateId === actor.id) throw invalid('Delegate to someone else.');
      if (input.process !== null && !deps.isProcess(input.process)) {
        throw invalid(`${input.process} is not an approval process.`);
      }
      if (startsAt.getTime() < now.getTime() - 60_000) throw invalid('Start now or later.');
      if (input.endsAt <= startsAt || input.endsAt <= now) throw invalid('End after it starts.');
      if (input.endsAt.getTime() - startsAt.getTime() > MAX_DELEGATION_DAYS * DAY_MS) {
        throw invalid(`A delegation lasts at most ${MAX_DELEGATION_DAYS} days.`);
      }
      // So it starts within them too: what the delegator can decide is kept as of now.
      if (input.endsAt.getTime() > now.getTime() + DELEGATION_FRESH_DAYS * DAY_MS) {
        throw invalid(
          `A delegation ends within ${DELEGATION_FRESH_DAYS} days of being made; renew it then.`,
        );
      }
      return db.transaction(async (tx) => {
        const [open] = await tx
          .select({ n: count() })
          .from(approvalDelegations)
          .where(
            and(
              eq(approvalDelegations.delegatorId, actor.id),
              isNull(approvalDelegations.revokedAt),
              gt(approvalDelegations.endsAt, now),
            ),
          );
        if ((open?.n ?? 0) >= MAX_OPEN_DELEGATIONS) {
          throw invalid(`At most ${MAX_OPEN_DELEGATIONS} delegations run at once.`);
        }
        const [row] = await tx
          .insert(approvalDelegations)
          .values({
            id: newId('apd'),
            delegatorId: actor.id,
            delegateId: input.delegateId,
            process: input.process,
            startsAt,
            endsAt: input.endsAt,
            permissions: [...actor.permissions],
            cities: actor.cities ? [...actor.cities] : null,
            note: input.note?.trim() || null,
            createdAt: now,
          })
          .returning();
        await audit(tx, actor, 'created', row!);
        return row!;
      });
    },

    /** Ended now by its delegator, or by an admin (`approvals:policies:manage`). */
    async revoke(id: string, actor: DelegationActor): Promise<ApprovalDelegation> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(approvalDelegations)
          .where(eq(approvalDelegations.id, id))
          .for('update');
        const admin = actor.permissions.includes('approvals:policies:manage');
        if (!row || (row.delegatorId !== actor.id && row.delegateId !== actor.id && !admin)) {
          throw new AppError('NOT_FOUND', 404, 'No such delegation.');
        }
        if (row.delegatorId !== actor.id && !admin) {
          throw new AppError('FORBIDDEN', 403, 'Only whoever delegated, or an admin, revokes it.');
        }
        if (row.revokedAt) return row;
        const [revoked] = await tx
          .update(approvalDelegations)
          .set({ revokedBy: actor.id, revokedAt: clock.now() })
          .where(eq(approvalDelegations.id, id))
          .returning();
        await audit(tx, actor, 'revoked', revoked!);
        return revoked!;
      });
    },

    /** A person's delegations, given and received, not ended, newest first. */
    mine: (personId: string) =>
      db
        .select()
        .from(approvalDelegations)
        .where(
          and(
            or(
              eq(approvalDelegations.delegatorId, personId),
              eq(approvalDelegations.delegateId, personId),
            ),
            isNull(approvalDelegations.revokedAt),
            gt(approvalDelegations.endsAt, clock.now()),
          ),
        )
        .orderBy(desc(approvalDelegations.createdAt))
        .limit(100),

    /**
     * The delegations in force to a person now, for a process (or all): started, not ended nor
     * revoked, and made within DELEGATION_FRESH_DAYS (what the delegator could decide is no older).
     */
    async activeTo(
      exec: Db | Tx,
      delegateId: string,
    ): Promise<(ActiveDelegation & { process: string | null })[]> {
      const now = clock.now();
      const rows = await exec
        .select()
        .from(approvalDelegations)
        .where(
          and(
            eq(approvalDelegations.delegateId, delegateId),
            isNull(approvalDelegations.revokedAt),
            lte(approvalDelegations.startsAt, now),
            gt(approvalDelegations.endsAt, now),
            gt(
              approvalDelegations.createdAt,
              new Date(now.getTime() - DELEGATION_FRESH_DAYS * DAY_MS),
            ),
          ),
        )
        .limit(MAX_OPEN_DELEGATIONS * 10);
      return rows.map((r) => ({
        delegatorId: r.delegatorId,
        permissions: r.permissions,
        cities: r.cities,
        process: r.process,
      }));
    },
  };
}

export type Delegations = ReturnType<typeof createDelegations>;
