'use server';
// A business's budgets (docs/design/purchasing.md §10; TD-14): set one, save its next version,
// close it, ask to spend over it, decide or withdraw such a request, and save the business's
// budget settings (§10.8). Each makes the business the session's (core-api acts for the active
// organisation and decides again who may do what), calls core-api as the customer and comes back
// with a code (W5).
import { redirect } from 'next/navigation';
import { ORG_ID } from '../../../../../lib/account/boq-owners';
import {
  budgetHref,
  budgetsHref,
  parseBudgetPolicy,
  parseBudgetStep,
  parseNewBudget,
  parseOverspend,
  parseOverspendStep,
  parseRevision,
} from '../../../../../lib/account/budgets';
import { errorCode, type NoticeCode } from '../../../../../lib/account/messages';
import { parseDecision } from '../../../../../lib/account/purchase-approvals';
import { parseNote } from '../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

const BOQS = '/account/boqs';
const back = (path: string, params: Record<string, string>): never =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params).toString()}`);
const notice = (path: string, code: NoticeCode) => back(path, { notice: code });

/** The customer acting for the business: it is made the session's, or the page is left. */
async function acting(orgId: string, from: string) {
  const customer = await requireCustomer(from);
  const { acting: org } = await boqOrgsOf(customer.token, orgId);
  if (!org) redirect(BOQS);
  return coreApi(customer.token);
}

/** B1: a budget for a site, the whole of it or one category, in rupees. */
export async function setBudget(form: FormData) {
  const orgId = String(form.get('orgId') ?? '');
  if (!ORG_ID.test(orgId)) redirect(BOQS);
  const page = budgetsHref(orgId);
  const parsed = parseNewBudget(form);
  if (!parsed.ok) return back(page, { error: parsed.error });
  const { contextId, categoryId, amountPaise, note } = parsed.value;
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/budgets', {
    params: { path: { orgId } },
    body: { contextId, categoryId, amountPaise, ...(note ? { note } : {}) },
  });
  if (!data) return back(page, { error: errorCode(error) });
  notice(budgetHref(orgId, data.id), 'budget_set');
}

/** §10.8: the business's budget settings, on the version its page showed (owners). */
export async function saveBudgetPolicy(form: FormData) {
  const parsed = parseBudgetPolicy(form);
  if (!parsed.ok) redirect(BOQS);
  const { orgId, version, ...choices } = parsed.value;
  const page = budgetsHref(orgId);
  const api = await acting(orgId, page);
  const { data, error } = await api.PUT('/v1/orgs/{orgId}/budget-policy', {
    params: { path: { orgId } },
    body: { version, ...choices },
  });
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'budget_policy_saved');
}

/** B1: the budget's next version, on the version its page showed. */
export async function reviseBudget(form: FormData) {
  const step = parseBudgetStep(form);
  if (!step.ok) redirect(BOQS);
  const { orgId, budgetId, version } = step.value;
  const page = budgetHref(orgId, budgetId);
  const parsed = parseRevision(form);
  if (!parsed.ok) return back(page, { error: parsed.error });
  const { amountPaise, note } = parsed.value;
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/budgets/{budgetId}/revisions', {
    params: { path: { orgId, budgetId } },
    body: { version, amountPaise, ...(note ? { note } : {}) },
  });
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'budget_revised');
}

/** B1: closed on the version its page showed. */
export async function closeBudget(form: FormData) {
  const step = parseBudgetStep(form);
  if (!step.ok) redirect(BOQS);
  const { orgId, budgetId, version } = step.value;
  const page = budgetHref(orgId, budgetId);
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/budgets/{budgetId}/close', {
    params: { path: { orgId, budgetId } },
    body: { version },
  });
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'budget_closed');
}

/** B6: asks to spend so much over the budget, and why. */
export async function askOverspend(form: FormData) {
  const step = parseBudgetStep(form);
  if (!step.ok) redirect(BOQS);
  const { orgId, budgetId } = step.value;
  const page = budgetHref(orgId, budgetId);
  const parsed = parseOverspend(form);
  if (!parsed.ok) return back(page, { error: parsed.error });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/budgets/{budgetId}/overspends', {
    params: { path: { orgId, budgetId } },
    body: parsed.value,
  });
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'overspend_asked');
}

/** B6: approved or rejected; core-api says whether this member may, under the policy. */
export async function decideOverspend(form: FormData) {
  const step = parseOverspendStep(form);
  if (!step.ok) redirect(BOQS);
  const { orgId, overspendId, budgetId } = step.value;
  const page = budgetHref(orgId, budgetId);
  const decision = parseDecision(form);
  const note = parseNote(form, false);
  if (!decision) return back(page, { error: 'form' });
  if (!note.ok) return back(page, { error: 'budget_note' });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/budget-overspends/{overspendId}/decision',
    {
      params: { path: { orgId, overspendId } },
      body: { decision, ...(note.value ? { note: note.value } : {}) },
    },
  );
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, decision === 'approve' ? 'overspend_approved' : 'overspend_rejected');
}

/** B6: ended by the member who asked, or by an owner. */
export async function withdrawOverspend(form: FormData) {
  const step = parseOverspendStep(form);
  if (!step.ok) redirect(BOQS);
  const { orgId, overspendId, budgetId } = step.value;
  const page = budgetHref(orgId, budgetId);
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/budget-overspends/{overspendId}/withdraw',
    { params: { path: { orgId, overspendId } } },
  );
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'overspend_withdrawn');
}
