'use server';
// A business's BOQ schedule saved (docs/design/need-by.md N1, N5; plan TD-23): the city and
// the need-by dates that changed, a moved or cleared one with the member's reason. Checks the
// session, calls core-api as the member (core-api checks the role again) and comes back to the
// schedule with a code.
import { redirect } from 'next/navigation';
import { BOQ_ID } from '../../../../../../lib/account/boqs';
import { ORG_ID } from '../../../../../../lib/account/boq-owners';
import { parseSchedule, scheduleHref } from '../../../../../../lib/account/boq-schedule';
import { errorCode } from '../../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';

const back = (path: string, params: Record<string, string>): never =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params).toString()}`);

export async function saveSchedule(form: FormData) {
  const id = String(form.get('boqId') ?? '');
  const orgId = String(form.get('orgId') ?? '');
  if (!BOQ_ID.test(id) || !ORG_ID.test(orgId)) redirect('/account/boqs');
  const page = scheduleHref(id, orgId);
  const customer = await requireCustomer(page);
  const parsed = parseSchedule(form);
  if (!parsed.ok) return back(page, { error: parsed.error });
  const { data, error } = await coreApi(customer.token).PUT('/v1/boqs/{id}/schedule', {
    params: { path: { id } },
    body: parsed.value,
  });
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { saved: '1' });
}
