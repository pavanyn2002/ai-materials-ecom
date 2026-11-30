'use server';
// A brand's own screen (supply-chain.md §4): claim a brand, mark its restricted lines, authorise
// distributors and dealers by GSTIN per state, revoke. Owners only; core-api acts only on the
// session's own organisation and checks everything again.
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import { productIdsOf } from '../../../lib/product-pages';
import { coreApi, requireOwner } from '../../../lib/session';
import { productLinesFrom, statesFrom, tierFrom } from '../../../lib/supply';

const PAGE = '/brands';
const BRAND_ID = /^brn_[0-9A-HJKMNP-TV-Z]{26}$/;
const AUTHORISATION_ID = /^bau_[0-9A-HJKMNP-TV-Z]{26}$/;
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const back = (params: { notice?: NoticeCode; error?: string }, anchor = ''): never =>
  redirect(withQuery(PAGE, params) + anchor);

const brandIdOf = (form: FormData) => {
  const id = String(form.get('brandId') ?? '');
  return BRAND_ID.test(id) ? id : back({ error: 'form' });
};

export async function claimBrand(form: FormData) {
  const seller = await requireOwner(PAGE);
  const name = String(form.get('name') ?? '').trim();
  const trademarkNumber = String(form.get('trademarkNumber') ?? '').replace(/\s/g, '');
  if (name.length < 2 || name.length > 80 || !/^\d{5,10}$/.test(trademarkNumber)) {
    back({ error: 'form' }, '#claim');
  }
  const res = await coreApi(seller.token).POST('/v1/orgs/{orgId}/brands', {
    params: { path: { orgId: seller.org.id } },
    body: { name, trademarkNumber },
  });
  if (res.error) back({ error: errorCode(res.error) }, '#claim');
  back({ notice: 'brand_claimed' });
}

export async function setRestrictedLines(form: FormData) {
  const seller = await requireOwner(PAGE);
  const brandId = brandIdOf(form);
  const read = productLinesFrom(form.get('lines'), false);
  if (!read.ok) return back({ error: read.error }, `#${brandId}`);
  const productIds = await productIdsOf(
    seller,
    read.lines.map((l) => l.slug),
  );
  if (!productIds) return back({ error: 'product_unknown' }, `#${brandId}`);
  const res = await coreApi(seller.token).PUT(
    '/v1/orgs/{orgId}/brands/{brandId}/restricted-lines',
    { params: { path: { orgId: seller.org.id, brandId } }, body: { productIds } },
  );
  if (res.error) back({ error: errorCode(res.error) }, `#${brandId}`);
  back({ notice: 'brand_lines_saved' }, `#${brandId}`);
}

export async function authorisePartner(form: FormData) {
  const seller = await requireOwner(PAGE);
  const brandId = brandIdOf(form);
  const gstin = String(form.get('gstin') ?? '')
    .trim()
    .toUpperCase();
  const role = String(form.get('role') ?? '');
  if (!GSTIN.test(gstin) || (role !== 'distributor' && role !== 'dealer')) {
    return back({ error: 'form' }, `#${brandId}`);
  }
  const states = statesFrom(form.get('states'));
  if (!states.ok) return back({ error: states.error }, `#${brandId}`);
  const typedTier = String(form.get('tier') ?? '').trim();
  const tier = typedTier ? tierFrom(typedTier) : null;
  if (typedTier && !tier) return back({ error: 'tier_invalid' }, `#${brandId}`);
  const res = await coreApi(seller.token).POST('/v1/orgs/{orgId}/brands/{brandId}/authorisations', {
    params: { path: { orgId: seller.org.id, brandId } },
    body: { gstin, role, stateCodes: states.codes, ...(tier ? { tier } : {}) },
  });
  if (res.error) back({ error: errorCode(res.error) }, `#${brandId}`);
  back({ notice: 'partner_authorised' }, `#${brandId}`);
}

export async function revokeAuthorisation(form: FormData) {
  const seller = await requireOwner(PAGE);
  const brandId = brandIdOf(form);
  const authorisationId = String(form.get('authorisationId') ?? '');
  const note = String(form.get('note') ?? '').trim();
  if (!AUTHORISATION_ID.test(authorisationId) || note.length < 3 || note.length > 1000) {
    return back({ error: 'form' }, `#${brandId}`);
  }
  const res = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/brands/{brandId}/authorisations/{authorisationId}/revoke',
    { params: { path: { orgId: seller.org.id, brandId, authorisationId } }, body: { note } },
  );
  if (res.error) back({ error: errorCode(res.error) }, `#${brandId}`);
  back({ notice: 'authorisation_revoked' }, `#${brandId}`);
}
