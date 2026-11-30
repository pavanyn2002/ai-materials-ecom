// One budget of a business (docs/design/purchasing.md §10; TD-14): its figures stage by stage,
// each version with who saved it and why, the requests to spend over it with the forms that
// decide or withdraw them, the form that asks for one (members who prepare purchases; for a named
// request for approval where the business's settings say an overspend covers one, §10.8), and for
// one the settings let set budgets the forms that save its next version and close it. Only the
// business's members reach it. In the site's look.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  BudgetFigures,
  BudgetStateBadge,
  budgetName,
  OverspendItem,
} from '../../../../../../components/account/budget';
import {
  AccountHead,
  AccountPage,
  FORM,
  Muted,
  Notice,
  Panel,
} from '../../../../../../components/account/ds';
import { CONTROL, cta, FIELD, HINT } from '../../../../../../components/ds/styles';
import { tradeBudgets } from '../../../../../../i18n/messages/trade-budgets';
import { getLocale, getT } from '../../../../../../i18n/server';
import { mayPrepare } from '../../../../../../lib/account/boq-owners';
import { boqErrorText } from '../../../../../../lib/account/boqs';
import {
  BUDGET_ID,
  budgetHref,
  budgetsHref,
  MAX_BUDGET_NOTE,
  MIN_OVERSPEND_REASON,
} from '../../../../../../lib/account/budgets';
import { moment, rupees } from '../../../../../../lib/account/format';
import { noticeText } from '../../../../../../lib/account/messages';
import { keepsPolicy, paiseToRupees } from '../../../../../../lib/account/purchase-approvals';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { boqOrgsOf } from '../../../boqs/org';
import { askOverspend, closeBudget, reviseBudget } from '../actions';
import { budgetNamesFor } from '../names';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeBudgets);
  return { title: t('detailMetaTitle') };
}

type Search = Promise<{ for?: string; notice?: string; error?: string }>;

