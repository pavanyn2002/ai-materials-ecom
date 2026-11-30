// The catalogue's collections (catalogue.md §3, recommendations.md RC5): each with its state, its
// products or rule, and the category pages it shows on; admins start a new one from here.
// In the admin's look (TF-UI-40): the head with its count and action, the list in a list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, ListCard, OpsHead, Page, ROW_LINK, opsCta } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../components/kit';
import { categoryPaths } from '../../../../lib/catalogue';
import { collectionRow, type CollectionRow } from '../../../../lib/collections';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { categoriesOf } from '../data';
import { CatalogueTabs } from '../tabs';

export const metadata: Metadata = { title: 'Collections' };

function CollectionTable({ rows }: { rows: CollectionRow[] }) {
  if (rows.length === 0) {
    return (
      <EmptyState
        title="No collections yet"
        body="A collection gathers products by style or room for the storefront and category pages."
      />
    );
  }
  return (
    <TableScroll label={`Collections: ${rows.length}`}>
      <table>
        <caption>Collections: {rows.length}</caption>
        <thead>
          <tr>
            <th scope="col">Collection</th>
            <th scope="col">State</th>
            <th scope="col">Products</th>
            <th scope="col">Shows on</th>
            <th scope="col" data-align="end">
              Changed (IST)
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td>
                <Link href={`/catalogue/collections/${c.id}`} className={ROW_LINK}>
                  {c.title}
                </Link>
                <code className={`mt-1 block w-fit ${CODE}`}>{c.slug}</code>
              </td>
              <td>
                <Badge tone={c.tone}>{c.statusLabel}</Badge>
              </td>
              <td>
                <div className="flex flex-col items-start gap-1">
                  <span>{c.products}</span>
                  {c.stale && <Badge tone="warning">Rule finds nothing</Badge>}
                </div>
              </td>
              <td>{c.placements}</td>
              <td data-align="end">{c.updated}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

export default async function CollectionsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const query = await searchParams;
  const [res, categories] = await Promise.all([
    coreApi(staff.token).GET('/admin/catalogue/collections'),
    categoriesOf(staff),
  ]);
  if (!res.data) throw new Error(`catalogue collections: HTTP ${res.response.status}`);
  const paths = categoryPaths(categories);
  const rows = res.data.collections.map((c) => collectionRow(c, paths));
  const published = rows.filter((r) => r.status === 'published').length;
  return (
    <Page>
      <CatalogueTabs current="collections" />
      <OpsHead
        title="Collections"
        lede="Products gathered by style or room, or found by a search rule. A published collection shows on the storefront, and above the results on the category pages it is placed on; the CMS chooses which ones the homepage features."
        counts={[{ key: 'published', value: published, label: 'published' }]}
        actions={
          can(staff, 'catalogue:manage') ? (
            <Link href="/catalogue/collections/new" className={opsCta('brand')}>
              New collection
            </Link>
          ) : null
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard>
        <CollectionTable rows={rows} />
      </ListCard>
    </Page>
  );
}
