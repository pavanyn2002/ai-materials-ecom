// The Customise group (adaptability.md §3, R3-13): every kind of definition this release declares,
// how many are in force and waiting, and the definitions the release no longer takes, disabled
// with their reason (A5). Each kind opens its list, its draft form and its history. In the
// admin's list look (TF-UI-31): the head with its counts, the kinds in a
// list card, the disabled definitions in another.
import type { Metadata } from 'next';
import Link from 'next/link';
import { CODE, HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../components/kit';
import { moment } from '../../../../lib/orders';
import { coreApi } from '../../../../lib/server';
import { attempt, requireCustomiseReader } from '../data';
import { Unavailable } from '../parts';
import { itemKinds } from './data';

export const metadata: Metadata = { title: 'Customise' };

const KINDS = 'Kinds of definition';
const DISABLED = 'Definitions this release no longer takes';

export default async function Customise({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireCustomiseReader();
  const query = await searchParams;
  const [{ kinds, failed }, listed, disabled] = await Promise.all([
    itemKinds(staff.token),
    attempt(() => coreApi(staff.token).GET('/admin/customise/items')),
    attempt(() =>
      coreApi(staff.token).GET('/admin/customise/items', {
        params: { query: { status: 'disabled' } },
      }),
    ),
  ]);
  if (failed) return <Unavailable title="Customise" />;
  const items = listed.data?.items ?? [];
  const count = (kind: string, status: 'active' | 'draft') =>
    items.filter((i) => i.kind === kind && i.status === status).length;
  const off = disabled.data?.items ?? [];
  const inForce = items.filter((i) => i.status === 'active').length;
  const waiting = items.filter((i) => i.status === 'draft').length;

  return (
    <Page>
      <OpsHead
        title="Customise"
        lede="How the platform is structured: fields, stages, approvals, automations, documents, providers and languages, each a definition with its revisions. A change is a new revision; what touches money, tax, access, personal data or outside systems waits for a second person under Approvals."
        counts={[
          { key: 'in-force', value: inForce, label: 'in force' },
          { key: 'waiting', value: waiting, label: 'waiting' },
        ]}
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? listed.error} />
      <ListCard id="kinds" title={KINDS}>
        {kinds.length === 0 ? (
          <EmptyState
            title="No kinds yet"
            body="Each kind arrives with the part of the platform it changes. Nothing is customised yet: the shipped defaults apply."
          />
        ) : (
          <TableScroll label={KINDS}>
            <table>
              <caption>{KINDS}</caption>
              <thead>
                <tr>
                  <th scope="col">Kind</th>
                  <th scope="col" data-align="end">
                    In force
                  </th>
                  <th scope="col" data-align="end">
                    Waiting
                  </th>
                  <th scope="col">Who drafts</th>
                </tr>
              </thead>
              <tbody>
                {kinds.map((k) => (
                  <tr key={k.kind}>
                    <td>
                      <Link href={`/settings/customise/${k.kind}`} className={ROW_LINK}>
                        {k.label}
                      </Link>
                      <span className={`block max-w-xl ${HINT}`}>{k.help}</span>
                    </td>
                    <td data-align="end">{count(k.kind, 'active')}</td>
                    <td data-align="end">{count(k.kind, 'draft')}</td>
                    <td>
                      <div className="flex flex-wrap items-center gap-2">
                        <code className={CODE}>{k.permission}</code>
                        {k.statutory && <Badge tone="warning">Statutory</Badge>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      {off.length > 0 && (
        <ListCard id="disabled" title={DISABLED}>
          <TableScroll label={DISABLED}>
            <table>
              <caption>{DISABLED}</caption>
              <thead>
                <tr>
                  <th scope="col">Definition</th>
                  <th scope="col">Why</th>
                  <th scope="col">Since</th>
                </tr>
              </thead>
              <tbody>
                {off.map((i) => (
                  <tr key={i.id}>
                    <td>
                      {i.kind} <strong>{i.key}</strong>{' '}
                      <span className={HINT}>revision {i.revision}</span>
                    </td>
                    <td>{i.disabledReason}</td>
                    <td className="whitespace-nowrap">{i.closedAt ? moment(i.closedAt) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        </ListCard>
      )}
    </Page>
  );
}
