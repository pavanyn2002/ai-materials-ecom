// One approval (adaptability.md §6.2, R3-27): the request's facts and what was asked, each stage
// with who decides, its SLA and its decisions ("X for Y" when by delegation), and, when the open
// step is the viewer's, approving or rejecting it with a note; the one who asked may withdraw it.
// In the admin's record look (TF-UI-40): facts and stages in the main column, steps beside.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CODE,
  Facts,
  HINT,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  STEP_FORM,
  TEXT_LINK,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Card, TextArea } from '../../../../../components/kit';
import {
  APPROVAL_ID,
  APPROVAL_STATUS,
  approverText,
  decisionText,
  isBreached,
  payloadLines,
  personText,
  queuedFor,
  STEP_STATUS,
  subjectHref,
  type ApprovalOut,
} from '../../../../../lib/approvals';
import { rupees } from '../../../../../lib/money';
import { moment } from '../../../../../lib/orders';
import { coreApi, requireStaff } from '../../../../../lib/server';
import { attempt } from '../../data';
import { PendingButton } from '../../pending-button';
import { Unavailable } from '../../parts';
import { decideStep, withdrawApproval } from '../actions';
import { approvalProcesses, myDelegations, myQueue, staffNames } from '../data';

export const metadata: Metadata = { title: 'Approval' };

/** One stage: a hairline box, the open one marked by the brand's rule. */
// i18n-ignore: class names
const STAGE =
  'rounded-control border-border flex min-w-0 flex-col gap-1.5 border p-3 text-sm aria-[current=step]:border-brand aria-[current=step]:shadow-[inset_4px_0_0_var(--color-brand)]';

