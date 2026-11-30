// A business's budgets as its members read them (docs/design/purchasing.md §10; TD-14), in
// the site's look: a budget's name (its site and category), its figures stage by stage, an
// overspend request with the forms that decide or withdraw it, and what a request for approval
// does to its site's budgets. Server rendered; the forms post to the budgets' actions, and
// core-api decides again who may do what.
import {
  decideOverspend,
  withdrawOverspend,
} from '../../app/account/(signed-in)/purchases/budgets/actions';
import { tradeBudgets } from '../../i18n/messages/trade-budgets';
import { serverT } from '../../i18n/server';
import {
  BUDGET_TONE,
  budgetState,
  MAX_BUDGET_NOTE,
  OVERSPEND_TONE,
  overBy,
  overspendActions,
  usedPercent,
  waitingOverBy,
  type BudgetPolicyChoices,
  type OverspendStatus,
} from '../../lib/account/budgets';
import { moment, rupees } from '../../lib/account/format';
import { CONTROL, cta, FIELD } from '../ds/styles';
import { Breakdown, FORM, Muted, Notice, Panel, StatusBadge } from './ds';

/** A budget's figures as core-api sends them, on the business's basis (§10.8). */
export interface FiguresView {
  basis: BudgetPolicyChoices['basis'];
  amountPaise: string;
  overspendPaise: string;
  namedOverspendPaise: string;
  ceilingPaise: string;
  requestedPaise: string;
  approvedPaise: string;
  committedPaise: string;
  receivedPaise: string;
  /** FG-23 (off-platform-purchases.md O-B1): outside invoices, as actuals; absent before it. */
  invoicedPaise?: string;
  openPaise: string;
  availablePaise: string;
  afterWaitingPaise: string;
}

/** Names for a budget: its business's sites and the catalogue's categories, by id. */
export interface BudgetNames {
  sites: ReadonlyMap<string, string>;
  categories: ReadonlyMap<string, string>;
}

/** A budget's name: its site and what it covers there. */
export function budgetName(
  budget: { contextId: string; categoryId: string | null },
  names: BudgetNames,
): string {
  const t = serverT(tradeBudgets);
  const site = names.sites.get(budget.contextId) ?? t('unknownSite');
  const scope =
    budget.categoryId === null
      ? t('wholeSite')
      : (names.categories.get(budget.categoryId) ?? t('unknownCategory'));
  return t('budgetName', { site, scope });
}

/** Within or over, in words, with its tone. */
export function BudgetStateBadge({ figures }: { figures: FiguresView }) {
  const t = serverT(tradeBudgets);
  const state = budgetState(figures);
  return <StatusBadge label={t(`state.${state}`)} tone={BUDGET_TONE[state]} />;
}

/** B3, B5: each stage once, and what is left (or how far over). */
export function BudgetFigures({ figures, label }: { figures: FiguresView; label: string }) {
  const t = serverT(tradeBudgets);
  const over = overBy(figures);
  const rows = [
    { key: 'amount', label: t('fig.amount'), value: rupees(figures.amountPaise) },
    ...(BigInt(figures.overspendPaise) > 0n
      ? [{ key: 'overspend', label: t('fig.overspend'), value: rupees(figures.overspendPaise) }]
      : []),
    ...(BigInt(figures.namedOverspendPaise) > 0n
      ? [{ key: 'named', label: t('fig.named'), value: rupees(figures.namedOverspendPaise) }]
      : []),
    { key: 'requested', label: t('fig.requested'), value: rupees(figures.requestedPaise) },
    { key: 'approved', label: t('fig.approved'), value: rupees(figures.approvedPaise) },
    { key: 'committed', label: t('fig.committed'), value: rupees(figures.committedPaise) },
    { key: 'received', label: t('fig.received'), value: rupees(figures.receivedPaise) },
    ...(figures.invoicedPaise && BigInt(figures.invoicedPaise) > 0n
      ? [{ key: 'invoiced', label: t('fig.invoiced'), value: rupees(figures.invoicedPaise) }]
      : []),
    { key: 'open', label: t('fig.open'), value: rupees(figures.openPaise) },
  ];
  const waitingOver = waitingOverBy(figures);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Muted>{t('countsLine', { basis: t(`basis.${figures.basis}`) })}</Muted>
      {waitingOver === '0' ? null : (
        <Notice tone="warning">{t('waitingOver', { over: rupees(waitingOver) })}</Notice>
      )}
      <Breakdown
        label={label}
        slot="budget-figures"
        rows={rows}
        total={
          over === '0'
            ? { label: t('fig.available'), value: rupees(figures.availablePaise) }
            : { label: t('fig.over'), value: rupees(over) }
        }
      />
      <Muted>
        {t('usedLine', {
          percent: usedPercent(figures),
          ceiling: rupees(figures.ceilingPaise),
        })}
      </Muted>
    </div>
  );
}

