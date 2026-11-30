'use server';
// The documents a customer keeps on a warranty (warranties.md §4): the form submits media ids
// only (the files went through /api/uploads/document); core-api checks each is the customer's own
// and the count against the setting in force, and answers with a code the page turns into words.
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { parseDocumentIds, WARRANTY_ID } from '../../../../lib/account/warranties';

const warrantyPath = (id: string) => `/account/warranties/${id}`;
const back = (path: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${path}?${new URLSearchParams(params).toString()}`);

export async function saveWarrantyDocuments(form: FormData) {
  const id = String(form.get('warrantyId') ?? '');
  if (!WARRANTY_ID.test(id)) redirect('/account/warranties');
  const customer = await requireCustomer(warrantyPath(id));
  const ids = parseDocumentIds(form.getAll('documentId'));
  const version = Number(form.get('version'));
  if (!ids || !Number.isInteger(version) || version < 1) {
    return back(warrantyPath(id), { error: 'DOCUMENTS_INVALID' });
  }
  const { data, error } = await coreApi(customer.token).PUT('/v1/warranties/{id}/documents', {
    params: { path: { id } },
    body: { documentIds: ids, version },
  });
  if (!data) return back(warrantyPath(id), { error: errorCode(error) });
  back(warrantyPath(id), { notice: 'warranty_documents' });
}
