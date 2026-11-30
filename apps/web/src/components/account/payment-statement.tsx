// The customer's statement (TF-UI-11): what is held for them now and on its way back, then every
// payment and refund, newest first. A table on a wide screen; on a phone each line is a short
// record, so nothing is wider than the screen. Each line links to what it paid for when the
// customer has a page for it. Server component, in the site's look.
import { Badge, cn } from '@brand/site-ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { accountStatement } from '../../i18n/messages/account-statement';
import { serverT } from '../../i18n/server';
import { rupees } from '../../lib/account/format';
import { statementRows, type StatementRow } from '../../lib/account/statement';
import type { StatementView } from '../../lib/account/types';
import { Notice, Panel, TABLE, TableBox } from './ds';

function Title({ row }: { row: StatementRow }) {
  return row.href ? (
    <Link
      href={row.href}
      className="rounded-sm font-semibold break-words text-brand-ink underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-focus-ring"
    >
      {row.title}
    </Link>
  ) : (
    <span className="font-semibold break-words text-ink">{row.title}</span>
  );
}

function Total({
  slot,
  label,
  amount,
  note,
}: {
  slot: string;
  label: ReactNode;
  amount: string;
  note: ReactNode;
}) {
  return (
    <div
      data-slot={slot}
      className="flex min-w-0 flex-col gap-1 rounded-container border border-border bg-surface p-5"
    >
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="font-heading text-2xl font-bold text-ink tabular-nums">{amount}</dd>
      <dd className="text-sm leading-relaxed text-ink-muted">{note}</dd>
    </div>
  );
}

export function PaymentStatement({
  statement,
  serviceNames,
  isOn,
}: {
  statement: StatementView;
  /** The catalogue's service names by code, for naming projects, jobs and bookings. */
  serviceNames: ReadonlyMap<string, string>;
  /** Whether a page is part of the edition; a line for one that is not has no link. */
  isOn?: (path: string) => boolean;
}) {
  const t = serverT(accountStatement);
  const rows = statementRows(statement.lines, serviceNames, t, isOn);
  return (
    <>
      {statement.truncated ? <Notice tone="info">{t('truncated')}</Notice> : null}
      <section data-ds aria-labelledby="totals-title" className="flex min-w-0 flex-col">
        <h2 id="totals-title" className="sr-only">
          {t('totalsLabel')}
        </h2>
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Total
            slot="statement-held"
            label={t('held')}
            amount={rupees(statement.held.amountPaise)}
            note={t('heldNote')}
          />
          <Total
            slot="statement-refunding"
            label={t('refunding')}
            amount={rupees(statement.refunding.amountPaise)}
            note={t('refundingNote')}
          />
        </dl>
      </section>
      <Panel id="transactions" title={t('linesTitle')}>
        {/* A phone: each line a record, one under the other. */}
        <ul aria-label={t('listLabel')} className="flex flex-col divide-y divide-border md:hidden">
          {rows.map((row) => (
            <li
              key={row.key}
              data-slot="statement-line"
              data-kind={row.isRefund ? 'refund' : 'payment'}
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 py-4 first:pt-0 last:pb-0"
            >
              <span className="min-w-0">
                <Title row={row} />
              </span>
              <span className="text-right font-semibold whitespace-nowrap text-ink tabular-nums">
                {row.amount}
              </span>
              <span className="min-w-0 text-sm text-ink-muted">
                {row.date} · {row.kind}
              </span>
              {/* It wraps, so a long state (in Kannada, say) never squeezes the title. */}
              <Badge
                tone={row.status.tone}
                className="max-w-40 justify-self-end text-right whitespace-normal"
              >
                {row.status.label}
              </Badge>
              {row.notes.length > 0 ? (
                <span className="col-span-2 text-sm text-ink-muted">{row.notes.join(' · ')}</span>
              ) : null}
              <span className="col-span-2 font-mono text-xs break-all text-ink-muted">
                {t('reference', { id: row.reference })}
              </span>
            </li>
          ))}
        </ul>
        {/* A wide screen: a table, in its own box should it need to scroll. */}
        <TableBox label={t('caption')} className="hidden md:block">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>{t('caption')}</caption>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  {t('colDate')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {t('colDetails')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {t('colKind')}
                </th>
                <th scope="col" className={cn(TABLE.th, TABLE.num)}>
                  {t('colAmount')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {t('colStatus')}
                </th>
                <th scope="col" className={TABLE.th}>
                  {t('colReference')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.key}
                  data-slot="statement-row"
                  data-kind={row.isRefund ? 'refund' : 'payment'}
                >
                  <td className={cn(TABLE.td, 'whitespace-nowrap')}>{row.date}</td>
                  <th scope="row" className={TABLE.rowHead}>
                    <Title row={row} />
                    {row.notes.length > 0 ? (
                      <span className="block text-xs font-normal text-ink-muted">
                        {row.notes.join(' · ')}
                      </span>
                    ) : null}
                  </th>
                  <td className={TABLE.td}>{row.kind}</td>
                  <td className={cn(TABLE.td, TABLE.num)}>{row.amount}</td>
                  <td className={TABLE.td}>
                    <Badge tone={row.status.tone}>{row.status.label}</Badge>
                  </td>
                  <td className={cn(TABLE.td, 'font-mono text-xs break-all text-ink-muted')}>
                    {row.reference}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      </Panel>
    </>
  );
}
