// One configuration version (adaptability.md §10.3, R3-38; config-console-screens.md): what made
// it, who and when, each setting value it changed (its scope, what it read before and after, from
// when) and each definition it activated or retired, linked to that definition's history. Values
// are shown only to staff holding config:read; core-api leaves them out for the others. An admin
// rolls back to it here as on the list. In the admin's record look (TF-UI-31).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, Facts, HINT, OpsHead, Page, ROW_LINK } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Card, EmptyState, TableScroll } from '../../../../../components/kit';
import { itemChangeText, valueText } from '../../../../../lib/config-console';
import { moment } from '../../../../../lib/orders';
import { can, coreApi } from '../../../../../lib/server';
import { who } from '../../../../../lib/settings';
import { changedText, VERSION_ID, versionSourceText } from '../../../../../lib/versions';
import { attempt, requireCustomiseReader } from '../../data';
import { PendingButton } from '../../pending-button';
import { Unavailable } from '../../parts';
import { rollBack } from '../actions';

export const metadata: Metadata = { title: 'Version' };

export default async function VersionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireCustomiseReader();
  const { id } = await params;
  if (!VERSION_ID.test(id)) notFound();
  const query = await searchParams;
  const read = await attempt(() =>
    coreApi(staff.token).GET('/admin/customise/versions/{id}', { params: { path: { id } } }),
  );
  if (read.error === 'NOT_FOUND') notFound();
  const v = read.data;
  if (!v) return <Unavailable title="Version" />;

  return (
    <Page>
      <OpsHead
        back={{ href: '/settings/versions', label: 'Versions' }}
        eyebrow={v.current ? <Badge tone="success">In force</Badge> : undefined}
        title={`Version ${v.number}`}
        lede={v.label}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <Card title="About it">
        <Facts
          items={[
            { key: 'source', label: 'Made by', value: versionSourceText(v.source) },
            { key: 'changed', label: 'Changed', value: changedText(v) },
            { key: 'who', label: 'Who', value: who(v.createdBy, staff.userId) },
            { key: 'when', label: 'When', value: moment(v.createdAt) },
            ...(v.packageId
              ? [
                  {
                    key: 'package',
                    label: 'Configuration import',
                    value: <code className={CODE}>{v.packageId}</code>,
                  },
                ]
              : []),
          ]}
        />
        {!v.current && can(staff, 'customise:manage') && (
          <form action={rollBack}>
            <input type="hidden" name="id" value={v.id} />
            <PendingButton size="sm" variant="secondary">
              Roll back to version {v.number}
            </PendingButton>
          </form>
        )}
      </Card>

      <Card flush title="Setting values">
        {v.settings.length === 0 ? (
          <EmptyState title="No setting value changed" />
        ) : (
          <>
            {!v.valuesShown && (
              <p className={`${HINT} px-5 pt-4`}>
                Values are shown to staff who read settings; you see which ones changed.
              </p>
            )}
            <TableScroll label={`Setting values in version ${v.number}`}>
              <table>
                <caption>Setting values in version {v.number}</caption>
                <thead>
                  <tr>
                    <th scope="col">Setting</th>
                    <th scope="col">Scope</th>
                    {v.valuesShown && <th scope="col">Before</th>}
                    {v.valuesShown && <th scope="col">After</th>}
                    <th scope="col">From</th>
                  </tr>
                </thead>
                <tbody>
                  {v.settings.map((s) => (
                    <tr key={s.rowId}>
                      <td>
                        <code className={CODE}>{s.key}</code>
                      </td>
                      <td>{s.scope}</td>
                      {v.valuesShown && (
                        <td className="break-all">
                          {s.before ? valueText(s.before.value) : 'Nothing set'}
                        </td>
                      )}
                      {v.valuesShown && <td className="break-all">{valueText(s.value)}</td>}
                      <td className="whitespace-nowrap">{moment(s.validFrom)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </>
        )}
      </Card>

      <Card flush title="Definitions">
        {v.items.length === 0 ? (
          <EmptyState title="No definition changed" />
        ) : (
          <TableScroll label={`Definitions in version ${v.number}`}>
            <table>
              <caption>Definitions in version {v.number}</caption>
              <thead>
                <tr>
                  <th scope="col">Kind</th>
                  <th scope="col">Definition</th>
                  <th scope="col">Change</th>
                </tr>
              </thead>
              <tbody>
                {v.items.map((item) => (
                  <tr key={`${item.itemId}:${item.action}`}>
                    <td>
                      <code className={CODE}>{item.kind}</code>
                    </td>
                    <td>
                      <Link
                        href={`/settings/customise/${item.kind}/${encodeURIComponent(item.key)}`}
                        className={ROW_LINK}
                      >
                        <span className="break-all">{item.key}</span>
                      </Link>
                    </td>
                    <td>{itemChangeText(item)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </Card>
    </Page>
  );
}
