'use server';
// A distributor's B2B price list for one brand and dealer tier (supply-chain.md S6, S7): saved
// whole, as a new version from now. Owners only; core-api refuses a business the brand has not
// authorised as its distributor, and products of other brands.
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import { productIdsOf } from '../../../lib/product-pages';
import { coreApi, requireOwner } from '../../../lib/session';
import { bpsFrom, productLinesFrom, tierFrom } from '../../../lib/supply';

const PAGE = '/distribution';
const BRAND_ID = /^brn_[0-9A-HJKMNP-TV-Z]{26}$/;

const back = (params: { notice?: NoticeCode; error?: string }, anchor = ''): never =>
  redirect(withQuery(PAGE, params) + anchor);

export async function saveB2bList(form: FormData) {
  const seller = await requireOwner(PAGE);
  const brandId = String(form.get('brandId') ?? '');
  if (!BRAND_ID.test(brandId)) return back({ error: 'form' });
  const anchor = `#${brandId}`;
  const tier = tierFrom(form.get('tier'));
  if (!tier) return back({ error: 'tier_invalid' }, anchor);
  const brandDiscountBps = bpsFrom(form.get('brandPercent'));
  if (brandDiscountBps === undefined) return back({ error: 'percent_invalid' }, anchor);
  const read = productLinesFrom(form.get('lines'), true);
  if (!read.ok) return back({ error: read.error }, anchor);
  const ids = await productIdsOf(
    seller,
    read.lines.map((l) => l.slug),
  );
  if (!ids) return back({ error: 'product_unknown' }, anchor);
  const res = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/b2b-price-lists/{brandId}/{tier}', {
    params: { path: { orgId: seller.org.id, brandId, tier } },
    body: {
      brandDiscountBps,
      products: read.lines.map((l, i) => ({ productId: ids[i]!, discountBps: l.bps ?? 0 })),
    },
  });
  if (res.error) back({ error: errorCode(res.error) }, anchor);
  back({ notice: 'b2b_list_saved' }, anchor);
}
