// One personal-data breach (dpdp-loose-ends.md §8): what it affected and whose, its clocks with
// the overdue ones flagged, the steps taken, each notice with its text as given, the audit trail,
// and the steps Ops take on it. Nothing is sent from here.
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
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  TableScroll,
  TextArea,
} from '../../../../components/kit';
import { Facts } from '../../../../components/order-parts';
import { Person, TrailActor } from '../../../../components/person';
import {
  affectedText,
  BREACH_ID,
  CATEGORY_LABEL,
  CLOCK_STATE,
  closeBlocker,
  dueIn,
  NOTICE_LABEL,
  noticesToRecord,
  principalNoticeDraft,
  STEP_LABEL,
  trailLabel,
  type BreachDetail,
} from '../../../../lib/breaches';
import { runtimeBrand } from '../../../../lib/brand';
import { moment } from '../../../../lib/orders';
import type { Names } from '../../../../lib/people';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { peopleNames } from '../../../../lib/staff-names';
import {
  addBreachStep,
  closeBreach,
  extendBreachReport,
  recordBreachNotice,
  updateBreachFacts,
} from './actions';

export const metadata: Metadata = { title: 'Personal-data breach' };

const STEP_OPTIONS = Object.entries(STEP_LABEL).map(([value, label]) => ({ value, label }));

