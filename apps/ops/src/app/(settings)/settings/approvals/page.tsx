// Drafts waiting for a second person (configuration.md §3, §4.1, C5), oldest first: each beside
// the value in force, who drafted it and when. A holder of config:activate activates or rejects;
// the author never activates their own and may withdraw it. Fifty a page, by core-api's cursor.
// Definition drafts (adaptability.md §3, R3-13) wait beside them, for staff who read Customise.
// Above them, for every staff member (adaptability.md §6.2, R3-27): the approval steps waiting for
// them and their own requests, with their delegations a link away.
// In the admin's look (TF-UI-40): the queues in list cards, the pager under the drafts.
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { HINT, ListCard, OpsHead, Page, Pager, ROW_LINK, opsCta } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { EmptyState, TableScroll } from '../../../../components/kit';
import { moment } from '../../../../lib/orders';
import { itemDecisionText } from '../../../../lib/customise';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { groupSlug, valueText, who } from '../../../../lib/settings';
import { attempt, registry } from '../data';
import { RowActions, Unavailable } from '../parts';
import { itemKinds } from '../customise/data';
import { ItemActions } from '../customise/parts';
import { ApprovalInbox, MyRequests } from './work';

export const metadata: Metadata = { title: 'Approvals' };

const PAGE = '/settings/approvals';
const LABEL = 'Drafts waiting for approval';
const ITEMS_LABEL = 'Definition drafts waiting for approval';
/** core-api's approvals cursor: an offset (routes-admin.ts). */
const CURSOR = /^[1-9]\d{0,5}$/;
/** A line of detail under a cell's main words. */
// i18n-ignore: class names
const CELL_NOTE = `block ${HINT}`;

