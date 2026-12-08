// One customer's data request (docs/design/data-rights.md §3, §7): why it needs a person, each
// part's progress and last error code, what an erasure kept and why, the audit trail, and the
// retry and close steps. Ids and codes only: nothing here shows the customer's data.
// In the admin's look (TF-UI-40): a record page, its parts and trail in the main column, its
// facts and steps beside them.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  Bullets,
  CODE,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  STEP_FORM,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  TableScroll,
  TextArea,
} from '../../../../../components/kit';
import { Facts } from '../../../../../components/order-parts';
import { NameOrId } from '../../../../../components/person';
import {
  attentionText,
  canRetry,
  consentText,
  DATA_REQUEST_ID,
  DATA_REQUEST_STATUS,
  heldLines,
  partProgress,
  type DataRequestDetail,
} from '../../../../../lib/data-requests';
import { moment } from '../../../../../lib/orders';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { peopleNames } from '../../../../../lib/staff-names';
import { rejectDataRequest, retryDataRequest } from './actions';

export const metadata: Metadata = { title: 'Data request' };

function PartsCard({ parts }: { parts: DataRequestDetail['parts'] }) {
  return (
    <Card
      title="Parts"
      description="Each part of the platform, in the order an erasure runs them."
      flush
    >
      {parts.length === 0 ? (
        <EmptyState title="Not started" body="Parts start once the request runs." />
      ) : (
        <TableScroll label="Parts">
          <table>
            <caption>Parts</caption>
            <thead>
              <tr>
                <th scope="col">Part</th>
                <th scope="col">Progress</th>
              </tr>
            </thead>
            <tbody>
              {parts.map((p) => (
                <tr key={p.part}>
                  <td>
                    <code className={CODE}>{p.part}</code>
                  </td>
                  <td>{partProgress(p)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </Card>
  );
}

function TrailCard({ trail }: { trail: DataRequestDetail['trail'] }) {
  return (
    <Card title="Audit trail" flush>
      <TableScroll label="Audit trail">
        <table>
          <caption>Audit trail</caption>
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Step</th>
              <th scope="col">By</th>
            </tr>
          </thead>
          <tbody>
            {trail.map((t, index) => (
              <tr key={`${t.createdAt}:${index}`}>
                <td className="whitespace-nowrap">{moment(t.createdAt)}</td>
                <td>
                  <code className={CODE}>{t.action}</code>
                </td>
                <td>
                  {t.actorType} {t.actorId ? <code className={CODE}>{t.actorId}</code> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </Card>
  );
}

function StepsCards({ requestId }: { requestId: string }) {
  return (
    <>
      <Card title="Retry" description="Once the cause is fixed or the business has closed.">
        <form action={retryDataRequest} className={STEP_FORM}>
          <input type="hidden" name="requestId" value={requestId} />
          <Button type="submit">Retry now</Button>
        </form>
      </Card>
      <Card
        title="Close"
        description="Only when it must not go on (a court order, a duplicate). The customer reads the reason."
      >
        <form action={rejectDataRequest} className={STEP_FORM}>
          <input type="hidden" name="requestId" value={requestId} />
          <TextArea
            label="Reason the customer reads"
            name="reason"
            rows={3}
            minLength={5}
            maxLength={500}
            required
            fieldClassName="w-full"
          />
          <Button type="submit" variant="danger">
            Close the request
          </Button>
        </form>
      </Card>
    </>
  );
}

export default async function DataRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'privacy:requests:read')) notFound();
  const { id } = await params;
  if (!DATA_REQUEST_ID.test(id)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/data-requests/{id}', {
    params: { path: { id } },
  });
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`data request: HTTP ${res.response.status}`);
  const { request, parts, trail } = res.data;
  // The customer by name where the viewer may read names (FI-15); it never rejects, and the id
  // shows instead.
  const names = await peopleNames(staff, [request.userId]);
  const status = DATA_REQUEST_STATUS[request.status];
  const held = heldLines(request);
  return (
    <Page>
      <OpsHead
        back={{ href: `/queues/data-requests?status=${request.status}`, label: 'Data requests' }}
        title={
          <>
            {request.kind === 'export' ? 'Download' : 'Erasure'}{' '}
            <code className="font-mono text-xl break-all">{request.id}</code>
          </>
        }
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        lede={attentionText(request) || 'Running by itself; nothing to do.'}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          {request.blockers.length > 0 ? (
            <Card title="Open business" description="What must close before the erasure runs.">
              <Bullets
                items={request.blockers.map((b) => (
                  <>
                    {b.reason} <code className={CODE}>{b.ref}</code> ({b.part})
                  </>
                ))}
              />
            </Card>
          ) : null}
          <PartsCard parts={parts} />
          {held.length > 0 ? (
            <Card title="Kept by law" description="What the erasure kept, why, and until when.">
              <Bullets items={held} />
            </Card>
          ) : null}
          <TrailCard trail={trail} />
        </div>
        <aside className={RECORD_COLUMN} aria-label="Facts and steps">
          <Card title="Request">
            <Facts
              className="sm:grid-cols-1"
              rows={[
                [
                  'Customer',
                  <NameOrId key="c" id={request.userId} name={names.get(request.userId)} />,
                ],
                ['Opened', moment(request.createdAt)],
                ['Confirmed with a code', moment(request.verifiedAt)],
                ['Acted under', consentText(request)],
                ['Erases after', request.eraseAfter ? moment(request.eraseAfter) : null],
                ['Ready until', request.expiresAt ? moment(request.expiresAt) : null],
                ['Finished', request.completedAt ? moment(request.completedAt) : null],
                ['Closed because', request.closeReason],
              ]}
            />
          </Card>
          {can(staff, 'privacy:requests:manage') && canRetry(request) ? (
            <StepsCards requestId={request.id} />
          ) : null}
        </aside>
      </div>
    </Page>
  );
}
