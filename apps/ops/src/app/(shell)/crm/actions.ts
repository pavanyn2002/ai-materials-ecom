'use server';
// Logging a call, referral or walk-in from the inbox (crm.md §4): checked here, then created in
// core-api as the staff member, which joins the number's open lead or opens one (L1) and audits.
import { redirect } from 'next/navigation';
import { crmError } from '../../../lib/crm';
import { parseNewLead } from '../../../lib/crm-forms';
import { errorCode, withQuery } from '../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../lib/server';

const refused = (error: string): never => redirect(`${withQuery('/crm', { error })}#log`);

export async function logLead(form: FormData) {
  const staff = await requireStaff();
  if (!can(staff, 'crm:manage')) refused('crm_forbidden');
  const parsed = parseNewLead(form);
  if (!parsed.ok) return refused(parsed.error);
  const { data, error } = await coreApi(staff.token).POST('/admin/crm/leads', {
    body: parsed.value,
  });
  if (!data) return refused(crmError(errorCode(error)));
  redirect(withQuery(`/crm/${data.lead.id}`, { notice: 'lead_logged' }));
}