export default async function SettingsApprovals({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  const query = await searchParams;
  const asked = one(query.cursor);
  const cursor = asked && CURSOR.test(asked) ? asked : undefined;
  // Staff who do not read the register see their approval work and, reading Customise (Ops), the
  // definition drafts.
  if (!can(staff, 'config:read')) {
    return <ItemApprovals staff={staff} notice={one(query.notice)} error={one(query.error)} />;
  }
  const [{ definitions, failed }, approvals, listed] = await Promise.all([
    registry(staff.token),
    attempt(() =>
      coreApi(staff.token).GET('/admin/settings/approvals', {
        params: { query: cursor ? { cursor } : {} },
      }),
    ),
    attempt(() => coreApi(staff.token).GET('/admin/settings')),
  ]);
  if (failed) return <Unavailable title="Approvals" />;
  const next = approvals.data?.nextCursor ?? null;
  const byKey = new Map(definitions.map((d) => [d.key, d]));
  const inForce = new Map(
    (listed.data?.settings ?? []).map((s) => [
      s.key,
      s.scopes.find((scope) => scope.scope === 'default')?.value,
    ]),
  );
  const drafts = (approvals.data?.drafts ?? []).flatMap((row) => {
    const definition = byKey.get(row.key);
    return definition ? [{ row, definition }] : [];
  });
  const now = new Date();
  const pages = [
    ...(cursor ? [{ key: 'first', href: PAGE, label: 'Oldest first' }] : []),
    ...(next !== null
      ? [{ key: 'next', href: `${PAGE}?cursor=${next}`, label: 'Newer: the next page' }]
      : []),
  ];

  return (
    <Page>
      <ApprovalsHead>
        Approval steps waiting for you and your own requests; below them, changes that need a second
        person: dated values, statutory values and legal brand values. Whoever drafted one cannot
        activate it.
      </ApprovalsHead>
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? approvals.error ?? listed.error}
      />
      <ApprovalInbox staff={staff} now={now} />
      <MyRequests staff={staff} />
      <ListCard
        id="setting-drafts"
        title={LABEL}
        footer={pages.length > 0 ? <Pager label="Approvals pages" links={pages} /> : undefined}
      >
        {drafts.length === 0 ? (
          approvals.error ? (
            <EmptyState title="Not loaded" body="This did not load; the message above says why." />
          ) : (
            <EmptyState
              title="Nothing waiting"
              body="Drafts that need a second person show here."
            />
          )
        ) : (
          <TableScroll label={LABEL}>
            <table>
              <caption>{LABEL}</caption>
              <thead>
                <tr>
                  <th scope="col">Setting</th>
                  <th scope="col">Now → proposed</th>
                  <th scope="col">Starts</th>
                  <th scope="col">Drafted</th>
                  <th scope="col">Decide</th>
                </tr>
              </thead>
              <tbody>
                {drafts.map(({ row, definition }) => (
                  <tr key={row.id}>
                    <td>
                      <Link
                        href={`/settings/${groupSlug(definition.group)}#${definition.key}`}
                        className={ROW_LINK}
                      >
                        {definition.label}
                      </Link>
                      {row.scope !== 'default' && <span className={HINT}> ({row.scope})</span>}
                      {row.citation && <span className={CELL_NOTE}>Citation: {row.citation}</span>}
                    </td>
                    <td>
                      {valueText(definition.type, inForce.get(row.key) ?? definition.default)} →{' '}
                      <strong className="font-semibold">
                        {valueText(definition.type, row.value)}
                      </strong>
                    </td>
                    <td className="whitespace-nowrap">
                      {row.validFrom ? moment(row.validFrom) : 'When activated'}
                    </td>
                    <td>
                      {who(row.createdBy, staff.userId)}, {moment(row.createdAt)}
                      {row.note && <span className={CELL_NOTE}>{row.note}</span>}
                    </td>
                    <td>
                      <RowActions
                        row={row}
                        definition={definition}
                        staff={staff}
                        returnTo={PAGE}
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
      {can(staff, 'customise:read') && <ItemDrafts staff={staff} now={now} />}
    </Page>
  );
}

/** The page's heading, with the delegations a link away. */
function ApprovalsHead({ children }: { children: ReactNode }) {
  return (
    <OpsHead
      title="Approvals"
      lede={children}
      actions={
        <Link href="/settings/approvals/delegations" className={opsCta('outline')}>
          Delegations
        </Link>
      }
    />
  );
}

/**
 * The page for staff who do not read the register: their approval work and, for those who read
 * Customise, the definition drafts.
 */
async function ItemApprovals({
  staff,
  notice,
  error,
}: {
  staff: Awaited<ReturnType<typeof requireStaff>>;
  notice: string | undefined;
  error: string | undefined;
}) {
  const now = new Date();
  const customise = can(staff, 'customise:read');
  return (
    <Page>
      <ApprovalsHead>
        {customise
          ? 'Approval steps waiting for you and your own requests; below them, definitions that need a second person. Whoever drafted one cannot activate it.'
          : 'Approval steps waiting for you and your own requests.'}
      </ApprovalsHead>
      <Flash notice={notice} error={error} />
      <ApprovalInbox staff={staff} now={now} />
      <MyRequests staff={staff} />
      {customise && <ItemDrafts staff={staff} now={now} />}
    </Page>
  );
}

/**
 * Definition drafts, oldest first (adaptability.md §3, A2): the first page of core-api's queue,
 * each with its kind, key, revision and the viewer's steps.
 */
async function ItemDrafts({
  staff,
  now,
}: {
  staff: Awaited<ReturnType<typeof requireStaff>>;
  now: Date;
}) {
  const [{ kinds }, queue] = await Promise.all([
    itemKinds(staff.token),
    attempt(() => coreApi(staff.token).GET('/admin/customise/approvals')),
  ]);
  const drafts = queue.data?.drafts ?? [];
  return (
    <ListCard id="definition-drafts" title={ITEMS_LABEL}>
      {drafts.length === 0 ? (
        <EmptyState
          title={queue.error ? 'Not loaded' : 'Nothing waiting'}
          body={
            queue.error
              ? 'Definitions are unavailable just now; try again shortly.'
              : 'Definition drafts that need a second person show here.'
          }
        />
      ) : (
        <TableScroll label={ITEMS_LABEL}>
          <table>
            <caption>{ITEMS_LABEL}</caption>
            <thead>
              <tr>
                <th scope="col">Definition</th>
                <th scope="col">Starts</th>
                <th scope="col">Drafted</th>
                <th scope="col">Decide</th>
              </tr>
            </thead>
            <tbody>
              {drafts.map((item) => {
                const kind = kinds.find((k) => k.kind === item.kind);
                return (
                  <tr key={item.id}>
                    <td>
                      {kind?.label ?? item.kind}:{' '}
                      <Link
                        href={`/settings/customise/${item.kind}/${item.key}`}
                        className={ROW_LINK}
                      >
                        {item.key}
                      </Link>{' '}
                      <span className={HINT}>
                        revision {item.revision} · {itemDecisionText(item)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap">
                      {item.validFrom ? moment(item.validFrom) : 'When activated'}
                    </td>
                    <td>
                      {who(item.createdBy, staff.userId)}, {moment(item.createdAt)}
                      {item.note && <span className={CELL_NOTE}>{item.note}</span>}
                    </td>
                    <td>
                      <ItemActions
                        item={item}
                        kind={kind}
                        staff={staff}
                        returnTo={PAGE}
                        now={now}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      )}
    </ListCard>
  );
}
