'use server';
// Finance's steps on an e-invoice (docs/design/adaptability.md §4.4.1; ops-logistics-finance.md,
// FS-04): send a refused document to the IRP again, or cancel a registered IRN within its 24
// hours. `finance:einvoice:manage` is checked before Payments is called as the staff member, which
// checks the state and the window again and audits each. Back to the invoice with a notice or the
// refusal as a code.
import { redirect } from 'next/navigation';
import { einvoiceHref, EINVOICES, INVOICE_ID, readCancel } from '../../../../lib/einvoices';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, payments, requireStaff } from '../../../../lib/server';

const go = (id: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(einvoiceHref(id), params));

async function manager(form: FormData) {
  const id = String(form.get('invoiceId') ?? '');
  if (!INVOICE_ID.test(id)) redirect(EINVOICES);
  const staff = await requireStaff();
  if (!can(staff, 'finance:einvoice:manage')) go(id, { error: 'finance_forbidden' });
  return { id, api: payments(staff.token) };
}

export async function retryEInvoice(form: FormData) {
  const { id, api } = await manager(form);
  const { error } = await api.POST('/v1/einvoices/{invoiceId}/retry', {
    params: { path: { invoiceId: id } },
  });
  if (error) return go(id, { error: errorCode(error) });
  go(id, { notice: 'einvoice_retried' });
}

export async function cancelEInvoice(form: FormData) {
  const { id, api } = await manager(form);
  const read = readCancel(form);
  if (!read.ok) return go(id, { error: read.error });
  const { error } = await api.POST('/v1/einvoices/{invoiceId}/cancel', {
    params: { path: { invoiceId: id } },
    body: read.body,
  });
  if (error) return go(id, { error: errorCode(error) });
  go(id, { notice: 'einvoice_cancelled' });
}
