// One collection (catalogue.md §3, recommendations.md RC5): its editor, and beside it the moves its
// state allows; a rule that no longer fits the catalogue is called out above them.
// In the admin's look (TF-UI-40): the record head, the editor and the state in record columns.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  Alert,
  CODE,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Card, EmptyState } from '../../../../../components/kit';
import { problemTexts, ruleCategories } from '../../../../../lib/collection-rules';
import { orderItems, placementOptions } from '../../../../../lib/collections';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { termOptions } from '../../../../../lib/style';
import { categoriesOf, productsByIds, styleTermsOf } from '../../data';
import { CollectionEditor, CollectionStateCard } from '../editor';

export const metadata: Metadata = { title: 'Collection' };

const COLLECTION_ID = /^col_[0-9A-HJKMNP-TV-Z]{26}$/;
const BACK = { href: '/catalogue/collections', label: 'Collections' };

export default async function CollectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const { id } = await params;
  if (!COLLECTION_ID.test(id)) notFound();
  const query = await searchParams;
  const [res, categories, terms] = await Promise.all([
    coreApi(staff.token).GET('/admin/catalogue/collections/{id}', { params: { path: { id } } }),
    categoriesOf(staff),
    styleTermsOf(staff),
  ]);
  if (!res.data && res.response.status !== 404) {
    throw new Error(`catalogue collection: HTTP ${res.response.status}`);
  }
  const collection = res.data;
  if (!collection) {
    return (
      <Page>
        <OpsHead back={BACK} title="Collection" />
        <Card>
          <EmptyState title="No such collection" body={`No collection has the id ${id}.`} />
        </Card>
      </Page>
    );
  }
  const products = await productsByIds(staff, collection.productIds);
  const canManage = can(staff, 'catalogue:manage');
  return (
    <Page>
      <OpsHead
        back={BACK}
        title={collection.title}
        meta={
          <>
            <code className={CODE}>{collection.slug}</code> ·{' '}
            <code className={CODE}>{collection.id}</code>
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      {collection.ruleStale && (
        <Alert tone="warning">
          <strong>Finds nothing.</strong> Its rule no longer fits the catalogue (a category archived
          or a filter removed), so the storefront leaves it out. Fix the rule below.
        </Alert>
      )}
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <CollectionEditor
            collection={collection}
            items={orderItems(collection.productIds, products)}
            placements={placementOptions(categories, collection.categoryIds)}
            styles={termOptions(terms, 'style', collection.styles)}
            rooms={termOptions(terms, 'room', collection.rooms)}
            canManage={canManage}
            kind={
              (one(query.kind) ?? (collection.rule ? 'smart' : 'curated')) === 'smart'
                ? 'smart'
                : 'curated'
            }
            ruleCategories={ruleCategories(categories, collection.rule?.category)}
            ruleProblems={problemTexts(one(query.rule))}
          />
        </div>
        <aside className={RECORD_COLUMN} aria-label="State">
          <CollectionStateCard collection={collection} canManage={canManage} />
        </aside>
      </div>
    </Page>
  );
}