export default async function ApprovalPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  const { id } = await params;
  const query = await searchParams;
  if (!APPROVAL_ID.test(id)) notFound();
  const [found, queue, delegations, processes, people] = await Promise.all([
    attempt(() => coreApi(staff.token).GET('/admin/approvals/{id}', { params: { path: { id } } })),
    myQueue(staff.token),
    myDelegations(staff.token),
    approvalProcesses(staff),
    staffNames(staff),
  ]);
  if (found.error === 'NOT_FOUND') notFound();
  const a = found.data as ApprovalOut | undefined;
  if (!a) return <Unavailable title="Approval" />;
  const now = new Date();
  const me = staff.userId;
  const process = processes.find((p) => p.process === a.process);
  const queued = queue.approvals.find((q) => q.id === a.id);
  const mine = queued !== undefined;
  const open = a.steps.find((s) => s.status === 'open');
  // As core-api would record it: its queue says whom the viewer decides for.
  const forWhom =
    queued && open ? queuedFor(queued, open, staff, delegations.delegations, now) : [];
  const href = subjectHref(a);
  const page = `/settings/approvals/${a.id}`;
  const lines = payloadLines(a.payload);
  const decides = mine && open !== undefined;
  const withdraws = a.status === 'open' && a.requestedBy === me;

  return (
    <Page>
      <OpsHead
        back={{ href: '/settings/approvals', label: 'Approvals' }}
        title={process?.label ?? a.process}
        eyebrow={
          <Badge tone={APPROVAL_STATUS[a.status].tone}>{APPROVAL_STATUS[a.status].label}</Badge>
        }
        meta={a.closedReason ?? undefined}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Card title="The request">
            <Facts
              items={[
                {
                  key: 'process',
                  label: 'Process',
                  value: (
                    <>
                      <code className={CODE}>{a.process}</code>
                      {process && <> · {process.transition}</>}
                    </>
                  ),
                },
                {
                  key: 'record',
                  label: 'Record',
                  value: (
                    <>
                      {href ? (
                        <Link href={href} className={TEXT_LINK}>
                          {a.subjectId}
                        </Link>
                      ) : (
                        a.subjectId
                      )}{' '}
                      <span className={HINT}>({a.subjectType})</span>
                    </>
                  ),
                },
                {
                  key: 'amount',
                  label: 'Amount',
                  value: a.amountPaise === null ? '—' : rupees(a.amountPaise),
                },
                { key: 'city', label: 'City', value: a.city ?? '—' },
                {
                  key: 'rule',
                  label: 'Rule',
                  value: (
                    <>
                      {a.ruleLabel ?? 'Unnamed rule'}
                      {a.policyRevision !== null && (
                        <>
                          {' · '}
                          <Link
                            href={`/settings/customise/approval_policy/${a.process}`}
                            className={TEXT_LINK}
                          >
                            policy revision {a.policyRevision}
                          </Link>
                        </>
                      )}
                    </>
                  ),
                },
                {
                  key: 'asked',
                  label: 'Asked by',
                  value: (
                    <>
                      {personText(a.requestedBy, me, people)}, {moment(a.requestedAt)}
                    </>
                  ),
                },
              ]}
            />
          </Card>
          <Card title="What was asked">
            {lines.length === 0 ? (
              <p className={HINT}>Nothing beyond the record itself.</p>
            ) : (
              <Facts items={lines.map((l) => ({ key: l.label, label: l.label, value: l.value }))} />
            )}
          </Card>
          <Card title="Stages">
            <ol className="flex min-w-0 flex-col gap-3">
              {a.steps.map((s) => (
                <li
                  key={s.id}
                  data-step={s.id}
                  aria-current={s.status === 'open' ? 'step' : undefined}
                  className={STAGE}
                >
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <strong className="font-semibold text-ink">
                      Stage {s.stage} of {a.stages}
                      {s.label && <>: {s.label}</>}
                    </strong>{' '}
                    <Badge tone={s.status === 'rejected' ? 'danger' : 'neutral'}>
                      {STEP_STATUS[s.status]}
                    </Badge>
                    {s.status === 'open' && isBreached(s, now) && (
                      <Badge tone="danger">Past due</Badge>
                    )}
                    {s.escalatedAt && <Badge tone="warning">Escalated</Badge>}
                  </p>
                  <p className={HINT}>
                    {s.need === 1 ? 'One of' : `${s.need} different people of`}:{' '}
                    {s.approvers.map((ap) => approverText(ap, me, people)).join('; ')}
                    {s.fallback && ' (the policy named nobody who may decide, so admins do)'}
                    {' · '}SLA {s.slaHours} h{s.dueAt && <>, due {moment(s.dueAt)}</>}
                    {s.escalateTo && (
                      <>
                        {' · '}past it, {approverText(s.escalateTo, me, people)} may decide too
                      </>
                    )}
                  </p>
                  {s.approvals.length > 0 && (
                    <ul className="flex list-disc flex-col gap-1 pl-5 text-ink">
                      {s.approvals.map((d, i) => (
                        <li key={`${d.by}-${d.at}`} data-decision>
                          {s.status === 'rejected' && i === s.approvals.length - 1
                            ? 'Rejected'
                            : 'Approved'}{' '}
                          by {decisionText(d, me, people)}, {moment(d.at)}
                          {d.note && <> · “{d.note}”</>}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          </Card>
        </div>
        {(decides || withdraws) && (
          <div className={RECORD_COLUMN}>
            {decides && open && (
              <Card title="Decide">
                <form action={decideStep} className={STEP_FORM}>
                  <input type="hidden" name="stepId" value={open.id} />
                  <input type="hidden" name="returnTo" value={page} />
                  <p className="text-sm leading-relaxed text-ink">
                    {forWhom.length > 0
                      ? `You decide as delegate for ${forWhom
                          .map((p) => personText(p, me, people))
                          .join(' or ')}; it is recorded as “you for them”.`
                      : 'You decide this step yourself.'}
                  </p>
                  <TextArea
                    label="Note (needed to reject; the one who asked reads it)"
                    name="note"
                    maxLength={500}
                    rows={3}
                    fieldClassName="w-full"
                  />
                  <div className="flex flex-wrap gap-2">
                    <PendingButton name="decision" value="approve">
                      Approve
                    </PendingButton>
                    <PendingButton name="decision" value="reject" variant="danger">
                      Reject
                    </PendingButton>
                  </div>
                </form>
              </Card>
            )}
            {withdraws && (
              <Card title="Take it back">
                <form action={withdrawApproval} className={STEP_FORM}>
                  <input type="hidden" name="id" value={a.id} />
                  <p className="text-sm leading-relaxed text-ink">
                    Nobody decides it any more and the record stays as it was. Asking again opens a
                    new approval.
                  </p>
                  <PendingButton variant="secondary">Withdraw the request</PendingButton>
                </form>
              </Card>
            )}
          </div>
        )}
      </div>
    </Page>
  );
}
