// The catalogue's categories: its tree, each category's state and attributes, and what must match
// for its products to stand in for each other.
// In the admin's look (TF-UI-40): the categories in a list card, each opening its own page.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../components/kit';
import { can, requireStaff } from '../../../../lib/server';
import { categoryRows, type CategoryRow } from '../../../../lib/spec-keys';
import { categoriesOf } from '../data';
import { CatalogueTabs } from '../tabs';

export const metadata: Metadata = { title: 'Categories' };

function CategoryTable({ rows }: { rows: CategoryRow[] }) {
  if (rows.length === 0) {
    return <EmptyState title="No categories yet" body="The catalogue has no categories." />;
  }
  return (
    <TableScroll label={`Categories: ${rows.length}`}>
      <table>
        <caption>Categories: {rows.length}</caption>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">State</th>
            <th scope="col" data-align="end">
              Attributes
            </th>
            <th scope="col">Interchangeable when these match</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.id}>
              <td>
                <Link href={`/catalogue/categories/${c.id}`} className={ROW_LINK}>
                  {c.path}
                </Link>
                <span className="mt-0.5 block">
                  <code className={CODE}>{c.slug}</code>
                </span>
              </td>
              <td>
                <Badge tone={c.tone}>{c.statusLabel}</Badge>
              </td>
              <td data-align="end">{c.attributes}</td>
              <td className={c.hasSpecKeys ? undefined : HINT}>{c.interchangeable}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

export default async function CategoriesPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const query = await searchParams;
  const rows = categoryRows(await categoriesOf(staff));
  const matched = rows.filter((r) => r.hasSpecKeys).length;
  return (
    <Page>
      <CatalogueTabs current="categories" />
      <OpsHead
        title="Categories"
        lede="The catalogue’s tree and the attributes its products are described by. Where a category says which attributes must match, the shop offers its in-stock alternatives when a product cannot be bought."
        counts={[{ key: 'matched', value: matched, label: 'with alternatives' }]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard>
        <CategoryTable rows={rows} />
      </ListCard>
    </Page>
  );
}
