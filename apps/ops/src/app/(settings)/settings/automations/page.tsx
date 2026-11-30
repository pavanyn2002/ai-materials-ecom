// Automations (adaptability.md §6.3, R3-29): the rules on the register, each with when it starts,
// whether it is in force or waiting, and its runs in the log; the failed runs; and the way to a
// new rule and to the webhook endpoints rules call. Staff who read Customise see it; those who
// manage it build rules.
// In the admin's look (TF-UI-40): the head with its counts and links, the rules and the failed
// runs each in a list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, HINT, ListCard, OpsHead, Page, ROW_LINK, opsCta } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../components/kit';
import { automationError, runCounts, type AutomationRun } from '../../../../lib/automation-log';
import { triggerWords } from '../../../../lib/automations';
import { itemDecisionText, mayDraft } from '../../../../lib/customise';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { itemKinds } from '../customise/data';
import { ItemStatusBadge } from '../customise/parts';
import { Unavailable } from '../parts';
import { automationTriggers, itemsOf } from './data';
import { RunLog } from './run-log';

export const metadata: Metadata = { title: 'Automations' };

const RULES = 'Automations: in force and waiting';
const FAILED = 'Runs that failed';
const PAGE = '/settings/automations';

async function runsOf(token: string, status?: 'failed') {
  try {
    const { data, error } = await coreApi(token).GET('/admin/automations/runs', {
      params: { query: status ? { status } : {} },
    });
    return data
      ? { runs: data.runs as AutomationRun[], error: undefined }
      : { runs: [], error: automationError(error) };
  } catch {
    return { runs: [] as AutomationRun[], error: 'automations_unavailable' };
  }
}

const nameOf = (body: unknown) =>
  body && typeof body === 'object' && 'name' in body ? String(body.name) : '';

export default async function Automations({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'customise:read')) notFound();
  const query = await searchParams;
  const [{ kinds, failed }, listed, triggers, log, failedRuns] = await Promise.all([
    itemKinds(staff.token),
    itemsOf(staff.token, 'automation'),
    automationTriggers(staff.token),
    runsOf(staff.token),
    runsOf(staff.token, 'failed'),
  ]);
  if (failed) return <Unavailable title="Automations" />;
  const kind = kinds.find((k) => k.kind === 'automation');
  const events = new Map(triggers.events.map((e) => [e.type, e.label]));
  const counts = runCounts(log.runs);

  const inForce = listed.items.filter((i) => i.status === 'active').length;
  const waiting = listed.items.filter((i) => i.status === 'draft').length;

  return (
    <Page>
      <OpsHead
        back={{ href: '/settings/customise', label: 'Customise' }}
        title="Automations"
        lede="When something happens, or on a schedule, if a condition holds, do up to ten things: assign, make a task, send a message, set a field or call a webhook. Each runs once per event, never on what another automation caused, within its budget. Rules that reach outside, set fields or message customers or vendors wait for a second person."
        // No counts beside a list that did not load: the flash says why.
        counts={
          listed.error
            ? undefined
            : [
                { key: 'in-force', value: inForce, label: 'in force' },
                { key: 'waiting', value: waiting, label: 'waiting' },
              ]
        }
        actions={
          <>
            <Link className={opsCta('outline')} href={`${PAGE}/webhooks`}>
              Webhook endpoints
            </Link>
            {kind && mayDraft(kind, staff.permissions) && (
              <Link className={opsCta('brand')} href={`${PAGE}/new`}>
                New automation
              </Link>
            )}
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? listed.error ?? log.error} />
      <ListCard id="rules" title={RULES}>
        {listed.items.length === 0 ? (
          <EmptyState title="No automations yet" body="Rules you build show here." />
        ) : (
          <TableScroll label={RULES}>
            <table>
              <caption>{RULES}</caption>
              <thead>
                <tr>
                  <th scope="col">Rule</th>
                  <th scope="col">Starts</th>
                  <th scope="col">State</th>
                  <th scope="col">Latest runs</th>
                </tr>
              </thead>
              <tbody>
                {listed.items.map((item) => {
                  const c = counts.get(item.key);
                  return (
                    <tr key={item.id}>
                      <td>
                        <Link href={`${PAGE}/${item.key}`} className={ROW_LINK}>
                          {nameOf(item.body) || item.key}
                        </Link>
                        <span className={`block ${HINT}`}>
                          <code className={CODE}>{item.key}</code> revision {item.revision}
                        </span>
                      </td>
                      <td className="min-w-48">{triggerWords(item.body, events)}</td>
                      <td>
                        <ItemStatusBadge item={item} />
                        <span className={`block ${HINT}`}>{itemDecisionText(item)}</span>
                      </td>
                      <td className="whitespace-nowrap">
                        {c ? `${c.runs} ${c.runs === 1 ? 'run' : 'runs'}` : 'None'}
                        {c && c.failed > 0 && (
                          <>
                            {' '}
                            <Badge tone="danger">{c.failed} failed</Badge>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      <ListCard id="failed-runs" title={FAILED}>
        <RunLog
          runs={failedRuns.runs}
          label={FAILED}
          permissions={staff.permissions}
          returnTo={PAGE}
          empty="Runs whose every action failed, or that failed before acting, show here."
        />
      </ListCard>
    </Page>
  );
}