export function OverspendStatusBadge({ status }: { status: OverspendStatus }) {
  const t = serverT(tradeBudgets);
  return <StatusBadge label={t(`overspendStatus.${status}`)} tone={OVERSPEND_TONE[status]} />;
}

export interface OverspendView {
  id: string;
  budgetId: string;
  amountPaise: string;
  reason: string;
  status: OverspendStatus;
  requestedBy: string;
  requestedAt: string;
  decidedAs: 'owner' | 'delegate' | null;
  decisionNote: string | null;
  mayDecide: boolean;
}

/** B6: one overspend request, and the steps open to the member reading it. */
export function OverspendItem({
  orgId,
  overspend,
  viewer,
}: {
  orgId: string;
  overspend: OverspendView;
  viewer: { userId: string; keepsPolicy: boolean };
}) {
  const t = serverT(tradeBudgets);
  const actions = overspendActions(overspend, viewer);
  const fields = (
    <>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="overspendId" value={overspend.id} />
      <input type="hidden" name="budgetId" value={overspend.budgetId} />
    </>
  );
  return (
    <li className="flex min-w-0 flex-col gap-2 py-4">
      <span className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <span className="font-semibold text-ink">
          {t('requestTitle', { amount: rupees(overspend.amountPaise) })}
        </span>
        <OverspendStatusBadge status={overspend.status} />
      </span>
      <Muted className="break-words">{t('reasonLine', { reason: overspend.reason })}</Muted>
      <Muted>
        {overspend.requestedBy === viewer.userId ? t('askedByYou') : t('askedByOther')}{' '}
        {moment(overspend.requestedAt)}
      </Muted>
      {overspend.decidedAs ? <Muted>{t(`decidedAs.${overspend.decidedAs}`)}</Muted> : null}
      {overspend.decisionNote ? (
        <Muted className="break-words">
          {t('decisionNoteLine', { note: overspend.decisionNote })}
        </Muted>
      ) : null}
      {actions.decide ? (
        <form action={decideOverspend} className={FORM}>
          {fields}
          <label className={FIELD}>
            <span>{t('decideNoteLabel')}</span>
            <textarea className={CONTROL} name="note" rows={2} maxLength={MAX_BUDGET_NOTE} />
          </label>
          <span className="flex flex-wrap gap-3">
            <button type="submit" name="decision" value="approve" className={cta('signal', 'md')}>
              {t('approve')}
            </button>
            <button type="submit" name="decision" value="reject" className={cta('outline', 'md')}>
              {t('reject')}
            </button>
          </span>
        </form>
      ) : null}
      {actions.withdraw ? (
        <form action={withdrawOverspend}>
          {fields}
          <button type="submit" className={cta('ghost', 'sm')}>
            {t('withdraw')}
          </button>
        </form>
      ) : null}
    </li>
  );
}

/** B5: on a request for approval, what approving it leaves of each budget it adds to. */
export function BudgetImpact({
  budgets,
  names,
}: {
  budgets: readonly {
    id: string;
    contextId: string;
    categoryId: string | null;
    chargePaise: string;
    figures: FiguresView | null;
  }[];
  names: BudgetNames;
}) {
  const t = serverT(tradeBudgets);
  if (budgets.length === 0) return null;
  return (
    <Panel id="budgets" title={t('impactTitle')} lede={t('impactLede')}>
      <ul className="flex min-w-0 list-disc flex-col gap-1 pl-5 text-sm text-ink">
        {budgets.map((b) => {
          const name = budgetName(b, names);
          const over = b.figures ? overBy(b.figures) : '0';
          // Q21: the approver is warned when every request waiting would pass it together.
          const waiting = b.figures ? waitingOverBy(b.figures) : '0';
          return (
            <li key={b.id} className="break-words">
              {over === '0'
                ? t('impactLeft', {
                    name,
                    charge: rupees(b.chargePaise),
                    left: rupees(b.figures?.availablePaise ?? '0'),
                  })
                : t('impactOver', { name, charge: rupees(b.chargePaise), over: rupees(over) })}
              {over === '0' && waiting !== '0'
                ? ` ${t('impactWaiting', { name, over: rupees(waiting) })}`
                : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
