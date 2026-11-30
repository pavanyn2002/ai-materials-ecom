'use server';
// Steps on a personal-data breach (dpdp-loose-ends.md §4): the facts as they firm up, a step
// taken, a notice as given, the Board's extension, closing. core-api checks the permission and the
// state again and audits each step. Nothing is sent from here.
import { redirect } from 'next/navigation';
import { BREACH_ID, parseFacts, parseNotice, parseStep } from '../../../../lib/breaches';
import { istToIso } from '../../../../lib/dispatch';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const back = (id: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(`/breaches/${id}`, params));

async function manager(form: FormData) {
  const id = String(form.get('breachId') ?? '').trim();
  if (!BREACH_ID.test(id)) redirect('/breaches');
  const staff = await requireStaff();
  if (!can(staff, 'privacy:breaches:manage')) back(id, { error: 'forbidden' });
  return { id, api: coreApi(staff.token) };
}

export async function updateBreachFacts(form: FormData) {
  const { id, api } = await manager(form);
  const parsed = parseFacts(form);
  if (!parsed.ok) return back(id, { error: parsed.error });
  const { error } = await api.POST('/admin/breaches/{id}/facts', {
    params: { path: { id } },
    body: parsed.value,
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'breach_facts_updated' });
}

export async function addBreachStep(form: FormData) {
  const { id, api } = await manager(form);
  const parsed = parseStep(form);
  if (!parsed.ok) return back(id, { error: parsed.error });
  const { error } = await api.POST('/admin/breaches/{id}/steps', {
    params: { path: { id } },
    body: parsed.value,
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'breach_step_recorded' });
}

export async function recordBreachNotice(form: FormData) {
  const { id, api } = await manager(form);
  const parsed = parseNotice(form);
  if (!parsed.ok) return back(id, { error: parsed.error });
  const { error } = await api.POST('/admin/breaches/{id}/notices', {
    params: { path: { id } },
    body: parsed.value,
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'breach_notice_recorded' });
}

export async function extendBreachReport(form: FormData) {
  const { id, api } = await manager(form);
  const until = istToIso(String(form.get('until') ?? ''));
  const reference = String(form.get('reference') ?? '').trim();
  if (!until || reference.length < 2 || reference.length > 200 || /[\r\n]/.test(reference))
    return back(id, { error: 'breach_extension' });
  const { error } = await api.POST('/admin/breaches/{id}/extension', {
    params: { path: { id } },
    body: { until, reference },
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'breach_report_extended' });
}

export async function closeBreach(form: FormData) {
  const { id, api } = await manager(form);
  const note = String(form.get('note') ?? '').trim();
  if (note.length < 3 || note.length > 2000) return back(id, { error: 'breach_close' });
  const { error } = await api.POST('/admin/breaches/{id}/close', {
    params: { path: { id } },
    body: { note },
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'breach_closed' });
}
