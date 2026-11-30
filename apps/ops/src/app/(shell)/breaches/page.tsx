// The personal-data breach register (docs/design/dpdp-loose-ends.md §8): each breach with its next
// notice deadline, overdue ones first. Reading needs privacy:breaches:read (Support, Finance, Ops);
// recording one, privacy:breaches:manage (Ops, admins).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, ListCard, OpsHead, Page, ROW_LINK } from '../../../components/ds';
import { Flash, one, type SearchParams } from '../../../components/flash';
import { Badge, buttonLink, EmptyState, TableScroll } from '../../../components/kit';
import { TabLinks } from '../../../components/tab-links';
import { BREACH_VIEWS, breachRow, isBreachView } from '../../../lib/breaches';
import { can, coreApi, requireStaff } from '../../../lib/server';

export const metadata: Metadata = { title: 'Personal-data breaches' };

const TABS = BREACH_VIEWS.map((v) => ({
  key: v.key,
  label: v.label,
  href: `/breaches?view=${v.key}`,
}));

export default async function BreachesPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'privacy:breaches:read')) notFound();
  const query = await searchParams;
  const raw = one(query.view) ?? '';
  const view = isBreachView(raw) ? raw : 'open';
  const res = await coreApi(staff.token).GET('/admin/breaches', {
    params: { query: { view } },
  });
  if (!res.data) throw new Error(`breaches: HTTP ${res.response.status}`);
  const now = new Date();
  const rows = res.data.breaches.map((b) => breachRow(b, now));
  const overdue = res.data.breaches.filter((b) => b.overdue).length;
  const caption = `Personal-data breaches: ${rows.length}`;
  return (
    <Page>
      <OpsHead
        title="Personal-data breaches"
        lede="Each breach, what it affected and whose, the steps taken, and the notices to the Data Protection Board and to the people affected with their clocks. Nothing is sent from here: send each notice by its own channel, then record it with its text."
        counts={[
          { key: view, value: rows.length, label: BREACH_VIEWS.find((v) => v.key === view)?.label },
          ...(view === 'open' ? [{ key: 'overdue', value: overdue, label: 'Overdue' }] : []),
        ]}
        actions={
          can(staff, 'privacy:breaches:manage') ? (
            <Link href="/breaches/new" className={buttonLink('primary')}>
              Record a breach
            </Link>
          ) : null
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard toolbar={<TabLinks label="Breaches by state" tabs={TABS} current={view} />}>
        {rows.length === 0 ? (
          <EmptyState
            title="Nothing here"
            body={
              view === 'open'
                ? 'No breach is open. Record one as soon as you become aware of it: its clocks run from then.'
                : 'No breach has been closed yet.'
            }
          />
        ) : (
          <TableScroll label={caption}>
            <table>
              <caption>{caption}</caption>
              <thead>
                <tr>
                  <th scope="col">Breach</th>
                  <th scope="col">What</th>
                  <th scope="col">Found</th>
                  <th scope="col">Who</th>
                  <th scope="col">Next deadline</th>
                  <th scope="col">Notices recorded</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/breaches/${r.id}`} className={ROW_LINK}>
                        <code className={CODE}>{r.id}</code>
                      </Link>
                    </td>
                    <td>{r.title}</td>
                    <td className="whitespace-nowrap">{r.found}</td>
                    <td>{r.affected}</td>
                    <td className="whitespace-nowrap">
                      {r.next} {r.flag ? <Badge tone={r.flag.tone}>{r.flag.label}</Badge> : null}
                    </td>
                    <td>{r.notices}</td>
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
