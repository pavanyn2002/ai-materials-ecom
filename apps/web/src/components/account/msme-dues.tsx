// One order owed to an MSME supplier, as the business's MSME dues page lists it
// (docs/design/msme-payments.md MP5, §6; FG-03): the supplier, what is owed and by when, the order
// and its days, and where it stands for the business's income tax (s.43B(h)).
import { tradeMsmeDues } from '../../i18n/messages/trade-msme-dues';
import { serverT } from '../../i18n/server';
import { day, rupees } from '../../lib/account/format';
import { DEDUCTION_KEYS, dueLineKey, type MsmeDue } from '../../lib/account/msme-dues';
import { Muted, StatusBadge } from './ds';

/** One due: the supplier, what is owed and by when, and its income-tax sentence. */
export function DueItem({ due }: { due: MsmeDue }) {
  const t = serverT(tradeMsmeDues);
  const late = due.standing === 'overdue';
  return (
    <li data-slot="msme-due" data-deduction={due.deduction} className="flex min-w-0 flex-col gap-1">
      <span className="flex flex-wrap items-center gap-2">
        <strong className="text-ink">{due.counterpartyName ?? due.udyamNumber}</strong>
        <span className="text-ink">{rupees(due.owedPaise)}</span>
        <StatusBadge
          label={t(dueLineKey(due), { dueOn: day(due.dueOn), days: due.daysPastDue })}
          tone={late ? 'problem' : due.standing === 'due' ? 'waiting' : 'neutral'}
        />
      </span>
      <Muted>
        {t('order', { order: due.orderId })} ·{' '}
        {t(due.writtenAgreement ? 'termsWritten' : 'terms', {
          deliveredOn: day(due.deliveredOn),
          days: due.termsDays,
        })}{' '}
        · {t('udyam', { number: due.udyamNumber })}
      </Muted>
      <Muted>
        {t(DEDUCTION_KEYS[due.deduction], {
          dueOn: day(due.dueOn),
          year: due.purchaseYear,
          yearEnd: day(due.yearEndsOn),
        })}
      </Muted>
    </li>
  );
}
