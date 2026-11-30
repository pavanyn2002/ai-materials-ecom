// A business's budgets (docs/design/purchasing.md §10; TD-14): each open budget by site and
// category with what is waiting for approval, approved, ordered and received against it and what
// is left; the business's budget settings (§10.8) in words, with their form for an owner; for one
// the settings let set budgets the form that sets one; and the requests to spend over a budget,
// those the member may decide marked. The business is the one in the link (`for`), made the
// session's as its purchases page does. Only its members reach it. What the amounts count is the
// business's choice. In the site's look.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  BudgetFigures,
  BudgetStateBadge,
  budgetName,
  OverspendStatusBadge,
} from '../../../../../components/account/budget';
import { BudgetPolicyPanel } from '../../../../../components/account/budget-policy';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  FIELD_ROW,
  FORM,
  Muted,
  Notice,
  Panel,
  StatusBadge,
} from '../../../../../components/account/ds';
import { CONTROL, cta, FIELD, HINT } from '../../../../../components/ds/styles';
import { tradeBudgets } from '../../../../../i18n/messages/trade-budgets';
import { getLocale, getT } from '../../../../../i18n/server';
import { boqErrorText } from '../../../../../lib/account/boqs';
import { budgetHref, budgetsHref, MAX_BUDGET_NOTE } from '../../../../../lib/account/budgets';
import { moment, rupees } from '../../../../../lib/account/format';
import { noticeText } from '../../../../../lib/account/messages';
import { purchasesHref } from '../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';
import { setBudget } from './actions';
import { budgetNamesFor } from './names';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeBudgets);
  return { title: t('metaTitle') };
}

type Search = Promise<{ for?: string; notice?: string; error?: string }>;

const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;

export default async function BudgetsPage({ searchParams }: { searchParams: Search }) {
  const [search, locale, t] = await Promise.all([searchParams, getLocale(), getT(tradeBudgets)]);
  if (!search.for) notFound();
  const customer = await requireCustomer(budgetsHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const api = coreApi(customer.token);
  const at = { params: { path: { orgId: acting.id } } };
  const [read, asked, named, settings] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/budgets', at),
    api.GET('/v1/orgs/{orgId}/budget-overspends', at),
    budgetNamesFor(customer.token, acting.id),
    api.GET('/v1/orgs/{orgId}/budget-policy', at),
  ]);
  if (read.response.status === 404 || read.response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!read.data) throw new Error(`budgets failed with HTTP ${read.response.status}`);
  const told = noticeText(search.notice, locale);
  const problem = search.error ? boqErrorText(search.error, locale) : undefined;
  const { names } = named;
  const openSites = named.sites.filter((s) => s.status === 'open');
  const overspends = asked.data?.overspends ?? [];
  const policy = settings.data;
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('backToPurchases') }}
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede', { business: acting.displayName })}
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {read.data.budgets.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <ul data-ds aria-label={t('listLabel')} className="flex min-w-0 flex-col gap-4">
          {read.data.budgets.map((b) => {
            const name = budgetName(b, names);
            return (
              <li key={b.id}>
                <Panel id={b.id} title={name}>
                  {b.figures ? (
                    <>
                      <BudgetStateBadge figures={b.figures} />
                      <BudgetFigures figures={b.figures} label={name} />
                    </>
                  ) : null}
                  <Link
                    href={budgetHref(acting.id, b.id)}
                    className={`${cta('outline', 'sm')} self-start`}
                  >
                    {t.rich('open', { name, hidden })}
                  </Link>
                </Panel>
              </li>
            );
          })}
        </ul>
      )}
      <Muted>{t('figuresHint')}</Muted>
      <Panel id="overspends" title={t('overspendsTitle')}>
        {overspends.length === 0 ? (
          <Muted>{t('overspendsEmpty')}</Muted>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {overspends.map((o) => {
              const budget = budgetName(o, names);
              return (
                <li
                  key={o.id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
                >
                  <span className="min-w-0 text-sm break-words text-ink">
                    {t('overspendLine', {
                      amount: rupees(o.amountPaise),
                      budget,
                      when: moment(o.requestedAt),
                    })}
                  </span>
                  <span className="flex flex-wrap items-center gap-3">
                    {o.mayDecide ? <StatusBadge label={t('yours')} tone="waiting" /> : null}
                    <OverspendStatusBadge status={o.status} />
                    <Link href={budgetHref(acting.id, o.budgetId)} className={cta('outline', 'sm')}>
                      {t.rich('open', { name: budget, hidden })}
                    </Link>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      {policy ? (
        <BudgetPolicyPanel orgId={acting.id} business={acting.displayName} policy={policy} />
      ) : null}
      {policy?.maySetBudgets ? (
        <Panel id="set" title={t('setTitle')} lede={t('setLede')}>
          {openSites.length === 0 ? (
            <Muted>{t('noSites')}</Muted>
          ) : (
            <form action={setBudget} className={FORM}>
              <input type="hidden" name="orgId" value={acting.id} />
              <div className={FIELD_ROW}>
                <label className={FIELD}>
                  <span>{t('siteLabel')}</span>
                  <select className={CONTROL} name="contextId" required>
                    {openSites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={FIELD}>
                  <span>{t('categoryLabel')}</span>
                  <select className={CONTROL} name="categoryId" defaultValue="">
                    <option value="">{t('wholeSiteOption')}</option>
                    {named.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className={FIELD}>
                <span>{t('amountLabel')}</span>
                <input
                  className={CONTROL}
                  name="amount"
                  inputMode="decimal"
                  autoComplete="off"
                  required
                />
              </label>
              <label className={FIELD}>
                <span>{t('noteLabel')}</span>
                <textarea className={CONTROL} name="note" rows={2} maxLength={MAX_BUDGET_NOTE} />
              </label>
              <p className={HINT}>{t('figuresHint')}</p>
              <button type="submit" className={`${cta('signal', 'md')} self-start`}>
                {t('set')}
              </button>
            </form>
          )}
        </Panel>
      ) : null}
    </AccountPage>
  );
}
