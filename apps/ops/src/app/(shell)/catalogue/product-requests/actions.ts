'use server';
// Ops' answer to a buyer's missing-product request (buyer-extras.md DL11; FG-13): added,
// naming the product, or declined with a note the buyer sees. Checks the staff member may manage
// the catalogue and calls core-api as them, which answers each request once and audits it.
import { redirect } from 'next/navigation';
import { requestDecisionFrom } from '../../../../lib/buyer-extras';
import { errorCode, withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const PAGE = '/catalogue/product-requests';

const back = (params: { notice?: string; error?: string }): never =>
  redirect(withQuery(PAGE, params));

export async function answerRequest(form: FormData) {
  const read = requestDecisionFrom(form);
  if (!read.ok) return back({ error: read.error });
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) return back({ error: 'catalogue_forbidden' });
  const { error } = await coreApi(staff.token).POST(
    '/admin/catalogue/product-requests/{requestId}/decision',
    { params: { path: { requestId: read.requestId } }, body: read.body },
  );
  if (error) back({ error: errorCode(error) });
  back({ notice: `request_${read.body.decision}` });
}
