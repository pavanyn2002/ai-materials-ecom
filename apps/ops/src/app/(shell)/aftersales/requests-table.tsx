// The aftersales queue's table (warranties.md §4): one row per request, in core-api's order, the
// soonest resolve deadline first and paid requests last. Server-rendered.
// In the admin's look (TF-UI-40): a plain table in the list card, a missed deadline flagged.
// The deadlines (components/request-deadlines.tsx) are shared and not rebuilt here.
import Link from 'next/link';
import { FLAGGED_ROW, HINT, ROW_LINK, cn } from '../../../components/ds';
import { Badge, TableScroll } from '../../../components/kit';
import { NameOrId, Person } from '../../../components/person';
import { RequestDeadlines } from '../../../components/request-deadlines';
import {
  assigneeLabel,
  deadlinesOf,
  REQUEST_ROUTE,
  REQUEST_STATUS,
  WARRANTY_KIND,
  type RequestSummary,
} from '../../../lib/aftersales';
import type { Names } from '../../../lib/people';

const HEADERS = ['Request', 'Route', 'Status', 'Deadlines', 'Level', 'Assignee', 'Customer'];

export function RequestsTable({
  requests,
  now,
  me,
  names,
  caption,
}: {
  requests: readonly RequestSummary[];
  now: Date;
  me: string;
  /** Customers and assignees by user id, where the viewer may read names; else the ids show. */
  names: Names;
  caption: string;
}) {
  return (
    <TableScroll label={caption}>
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {HEADERS.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {requests.map((r) => {
            const status = REQUEST_STATUS[r.status];
            return (
              <tr key={r.id} data-flagged={r.breached || undefined} className={FLAGGED_ROW}>
                <td>
                  <Link href={`/aftersales/${r.id}`} className={ROW_LINK}>
                    {r.title}
                  </Link>
                  <p className={cn(HINT, 'mt-1')}>{WARRANTY_KIND[r.warrantyKind]} warranty</p>
                </td>
                <td>{REQUEST_ROUTE[r.route]}</td>
                <td>
                  <Badge tone={status.tone}>{status.label}</Badge>
                  {r.breached && (
                    <p className="mt-1">
                      <Badge tone="danger">
                        <span aria-hidden="true">■</span>
                        Deadline missed
                      </Badge>
                    </p>
                  )}
                </td>
                <td>
                  <RequestDeadlines deadlines={deadlinesOf(r, now)} />
                </td>
                <td>L{r.level}</td>
                <td>
                  {r.assigneeId ? (
                    r.assigneeId === me ? (
                      assigneeLabel(r.assigneeId, me)
                    ) : (
                      <Person id={r.assigneeId} names={names} role="Staff" />
                    )
                  ) : (
                    <span className="text-ink-muted">Unassigned</span>
                  )}
                </td>
                <td>
                  <NameOrId id={r.customerId} name={names.get(r.customerId)} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}
