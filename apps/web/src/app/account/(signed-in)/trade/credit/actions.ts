'use server';
// A trade account's credit line (docs/design/trade-credit.md §5): its owner applies with the
// consent ticked, accepts the lender's key fact statement, or withdraws. Each action acts on the
// trade organisation the customer owns (made the session's, as the trade page does), calls
// core-api as them and returns to the credit page with a notice or the API's error code (W5).
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { rupeesToPaise } from '../../../../../lib/account/financing';
import { errorCode } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { tradeOrgOf } from '../org';

const PAGE = '/account/trade/credit';
const ApplicationId = z.string().regex(/^fin_[0-9A-HJKMNP-TV-Z]{26}$/);
const Version = z.string().min(1).max(40);

const back = (params: { notice?: string; error?: string }): never =>
  redirect(`${PAGE}?${new URLSearchParams(params).toString()}`);

async function context() {
  const customer = await requireCustomer(PAGE);
  const org = await tradeOrgOf(customer.token);
  if (!org?.usable) back({ error: 'trade_credit_no_business' });
  return { orgId: org!.orgId, api: coreApi(customer.token) };
}

const field = <T>(schema: z.ZodType<T>, form: FormData, name: string): T => {
  const parsed = schema.safeParse(form.get(name));
  if (!parsed.success) back({ error: 'form' });
  return parsed.data as T;
};

/** TC1: the consent box must be ticked; the version is the one the page showed. */
export async function applyForTradeCredit(form: FormData) {
  const { orgId, api } = await context();
  if (form.get('consent') !== 'yes') back({ error: 'CONSENT_REQUIRED' });
  const amount = rupeesToPaise(form.get('amount'));
  if (amount === null) back({ error: 'TRADE_CREDIT_AMOUNT' });
  const version = field(Version, form, 'consentVersion');
  const { data, error } = await api.POST('/v1/orgs/{orgId}/trade-credit/applications', {
    params: { path: { orgId } },
    body: { amountPaise: amount!.toString(), consent: { accepted: true, version } },
  });
  if (!data) {
    const code = errorCode(error);
    back({ error: code === 'FINANCING_AMOUNT' ? 'TRADE_CREDIT_AMOUNT' : code });
  }
  back({ notice: `credit_${data!.status}` });
}

export async function acceptTradeCredit(form: FormData) {
  const { orgId, api } = await context();
  const applicationId = field(ApplicationId, form, 'applicationId');
  const kfsVersion = field(Version, form, 'kfsVersion');
  if (form.get('read') !== 'yes') back({ error: 'kfs_unread' });
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/trade-credit/applications/{applicationId}/accept',
    { params: { path: { orgId, applicationId } }, body: { kfsVersion } },
  );
  if (!data) back({ error: errorCode(error) });
  back({ notice: 'credit_accepted' });
}

export async function withdrawTradeCredit(form: FormData) {
  const { orgId, api } = await context();
  const applicationId = field(ApplicationId, form, 'applicationId');
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/trade-credit/applications/{applicationId}/withdraw',
    { params: { path: { orgId, applicationId } } },
  );
  if (!data) {
    const code = errorCode(error);
    back({ error: code === 'FINANCING_IN_USE' ? 'TRADE_CREDIT_IN_USE' : code });
  }
  back({ notice: 'credit_withdrawn' });
}
