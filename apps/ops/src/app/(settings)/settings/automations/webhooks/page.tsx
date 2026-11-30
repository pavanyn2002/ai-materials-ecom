// Webhook endpoints (adaptability.md §6.3, R3-29): the outside addresses rules call, each with its
// state and whether it has a signing secret, and a new one's form for staff who manage webhooks.
// An endpoint always takes two people.
// In the admin's look (TF-UI-40): the head with the way back and its counts, the endpoints in
// a list card, and a new endpoint's form in a dialog the URL opens (`?dialog=add`).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../../components/kit';
import { DialogLink, RouteDialog } from '../../../../../components/route-dialog';
import { dialogHref, openDialog } from '../../../../../lib/dialog';
import { itemDecisionText, mayDraft } from '../../../../../lib/customise';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { itemKinds } from '../../customise/data';
import { ItemStatusBadge } from '../../customise/parts';
import { Unavailable } from '../../parts';
import { itemsOf } from '../data';
import { EndpointForm } from './endpoint-form';

export const metadata: Metadata = { title: 'Webhook endpoints' };

const LABEL = 'Webhook endpoints: in force and waiting';
const PATH = '/settings/automations/webhooks';
const ADD = 'add';

const field = (body: unknown, name: string) =>
  body && typeof body === 'object' && name in body
    ? String((body as Record<string, unknown>)[name])
    : '';

async function secretSet(token: string, key: string): Promise<boolean | null> {
  try {
    const { data } = await coreApi(token).GET('/admin/automations/webhook-endpoints/{key}/secret', {
      params: { path: { key } },
    });
    return data ? data.set : null;
  } catch {
    return null;
  }
}

export default async function WebhookEndpoints({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'customise:read')) notFound();
  const query = await searchParams;
  const { kinds, failed } = await itemKinds(staff.token);
  if (failed) return <Unavailable title="Webhook endpoints" />;
  const kind = kinds.find((k) => k.kind === 'webhook_endpoint');
  const listed = await itemsOf(staff.token, 'webhook_endpoint');
  const keys = [...new Set(listed.items.map((i) => i.key))];
  const secrets = new Map(
    await Promise.all(keys.map(async (key) => [key, await secretSet(staff.token, key)] as const)),
  );
  const drafts = Boolean(kind && mayDraft(kind, staff.permissions));
  const open = drafts ? openDialog(query) : undefined;
  const closeHref = dialogHref(PATH, query);
  const inForce = listed.items.filter((i) => i.status === 'active').length;
  const waiting = listed.items.filter((i) => i.status === 'draft').length;

  return (
    <Page>
      <OpsHead
        back={{ href: '/settings/automations', label: 'Automations' }}
        title="Webhook endpoints"
        lede="Outside addresses automations call, signed with the endpoint’s secret, retried and then dead-lettered. Private and local addresses are refused. A second person activates each endpoint."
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
          drafts ? (
            <DialogLink href={dialogHref(PATH, query, ADD)} dialog={ADD}>
              New webhook endpoint
            </DialogLink>
          ) : null
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? listed.error} />
      <ListCard id="endpoints" title={LABEL}>
        {listed.items.length === 0 ? (
          <EmptyState title="No endpoints yet" body="Endpoints you add show here." />
        ) : (
          <TableScroll label={LABEL}>
            <table>
              <caption>{LABEL}</caption>
              <thead>
                <tr>
                  <th scope="col">Endpoint</th>
                  <th scope="col">Address</th>
                  <th scope="col">State</th>
                  <th scope="col">Secret</th>
                </tr>
              </thead>
              <tbody>
                {listed.items.map((item) => {
                  const secret = secrets.get(item.key);
                  return (
                    <tr key={item.id}>
                      <td>
                        <Link href={`${PATH}/${item.key}`} className={ROW_LINK}>
                          {field(item.body, 'name') || item.key}
                        </Link>
                        <span className={`block ${HINT}`}>
                          <code className={CODE}>{item.key}</code> revision {item.revision}
                        </span>
                      </td>
                      <td className="min-w-48">
                        <code className={CODE}>{field(item.body, 'url')}</code>
                      </td>
                      <td>
                        <ItemStatusBadge item={item} />
                        <span className={`block ${HINT}`}>{itemDecisionText(item)}</span>
                      </td>
                      <td>
                        {secret === null || secret === undefined ? (
                          '—'
                        ) : (
                          <Badge tone={secret ? 'success' : 'warning'}>
                            {secret ? 'Set' : 'Not set'}
                          </Badge>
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
      {open === ADD && (
        <RouteDialog
          dialog={ADD}
          title="New webhook endpoint"
          description="An endpoint reaches outside, so a second person activates it under Approvals."
          closeHref={closeHref}
        >
          <EndpointForm closeHref={closeHref} />
        </RouteDialog>
      )}
    </Page>
  );
}
