// What a payment charges, line by line, before the customer pays (consumer-protection-2026.md
// CP7): the work, a milestone or the visits, {Brand}'s platform fee with its GST, a credit, and the
// total. Every amount is the server's, as it will be charged; nothing is worked out here. In
// the site's look (TF-UI-11): its classes sit on the list, so each line stays
// `<dt>…</dt><dd>…</dd>`.
import type { BrandConfig } from '@brand/config';
import { accountChargeLines } from '../../i18n/messages/account-charge-lines';
import { serverT } from '../../i18n/server';
import { rupees } from '../../lib/account/format';

export type ChargeKind =
  | 'work'
  | 'milestone'
  | 'installation'
  | 'visits'
  /** The fee and its GST as two lines, or with its GST as one. */
  | 'platformFee'
  | 'platformFeeGst'
  | 'platformFeeWithGst'
  | 'inspectionCredit';

export interface ChargeRow {
  kind: ChargeKind;
  /** Paise, as the server answered them. */
  paise: string;
}

/** Shown even when nothing: what the payment is for. A fee or a credit of nothing is left out. */
const ALWAYS: readonly ChargeKind[] = ['work', 'milestone', 'installation', 'visits'];
const shown = (row: ChargeRow) => ALWAYS.includes(row.kind) || row.paise !== '0';

export function ChargeLines({
  rows,
  totalPaise,
  brand,
}: {
  rows: readonly ChargeRow[];
  totalPaise: string;
  /** The brand in force (R2-75), whose platform fee it is. */
  brand: BrandConfig;
}) {
  const t = serverT(accountChargeLines);
  return (
    <dl
      data-ds
      aria-label={t('label')}
      className="flex w-full max-w-md flex-col rounded-xl border border-border bg-surface text-sm [&_dd]:text-right [&_dd]:font-medium [&_dd]:tabular-nums [&_dt]:text-ink-muted [&>div]:flex [&>div]:justify-between [&>div]:gap-4 [&>div]:px-4 [&>div]:py-2"
    >
      {rows.filter(shown).map((row) => (
        <div key={row.kind}>
          <dt>{t(row.kind, { brand: brand.names.product })}</dt>
          <dd>
            {row.kind === 'inspectionCredit'
              ? t('less', { amount: rupees(row.paise) })
              : rupees(row.paise)}
          </dd>
        </div>
      ))}
      <div className="rounded-b-xl border-t border-border bg-surface-sunken text-base font-semibold">
        <dt>{t('total')}</dt>
        <dd>{rupees(totalPaise)}</dd>
      </div>
    </dl>
  );
}
