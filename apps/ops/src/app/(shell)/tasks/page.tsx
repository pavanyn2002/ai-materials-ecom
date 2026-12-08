// Ops' task queue (docs/design/adaptability.md §6.3, R3-29): the tasks automations made for this
// staff member, by name or for a permission they hold, open ones by due time; each closes as done
// or cancelled. core-api shows each person only their own (tasks.ts).
// In the admin's look (TF-UI-40): the state tabs in the list card's toolbar, the table under.
import type { Metadata } from 'next';
import Link from 'next/link';
import { CODE, HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../components/ds';
import { Flash, one, type SearchParams } from '../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../components/kit';
import { TabLinks } from '../../../components/tab-links';
import {
  automationError,
  recordHref,
  taskDue,
  taskFor,
  taskStatusOf,
  type OpsTask,
} from '../../../lib/automation-log';
import { moment } from '../../../lib/orders';
import { coreApi, requireStaff } from '../../../lib/server';
import { peopleNames } from '../../../lib/staff-names';
import { who } from '../../../lib/settings';
import { PendingButton } from '../../(settings)/settings/pending-button';
import { cancelTask, completeTask } from './actions';

export const metadata: Metadata = { title: 'My tasks' };

const TABS = [
  { key: 'open', label: 'Open', href: '/tasks' },
  { key: 'done', label: 'Done', href: '/tasks?status=done' },
  { key: 'cancelled', label: 'Cancelled', href: '/tasks?status=cancelled' },
] as const;

async function tasksOf(token: string, status: OpsTask['status']) {
  try {
    const { data, error } = await coreApi(token).GET('/admin/ops-tasks', {
      params: { query: { status } },
    });
    return data
      ? { tasks: data.tasks as OpsTask[], error: undefined }
      : { tasks: [], error: automationError(error) };
  } catch {
    return { tasks: [] as OpsTask[], error: 'automations_unavailable' };
  }
}

function Close({ task }: { task: OpsTask }) {
  const subject = <span className="sr-only"> {task.title}</span>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action={completeTask}>
        <input type="hidden" name="id" value={task.id} />
        <PendingButton size="sm">Done{subject}</PendingButton>
      </form>
      <form action={cancelTask}>
        <input type="hidden" name="id" value={task.id} />
        <PendingButton size="sm" variant="secondary">
          Cancel{subject}
        </PendingButton>
      </form>
    </div>
  );
}

export default async function TasksPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  const query = await searchParams;
  const status = taskStatusOf(one(query.status));
  const { tasks, error } = await tasksOf(staff.token, status);
  // Whom each task is for and who closed it, by name where the viewer may read names (FI-15); it
  // never rejects, and the ids show instead.
  const names = await peopleNames(
    staff,
    tasks.flatMap((t) => [t.assigneeUserId, t.closedBy]),
  );
  const now = new Date();
  const label = `Tasks: ${TABS.find((t) => t.key === status)!.label.toLowerCase()}`;

  return (
    <Page>
      <OpsHead
        title="My tasks"
        lede="Tasks automations made for you, or for anyone with a permission you hold (in a city, when the rule names one). Close a task once it is done, or cancel it when nothing is left to do."
        // No count beside a list that did not load: the alert says why.
        eyebrow={
          status === 'open' && !error ? <Badge tone="info">{tasks.length} open</Badge> : undefined
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? error} />
      <ListCard toolbar={<TabLinks label="Tasks by state" tabs={TABS} current={status} />}>
        {/* A list that did not load is not an empty one: the alert above is all there is to say
            (FI-15), not "Nothing to do" under it. */}
        {error ? null : tasks.length === 0 ? (
          <EmptyState
            title={status === 'open' ? 'Nothing to do' : 'None yet'}
            body="Tasks appear here when an automation makes one for you or your role."
          />
        ) : (
          <TableScroll label={label}>
            <table>
              <caption>{label}</caption>
              <thead>
                <tr>
                  <th scope="col">Task</th>
                  <th scope="col">For</th>
                  <th scope="col">{status === 'open' ? 'Due' : 'Closed'}</th>
                  {status === 'open' && <th scope="col">Close</th>}
                </tr>
              </thead>
              <tbody>
                {tasks.map((t) => {
                  const href = recordHref(t.recordType, t.recordId);
                  const due = taskDue(t.dueAt, now);
                  return (
                    <tr key={t.id}>
                      <td>
                        <span className="font-semibold">{t.title}</span>
                        <p className={HINT}>
                          From the rule{' '}
                          <Link href={`/settings/automations/${t.ruleKey}`} className={ROW_LINK}>
                            {t.ruleKey}
                          </Link>
                          {t.recordId &&
                            (href ? (
                              <>
                                {' '}
                                about{' '}
                                <Link href={href} className={ROW_LINK}>
                                  {t.recordId}
                                </Link>
                              </>
                            ) : (
                              <>
                                {' '}
                                about <code className={CODE}>{t.recordId}</code>
                              </>
                            ))}
                        </p>
                      </td>
                      <td title={t.assigneeUserId ?? undefined}>
                        {taskFor(t, staff.userId, names)}
                      </td>
                      <td>
                        {status === 'open' ? (
                          <Badge tone={due.overdue ? 'danger' : 'neutral'}>{due.text}</Badge>
                        ) : (
                          <>
                            {t.closedAt ? moment(t.closedAt) : ''}
                            {t.closedBy && (
                              <p className={HINT} title={t.closedBy}>
                                by {who(t.closedBy, staff.userId, names)}
                              </p>
                            )}
                          </>
                        )}
                      </td>
                      {status === 'open' && (
                        <td>
                          <Close task={t} />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}
