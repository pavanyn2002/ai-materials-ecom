// One order exception in the workspace (docs/design/supplier-fulfilment.md F7 to F10, TD-09;
// ops-order-operations.md, FS-01): its record, history and AI summary, and the steps the staff
// member may take: take it, give it to someone (a dialog), and as its owner answer it and resolve
// it (dialogs). Another city's exception is not found.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  RecordStep,
} from '../../../../../components/ds';
import {
  AssignDialog,
  ExceptionHistory,
  ExceptionRecord,
  RespondDialog,
  ResolveDialog,
  STEP_DIALOGS,
  TakeForm,
} from '../../../../../components/exception-workspace';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Card } from '../../../../../components/kit';
import { DialogLink } from '../../../../../components/route-dialog';
import { dialogHref, openDialog } from '../../../../../lib/dialog';
import {
  EXCEPTION_KIND_LABEL,
  exceptionHref,
  exceptionSteps,
  WORKSPACE,
} from '../../../../../lib/exception-workspace';
import { EXCEPTION_ID } from '../../../../../lib/order-exceptions';
import { can, coreApi, identity, requireStaff, type Staff } from '../../../../../lib/server';
import { peopleNames } from '../../../../../lib/staff-names';
import { ExceptionSummaryPanel } from '../../orders/[id]/exception-summary-panel';
import { assignException, respondException, resolveException, takeException } from './actions';

export const metadata: Metadata = { title: 'Order exception' };

/** The staff list by name for those who may read it (staff:manage); else empty. */
async function staffOptions(staff: Staff) {
  if (!can(staff, 'staff:manage')) return [];
  const res = await identity(staff.token)
    .GET('/admin/staff')
    .catch(() => null);
  return (res?.data?.staff ?? [])
    .filter((s) => s.status === 'active')
    .map((s) => ({ value: s.userId, label: s.displayName ?? s.userId }));
}

export default async function OrderExceptionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const { id } = await params;
  if (!EXCEPTION_ID.test(id)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/order-exceptions/{id}', {
    params: { path: { id } },
  });
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`order exception: HTTP ${res.response.status}`);
  const e = res.data;
  const steps = exceptionSteps(e, staff.userId, can(staff, 'commerce:manage'));
  // The owner and everyone in the history by name where the viewer may read names (FI-15); the
  // names read never rejects, and the ids show instead.
  const [people, known] = await Promise.all([
    steps.includes('assign') ? staffOptions(staff) : [],
    peopleNames(staff, [
      e.ownerId,
      ...e.actions.flatMap((a) => [
        a.actorId,
        typeof a.detail.to === 'string' ? a.detail.to : null,
      ]),
    ]),
  ]);
  const names = new Map([...known, ...people.map((p) => [p.value, p.label] as const)]);
  const path = exceptionHref(e.id);
  const open = openDialog(query);
  const closeHref = dialogHref(path, query);
  const now = new Date();
  return (
    <Page>
      <OpsHead
        back={{ href: WORKSPACE, label: 'Order exceptions' }}
        title={EXCEPTION_KIND_LABEL[e.kind]}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={e.status === 'open' ? 'warning' : 'success'}>
              {e.status === 'open' ? 'Open' : 'Resolved'}
            </Badge>
            {e.escalationLevel > 0 && e.status === 'open' ? (
              <Badge tone="danger">Escalated</Badge>
            ) : null}
          </span>
        }
        meta={
          <>
            {e.sellerName} · order <code className="font-mono">{e.orderId}</code>
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Card id="record" title="The exception">
            <ExceptionRecord e={e} me={staff.userId} now={now} names={names} />
          </Card>
          <Card
            id="summary"
            title="Summary"
            description="An AI summary of the record, on request. The record above stands without it."
          >
            <ExceptionSummaryPanel exceptionId={e.id} />
          </Card>
          <Card id="history" title="History" description="Everything that happened, oldest first.">
            <ExceptionHistory e={e} me={staff.userId} names={names} />
          </Card>
        </div>
        <aside className={RECORD_COLUMN} aria-label="Steps">
          {steps.length > 0 ? (
            <Card title="Steps">
              <div className="flex flex-col gap-6">
                {steps.includes('take') && (
                  <RecordStep
                    id="take"
                    title={e.ownerId ? 'Take it over' : 'Take it'}
                    hint="You own it from now: answer it before its deadline."
                  >
                    <TakeForm e={e} action={takeException} />
                  </RecordStep>
                )}
                {steps.includes('respond') && (
                  <RecordStep id="respond" title="Answer it" hint="Say what happens next.">
                    <DialogLink
                      href={dialogHref(path, query, STEP_DIALOGS.respond)}
                      dialog={STEP_DIALOGS.respond}
                    >
                      Answer
                    </DialogLink>
                  </RecordStep>
                )}
                {steps.includes('resolve') && (
                  <RecordStep id="resolve" title="Resolve it" hint="Once the trouble is over.">
                    <DialogLink
                      href={dialogHref(path, query, STEP_DIALOGS.resolve)}
                      dialog={STEP_DIALOGS.resolve}
                      tone="outline"
                    >
                      Resolve
                    </DialogLink>
                  </RecordStep>
                )}
                {steps.includes('assign') && (
                  <RecordStep id="assign" title="Give it to someone">
                    <DialogLink
                      href={dialogHref(path, query, STEP_DIALOGS.assign)}
                      dialog={STEP_DIALOGS.assign}
                      tone="outline"
                    >
                      Give it
                    </DialogLink>
                  </RecordStep>
                )}
              </div>
            </Card>
          ) : e.status === 'open' ? (
            <Card title="Steps">
              <p className="text-sm">Your role can see this exception but not work it.</p>
            </Card>
          ) : null}
        </aside>
      </div>
      {open === STEP_DIALOGS.assign && steps.includes('assign') && (
        <AssignDialog e={e} action={assignException} closeHref={closeHref} staff={people} />
      )}
      {open === STEP_DIALOGS.respond && steps.includes('respond') && (
        <RespondDialog e={e} action={respondException} closeHref={closeHref} />
      )}
      {open === STEP_DIALOGS.resolve && steps.includes('resolve') && (
        <ResolveDialog e={e} action={resolveException} closeHref={closeHref} />
      )}
    </Page>
  );
}
