// One takedown order (intermediary-takedowns.md §8): its deadline, the content it names and what
// was done to each, adding content, the reply, and the audit trail. The preserved copy of removed
// content is never shown (T4): only whether one is kept.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  CODE,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  STEP_FORM,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Button, Card, Select, TableScroll, TextArea } from '../../../../components/kit';
import { Facts } from '../../../../components/order-parts';
import { TrailActor } from '../../../../components/person';
import { moment } from '../../../../lib/orders';
import type { Names } from '../../../../lib/people';
import { peopleNames } from '../../../../lib/staff-names';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import {
  canAct,
  dueIn,
  OUTCOME_LABEL,
  replyOutcomes,
  TAKEDOWN_ID,
  TAKEDOWN_KIND,
  TAKEDOWN_STATUS,
  TARGET_KIND,
  TARGET_STATUS,
  trailLabel,
  type TakedownDetail,
} from '../../../../lib/takedowns';
import { addTargets, removeTarget, replyToTakedown } from './actions';

export const metadata: Metadata = { title: 'Takedown order' };

function ContentCard({ detail, manage }: { detail: TakedownDetail; manage: boolean }) {
  const { order, targets } = detail;
  return (
    <Card
      title="Content"
      description="Each piece is removed through the part of the platform that owns it."
      flush
    >
      <TableScroll label="Content">
        <table>
          <caption>Content</caption>
          <thead>
            <tr>
              <th scope="col">Kind</th>
              <th scope="col">Id</th>
              <th scope="col">As the order names it</th>
              <th scope="col">State</th>
              <th scope="col">Done</th>
              {manage ? <th scope="col">Step</th> : null}
            </tr>
          </thead>
          <tbody>
            {targets.map((t) => {
              const status = TARGET_STATUS[t.status];
              return (
                <tr key={t.id}>
                  <td>{TARGET_KIND[t.kind].label}</td>
                  {/* The id stays on one line: a `break-all` code in an auto-sized column was
                      squeezed to one character a line beside the wide Remove button. The table
                      scrolls sideways instead. */}
                  <td className="whitespace-nowrap">
                    <code className={CODE}>{t.ref}</code>
                  </td>
                  <td className="break-all">{t.locator ?? ''}</td>
                  <td>
                    <Badge tone={status.tone}>{status.label}</Badge>
                    {t.hasEvidence ? ' · copy kept' : ''}
                  </td>
                  <td className="whitespace-nowrap">{t.actedAt ? moment(t.actedAt) : ''}</td>
                  {manage ? (
                    <td>
                      {t.status === 'pending' && canAct(order) ? (
                        <form action={removeTarget}>
                          <input type="hidden" name="orderId" value={order.id} />
                          <input type="hidden" name="targetId" value={t.id} />
                          {/* The id is in the row already; it stays in the button's name, which
                              tells one row's Remove from another's. */}
                          <Button type="submit" variant="danger" aria-label={`Remove ${t.ref}`}>
                            Remove
                          </Button>
                        </form>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
    </Card>
  );
}

function TrailCard({ trail, names }: { trail: TakedownDetail['trail']; names: Names }) {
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
                <td>{trailLabel(t.action)}</td>
                <td>
                  <TrailActor actorType={t.actorType} actorId={t.actorId} names={names} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </Card>
  );
}

function StepCards({ detail }: { detail: TakedownDetail }) {
  const { order, targets } = detail;
  const outcomes = replyOutcomes(targets);
  const options = [
    ...(outcomes.complied
      ? [{ value: 'complied', label: 'Complied: the content is removed' }]
      : []),
    ...(outcomes.declined ? [{ value: 'declined', label: 'Declined: nothing was removed' }] : []),
  ];
  return (
    <>
      <Card title="Add content" description="More content under the same order and deadline.">
        <form action={addTargets} className={STEP_FORM}>
          <input type="hidden" name="orderId" value={order.id} />
          <TextArea
            label="Ids, one per line"
            name="targets"
            rows={3}
            required
            hint="rev_, pfi_, prj_ (its gallery), cpi_ or cmg_, then how the order names it."
            fieldClassName="w-full"
          />
          <Button type="submit" variant="secondary">
            Add
          </Button>
        </form>
      </Card>
      <Card
        title="Reply to the requester"
        description="Send it from the officer’s mailbox, then record it here: it closes the order."
      >
        {options.length === 0 ? (
          <p className="text-sm text-ink-muted">Remove the waiting content first, then reply.</p>
        ) : (
          <form action={replyToTakedown} className={STEP_FORM}>
            <input type="hidden" name="orderId" value={order.id} />
            <Select
              label="Outcome"
              name="outcome"
              defaultValue={options[0]!.value}
              options={options}
              fieldClassName="w-full"
            />
            <TextArea
              label="The reply as sent"
              name="reply"
              rows={4}
              required
              minLength={10}
              maxLength={4000}
              fieldClassName="w-full"
            />
            <Button type="submit">Record the reply and close</Button>
          </form>
        )}
      </Card>
    </>
  );
}

export default async function TakedownPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'takedowns:read')) notFound();
  const { id } = await params;
  if (!TAKEDOWN_ID.test(id)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/takedowns/{id}', {
    params: { path: { id } },
  });
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`takedown: HTTP ${res.response.status}`);
  const detail = res.data;
  const { order } = detail;
  const status = TAKEDOWN_STATUS[order.status];
  const manage = can(staff, 'takedowns:manage');
  // Who did each step, by name rather than by id.
  const names = await peopleNames(
    staff,
    detail.trail.map((t) => t.actorId),
  );
  const late = order.overdue ? (
    <Badge tone="danger">Overdue</Badge>
  ) : order.breachedAt ? (
    <Badge tone="warning">Was late</Badge>
  ) : null;
  return (
    <Page>
      <OpsHead
        back={{
          href: `/takedowns?view=${order.status === 'closed' ? 'closed' : 'active'}`,
          label: 'Takedown orders',
        }}
        title={`${TAKEDOWN_KIND[order.kind].label}, ${order.reference}`}
        eyebrow={
          <>
            <Badge tone={status.tone}>{status.label}</Badge> {late}
          </>
        }
        meta={<code className={CODE}>{order.id}</code>}
        lede={`${order.source}. ${TAKEDOWN_KIND[order.kind].rule}.`}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <ContentCard detail={detail} manage={manage} />
          <TrailCard trail={detail.trail} names={names} />
        </div>
        <aside className={RECORD_COLUMN} aria-label="Facts and steps">
          <Card title="Order">
            <Facts
              className="sm:grid-cols-1"
              rows={[
                ['Received', moment(order.receivedAt)],
                [
                  'Due',
                  order.status === 'open'
                    ? `${moment(order.dueAt)} (${dueIn(order.dueAt, new Date())})`
                    : moment(order.dueAt),
                ],
                ['Deadline missed', order.breachedAt ? moment(order.breachedAt) : null],
                ['Everything acted on', order.actionedAt ? moment(order.actionedAt) : null],
                [
                  'Reply to',
                  order.requesterName ? `${order.requesterName}, ${order.requesterContact}` : null,
                ],
                ['What it says', order.details],
                ['Outcome', order.outcome ? OUTCOME_LABEL[order.outcome] : null],
                ['Replied', order.repliedAt ? moment(order.repliedAt) : null],
                ['Reply', order.reply],
                ['Requester and copies erased', order.purgedAt ? moment(order.purgedAt) : null],
              ]}
            />
          </Card>
          {manage && canAct(order) ? <StepCards detail={detail} /> : null}
        </aside>
      </div>
    </Page>
  );
}
