'use server';
// The project's materials list and placing an order (docs/design/materials-orders.md §5). Each
// action checks the session, calls core-api as the customer (which checks the project is theirs),
// and returns with a code the page turns into fixed words (W5). Placing carries an
// Idempotency-Key minted with the form, so a double submit orders and pays once.
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { checkoutPath } from '../../lib/account/checkout';
import {
  ITEM_ID,
  ItemNote,
  ORG_ID,
  orderErrorCode,
  Quantity,
  SiteNote,
  VARIANT_ID,
} from '../../lib/account/materials';
import { errorCode, type NoticeCode } from '../../lib/account/messages';
import { coreApi, requireCustomer } from '../../lib/account/session';

const ProjectId = z.string().regex(/^prj_[0-9A-HJKMNP-TV-Z]{26}$/);

const listPath = (id: string) => `/account/projects/${id}/materials`;
const back = (
  id: string,
  params: { notice?: NoticeCode; error?: string; q?: string },
  path = listPath(id),
): never =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params).toString()}`);

async function context(form: FormData) {
  const parsed = ProjectId.safeParse(form.get('projectId'));
  if (!parsed.success) redirect('/account/projects');
  const customer = await requireCustomer(listPath(parsed.data));
  return { id: parsed.data, api: coreApi(customer.token) };
}

const value = <T>(schema: z.ZodType<T>, form: FormData, name: string): T | undefined => {
  const parsed = schema.safeParse(form.get(name) ?? undefined);
  return parsed.success ? parsed.data : undefined;
};

const ItemId = z.string().regex(ITEM_ID);

export async function addMaterial(form: FormData) {
  const { id, api } = await context(form);
  const variantId = value(z.string().regex(VARIANT_ID), form, 'variantId');
  const quantity = value(Quantity, form, 'quantity');
  const note = value(ItemNote, form, 'note') ?? '';
  const q = String(form.get('q') ?? '').slice(0, 100);
  if (!variantId || !quantity) back(id, { error: 'material_quantity', ...(q ? { q } : {}) });
  const { data, error } = await api.POST('/v1/projects/{projectId}/materials', {
    params: { path: { projectId: id } },
    body: { variantId: variantId!, quantity: quantity!, ...(note ? { note } : {}) },
  });
  if (!data) back(id, { error: errorCode(error), ...(q ? { q } : {}) });
  back(id, { notice: 'material_added' });
}

export async function changeMaterial(form: FormData) {
  const { id, api } = await context(form);
  const itemId = value(ItemId, form, 'itemId');
  const quantity = value(Quantity, form, 'quantity');
  if (!itemId || !quantity) back(id, { error: 'material_quantity' });
  const { data, error } = await api.PUT('/v1/projects/{projectId}/materials/{itemId}', {
    params: { path: { projectId: id, itemId: itemId! } },
    body: { quantity: quantity! },
  });
  if (!data) back(id, { error: errorCode(error) });
  back(id, { notice: 'material_changed' });
}

export async function removeMaterial(form: FormData) {
  const { id, api } = await context(form);
  const itemId = value(ItemId, form, 'itemId');
  if (!itemId) back(id, { error: 'form' });
  const { response, error } = await api.DELETE('/v1/projects/{projectId}/materials/{itemId}', {
    params: { path: { projectId: id, itemId: itemId! } },
  });
  if (response.status !== 204) back(id, { error: errorCode(error) });
  back(id, { notice: 'material_removed' });
}

/** The order's lines from the form: `line_<itemId>` fields, each a whole quantity. */
function orderLines(form: FormData): { itemId: string; quantity: number }[] {
  const lines: { itemId: string; quantity: number }[] = [];
  for (const [key, raw] of form.entries()) {
    if (!key.startsWith('line_')) continue;
    const itemId = key.slice('line_'.length);
    const quantity = Quantity.safeParse(raw);
    if (!ITEM_ID.test(itemId) || !quantity.success) return [];
    lines.push({ itemId, quantity: quantity.data });
  }
  return lines;
}

/** Place the order with one seller and pay on the aggregator's page (C3: paid before anything). */
export async function placeOrder(form: FormData) {
  const { id, api } = await context(form);
  const sellerOrgId = value(z.string().regex(ORG_ID), form, 'sellerOrgId');
  const attempt = value(z.uuid(), form, 'attempt');
  const lines = orderLines(form);
  const orderPage = sellerOrgId ? `${listPath(id)}/order?seller=${sellerOrgId}` : listPath(id);
  if (!sellerOrgId || !attempt || lines.length === 0) back(id, { error: 'form' }, orderPage);
  const wantedRaw = String(form.get('wantedBy') ?? '');
  const wantedBy = wantedRaw ? value(z.iso.date(), form, 'wantedBy') : undefined;
  const siteNote = value(SiteNote, form, 'siteNote') ?? '';
  if (wantedRaw && !wantedBy) back(id, { error: 'wanted_by' }, orderPage);
  const { data, error } = await api.POST('/v1/projects/{projectId}/materials-orders', {
    params: { path: { projectId: id } },
    headers: { 'idempotency-key': attempt! },
    body: {
      sellerOrgId: sellerOrgId!,
      lines,
      ...(wantedBy ? { wantedBy } : {}),
      ...(siteNote ? { siteNote } : {}),
    },
  });
  if (!data) back(id, { error: orderErrorCode(errorCode(error)) }, orderPage);
  const orderPath = `/account/materials-orders/${data!.order.id}`;
  const target = checkoutPath(data!.checkout, orderPath);
  if (target) redirect(target);
  // shortcut: the aggregator's own checkout opens after procurement (public-site.md Q7).
  redirect(`${orderPath}?error=payment_unavailable`);
}