export default async function BudgetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Search;
}) {
  const [{ id }, search, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(tradeBudgets),
  ]);
  if (!BUDGET_ID.test(id) || !search.for) notFound();
  const customer = await requireCustomer(budgetHref(search.for, id));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const api = coreApi(customer.token);
  const at = { params: { path: { orgId: acting.id } } };
  const [{ data: budget, response }, { names }, settings, requests] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/budgets/{budgetId}', {
      params: { path: { orgId: acting.id, budgetId: id } },
    }),
    budgetNamesFor(customer.token, acting.id),
    api.GET('/v1/orgs/{orgId}/budget-policy', at),
    api.GET('/v1/orgs/{orgId}/purchase-approvals', at),
  ]);
  if (response.status === 404 || response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!budget) throw new Error(`budget failed with HTTP ${response.status}`);
  const told = noticeText(search.notice, locale);
  const problem = search.error ? boqErrorText(search.error, locale) : undefined;
  const name = budgetName(budget, names);
  const keeps = keepsPolicy(acting);
  const viewer = { userId: customer.userId, keepsPolicy: keeps };
  const step = (
    <>
      <input type="hidden" name="orgId" value={acting.id} />
      <input type="hidden" name="budgetId" value={budget.id} />
      <input type="hidden" name="version" value={budget.version} />
    </>
  );
  const open = budget.status === 'open';
  const maySet = settings.data?.maySetBudgets === true;
  // Q22: an overspend for one named request: those for this site still waiting or approved.
  const named = settings.data?.overspendScope === 'request';
  const forSite = (requests.data?.approvals ?? []).filter(
    (a) =>
      a.procurementContextId === budget.contextId &&
      (a.status === 'pending' || a.status === 'approved'),
  );
  return (
    <AccountPage>
      <AccountHead
        back={{ href: budgetsHref(acting.id), label: t('title') }}
        eyebrow={t('eyebrow')}
        title={name}
        meta={t('detailMeta', { version: budget.version, when: moment(budget.updatedAt) })}
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {budget.figures ? (
        <Panel id="figures" title={t('fig.amount')} lede={t('figuresHint')}>
          <BudgetStateBadge figures={budget.figures} />
          <BudgetFigures figures={budget.figures} label={name} />
        </Panel>
      ) : (
        <Notice tone="info">
          {t('closedLine', { when: moment(budget.closedAt ?? budget.updatedAt) })}
        </Notice>
      )}
      <Panel id="overspends" title={t('overspendsTitle')}>
        {budget.overspends.length === 0 ? (
          <Muted>{t('overspendsEmpty')}</Muted>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {budget.overspends.map((o) => (
              <OverspendItem key={o.id} orgId={acting.id} overspend={o} viewer={viewer} />
            ))}
          </ul>
        )}
      </Panel>
      {open && mayPrepare(acting) && named && forSite.length === 0 ? (
        <Panel id="ask" title={t('askTitle')} lede={t('askHint')}>
          <Muted>{t('noApprovals')}</Muted>
        </Panel>
      ) : null}
      {open && mayPrepare(acting) && (!named || forSite.length > 0) ? (
        <Panel id="ask" title={t('askTitle')} lede={t('askHint')}>
          <form action={askOverspend} className={FORM}>
            {step}
            {named ? (
              <label className={FIELD}>
                <span>{t('askApprovalLabel')}</span>
                <select className={CONTROL} name="approvalId" required>
                  {forSite.map((a) => (
                    <option key={a.id} value={a.id}>
                      {t('approvalOption', {
                        amount: rupees(a.amountPaise),
                        when: moment(a.requestedAt),
                      })}
                    </option>
                  ))}
                </select>
                <span className={HINT}>{t('askApprovalHint')}</span>
              </label>
            ) : null}
            <label className={FIELD}>
              <span>{t('askAmountLabel')}</span>
              <input
                className={CONTROL}
                name="amount"
                inputMode="decimal"
                autoComplete="off"
                required
              />
            </label>
            <label className={FIELD}>
              <span>{t('reasonLabel')}</span>
              <textarea
                className={CONTROL}
                name="reason"
                rows={2}
                minLength={MIN_OVERSPEND_REASON}
                maxLength={MAX_BUDGET_NOTE}
                required
              />
            </label>
            <button type="submit" className={`${cta('signal', 'md')} self-start`}>
              {t('ask')}
            </button>
          </form>
        </Panel>
      ) : null}
      <Panel id="versions" title={t('versionsTitle')}>
        <ul className="flex min-w-0 list-disc flex-col gap-1 pl-5 text-sm text-ink">
          {budget.versions.map((v) => (
            <li key={v.version} className="break-words">
              {t('versionLine', {
                version: v.version,
                amount: rupees(v.amountPaise),
                when: moment(v.savedAt),
              })}
              {v.note ? ` · ${t('versionNote', { note: v.note })}` : null}
            </li>
          ))}
        </ul>
      </Panel>
      {open && maySet ? (
        <>
          <Panel id="revise" title={t('reviseTitle')} lede={t('reviseHint')}>
            <form action={reviseBudget} className={FORM}>
              {step}
              <label className={FIELD}>
                <span>{t('amountLabel')}</span>
                <input
                  className={CONTROL}
                  name="amount"
                  inputMode="decimal"
                  autoComplete="off"
                  defaultValue={paiseToRupees(budget.amountPaise)}
                  required
                />
              </label>
              <label className={FIELD}>
                <span>{t('noteLabel')}</span>
                <textarea className={CONTROL} name="note" rows={2} maxLength={MAX_BUDGET_NOTE} />
              </label>
              <button type="submit" className={`${cta('signal', 'md')} self-start`}>
                {t('revise')}
              </button>
            </form>
          </Panel>
          <Panel id="close" title={t('closeTitle')}>
            <form action={closeBudget} className={FORM}>
              {step}
              <p className={HINT}>{t('closeHint')}</p>
              <button type="submit" className={`${cta('outline', 'md')} self-start`}>
                {t('close')}
              </button>
            </form>
          </Panel>
        </>
      ) : null}
    </AccountPage>
  );
}
