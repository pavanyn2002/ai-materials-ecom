// A supplier's credit account as its buying business sees it (docs/design/supplier-credit.md §6;
// TD-17): its state and why no new order may be placed on it, its figures, and the terms in force
// to accept (Q7). Shared by the business's credit pages.
import { acceptCreditTerms } from '../../app/account/(signed-in)/purchases/credit/actions';
import { CHECK, CHECK_BOX, cta } from '../ds/styles';
import { tradeSupplierCredit } from '../../i18n/messages/trade-supplier-credit';
import { serverT } from '../../i18n/server';
import { day, rupees } from '../../lib/account/format';
import { ACCOUNT_STATUS, type CreditAccount } from '../../lib/account/supplier-credit';
import { Facts, FORM, Muted, Notice, StatusBadge } from './ds';

/** The account's figures: limit, owed, available, and overdue, due now and paid ahead if any. */
export function AccountFigures({ account }: { account: CreditAccount }) {
  const t = serverT(tradeSupplierCredit);
  const some = (paise: string) => BigInt(paise) > 0n;
  return (
    <Facts
      items={[
        { key: 'limit', label: t('fig.limit'), value: rupees(account.limitPaise) },
        { key: 'exposure', label: t('fig.exposure'), value: rupees(account.exposurePaise) },
        { key: 'available', label: t('fig.available'), value: rupees(account.availablePaise) },
        {
          key: 'terms',
          label: t('fig.terms'),
          value: t('termsValue', { days: account.termsDays }),
        },
        ...(some(account.overduePaise)
          ? [{ key: 'overdue', label: t('fig.overdue'), value: rupees(account.overduePaise) }]
          : []),
        ...(some(account.dueNowPaise)
          ? [{ key: 'due', label: t('fig.dueNow'), value: rupees(account.dueNowPaise) }]
          : []),
        ...(some(account.unallocatedPaise)
          ? [
              {
                key: 'ahead',
                label: t('fig.unallocated'),
                value: rupees(account.unallocatedPaise),
              },
            ]
          : []),
      ]}
    />
  );
}

/** Q7: the terms in force, accepted with the box ticked, while the account is open. */
export function AcceptTerms({
  account,
  orgId,
  business,
}: {
  account: CreditAccount;
  orgId: string;
  business: string;
}) {
  const t = serverT(tradeSupplierCredit);
  const supplier = account.supplierName ?? t('theSupplier');
  if (account.accepted) {
    return account.acceptedAt ? (
      <Muted>{t('acceptedLine', { when: day(account.acceptedAt) })}</Muted>
    ) : null;
  }
  if (account.status !== 'active') return <Muted>{t('notAccepted')}</Muted>;
  return (
    <form action={acceptCreditTerms} className={FORM}>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="accountId" value={account.id} />
      <Muted>
        {t('termsText', {
          supplier,
          business,
          limit: rupees(account.limitPaise),
          days: account.termsDays,
        })}
      </Muted>
      {account.writtenAgreement ? <Muted>{t('termsWritten', { supplier, business })}</Muted> : null}
      <label className={CHECK}>
        <input className={CHECK_BOX} type="checkbox" name="accept" value="yes" required />
        <span>{t('termsTick', { supplier, business })}</span>
      </label>
      <button type="submit" className={`${cta('outline', 'md')} self-start`}>
        {t('termsAccept')}
      </button>
    </form>
  );
}

/** Its state, and why no new order may be placed on it now. */
export function AccountState({ account }: { account: CreditAccount }) {
  const t = serverT(tradeSupplierCredit);
  const status = ACCOUNT_STATUS[account.status];
  return (
    <>
      <span className="flex flex-wrap items-center gap-2">
        <StatusBadge label={t(status.key)} tone={status.tone} />
        <span className="text-sm text-ink-muted">
          {t('openEntries', { n: account.openEntries })}
        </span>
      </span>
      {account.status === 'paused' && account.pausedReason ? (
        <Muted>{t('pausedReason', { reason: account.pausedReason })}</Muted>
      ) : null}
      {account.blocked ? <Notice tone="danger">{t('blocked')}</Notice> : null}
    </>
  );
}
