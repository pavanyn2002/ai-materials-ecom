// One service request as Ops work it (docs/design/warranties.md §3, §4, §7; R2-41): the claim,
// the work under way, the site, the deadlines and who holds it, the linked tickets, and the steps
// that apply in its state. Support's breach emails link here.
// In the admin's look (TF-UI-40): a record page, the claim and the work in the main column,
// who holds it and the steps in the side column.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CODE,
  HINT,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  ROW_LINK,
  SUB_TITLE,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Card } from '../../../../components/kit';
import { Facts } from '../../../../components/order-parts';
import { NameOrId, Person } from '../../../../components/person';
import { RequestDeadlines } from '../../../../components/request-deadlines';
import {
  actionsFor,
  assigneeLabel,
  deadlinesOf,
  QUEUE,
  REQUEST_ID,
  REQUEST_ROUTE,
  REQUEST_STATUS,
  WARRANTY_KIND,
  type StaffRequest,
} from '../../../../lib/aftersales';
import { errorCode } from '../../../../lib/messages';
import { moment } from '../../../../lib/orders';
import type { Names } from '../../../../lib/people';
import { can, coreApi, requireStaff, type Staff } from '../../../../lib/server';
import { peopleNames } from '../../../../lib/staff-names';
import { STATUSES, type TicketStatus } from '../../../../lib/support';
import { RequestSteps, type Slots } from './steps';

export const metadata: Metadata = { title: 'Service request' };

const SLOT_DAYS = 14;

type File = StaffRequest['photos'][number];

