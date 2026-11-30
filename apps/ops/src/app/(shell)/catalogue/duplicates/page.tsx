// Likely duplicate products (buyer-extras.md DL12–DL14, §6; FG-13): products in one category
// with the same brand and title once case, spaces and punctuation are set aside. Ops choose the
// one to keep and merge the rest into it: their variants, offers and links move, a duplicate
// variant the kept product already has is discontinued, and the old page redirects.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Card, EmptyState, Select } from '../../../../components/kit';
import { PRODUCT_STATUS, categoryPaths } from '../../../../lib/catalogue';
import type { DuplicateGroup } from '../../../../lib/buyer-extras';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { categoriesOf } from '../data';
import { CatalogueTabs } from '../tabs';
import { mergeProduct } from './actions';

export const metadata: Metadata = { title: 'Duplicate products' };

/** One duplicate merged into the product chosen to keep; one form a duplicate. */
function MergeForms({ group }: { group: DuplicateGroup }) {
  const options = group.map((p) => ({ value: p.id, label: `${p.title} (${p.slug})` }));
  return (
    <div className="flex flex-col gap-3">
      {group.map((duplicate) => (
        <form key={duplicate.id} action={mergeProduct} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="duplicateId" value={duplicate.id} />
          <Select
            label={`Merge ${duplicate.slug} into`}
            name="keptId"
            options={options.filter((o) => o.value !== duplicate.id)}
            required
          />
          <Button type="submit" variant="secondary" size="sm">
            Merge
          </Button>
        </form>
      ))}
    </div>
  );
}

export default async function DuplicatesPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const query = await searchParams;
  const [res, categories] = await Promise.all([
    coreApi(staff.token).GET('/admin/catalogue/duplicates'),
    categoriesOf(staff),
  ]);
  if (!res.data) throw new Error(`catalogue duplicates: HTTP ${res.response.status}`);
  const paths = categoryPaths(categories);
  const manage = can(staff, 'catalogue:manage');
  const groups = res.data.groups;
  return (
    <Page>
      <CatalogueTabs current="duplicates" />
      <OpsHead
        title="Duplicate products"
        lede="Products in one category with the same brand and title. Keep the better one and merge the others into it: variants, offers and links move, a variant it already has is discontinued with its offers moved where the seller has none there, and the old page redirects. A merge cannot be undone."
        counts={[{ key: 'groups', value: groups.length, label: 'groups' }]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard>
        {groups.length === 0 ? (
          <EmptyState title="No likely duplicates." />
        ) : (
          <div id="merge" className="flex flex-col gap-4">
            {groups.map((group) => (
              <Card
                key={group[0]!.id}
                title={group[0]!.title}
                description={`${group[0]!.brand} · ${paths.get(group[0]!.categoryId) ?? group[0]!.categoryId}`}
              >
                <ul className="flex flex-col gap-1">
                  {group.map((p) => {
                    const status = PRODUCT_STATUS[p.status as keyof typeof PRODUCT_STATUS];
                    return (
                      <li key={p.id}>
                        <Link href={`/catalogue/products/${p.id}`} className={ROW_LINK}>
                          {p.title}
                        </Link>{' '}
                        <code className={CODE}>{p.slug}</code>{' '}
                        <span className={HINT}>{status?.label ?? p.status}</span>
                      </li>
                    );
                  })}
                </ul>
                {manage ? <MergeForms group={group} /> : null}
              </Card>
            ))}
          </div>
        )}
      </ListCard>
    </Page>
  );
}
