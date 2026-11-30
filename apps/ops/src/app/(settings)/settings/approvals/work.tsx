// The viewer's approval work on the Approvals page (adaptability.md §6.2, R3-27): the steps
// waiting for them, soonest due first, those past their SLA marked and those they decide for
// someone shown as "for Y"; and their own requests with where each stands. Every staff member sees
// these; who may decide is core-api's check.
// In the admin's look (TF-UI-40): each a list card, a row's states as badges.
import Link from 'next/link';
import { HINT, ListCard, ROW_LINK } from '../../../../components/ds';
import { Badge, EmptyState, TableScroll } from '../../../../components/kit';
import {
  APPROVAL_STATUS,
  inboxRows,
  personText,
  progressText,
  type ProcessOut,
} from '../../../../lib/approvals';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import { errorText } from '../../../../lib/messages';
import type { Staff } from '../../../../lib/server';
import { approvalProcesses, myDelegations, myQueue, myRequests, staffNames } from './data';

const INBOX = 'Waiting for you';
const REQUESTS = 'Your requests';

/** A line of detail under a cell's main words. */
// i18n-ignore: class names
const CELL_NOTE = `block ${HINT}`;

/** A cell's badges, wrapping under its words. */
// i18n-ignore: class names
const BADGES = 'mt-1 flex flex-wrap gap-1';

const processName = (processes: readonly ProcessOut[], name: string) =>
  processes.find((p) => p.process === name)?.label ?? name;

export async function ApprovalInbox({ staff, now }: { staff: Staff; now: Date }) {
  const [queue, delegations, processes, people] = await Promise.all([
    myQueue(staff.token),
    myDelegations(staff.token),
    approvalProcesses(staff),
    staffNames(staff),
  ]);
  const rows = inboxRows(queue.approvals, staff, delegations.delegations, now);
  return (
    <ListCard id="approval-inbox" title={INBOX}>
      {rows.length === 0 ? (
        <EmptyState
          title={queue.error ? 'Not loaded' : 'Nothing waiting for you'}
          body={
            queue.error
              ? (errorText(queue.error) ?? '')
              : 'Approval steps you may decide, yourself or for someone who delegated to you, show here.'
          }
        />
      ) : (
        <TableScroll label={INBOX}>
          <table>
            <caption>{INBOX}, soonest due first</caption>
            <thead>
              <tr>
                <th scope="col">Request</th>
                <th scope="col" data-align="end">
                  Amount
                </th>
                <th scope="col">Stage</th>
                <th scope="col">Due</th>
                <th scope="col">Asked by</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ approval: a, step, breached, escalated, forWhom }) => (
                <tr key={step.id} data-approval={a.id}>
                  <td>
                    <Link href={`/settings/approvals/${a.id}`} className={ROW_LINK}>
                      {processName(processes, a.process)}
                    </Link>
                    {a.ruleLabel && <span className={HINT}> · {a.ruleLabel}</span>}
                    {forWhom.length > 0 && (
                      <span className={CELL_NOTE}>
                        As delegate for{' '}
                        {forWhom.map((id) => personText(id, staff.userId, people)).join(' or ')}
                      </span>
                    )}
                  </td>
                  <td data-align="end" className="whitespace-nowrap">
                    {a.amountPaise === null ? '—' : rupees(a.amountPaise)}
                  </td>
                  <td>
                    Stage {step.stage} of {a.stages}
                    {step.label && <>: {step.label}</>}
                    {step.fallback && (
                      <span className={BADGES}>
                        <Badge tone="info">Admins decide: the policy named nobody</Badge>
                      </span>
                    )}
                  </td>
                  <td>
                    <span className="whitespace-nowrap">
                      {step.dueAt ? moment(step.dueAt) : '—'}
                    </span>
                    {(breached || escalated) && (
                      <span className={BADGES}>
                        {breached && <Badge tone="danger">Past due</Badge>}
                        {escalated && <Badge tone="warning">Escalated</Badge>}
                      </span>
                    )}
                  </td>
                  <td>
                    {personText(a.requestedBy, staff.userId, people)}, {moment(a.requestedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </ListCard>
  );
}

export async function MyRequests({ staff }: { staff: Staff }) {
  const [requests, processes] = await Promise.all([
    myRequests(staff.token),
    approvalProcesses(staff),
  ]);
  return (
    <ListCard id="approval-requests" title={REQUESTS}>
      {requests.approvals.length === 0 ? (
        <EmptyState
          title={requests.error ? 'Not loaded' : 'No requests waiting'}
          body={
            requests.error
              ? (errorText(requests.error) ?? '')
              : 'What you asked for that a policy sent for approval shows here, open or closed in the last 30 days.'
          }
        />
      ) : (
        <TableScroll label={REQUESTS}>
          <table>
            <caption>{REQUESTS}, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Request</th>
                <th scope="col" data-align="end">
                  Amount
                </th>
                <th scope="col">Where it stands</th>
                <th scope="col">Asked</th>
              </tr>
            </thead>
            <tbody>
              {requests.approvals.map((a) => (
                <tr key={a.id} data-request={a.id}>
                  <td>
                    <Link href={`/settings/approvals/${a.id}`} className={ROW_LINK}>
                      {processName(processes, a.process)}
                    </Link>
                  </td>
                  <td data-align="end" className="whitespace-nowrap">
                    {a.amountPaise === null ? '—' : rupees(a.amountPaise)}
                  </td>
                  <td>
                    <Badge tone={APPROVAL_STATUS[a.status].tone}>
                      {APPROVAL_STATUS[a.status].label}
                    </Badge>
                    {a.status === 'open' && <span className={CELL_NOTE}>{progressText(a)}</span>}
                    {a.closedReason && <span className={CELL_NOTE}>{a.closedReason}</span>}
                  </td>
                  <td className="whitespace-nowrap">{moment(a.requestedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </ListCard>
  );
}