function Photos({ files, label }: { files: readonly File[]; label: string }) {
  if (files.length === 0) return <span className={HINT}>None</span>;
  return (
    <ul className="flex flex-wrap gap-3">
      {files.map((f, i) => {
        const name = `${label} ${i + 1} of ${files.length}`;
        return (
          <li key={f.id}>
            {f.url ? (
              <a
                href={f.url}
                target="_blank"
                rel="noopener noreferrer"
                className="block rounded-control outline-none focus-visible:ring-3 focus-visible:ring-focus-ring"
              >
                <img
                  src={f.url}
                  alt={`${name}, opens full size`}
                  width={96}
                  height={96}
                  className="size-24 rounded-control border border-border object-cover"
                />
              </a>
            ) : (
              <span className={HINT}>{name}: not ready</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Work({ request, staff }: { request: StaffRequest; staff: Staff }) {
  const order = request.orderId ? (
    can(staff, 'commerce:read') ? (
      <Link href={`/marketplace/orders/${request.orderId}`} className={ROW_LINK}>
        <code className={CODE}>{request.orderId}</code>
      </Link>
    ) : (
      <code className={CODE}>{request.orderId}</code>
    )
  ) : null;
  const job = request.quickJobId ? (
    <>
      {can(staff, 'projects:read') ? (
        <Link href="/queues/quick-jobs" className={ROW_LINK}>
          <code className={CODE}>{request.quickJobId}</code>
        </Link>
      ) : (
        <code className={CODE}>{request.quickJobId}</code>
      )}
      {request.jobStatus ? ` · ${request.jobStatus.replaceAll('_', ' ')}` : ''}
    </>
  ) : null;
  return (
    <Card title="The work">
      <Facts
        rows={[
          ['Revisit', request.visitStartsAt ? moment(request.visitStartsAt) : null],
          ['Visited', request.visitedAt ? moment(request.visitedAt) : null],
          [
            'Order line',
            order && (
              <>
                {order} · line {request.lineNo ?? '—'}
              </>
            ),
          ],
          ['Delivered quantity', request.orderedQuantity],
          [
            'Warranty return',
            request.returnId && (
              <>
                <code className={CODE}>{request.returnId}</code>
                {request.returnStatus ? ` · ${request.returnStatus.replaceAll('_', ' ')}` : ''}
              </>
            ),
          ],
          ['Quick job', job],
          ['Seller’s decline', request.declineReason],
          ['Resolution', request.resolution],
          ['Resolved', request.resolvedAt ? moment(request.resolvedAt) : null],
        ]}
      />
      <div className="flex flex-col gap-2 border-t border-border pt-4">
        <h3 className={SUB_TITLE}>Proof of the fix</h3>
        <Photos files={request.proofPhotos} label="Proof photo" />
      </div>
    </Card>
  );
}

function Site({ site }: { site: StaffRequest['site'] }) {
  return (
    <Card title="Site" description="Personal data: use it only to arrange the work.">
      {site ? (
        <address className="text-sm leading-relaxed text-ink not-italic">
          {site.contactName && (
            <>
              {site.contactName}
              <br />
            </>
          )}
          {site.line1}
          {site.line2 ? `, ${site.line2}` : ''}
          <br />
          {site.landmark && (
            <>
              Near {site.landmark}
              <br />
            </>
          )}
          {site.city} {site.pincode}
        </address>
      ) : (
        <p className={HINT}>No site on record.</p>
      )}
    </Card>
  );
}

function Tickets({ tickets }: { tickets: StaffRequest['tickets'] }) {
  return (
    <Card title="Linked tickets">
      {tickets.length === 0 ? (
        <p className={HINT}>No support ticket names this request.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {tickets.map((t) => {
            const status = STATUSES[t.status as TicketStatus];
            return (
              <li key={t.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Link href={`/support/${t.id}`} className={ROW_LINK}>
                  {t.subject}
                </Link>{' '}
                {status ? <Badge tone={status.tone}>{status.label}</Badge> : t.status}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function Holder({ request, me, names }: { request: StaffRequest; me: string; names: Names }) {
  const breach = (at: string | null) => (at ? `missed, recorded ${moment(at)}` : null);
  const deadlines = deadlinesOf(request, new Date(), request.respondedAt !== null);
  return (
    <Card title="Request">
      <Facts
        className="xl:grid-cols-1"
        rows={[
          ['Route', REQUEST_ROUTE[request.route]],
          ['Deadlines', <RequestDeadlines key="d" deadlines={deadlines} />],
          ['Responded', request.respondedAt ? moment(request.respondedAt) : 'Not yet'],
          ['Response deadline', breach(request.respondBreachedAt)],
          ['Resolve deadline', breach(request.resolveBreachedAt)],
          ['Level', `L${request.level}`],
          [
            'Assignee',
            request.assigneeId && request.assigneeId !== me ? (
              <Person id={request.assigneeId} names={names} role="Staff" />
            ) : (
              assigneeLabel(request.assigneeId, me)
            ),
          ],
          [
            'Customer',
            <NameOrId key="c" id={request.customerId} name={names.get(request.customerId)} />,
          ],
          [
            request.route === 'seller' ? 'Seller' : 'Vendor',
            request.partyOrgId && (
              <>
                {request.partyName ?? 'Unnamed'} <code className={CODE}>{request.partyOrgId}</code>
              </>
            ),
          ],
          ['Filed', moment(request.createdAt)],
        ]}
      />
    </Card>
  );
}

/** The vendor's free times, read only when the revisit can be booked. */
async function slotsFor(staff: Staff, id: string): Promise<Slots> {
  const res = await coreApi(staff.token).GET('/admin/aftersales/requests/{id}/visit-slots', {
    params: { path: { id }, query: { days: SLOT_DAYS } },
  });
  return res.data ?? { error: errorCode(res.error) };
}

export default async function ServiceRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'aftersales:read')) notFound();
  const { id } = await params;
  if (!REQUEST_ID.test(id)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/aftersales/requests/{id}', {
    params: { path: { id } },
  });
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`service request: HTTP ${res.response.status}`);
  const request = res.data;
  const status = REQUEST_STATUS[request.status];
  const canManage = can(staff, 'aftersales:manage');
  const actions = actionsFor(request, canManage, staff.userId);
  // The customer and the assignee by name where the viewer may read names (FI-15); the names
  // read never rejects, and the ids show instead.
  const [slots, names] = await Promise.all([
    actions.visit ? slotsFor(staff, id) : null,
    peopleNames(staff, [request.customerId, request.assigneeId]),
  ]);
  const anyStep = actions.assign || actions.visit || actions.override || actions.close;
  return (
    <Page>
      <OpsHead
        back={{ href: QUEUE, label: 'Aftersales' }}
        title={request.title}
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        meta={
          <>
            {REQUEST_ROUTE[request.route]} · {WARRANTY_KIND[request.warrantyKind]} warranty{' '}
            <code className={CODE}>{request.warrantyId}</code> ·{' '}
            <code className={CODE}>{request.id}</code>
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Card title="What the customer reported">
            <p className="text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap text-ink">
              {request.description}
            </p>
            <Photos files={request.photos} label="Photo" />
          </Card>
          <Work request={request} staff={staff} />
          <Site site={request.site} />
          <Tickets tickets={request.tickets} />
        </div>
        <aside className={RECORD_COLUMN} aria-label="Request details and steps">
          <Holder request={request} me={staff.userId} names={names} />
          {anyStep ? (
            <Card title="Steps">
              <RequestSteps
                requestId={request.id}
                actions={actions}
                slots={slots}
                orderedQuantity={request.orderedQuantity}
              />
            </Card>
          ) : (
            <p className={HINT}>
              {canManage
                ? 'This request has ended; nothing more to do here.'
                : 'Your role can read this request but not act on it.'}
            </p>
          )}
        </aside>
      </div>
    </Page>
  );
}