function ClocksCard({ breach }: { breach: BreachDetail['breach'] }) {
  const now = new Date();
  return (
    <Card
      title="Notices and their clocks"
      description="Each runs from when the platform became aware. Hours are settings (Privacy › Personal-data breaches), CA/lawyer to confirm."
      flush
    >
      <TableScroll label="Notices and their clocks">
        <table>
          <caption>Notices and their clocks</caption>
          <thead>
            <tr>
              <th scope="col">Notice</th>
              <th scope="col">Deadline</th>
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody>
            {breach.clocks.map((c) => {
              const state = CLOCK_STATE[c.state];
              const waiting = c.state === 'due' || c.state === 'overdue';
              return (
                <tr key={c.kind}>
                  <td>
                    {NOTICE_LABEL[c.kind].label}
                    <br />
                    <span className="text-xs text-ink-muted">{NOTICE_LABEL[c.kind].rule}</span>
                  </td>
                  <td className="whitespace-nowrap">
                    {moment(c.dueAt)}
                    {waiting ? ` (${dueIn(c.dueAt, now)})` : ''}
                  </td>
                  <td>
                    <Badge tone={state.tone}>{state.label}</Badge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
    </Card>
  );
}

function StepsCard({ steps }: { steps: BreachDetail['steps'] }) {
  return (
    <Card title="Steps taken" flush>
      {steps.length === 0 ? (
        <EmptyState
          title="None yet"
          body="Record each step as it is taken: the Board's report asks what was done."
        />
      ) : (
        <TableScroll label="Steps taken">
          <table>
            <caption>Steps taken</caption>
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Step</th>
                <th scope="col">What was done</th>
              </tr>
            </thead>
            <tbody>
              {steps.map((s) => (
                <tr key={s.id}>
                  <td className="whitespace-nowrap">{moment(s.takenAt)}</td>
                  <td>{STEP_LABEL[s.kind]}</td>
                  <td className="whitespace-pre-line">{s.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </Card>
  );
}

function NoticesCard({ notices, names }: { notices: BreachDetail['notices']; names: Names }) {
  if (notices.length === 0) return null;
  return (
    <Card
      title="Notices recorded"
      description="As given, with their text. Nothing was sent from here."
    >
      <div className="flex flex-col gap-6">
        {notices.map((n) => (
          <section
            key={n.id}
            aria-label={NOTICE_LABEL[n.kind].label}
            className="flex flex-col gap-2"
          >
            <h3 className="text-base font-semibold text-ink">
              {NOTICE_LABEL[n.kind].label}{' '}
              <Badge tone={n.outcome === 'sent' ? 'success' : 'neutral'}>
                {n.outcome === 'sent' ? 'Sent' : 'Not owed'}
              </Badge>
            </h3>
            <Facts
              className="sm:grid-cols-2"
              rows={[
                [n.outcome === 'sent' ? 'Sent' : 'Decided', moment(n.sentAt)],
                ['How', n.channel],
                ['Reference', n.reference],
                ['People told', n.recipients === null ? null : String(n.recipients)],
                ['Recorded by', <Person key="r" id={n.recordedBy} names={names} />],
              ]}
            />
            <pre className="rounded-sm bg-surface-sunken p-3 text-sm whitespace-pre-wrap text-ink">
              {n.body}
            </pre>
          </section>
        ))}
      </div>
    </Card>
  );
}

function TrailCard({ trail, names }: { trail: BreachDetail['trail']; names: Names }) {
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

function ManageCards({ detail, product }: { detail: BreachDetail; product: string }) {
  const { breach } = detail;
  const toRecord = noticesToRecord(breach);
  const blocker = closeBlocker(breach);
  const reportWaiting = toRecord.includes('board_report');
  return (
    <>
      <Card title="Facts as they firm up">
        <form action={updateBreachFacts} className={STEP_FORM}>
          <input type="hidden" name="breachId" value={breach.id} />
          <Input label="Contained at (IST)" name="containedAt" type="datetime-local" />
          <Input
            label="People affected (counted)"
            name="affectedCount"
            inputMode="numeric"
            pattern="\d{1,10}"
          />
          <Button type="submit" variant="secondary">
            Save the facts
          </Button>
        </form>
      </Card>
      <Card title="Record a step">
        <form action={addBreachStep} className={STEP_FORM}>
          <input type="hidden" name="breachId" value={breach.id} />
          <Select
            label="Step"
            name="kind"
            defaultValue="contain"
            options={STEP_OPTIONS}
            fieldClassName="w-full"
          />
          <Input label="Taken at (IST)" name="takenAt" type="datetime-local" required />
          <TextArea
            label="What was done"
            name="note"
            rows={3}
            required
            minLength={3}
            maxLength={2000}
            fieldClassName="w-full"
          />
          <Button type="submit" variant="secondary">
            Record the step
          </Button>
        </form>
      </Card>
      {toRecord.length > 0 ? (
        <Card
          title="Record a notice"
          description="Send it by its own channel first (nothing is sent from here), then record it with its text. When counsel decides it is not owed, record that with the reason."
        >
          <form action={recordBreachNotice} className={STEP_FORM}>
            <input type="hidden" name="breachId" value={breach.id} />
            <Select
              label="Notice"
              name="kind"
              defaultValue={toRecord[0]}
              options={toRecord.map((k) => ({ value: k, label: NOTICE_LABEL[k].label }))}
              fieldClassName="w-full"
            />
            <Select
              label="Outcome"
              name="outcome"
              defaultValue="sent"
              options={[
                { value: 'sent', label: 'Sent' },
                { value: 'not_owed', label: 'Not owed (counsel’s decision)' },
              ]}
              fieldClassName="w-full"
            />
            <Input label="Sent or decided at (IST)" name="sentAt" type="datetime-local" required />
            <Input
              label="How it was sent"
              name="channel"
              maxLength={200}
              hint="The Board’s channel, or email and in-app for the people affected. Needed when sent."
              fieldClassName="w-full"
            />
            <Input
              label="Reference (optional)"
              name="reference"
              maxLength={200}
              fieldClassName="w-full"
            />
            <Input
              label="People told (the notice to people)"
              name="recipients"
              inputMode="numeric"
              pattern="\d{1,10}"
            />
            <TextArea
              label="The text as sent, or the reason"
              name="body"
              rows={8}
              required
              minLength={20}
              maxLength={8000}
              defaultValue={
                toRecord[0] === 'principals' ? principalNoticeDraft(product) : undefined
              }
              hint="Counsel reads a notice before it goes."
              fieldClassName="w-full"
            />
            <Button type="submit">Record the notice</Button>
          </form>
        </Card>
      ) : null}
      {reportWaiting ? (
        <Card
          title="The Board allowed longer"
          description="r.7(2)(b): the detailed report may be late only when the Board agrees in writing."
        >
          <form action={extendBreachReport} className={STEP_FORM}>
            <input type="hidden" name="breachId" value={breach.id} />
            <Input label="Report now due (IST)" name="until" type="datetime-local" required />
            <Input
              label="The Board’s reference"
              name="reference"
              required
              minLength={2}
              maxLength={200}
              fieldClassName="w-full"
            />
            <Button type="submit" variant="secondary">
              Record the extension
            </Button>
          </form>
        </Card>
      ) : null}
      <Card title="Close" description={blocker ?? 'Contained and every notice recorded.'}>
        {blocker ? null : (
          <form action={closeBreach} className={STEP_FORM}>
            <input type="hidden" name="breachId" value={breach.id} />
            <TextArea
              label="Closing note"
              name="note"
              rows={3}
              required
              minLength={3}
              maxLength={2000}
              fieldClassName="w-full"
            />
            <Button type="submit">Close the breach</Button>
          </form>
        )}
      </Card>
    </>
  );
}

export default async function BreachPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'privacy:breaches:read')) notFound();
  const { id } = await params;
  if (!BREACH_ID.test(id)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/admin/breaches/{id}', {
    params: { path: { id } },
  });
  if (res.response.status === 404) notFound();
  if (!res.data) throw new Error(`breach: HTTP ${res.response.status}`);
  const detail = res.data;
  const { breach } = detail;
  const manage = can(staff, 'privacy:breaches:manage') && breach.status === 'open';
  const [product, names] = await Promise.all([
    manage ? runtimeBrand().then((brand) => brand.names.product) : '',
    // Who recorded each notice and step, by name rather than by id.
    peopleNames(staff, [
      ...detail.notices.map((n) => n.recordedBy),
      ...detail.trail.map((t) => t.actorId),
    ]),
  ]);
  return (
    <Page>
      <OpsHead
        back={{ href: `/breaches?view=${breach.status}`, label: 'Personal-data breaches' }}
        title={breach.title}
        eyebrow={
          <>
            <Badge tone={breach.status === 'open' ? 'warning' : 'neutral'}>
              {breach.status === 'open' ? 'Open' : 'Closed'}
            </Badge>{' '}
            {breach.overdue ? <Badge tone="danger">Overdue</Badge> : null}
          </>
        }
        meta={<code className={CODE}>{breach.id}</code>}
        lede={`Found ${moment(breach.awareAt)}. ${affectedText(breach)}.`}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <ClocksCard breach={breach} />
          <Card title="What happened">
            <p className="whitespace-pre-line">{breach.summary}</p>
            <Bullets items={breach.categories.map((c) => CATEGORY_LABEL[c])} />
          </Card>
          <StepsCard steps={detail.steps} />
          <NoticesCard notices={detail.notices} names={names} />
          <TrailCard trail={detail.trail} names={names} />
        </div>
        <aside className={RECORD_COLUMN} aria-label="Facts and steps">
          <Card title="Breach">
            <Facts
              className="sm:grid-cols-1"
              rows={[
                ['Became aware', moment(breach.awareAt)],
                ['Started', breach.startedAt ? moment(breach.startedAt) : null],
                ['Contained', breach.containedAt ? moment(breach.containedAt) : null],
                ['People affected', affectedText(breach)],
                [
                  'Report extended to',
                  breach.reportExtendedTo
                    ? `${moment(breach.reportExtendedTo)} (${breach.extensionReference ?? ''})`
                    : null,
                ],
                ['Closed', breach.closedAt ? moment(breach.closedAt) : null],
                ['Closing note', breach.closeNote],
              ]}
            />
          </Card>
          {manage ? <ManageCards detail={detail} product={product} /> : null}
        </aside>
      </div>
    </Page>
  );
}
