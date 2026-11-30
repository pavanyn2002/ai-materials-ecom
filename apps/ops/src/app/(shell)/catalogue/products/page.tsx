// The catalogue's products, most recently changed first: found by part of a title, brand or slug,
// or an exact SKU or id, filtered by state, read 50 a page by cursor.
// In the admin's look (TF-UI-40): a list card, its filters in the toolbar, its pager under it.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ListCard, OpsHead, Page, Pager, opsCta } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Input, Select } from '../../../../components/kit';
import {
  categoryPaths,
  isProductStatus,
  PRODUCT_STATUS,
  productRow,
} from '../../../../lib/catalogue';
import { withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { categoriesOf } from '../data';
import { CatalogueTabs } from '../tabs';
import { ProductTable } from './table';

export const metadata: Metadata = { title: 'Catalogue products' };

const PAGE = '/catalogue/products';
const STATUS_OPTIONS = Object.entries(PRODUCT_STATUS).map(([value, s]) => ({
  value,
  label: s.label,
}));
/** core-api's longest cursor: the last row's time and id. */
const MAX_CURSOR = 80;
/** A filter's width: the whole row on a phone, a fixed width from a laptop up. */
// i18n-ignore: class names
const FILTER_FIELD = 'w-full lg:w-64';

export default async function ProductsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const query = await searchParams;
  const typed = (one(query.q) ?? '').trim().slice(0, 100);
  // core-api takes part of a title, brand or slug, or an exact SKU or id, of 2 characters or more.
  const q = typed.length >= 2 ? typed : undefined;
  const rawStatus = one(query.status) ?? '';
  const status = isProductStatus(rawStatus) ? rawStatus : undefined;
  const rawCursor = one(query.cursor) ?? '';
  const cursor = rawCursor && rawCursor.length <= MAX_CURSOR ? rawCursor : undefined;
  const [res, categories] = await Promise.all([
    coreApi(staff.token).GET('/admin/catalogue/products', {
      params: {
        query: {
          ...(q ? { q } : {}),
          ...(status ? { status } : {}),
          ...(cursor ? { cursor } : {}),
        },
      },
    }),
    categoriesOf(staff),
  ]);
  if (!res.data && cursor) redirect(withQuery(PAGE, { q, status, error: 'CURSOR_INVALID' }));
  if (!res.data) throw new Error(`catalogue products: HTTP ${res.response.status}`);
  const paths = categoryPaths(categories);
  const rows = res.data.products.map((p) => productRow(p, paths));
  const filtered = Boolean(q ?? status);
  const next = res.data.next;
  const pages = [
    ...(cursor
      ? [{ key: 'recent', href: withQuery(PAGE, { q, status }), label: '← Most recent' }]
      : []),
    ...(next
      ? [
          {
            key: 'older',
            href: withQuery(PAGE, { q, status, cursor: next }),
            label: 'Older products →',
          },
        ]
      : []),
  ];
  return (
    <Page>
      <CatalogueTabs current="products" />
      <OpsHead
        title="Products"
        lede="The canonical catalogue, most recently changed first, 50 a page. Find a product by part of its title, brand or slug, or by an exact SKU or id; open it to change its state or take a seller’s offer down."
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (typed.length === 1 ? 'search_short' : undefined)}
      />
      <ListCard
        toolbar={
          <form
            method="get"
            aria-label="Filter products"
            className="grid w-full grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap"
          >
            <Input
              label="Title, brand, slug or SKU"
              name="q"
              type="search"
              defaultValue={typed}
              maxLength={100}
              autoComplete="off"
              fieldClassName={FILTER_FIELD}
            />
            <Select
              label="State"
              name="status"
              options={STATUS_OPTIONS}
              placeholder="Every state"
              defaultValue={status ?? ''}
              fieldClassName={FILTER_FIELD}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit">Filter</Button>
              {filtered && (
                <Link href={PAGE} className={opsCta('ghost')}>
                  Clear
                </Link>
              )}
            </div>
          </form>
        }
        footer={pages.length > 0 ? <Pager label="Product pages" links={pages} /> : undefined}
      >
        <ProductTable rows={rows} filtered={filtered} />
      </ListCard>
    </Page>
  );
}
