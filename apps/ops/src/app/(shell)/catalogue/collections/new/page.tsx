// A new collection (catalogue.md §3): the editor, empty, curated or smart as the link asked.
// In the admin's look (TF-UI-40): the head with the way back, the editor's cards under it.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { OpsHead, Page } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { problemTexts, ruleCategories } from '../../../../../lib/collection-rules';
import { placementOptions } from '../../../../../lib/collections';
import { can, requireStaff } from '../../../../../lib/server';
import { termOptions } from '../../../../../lib/style';
import { categoriesOf, styleTermsOf } from '../../data';
import { CollectionEditor } from '../editor';

export const metadata: Metadata = { title: 'New collection' };

export default async function NewCollectionPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) notFound();
  const query = await searchParams;
  const [categories, terms] = await Promise.all([categoriesOf(staff), styleTermsOf(staff)]);
  return (
    <Page>
      <OpsHead
        back={{ href: '/catalogue/collections', label: 'Collections' }}
        title="New collection"
        lede="It starts as a draft: publish it once its products are live, or its rule finds some."
      />
      <Flash error={one(query.error)} />
      <CollectionEditor
        collection={null}
        items={[]}
        placements={placementOptions(categories, [])}
        styles={termOptions(terms, 'style')}
        rooms={termOptions(terms, 'room')}
        canManage
        kind={one(query.kind) === 'smart' ? 'smart' : 'curated'}
        ruleCategories={ruleCategories(categories)}
        ruleProblems={problemTexts(one(query.rule))}
      />
    </Page>
  );
}
