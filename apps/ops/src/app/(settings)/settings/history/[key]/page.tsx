// Every value a setting has had (configuration.md §4.1), newest first: drafted, activated,
// rejected or withdrawn, by whom and when, with its citation and note. A row that has not started
// yet may be withdrawn by a second person; a draft by its author. In the admin's look
// (TF-UI-31): the way back to the setting's group, the values in a list card.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CODE, HINT, ListCard, OpsHead, Page } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../../components/kit';
import { moment } from '../../../../../lib/orders';
import { coreApi } from '../../../../../lib/server';
import { groupSlug, SETTING_KEY, STATUS, valueText, who } from '../../../../../lib/settings';
import { attempt, definitionOf, requireSettingsReader } from '../../data';
import { RowActions, Unavailable } from '../../parts';

type Params = Promise<{ key: string }>;

export const metadata: Metadata = { title: 'History' };

export default async function SettingHistory({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const staff = await requireSettingsReader();
  const [{ key }, query] = await Promise.all([params, searchParams]);
  if (!SETTING_KEY.test(key)) notFound();
  const { definition, failed } = await definitionOf(staff.token, key);
  if (failed) return <Unavailable title="History" />;
  if (!definition) notFound();
  const history = await attempt(() =>
    coreApi(staff.token).GET('/admin/settings/{key}/history', { params: { path: { key } } }),
  );
  const rows = history.data?.values ?? [];
  const page = `/settings/history/${key}`;
  const label = `Values of ${definition.label}, newest first`;
  const now = new Date();

  return (
    <Page>
      <OpsHead
        back={{ href: `/settings/${groupSlug(definition.group)}#${key}`, label: definition.group }}
        title={`History: ${definition.label}`}
        lede={
          <>
            <code className={CODE}>{key}</code>. Shipped default:{' '}
            {valueText(definition.type, definition.default)}. Values are never edited in place; each
            change is a new row.
          </>
        }
        counts={[
          { key: 'values', value: rows.length, label: rows.length === 1 ? 'value' : 'values' },
        ]}
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? history.error} />
      <ListCard id="values" title="Values">
        {rows.length === 0 ? (
          history.error ? (
            <EmptyState title="Not loaded" body="This did not load; the message above says why." />
          ) : (
            <EmptyState
              title="Never changed"
              body="The shipped default has applied since this setting arrived."
            />
          )
        ) : (
          <TableScroll label={label}>
            <table>
              <caption>{label}</caption>
              <thead>
                <tr>
                  <th scope="col">Value</th>
                  <th scope="col">Status</th>
                  <th scope="col">From</th>
                  <th scope="col">Drafted</th>
                  <th scope="col">Decided</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="flex min-w-48 flex-col gap-0.5">
                        <span>
                          <strong className="font-semibold">
                            {valueText(definition.type, row.value)}
                          </strong>
                          {row.scope !== 'default' && <span className={HINT}> ({row.scope})</span>}
                        </span>
                        {row.citation && <span className={HINT}>Citation: {row.citation}</span>}
                        {row.note && <span className={HINT}>{row.note}</span>}
                      </div>
                    </td>
                    <td>
                      <Badge tone={STATUS[row.status].tone}>{STATUS[row.status].label}</Badge>
                    </td>
                    <td className="whitespace-nowrap">
                      {row.validFrom ? moment(row.validFrom) : '—'}
                    </td>
                    <td>
                      {who(row.createdBy, staff.userId)}, {moment(row.createdAt)}
                    </td>
                    <td>
                      {row.activatedBy && row.activatedAt
                        ? `Activated by ${who(row.activatedBy, staff.userId)}, ${moment(row.activatedAt)}`
                        : row.closedBy && row.closedAt
                          ? `${STATUS[row.status].label} by ${who(row.closedBy, staff.userId)}, ${moment(row.closedAt)}`
                          : '—'}
                    </td>
                    <td>
                      <RowActions
                        row={row}
                        definition={definition}
                        staff={staff}
                        returnTo={page}
                        now={now}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}
