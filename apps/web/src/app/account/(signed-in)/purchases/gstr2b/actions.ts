'use server';
// A note beside an item of a business's GSTR-2B result (docs/design/gstr2b-reconciliation.md G-F1;
// FG-29): followed up or accepted, with a note. The business is made the session's, core-api is
// called as the customer (it decides again who may) and the page comes back with a code. Nothing
// here changes the 2B, an invoice or an outcome.
import { redirect } from 'next/navigation';
import { ORG_ID } from '../../../../../lib/account/boq-owners';
import {
  gstr2bHref,
  gstr2bPeriodHref,
  parseFollowUp,
  PERIOD,
} from '../../../../../lib/account/gstr2b';
import { errorCode } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

const BOQS = '/account/boqs';
const ATTEMPT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const back = (path: string, params: Record<string, string>, anchor = ''): never =>
  redirect(`${path}&${new URLSearchParams(params).toString()}${anchor}`);

/** G-F1: the note saved on the period's result, under the form's attempt id. */
export async function followUpGstr2b(form: FormData) {
  const orgId = text(form, 'orgId');
  if (!ORG_ID.test(orgId)) redirect(BOQS);
  const period = text(form, 'period');
  if (!PERIOD.test(period)) redirect(gstr2bHref(orgId));
  const page = gstr2bPeriodHref(orgId, period);
  const attempt = text(form, 'attempt');
  const parsed = parseFollowUp(form);
  if (!parsed.ok || !ATTEMPT.test(attempt)) {
    return back(page, { error: parsed.ok ? 'GENERIC' : parsed.error });
  }
  const customer = await requireCustomer(page);
  const { acting } = await boqOrgsOf(customer.token, orgId);
  if (!acting) redirect(BOQS);
  const { data, error } = await coreApi(customer.token).POST(
    '/v1/orgs/{orgId}/gstr2b/{period}/follow-ups',
    {
      params: { path: { orgId, period }, header: { 'idempotency-key': attempt } },
      body: parsed.value,
    },
  );
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { notice: 'followed_up' });
}
