// One automation (adaptability.md §6.3, R3-29): the revision in force and any draft waiting, each
// in words with the viewer's steps (a second person activates what needs one), the rule's run log
// with its calls and replays, and the builder for a new revision. The register's own history
// page keeps every revision with what changed.
// In the admin's look (TF-UI-40): a record page, each open revision a panel with its facts and
// steps, the run log in a list card, the new revision's builder on a white surface under them.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CODE,
  Facts,
  ListCard,
  OpsHead,
  Page,
  Panel,
  ROW_LINK,
  Surface,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { automationError, type AutomationRun } from '../../../../../lib/automation-log';
import {
  actionWords,
  conditionWords,
  RULE_KEY,
  triggerWords,
} from '../../../../../lib/automations';
import { itemDecisionText, mayDraft, type Item } from '../../../../../lib/customise';
import { moment } from '../../../../../lib/orders';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { who } from '../../../../../lib/settings';
import { itemKinds } from '../../customise/data';
import { ItemActions, ItemStatusBadge } from '../../customise/parts';
import { attempt } from '../../data';
import { Unavailable } from '../../parts';
import { RuleBuilder } from '../builder';
import { automationTriggers, endpointsInForce, staffChoices } from '../data';
import { RunLog } from '../run-log';

export const metadata: Metadata = { title: 'Automation' };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

function RuleWords({
  item,
  events,
  name,
}: {
  item: Item;
  events: ReadonlyMap<string, string>;
  name: (id: string) => string;
}) {
  const body = isRecord(item.body) ? item.body : {};
  const actions = Array.isArray(body.then) ? body.then : [];
  return (
    <Facts
      items={[
        { key: 'starts', label: 'Starts', value: triggerWords(body, events) },
        {
          key: 'if',
          label: 'Only when',
          value: body.if === undefined ? 'Always' : conditionWords(body.if),
        },
        {
          key: 'does',
          label: 'Does',
          value: (
            <ol className="flex list-decimal flex-col gap-1 ps-5 font-normal">
              {actions.map((a, i) => (
                <li key={i}>{actionWords(a, name)}</li>
              ))}
            </ol>
          ),
        },
        {
          key: 'budget',
          label: 'Budget',
          value:
            typeof body.maxRunsPerHour === 'number'
              ? `At most ${body.maxRunsPerHour} runs an hour`
              : 'The setting’s runs an hour for each rule',
        },
      ]}
    />
  );
}

export default async function AutomationPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'customise:read')) notFound();
  const key = decodeURIComponent((await params).key);
  if (!RULE_KEY.test(key)) notFound();
  const query = await searchParams;
  const { kinds, failed } = await itemKinds(staff.token);
  if (failed) return <Unavailable title="Automation" />;
  const kind = kinds.find((k) => k.kind === 'automation');
  const [history, triggers, staffList, runs] = await Promise.all([
    attempt(() =>
      coreApi(staff.token).GET('/admin/customise/history/{kind}/{key}', {
        params: { path: { kind: 'automation', key } },
      }),
    ),
    automationTriggers(staff.token),
    staffChoices(staff),
    coreApi(staff.token)
      .GET('/admin/automations/runs', { params: { query: { rule: key } } })
      .then(({ data, error }) =>
        data
          ? { runs: data.runs as AutomationRun[], error: undefined }
          : { runs: [], error: automationError(error) },
      )
      .catch(() => ({ runs: [] as AutomationRun[], error: 'automations_unavailable' })),
  ]);
  const revisions = history.data?.items ?? [];
  if (!history.error && revisions.length === 0) notFound();
  const open = revisions.filter((r) => r.status === 'active' || r.status === 'draft');
  const inForce = revisions.find((r) => r.status === 'active');
  const latest = inForce ?? revisions[0];
  const events = new Map(triggers.events.map((e) => [e.type, e.label]));
  const names = new Map(staffList.map((s) => [s.userId, s.name]));
  const name = (id: string) => (id === staff.userId ? 'you' : (names.get(id) ?? id));
  const page = `/settings/automations/${key}`;
  const now = new Date();
  const latestBody = latest?.body;
  const title = isRecord(latestBody) && typeof latestBody.name === 'string' ? latestBody.name : key;
  const drafts = kind && mayDraft(kind, staff.permissions);
  const endpoints = drafts ? await endpointsInForce(staff.token) : [];

  return (
    <Page>
      <OpsHead
        back={{ href: '/settings/automations', label: 'Automations' }}
        title={title}
        meta={
          <>
            <code className={CODE}>{key}</code> ·{' '}
            <Link href={`/settings/customise/automation/${key}`} className={ROW_LINK}>
              Every revision
            </Link>
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? history.error ?? runs.error} />
      {open.length === 0 && (
        <Surface>
          <p className="text-sm text-ink">Nothing of this rule is in force or waiting.</p>
        </Surface>
      )}
      {open.map((r) => (
        <Panel key={r.id} id={`revision-${r.revision}`} title={`Revision ${r.revision}`}>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink">
            <ItemStatusBadge item={r} /> {itemDecisionText(r)} · drafted by{' '}
            {who(r.createdBy, staff.userId, names)}, {moment(r.createdAt)}
            {r.note && <> · {r.note}</>}
          </p>
          <RuleWords item={r} events={events} name={name} />
          <ItemActions item={r} kind={kind} staff={staff} returnTo={page} now={now} />
        </Panel>
      ))}
      <ListCard id="run-log" title="Run log">
        <RunLog
          runs={runs.runs}
          label={`Runs of ${key}`}
          permissions={staff.permissions}
          returnTo={page}
        />
      </ListCard>
      {drafts && (
        <Surface id="new-revision" className="scroll-mt-6">
          <RuleBuilder
            itemKey={key}
            body={latest?.body}
            events={triggers.events}
            choices={{ staff: staffList, endpoints, coreFields: triggers.coreFields }}
          />
        </Surface>
      )}
    </Page>
  );
}
