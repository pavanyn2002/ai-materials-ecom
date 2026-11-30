// One catalogue product as Ops read it (catalogue.md §2): its facts, problems, quality, variants,
// warranty, visualiser texture, sellers' offers and the pairs bought with it, with its state on
// the side. In the admin's look (TF-UI-40): the admin's record page, its cards in a main
// column and its state in the side one.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CODE, OpsHead, Page, RECORD_COLUMN, RECORD_LAYOUT } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Card, EmptyState } from '../../../../../components/kit';
import {
  categoryPaths,
  offerRow,
  PRODUCT_ID,
  PRODUCT_STATUS,
  type OfferRow,
} from '../../../../../lib/catalogue';
import { fbtRows, type FbtRow, type FbtRun } from '../../../../../lib/fbt';
import { can, coreApi, requireStaff, type Staff } from '../../../../../lib/server';
import { categoriesOf, productsByIds, sellerNames } from '../../data';
import { MergeCard, OffersCard, StatusCard, WarrantyCard } from './forms';
import { mergeOutcomeText, outcomeFrom } from '../../../../../lib/buyer-extras';
import { FbtCard, ProblemsCard, ProductFacts, QualityCard, VariantsCard } from './sections';
import { TexturesCard } from './textures';

export const metadata: Metadata = { title: 'Product' };

const BACK = { href: '/catalogue/products', label: 'Products' };

/** core-api reads the offers of at most 50 variants at once. */
const MAX_VARIANTS = 50;

/** Every seller's offers of these variants, with their take-downs; null when the read fails. */
async function offersOf(staff: Staff, variantIds: string[]): Promise<OfferRow[] | null> {
  if (variantIds.length === 0) return [];
  const [res, sellers] = await Promise.all([
    coreApi(staff.token)
      .GET('/admin/commerce/offers', {
        params: { query: { variantId: variantIds.slice(0, MAX_VARIANTS) } },
      })
      .catch(() => null),
    sellerNames(staff),
  ]);
  return res?.data ? res.data.offers.map((o) => offerRow(o, sellers)) : null;
}

/** The product's pairs from the latest run, named; rows null when the read fails. */
async function pairsOf(
  staff: Staff,
  productId: string,
): Promise<{ run: FbtRun | null; rows: FbtRow[] | null }> {
  const res = await coreApi(staff.token)
    .GET('/admin/growth/fbt', { params: { query: { productId } } })
    .catch(() => null);
  if (!res?.data) return { run: null, rows: null };
  const found = await productsByIds(
    staff,
    res.data.pairs.map((p) => p.productId),
  );
  return { run: res.data.run, rows: fbtRows(res.data.pairs, found) };
}

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:read')) notFound();
  const { id } = await params;
  if (!PRODUCT_ID.test(id)) notFound();
  const query = await searchParams;
  const [res, categories] = await Promise.all([
    coreApi(staff.token).GET('/admin/catalogue/products/{id}', { params: { path: { id } } }),
    categoriesOf(staff),
  ]);
  if (res.response.status === 404) {
    return (
      <Page>
        <OpsHead back={BACK} title="Product" />
        <Card>
          <EmptyState title="Not in the catalogue" body={`No product has the id ${id}.`} />
        </Card>
      </Page>
    );
  }
  if (!res.data) throw new Error(`catalogue product: HTTP ${res.response.status}`);
  const { product, problems, quality } = res.data;
  const status = PRODUCT_STATUS[product.status];
  const category = categoryPaths(categories).get(product.categoryId) ?? product.categoryId;
  // Offers are Commerce's: shown only to staff who read it (marketplace-operations.md §9 Q5).
  const [offers, pairs, textures] = await Promise.all([
    can(staff, 'commerce:read')
      ? offersOf(
          staff,
          product.variants.map((v) => v.id),
        )
      : undefined,
    // The numbers behind the storefront's rail are Growth's (recommendations.md §4).
    can(staff, 'growth:read') ? pairsOf(staff, product.id) : undefined,
    // Its look in the room visualiser (room-visualiser.md V3); null when it cannot be read.
    coreApi(staff.token)
      .GET('/admin/catalogue/products/{id}/textures', { params: { path: { id: product.id } } })
      .then((r) => r.data?.textures ?? null)
      .catch(() => null),
  ]);
  const canManage = can(staff, 'catalogue:manage');
  // What a merge into it moved (buyer-extras.md DL13), carried back in the address.
  const merged = outcomeFrom(one(query.merged));
  return (
    <Page>
      <OpsHead
        back={BACK}
        title={product.title}
        eyebrow={<Badge tone={status.tone}>{status.label}</Badge>}
        meta={
          <>
            {category} · <code className={CODE}>{product.id}</code>
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <ProductFacts product={product} category={category} />
          <ProblemsCard problems={problems} />
          <QualityCard quality={quality} />
          <VariantsCard variants={product.variants} />
          <WarrantyCard
            productId={product.id}
            version={product.version}
            months={product.warrantyMonths}
            terms={product.warrantyTerms}
            canManage={canManage}
          />
          <TexturesCard
            productId={product.id}
            variants={product.variants.filter((v) => v.status === 'active')}
            textures={textures}
            canManage={canManage}
          />
          {offers !== undefined && (
            <OffersCard
              productId={product.id}
              rows={offers}
              canTakeDown={can(staff, 'commerce:manage')}
            />
          )}
          {pairs && <FbtCard run={pairs.run} rows={pairs.rows} />}
        </div>
        <aside className={RECORD_COLUMN} aria-label="State">
          <StatusCard productId={product.id} status={product.status} canManage={canManage} />
          {canManage && product.status !== 'archived' ? (
            <MergeCard
              productId={product.id}
              outcome={merged ? mergeOutcomeText(merged) : undefined}
            />
          ) : null}
        </aside>
      </div>
    </Page>
  );
}
