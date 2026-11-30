// A business's budget settings (docs/design/purchasing.md §10.8; TD-14, the owner's answers to
// Q20 to Q25): the six choices in words for every member, and for an owner the form that saves
// the next version. Server rendered; the form posts to the budgets' actions, and core-api decides
// again who may save it. In the site's look.
import { saveBudgetPolicy } from '../../app/account/(signed-in)/purchases/budgets/actions';
import { tradeBudgets } from '../../i18n/messages/trade-budgets';
import { serverT } from '../../i18n/server';
import {
  BUDGET_BASES,
  BUDGET_SETTERS,
  OVER_BUDGET,
  OVERSPEND_SCOPES,
  WAITING_REQUESTS,
  type BudgetPolicyChoices,
} from '../../lib/account/budgets';
import { moment } from '../../lib/account/format';
import { CONTROL, cta, FIELD } from '../ds/styles';
import { FORM, Muted, Notice, Panel } from './ds';

/** The budget policy as core-api sends it to the member reading it. */
export interface BudgetPolicyView extends BudgetPolicyChoices {
  version: number;
  savedAt: string | null;
  enforced: boolean;
  mayChange: boolean;
  maySetBudgets: boolean;
}

/** §10.8: what the business chose (or the platform's defaults), and the owners' form. */
export function BudgetPolicyPanel({
  orgId,
  business,
  policy,
}: {
  orgId: string;
  business: string;
  policy: BudgetPolicyView;
}) {
  const t = serverT(tradeBudgets);
  const choices = [
    {
      name: 'basis',
      label: t('basisLabel'),
      value: policy.basis,
      options: BUDGET_BASES.map((v) => ({ value: v, label: t(`basis.${v}`) })),
    },
    {
      name: 'waitingRequests',
      label: t('waitingLabel'),
      value: policy.waitingRequests,
      options: WAITING_REQUESTS.map((v) => ({ value: v, label: t(`waiting.${v}`) })),
    },
    {
      name: 'overspendScope',
      label: t('scopeLabel'),
      value: policy.overspendScope,
      options: OVERSPEND_SCOPES.map((v) => ({ value: v, label: t(`scope.${v}`) })),
    },
    {
      name: 'setBy',
      label: t('setByLabel'),
      value: policy.setBy,
      options: BUDGET_SETTERS.map((v) => ({ value: v, label: t(`setBy.${v}`) })),
    },
    {
      name: 'overBudget',
      label: t('overLabel'),
      value: policy.overBudget,
      options: OVER_BUDGET.map((v) => ({ value: v, label: t(`over.${v}`) })),
    },
    {
      name: 'receiversDecide',
      label: t('receiversLabel'),
      value: policy.receiversDecide ? 'yes' : 'no',
      options: (['no', 'yes'] as const).map((v) => ({ value: v, label: t(`receivers.${v}`) })),
    },
  ];
  return (
    <Panel id="settings" title={t('policyTitle')} lede={t('policyLede', { business })}>
      <Muted>
        {policy.version === 0 || !policy.savedAt
          ? t('policyDefaults')
          : t('policySaved', { version: policy.version, when: moment(policy.savedAt) })}
      </Muted>
      {policy.enforced ? null : <Notice tone="info">{t('policyNotEnforced')}</Notice>}
      {policy.mayChange ? (
        <form action={saveBudgetPolicy} className={FORM}>
          <input type="hidden" name="orgId" value={orgId} />
          <input type="hidden" name="version" value={policy.version} />
          {choices.map((c) => (
            <label key={c.name} className={FIELD}>
              <span>{c.label}</span>
              <select className={CONTROL} name={c.name} defaultValue={c.value}>
                {c.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <button type="submit" className={`${cta('signal', 'md')} self-start`}>
            {t('savePolicy')}
          </button>
        </form>
      ) : (
        <dl className="flex min-w-0 flex-col gap-2 text-sm text-ink">
          {choices.map((c) => (
            <div key={c.name} className="flex min-w-0 flex-col">
              <dt className="font-semibold">{c.label}</dt>
              <dd className="break-words">
                {c.options.find((o) => o.value === c.value)?.label ?? c.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}
