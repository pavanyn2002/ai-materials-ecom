'use server';
// Ops' moderation of a product (marketplace-operations.md §1, §3, M2): its state, with a reason a
// take-down must give, and a seller's offer of it taken down or restored. Each checks the staff
// member's permission, calls core-api as them (which checks the state and audits the change) and
// comes back to the product with a notice or the refusal as a code. Its look in the room visualiser
// (room-visualiser.md V3) is set and removed here too.
import { redirect } from 'next/navigation';
import {
  catalogueError,
  MAX_REASON,
  PRODUCT_ID,
  readStatusChange,
} from '../../../../../lib/catalogue';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { noteOf } from '../../../../../lib/network';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { readWarrantyTerms } from '../../../../../lib/warranty-terms';
import { readTexture, TEXTURE_ID, visualiserError } from '../../../../../lib/visualiser';

const OFFER_ID = /^cpi_[0-9A-HJKMNP-TV-Z]{26}$/;

const back = (id: string, params: { notice?: NoticeCode; error?: string }, anchor = ''): never =>
  redirect(`${withQuery(`/catalogue/products/${id}`, params)}${anchor}`);

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** The product from the form, and an API client for a staff member holding the permission. */
async function context(form: FormData, permission: string, denied: string, anchor: string) {
  const id = text(form, 'productId');
  if (!PRODUCT_ID.test(id)) redirect('/catalogue/products');
  const staff = await requireStaff();
  if (!can(staff, permission)) back(id, { error: denied }, anchor);
  return { id, api: coreApi(staff.token) };
}

/** Warranty terms (warranties.md §2): later deliveries copy them; earlier warranties keep theirs. */
export async function saveProductWarranty(form: FormData) {
  const { id, api } = await context(form, 'catalogue:manage', 'catalogue_forbidden', '#warranty');
  const version = Number(text(form, 'version'));
  if (!Number.isInteger(version) || version < 1) return back(id, { error: 'form' }, '#warranty');
  const terms = readWarrantyTerms({
    months: text(form, 'warrantyMonths'),
    terms: text(form, 'warrantyTerms'),
  });
  if (!terms.ok) return back(id, { error: terms.error }, '#warranty');
  const { error } = await api.PUT('/admin/catalogue/products/{id}/warranty', {
    params: { path: { id } },
    body: { version, ...terms.body },
  });
  if (error) back(id, { error: catalogueError(errorCode(error), 'product') }, '#warranty');
  back(id, { notice: 'warranty_saved' }, '#warranty');
}

export async function changeProductStatus(form: FormData) {
  const { id, api } = await context(form, 'catalogue:manage', 'catalogue_forbidden', '#status');
  // Whether this is a take-down depends on the state now, read from core-api, not the form.
  const current = await api.GET('/admin/catalogue/products/{id}', { params: { path: { id } } });
  if (!current.data) return back(id, { error: errorCode(current.error) }, '#status');
  const change = readStatusChange(current.data.product.status, {
    status: text(form, 'status'),
    reason: text(form, 'reason'),
  });
  if (!change.ok) return back(id, { error: change.error }, '#status');
  const { error } = await api.POST('/admin/catalogue/products/{id}/status', {
    params: { path: { id } },
    body: change.body,
  });
  if (error) back(id, { error: catalogueError(errorCode(error), 'product') }, '#status');
  back(id, { notice: `product_${change.body.status}` });
}

/** M2: out of the buy box and not buyable until restored, whatever the seller sets. */
export async function takeDownOffer(form: FormData) {
  const { id, api } = await context(form, 'commerce:manage', 'forbidden', '#offers');
  const offerId = text(form, 'offerId');
  if (!OFFER_ID.test(offerId)) return back(id, { error: 'form' }, '#offers');
  const reason = noteOf(text(form, 'reason'), MAX_REASON);
  if (!reason) return back(id, { error: 'offer_reason' }, '#offers');
  const { error } = await api.POST('/admin/commerce/offers/{offerId}/block', {
    params: { path: { offerId } },
    body: { reason },
  });
  if (error) back(id, { error: catalogueError(errorCode(error), 'offer') }, '#offers');
  back(id, { notice: 'offer_blocked' }, '#offers');
}

export async function restoreOffer(form: FormData) {
  const { id, api } = await context(form, 'commerce:manage', 'forbidden', '#offers');
  const offerId = text(form, 'offerId');
  if (!OFFER_ID.test(offerId)) return back(id, { error: 'form' }, '#offers');
  const { error } = await api.POST('/admin/commerce/offers/{offerId}/unblock', {
    params: { path: { offerId } },
  });
  if (error) back(id, { error: catalogueError(errorCode(error), 'offer') }, '#offers');
  back(id, { notice: 'offer_unblocked' }, '#offers');
}

/** The product's (or a variant's) texture for the room visualiser (room-visualiser.md V3). */
export async function saveProductTexture(form: FormData) {
  const { id, api } = await context(form, 'catalogue:manage', 'catalogue_forbidden', '#texture');
  const read = readTexture({
    variantId: text(form, 'variantId'),
    material: text(form, 'material'),
    // A typed media id takes the place of the uploaded one, as on other catalogue images.
    mediaId: text(form, 'mediaIdTyped') || text(form, 'mediaId'),
    colour: text(form, 'colour'),
    widthMm: text(form, 'widthMm'),
    heightMm: text(form, 'heightMm'),
  });
  if (!read.ok) return back(id, { error: read.error }, '#texture');
  const { error } = await api.PUT('/admin/catalogue/products/{id}/textures', {
    params: { path: { id } },
    body: read.body,
  });
  if (error) back(id, { error: visualiserError(errorCode(error)) }, '#texture');
  back(id, { notice: 'texture_saved' }, '#texture');
}

export async function removeProductTexture(form: FormData) {
  const { id, api } = await context(form, 'catalogue:manage', 'catalogue_forbidden', '#texture');
  const textureId = text(form, 'textureId');
  if (!TEXTURE_ID.test(textureId)) return back(id, { error: 'form' }, '#texture');
  const { error } = await api.DELETE('/admin/catalogue/products/{id}/textures/{textureId}', {
    params: { path: { id, textureId } },
  });
  if (error) back(id, { error: visualiserError(errorCode(error)) }, '#texture');
  back(id, { notice: 'texture_removed' }, '#texture');
}
