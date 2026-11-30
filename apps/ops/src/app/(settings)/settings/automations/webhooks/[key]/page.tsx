// One webhook endpoint (adaptability.md §6.3, R3-29): its revision in force and any draft waiting,
// with the viewer's steps; its signing secret (set or rotated, shown once) and a test call for
// staff who manage webhooks; its delivery log with replays; and a new revision's form.
// In the admin's look (TF-UI-40): a record page, each open revision a panel with its facts and
// steps, the secret and test call a panel, the delivery log a list card, the new revision's form on
// a white surface last.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CODE,
  Facts,
  HINT,
  ListCard,
  OpsHead,
  Page,
  Panel,
  ROW_LINK,
  Surface,
} from '../../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../../../components/kit';
import {
  automationError,
  CALL_STATUS,
  codeWords,
  mayReplay,
  type AutomationCall,
} from '../../../../../../lib/automation-log';
import { ENDPOINT_KEY } from '../../../../../../lib/automations';
import { itemDecisionText, mayDraft } from '../../../../../../lib/customise';
import { moment } from '../../../../../../lib/orders';
import { can, coreApi, requireStaff } from '../../../../../../lib/server';
import { who } from '../../../../../../lib/settings';
import { itemKinds } from '../../../customise/data';
import { ItemActions, ItemStatusBadge } from '../../../customise/parts';
import { attempt } from '../../../data';
import { PendingButton } from '../../../pending-button';
import { Unavailable } from '../../../parts';
import { replayCall } from '../../actions';
import { EndpointForm } from '../endpoint-form';
import { SecretPanel, TestPanel } from '../endpoint-tools';

export const metadata: Metadata = { title: 'Webhook endpoint' };

const LOG = 'Delivery log';

interface EndpointBody {
  name?: string;
  url?: string;
  description?: string;
}

const bodyOf = (body: unknown): EndpointBody =>
  body && typeof body === 'object' ? (body as EndpointBody) : {};

async function callsOf(token: string, endpoint: string) {
  try {
    const { data, error } = await coreApi(token).GET('/admin/automations/calls', {
      params: { query: { endpoint } },
    });
    return data
      ? { calls: data.calls as AutomationCall[], error: undefined }
      : { calls: [], error: automationError(error) };
  } catch {
    return { calls: [] as AutomationCall[], error: 'automations_unavailable' };
  }
}

function CallRow({
  call,
  permissions,
  returnTo,
}: {
  call: AutomationCall;
  permissions: readonly string[];
  returnTo: string;
}) {
  const status = CALL_STATUS[call.status];
  return (
    <tr>
      <td className="whitespace-nowrap">{moment(call.createdAt)}</td>
      <td>
        <Link href={`/settings/automations/${call.ruleKey}`} className={ROW_LINK}>
          {call.ruleKey}
        </Link>
      </td>
      <td>
        <Badge tone={status.tone}>{status.label}</Badge>
        <span className={`block ${HINT}`}>
          {call.attempts} {call.attempts === 1 ? 'try' : 'tries'}
          {call.lastStatusCode !== null && <>, last answer {call.lastStatusCode}</>}
          {call.lastError && <> ({codeWords(call.lastError)})</>}
          {call.replays > 0 && <>, replayed {call.replays}×</>}
        </span>
      </td>
      <td>
        {mayReplay(call, permissions) ? (
          <form action={replayCall}>
            <input type="hidden" name="id" value={call.id} />
            <input type="hidden" name="returnTo" value={returnTo} />
            <PendingButton size="sm" variant="secondary">
              Replay<span className="sr-only"> the call {call.id}</span>
            </PendingButton>
          </form>
        ) : (
          '—'
        )}
      </td>
    </tr>
  );
}

export default async function WebhookEndpoint({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'customise:read')) notFound();
  const key = decodeURIComponent((await params).key);
  if (!ENDPOINT_KEY.test(key)) notFound();
  const query = await searchParams;
  const { kinds, failed } = await itemKinds(staff.token);
  if (failed) return <Unavailable title="Webhook endpoint" />;
  const kind = kinds.find((k) => k.kind === 'webhook_endpoint');
  const [history, log, secret] = await Promise.all([
    attempt(() =>
      coreApi(staff.token).GET('/admin/customise/history/{kind}/{key}', {
        params: { path: { kind: 'webhook_endpoint', key } },
      }),
    ),
    callsOf(staff.token, key),
    attempt(() =>
      coreApi(staff.token).GET('/admin/automations/webhook-endpoints/{key}/secret', {
        params: { path: { key } },
      }),
    ),
  ]);
  const revisions = history.data?.items ?? [];
  if (!history.error && revisions.length === 0) notFound();
  const open = revisions.filter((r) => r.status === 'active' || r.status === 'draft');
  const inForce = revisions.find((r) => r.status === 'active');
  const latest = bodyOf((inForce ?? revisions[0])?.body);
  const page = `/settings/automations/webhooks/${key}`;
  const now = new Date();

  return (
    <Page>
      <OpsHead
        back={{ href: '/settings/automations/webhooks', label: 'Webhook endpoints' }}
        title={<span className="break-all">{latest.name ?? key}</span>}
        meta={
          <>
            <code className={CODE}>{key}</code> · <code className={CODE}>{latest.url}</code> ·{' '}
            <Link href={`/settings/customise/webhook_endpoint/${key}`} className={ROW_LINK}>
              Every revision
            </Link>
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? history.error ?? log.error} />
      {open.map((r) => {
        const body = bodyOf(r.body);
        return (
          <Panel key={r.id} id={`revision-${r.revision}`} title={`Revision ${r.revision}`}>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink">
              <ItemStatusBadge item={r} /> {itemDecisionText(r)} · drafted by{' '}
              {who(r.createdBy, staff.userId)}, {moment(r.createdAt)}
            </p>
            <Facts
              items={[
                { key: 'url', label: 'Address', value: <code className={CODE}>{body.url}</code> },
                ...(body.description
                  ? [{ key: 'description', label: 'Description', value: body.description }]
                  : []),
              ]}
            />
            <ItemActions item={r} kind={kind} staff={staff} returnTo={page} now={now} />
          </Panel>
        );
      })}
      {can(staff, 'webhooks:manage') && (
        <Panel id="secret-and-test" title="Signing secret and test">
          <SecretPanel endpointKey={key} isSet={secret.data?.set === true} />
          <div className="border-t border-border pt-4">
            {inForce ? (
              <TestPanel endpointKey={key} />
            ) : (
              <p className={HINT}>A test call can be sent once the endpoint is in force.</p>
            )}
          </div>
        </Panel>
      )}
      <ListCard id="delivery-log" title={LOG}>
        {log.calls.length === 0 ? (
          <EmptyState
            title="No calls yet"
            body="Rules’ calls to this endpoint show here for 30 days, with dead letters to replay."
          />
        ) : (
          <TableScroll label={LOG}>
            <table>
              <caption>{LOG}</caption>
              <thead>
                <tr>
                  <th scope="col">Queued</th>
                  <th scope="col">Rule</th>
                  <th scope="col">State</th>
                  <th scope="col">Replay</th>
                </tr>
              </thead>
              <tbody>
                {log.calls.map((c) => (
                  <CallRow key={c.id} call={c} permissions={staff.permissions} returnTo={page} />
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      {kind && mayDraft(kind, staff.permissions) && (
        <Surface id="new-revision" className="scroll-mt-6">
          <EndpointForm itemKey={key} body={latest} />
        </Surface>
      )}
    </Page>
  );
}
