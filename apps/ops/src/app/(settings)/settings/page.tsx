// The Settings console's overview (configuration.md §4.1): every setting with its value in force
// and where it came from, or those matching a search by name, key or help; each links to its group.
// Above them, how fresh core-api's copy of the values is and any value in force that no longer fits
// its setting (`GET /admin/settings/status`). In the admin's look (TF-UI-31): the head with
// the drafts waiting on the right, the settings in a list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { Alert, CODE, HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../components/ds';
import { Flash, one, type SearchParams } from '../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../components/kit';
import { coreApi } from '../../../lib/server';
import { freshnessText, groupSlug, sourceText, valueText } from '../../../lib/settings';
import { attempt, registry, requireSettingsReader } from './data';

export const metadata: Metadata = { title: 'Overview' };

const MAX_QUERY = 100;

export default async function SettingsOverview({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireSettingsReader();
  const query = await searchParams;
  const q = one(query.q)?.trim().slice(0, MAX_QUERY) || undefined;
  const [{ definitions, failed }, listed, approvals, status] = await Promise.all([
    registry(staff.token),
    attempt(() =>
      coreApi(staff.token).GET('/admin/settings', { params: { query: q ? { q } : {} } }),
    ),
    attempt(() => coreApi(staff.token).GET('/admin/settings/approvals')),
    attempt(() => coreApi(staff.token).GET('/admin/settings/status')),
  ]);
  const byKey = new Map(definitions.map((d) => [d.key, d]));
  const rows = (listed.data?.settings ?? []).flatMap((s) => {
    const definition = byKey.get(s.key);
    return definition ? [{ definition, listing: s }] : [];
  });
  const waiting = approvals.data?.drafts.length ?? 0;
  // One page of drafts at most; more than that reads as "50+", as the CRM inbox counts.
  const waitingText = `${waiting}${approvals.data?.nextCursor ? '+' : ''}`;
  const invalid = status.data?.invalid ?? [];
  const label = q ? `Settings matching “${q}”` : 'Every setting';

  return (
    <Page>
      <OpsHead
        title="Settings"
        lede="What this deployment’s customers, sellers and vendors see and are held to, changed here without a release. Each change is kept in the setting’s history."
        meta={status.data ? freshnessText(status.data.ageMs) : undefined}
        actions={
          waiting > 0 ? (
            <Link
              href="/settings/approvals"
              className="rounded-full outline-none focus-visible:ring-3 focus-visible:ring-focus-ring"
            >
              <Badge tone="warning">{waitingText} waiting for approval</Badge>
            </Link>
          ) : null
        }
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (failed ? 'settings_unavailable' : listed.error)}
      />
      {invalid.length > 0 && (
        <Alert
          tone="warning"
          role="alert"
          title={
            invalid.length === 1
              ? 'A value in force no longer fits its setting.'
              : `${invalid.length} values in force no longer fit their settings.`
          }
        >
          <p>They still apply; save a corrected value.</p>
          <ul className="mt-2 flex list-disc flex-col gap-1 ps-5">
            {invalid.map((row) => {
              const definition = byKey.get(row.key);
              return (
                <li key={row.id}>
                  {definition ? (
                    <Link
                      href={`/settings/${groupSlug(definition.group)}#${row.key}`}
                      className="font-medium underline underline-offset-4 hover:no-underline"
                    >
                      {definition.label}
                    </Link>
                  ) : (
                    <code className={CODE}>{row.key}</code>
                  )}
                  {row.scope !== 'default' && ` (${row.scope})`}: {row.problems.join('; ')}
                </li>
              );
            })}
          </ul>
        </Alert>
      )}
      <ListCard id="settings-list" title={label}>
        {rows.length === 0 && (failed || listed.error) ? (
          <EmptyState title="Not loaded" body="This did not load; the message above says why." />
        ) : rows.length === 0 ? (
          <EmptyState
            title={q ? 'No setting matches' : 'No settings yet'}
            body={q ? 'Try another word, or a part of the key.' : 'The registry declares none.'}
          />
        ) : (
          <TableScroll label={label}>
            <table>
              <caption>{label}</caption>
              <thead>
                <tr>
                  <th scope="col">Setting</th>
                  <th scope="col">Group</th>
                  <th scope="col">In force</th>
                  <th scope="col">Source</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ definition, listing }) => {
                  const scope =
                    listing.scopes.find((s) => s.scope === 'default') ?? listing.scopes[0];
                  return (
                    <tr key={definition.key}>
                      <td>
                        <Link
                          href={`/settings/${groupSlug(definition.group)}#${definition.key}`}
                          className={ROW_LINK}
                        >
                          {definition.label}
                        </Link>
                        <code className={`${CODE} mt-1 block w-fit`}>{definition.key}</code>
                      </td>
                      <td>
                        <span className={HINT}>{definition.group}</span>
                      </td>
                      <td>
                        <span className="font-medium tabular-nums">
                          {scope ? valueText(definition.type, scope.value) : '—'}
                        </span>
                        {listing.drafts.length > 0 && (
                          <>
                            {' '}
                            <Badge tone="warning">draft waiting</Badge>
                          </>
                        )}
                      </td>
                      <td>
                        <span className={HINT}>
                          {scope ? sourceText(scope, staff.userId) : 'No value in force'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}
