// Ops' tasks that rules create (`create_task`, docs/design/adaptability.md §6.3) and the run log:
// a staff member sees the tasks named to them or to a permission they hold (one in a city only
// when the city is theirs, cities.md C7), and closes them (`open → done | cancelled`, audited).
import { writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, desc, eq, inArray, or } from 'drizzle-orm';
import {
  automationDeliveries,
  automationRuns,
  opsTasks,
  type OpsTask,
  type RunStatus,
  type TaskStatus,
} from './schema';

export interface TaskViewer {
  userId: string;
  permissions: readonly string[];
  requestId?: string | undefined;
  /**
   * A person scoped to cities (cities.md C7): whether a city is one of theirs (the cities module's
   * own matching, from the request). Unset: every city is.
   */
  inCity?: ((city: string) => boolean) | undefined;
}

const PAGE = 100;
/** A scoped person's queue is filtered after the read: this many are read for one page. */
const SCOPED_READ = 1_000;

/** C7: a task for a permission in a city reaches its holders in that city only. */
export const taskInScope = (task: Pick<OpsTask, 'city'>, viewer: TaskViewer): boolean =>
  task.city === null || !viewer.inCity || viewer.inCity(task.city);

export function createTasks(deps: { db: Db; clock: Clock }) {
  const { db, clock } = deps;

  /** The viewer's tasks: theirs by name, or their permissions'. */
  const mine = (viewer: TaskViewer) =>
    or(
      eq(opsTasks.assigneeUserId, viewer.userId),
      viewer.permissions.length > 0
        ? inArray(opsTasks.assigneePermission, [...viewer.permissions])
        : undefined,
    );

  return {
    /** The queue: open tasks by due time (or another status, newest first). */
    async list(viewer: TaskViewer, status: TaskStatus = 'open'): Promise<OpsTask[]> {
      const rows = await db
        .select()
        .from(opsTasks)
        .where(and(eq(opsTasks.status, status), mine(viewer)))
        .orderBy(
          status === 'open' ? asc(opsTasks.dueAt) : desc(opsTasks.closedAt),
          asc(opsTasks.id),
        )
        .limit(viewer.inCity ? SCOPED_READ : PAGE);
      return rows.filter((t) => taskInScope(t, viewer)).slice(0, PAGE);
    },

    /** Done or cancelled, once, by someone it is for. */
    async close(id: string, to: 'done' | 'cancelled', viewer: TaskViewer): Promise<OpsTask> {
      return db.transaction(async (tx) => {
        const [task] = await tx
          .select()
          .from(opsTasks)
          .where(and(eq(opsTasks.id, id), mine(viewer)))
          .for('update');
        if (!task || !taskInScope(task, viewer)) {
          throw new AppError('NOT_FOUND', 404, 'No such task.');
        }
        if (task.status !== 'open') {
          throw new AppError('INVALID_TRANSITION', 409, 'This task is already closed.');
        }
        const now = clock.now();
        const [row] = await tx
          .update(opsTasks)
          .set({ status: to, closedBy: viewer.userId, closedAt: now })
          .where(eq(opsTasks.id, id))
          .returning();
        await writeAudit(
          tx,
          {
            actor: { type: 'staff', id: viewer.userId },
            action: `automations.task.${to}`,
            aggregate: { type: 'ops_task', id },
            after: { status: to, ruleKey: task.ruleKey },
            ...(viewer.requestId ? { requestId: viewer.requestId } : {}),
          },
          clock,
        );
        return row!;
      });
    },

    /** The run log, newest first, with each run's calls. */
    async runs(filter: { ruleKey?: string | undefined; status?: RunStatus | undefined }) {
      const runs = await db
        .select()
        .from(automationRuns)
        .where(
          and(
            filter.ruleKey ? eq(automationRuns.ruleKey, filter.ruleKey) : undefined,
            filter.status ? eq(automationRuns.status, filter.status) : undefined,
          ),
        )
        .orderBy(desc(automationRuns.createdAt), desc(automationRuns.id))
        .limit(PAGE);
      const calls =
        runs.length === 0
          ? []
          : await db
              .select()
              .from(automationDeliveries)
              .where(
                inArray(
                  automationDeliveries.runId,
                  runs.map((r) => r.id),
                ),
              );
      return runs.map((run) => ({
        run,
        calls: calls.filter((c) => c.runId === run.id),
      }));
    },
  };
}

export type Tasks = ReturnType<typeof createTasks>;
