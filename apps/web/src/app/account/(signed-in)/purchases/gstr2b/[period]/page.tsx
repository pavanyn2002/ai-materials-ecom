// A period's GSTR-2B result (docs/design/gstr2b-reconciliation.md G-B1 to G-F1, §6; FG-29): the
// import and its warnings, the totals of eligible ITC and ITC at risk per outcome, filters in the
// address, the documents with both sides' figures and what differs, Export CSV, and for owners a
// note per document (followed up or accepted). Worked out by core-api on each read; nothing here
// changes the 2B or an invoice.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  FIELD_ROW_3,
  FORM,
  Muted,
  Notice,
  Panel,
  StatusBadge,
  TABLE,
  TableBox,
} from '../../../../../../components/account/ds';
import { CONTROL, cta, FIELD } from '../../../../../../components/ds/styles';
import { hasKey } from '../../../../../../i18n/catalogue';
import { tradeGstr2b } from '../../../../../../i18n/messages/trade-gstr2b';
import { getT } from '../../../../../../i18n/server';
import { calendarDay, day, rupees } from '../../../../../../lib/account/format';
import {
  filtersOf,
  FOLLOW_UP_FILTERS,
  FOLLOW_UP_NOTE_MAX,
  FOLLOW_UP_STATUSES,
  gstr2bExportHref,
  gstr2bHref,
  gstr2bPeriodHref,
  OUTCOME_TONE,
  OUTCOMES,
  PERIOD,
} from '../../../../../../lib/account/gstr2b';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { boqOrgsOf } from '../../../boqs/org';
import { followUpGstr2b } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeGstr2b);
  return { title: t('metaTitle') };
}

type Search = Promise<Record<string, string | undefined>>;
type Params = Promise<{ period: string }>;

export default async function Gstr2bPeriodPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ period }, search, t] = await Promise.all([params, searchParams, getT(tradeGstr2b)]);
  const orgId = search['for'];
  if (!orgId || !PERIOD.test(period)) notFound();
  const customer = await requireCustomer(gstr2bPeriodHref(orgId, period));
  const { acting } = await boqOrgsOf(customer.token, orgId);
  if (!acting) notFound();
  const filters = filtersOf(search);
  const back = { href: gstr2bHref(acting.id), label: t('backToGstr2b') };
  const res = await coreApi(customer.token).GET('/v1/orgs/{orgId}/gstr2b/{period}', {
    params: {
      path: { orgId: acting.id, period },
      query: {
        ...(filters.outcome ? { outcome: filters.outcome } : {}),
        ...(filters.supplierGstin ? { supplierGstin: filters.supplierGstin } : {}),
        ...(filters.followUp ? { followUp: filters.followUp } : {}),
      },
    },
  });
  if (res.response.status === 404 || res.response.status === 403) notFound();
  if (!res.data) {
    return (
      <AccountPage>
        <AccountHead back={back} eyebrow={t('eyebrow')} title={t('periodTitle', { period })} />
        <Notice tone="warning">{t('resultUnavailable')}</Notice>
      </AccountPage>
    );
  }
  const r = res.data;
  const notice = `notice.${search['notice'] ?? ''}`;
  const error = `error.${search['error'] ?? ''}`;
  const told = hasKey(tradeGstr2b, notice) ? t(notice) : undefined;
  const problem = search['error']
    ? t(hasKey(tradeGstr2b, error) ? error : 'error.GENERIC')
    : undefined;
  const suppliers = [...new Set(r.items.map((i) => i.supplierGstin))].sort();
  return (
    <AccountPage>
      <AccountHead
        back={back}
        eyebrow={t('eyebrow')}
        title={t('periodTitle', { period })}
        lede={`${t('gstinLine', { gstin: r.import.gstin })} · ${t('importLine', {
          when: day(r.import.importedAt),
          files: r.import.fileNames.join(', '),
          parser: r.import.parserVersion,
        })}`}
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <Muted>
        {t('toleranceLine', {
          amount: rupees(r.tolerance.amountPaise),
          days: r.tolerance.dateDays,
        })}
      </Muted>
      {r.unregistered > 0 ? (
        <Muted>{t('unregisteredNote', { count: r.unregistered })}</Muted>
      ) : null}
      {r.otherRegistration > 0 ? (
        <Muted>{t('otherRegistrationNote', { count: r.otherRegistration })}</Muted>
      ) : null}
      {r.import.warnings.length > 0 ? (
        <Panel id="warnings" title={t('warningsTitle')}>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-ink">
            {r.import.warnings.map((w, n) => (
              <li key={`${w.code}-${n}`}>
                {t('warningRow', {
                  warning: t(`warning.${w.code}`),
                  where: [w.section, w.row, w.detail].filter(Boolean).join(' · '),
                })}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel id="totals" title={t('totalsTitle')}>
        <TableBox label={t('totalsTitle')}>
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>{t('totalsTitle')}</caption>
            <thead>
              <tr>
                {(
                  [
                    'colOutcome',
                    'colCount',
                    'colTaxable',
                    'colTax',
                    'colEligible',
                    'colAtRisk',
                  ] as const
                ).map((c) => (
                  <th key={c} scope="col" className={TABLE.th}>
                    {t(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {OUTCOMES.map((o) => (
                <tr key={o}>
                  <th scope="row" className={TABLE.rowHead}>
                    <StatusBadge label={t(`outcome.${o}`)} tone={OUTCOME_TONE[o]} />
                  </th>
                  <td className={`${TABLE.td} ${TABLE.num}`}>{r.totals[o].count}</td>
                  <td className={`${TABLE.td} ${TABLE.num}`}>{rupees(r.totals[o].taxablePaise)}</td>
                  <td className={`${TABLE.td} ${TABLE.num}`}>{rupees(r.totals[o].taxPaise)}</td>
                  <td className={`${TABLE.td} ${TABLE.num}`}>
                    {rupees(r.totals[o].eligibleItcPaise)}
                  </td>
                  <td className={`${TABLE.td} ${TABLE.num}`}>
                    {rupees(r.totals[o].atRiskItcPaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      </Panel>

      <Panel id="filters" title={t('filtersTitle')}>
        <form method="get" className={FORM} aria-label={t('filtersTitle')}>
          <input type="hidden" name="for" value={acting.id} />
          <div className={FIELD_ROW_3}>
            <label className={FIELD}>
              <span>{t('filterOutcome')}</span>
              <select className={CONTROL} name="outcome" defaultValue={filters.outcome ?? ''}>
                <option value="">{t('anyOption')}</option>
                {OUTCOMES.map((o) => (
                  <option key={o} value={o}>
                    {t(`outcome.${o}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className={FIELD}>
              <span>{t('filterSupplier')}</span>
              <select
                className={CONTROL}
                name="supplier"
                defaultValue={filters.supplierGstin ?? ''}
              >
                <option value="">{t('anyOption')}</option>
                {suppliers.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </label>
            <label className={FIELD}>
              <span>{t('filterFollowUp')}</span>
              <select className={CONTROL} name="followUp" defaultValue={filters.followUp ?? ''}>
                <option value="">{t('anyOption')}</option>
                {FOLLOW_UP_FILTERS.map((f) => (
                  <option key={f} value={f}>
                    {t(`followUpFilter.${f}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <span className="flex flex-wrap items-center gap-3">
            <button type="submit" className={cta('brand', 'md')}>
              {t('applyFilters')}
            </button>
            <Link href={gstr2bPeriodHref(acting.id, period)} className={cta('outline', 'md')}>
              {t('clearFilters')}
            </Link>
            <a
              href={gstr2bExportHref(acting.id, period, {
                outcome: filters.outcome,
                supplier: filters.supplierGstin,
                followUp: filters.followUp,
              })}
              className={cta('outline', 'md')}
              download
            >
              {t('exportCsv')}
            </a>
          </span>
        </form>
      </Panel>

      <Panel id="items" title={t('itemsTitle', { shown: r.items.length, all: r.allCount })}>
        {r.items.length === 0 ? (
          <EmptyState title={t('itemsEmpty')} />
        ) : (
          <ul
            aria-label={t('itemsTitle', { shown: r.items.length, all: r.allCount })}
            className="flex min-w-0 flex-col divide-y divide-border"
          >
            {r.items.map((item) => (
              <li key={item.key} className="flex min-w-0 flex-col gap-2 py-4">
                <span className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                  <span className="min-w-0 font-semibold break-words text-ink">
                    {t('itemHead', {
                      type: t(`docType.${item.docType}`),
                      supplier: item.supplierName ?? item.supplierGstin,
                      gstin: item.supplierGstin,
                    })}
                  </span>
                  <StatusBadge
                    label={t(`outcome.${item.outcome}`)}
                    tone={OUTCOME_TONE[item.outcome]}
                  />
                </span>
                {item.twoB ? (
                  <span className="text-sm text-ink">
                    {t('twoBSide', {
                      number: item.twoB.number,
                      date: calendarDay(item.twoB.date),
                      taxable: rupees(item.twoB.taxablePaise),
                      tax: rupees(item.twoB.taxPaise),
                    })}
                  </span>
                ) : null}
                {item.books ? (
                  <span className="text-sm text-ink">
                    {t('booksSide', {
                      source: t(`source.${item.books.source}`),
                      number: item.books.number,
                      date: calendarDay(item.books.date),
                      taxable: rupees(item.books.taxablePaise),
                      tax: rupees(item.books.taxPaise),
                    })}
                  </span>
                ) : null}
                {item.differences.length > 0 ? (
                  <Muted>
                    {t('differs', {
                      differences: item.differences.map((d) => t(`difference.${d}`)).join(', '),
                    })}
                  </Muted>
                ) : null}
                {item.twoB ? (
                  <Muted>
                    {item.twoB.itcAvailability === 'Y'
                      ? t('eligibleLine', { amount: rupees(item.twoB.eligibleItcPaise) })
                      : t('notAvailable')}
                  </Muted>
                ) : item.books ? (
                  <Muted>{t('atRiskLine', { amount: rupees(item.books.taxPaise) })}</Muted>
                ) : null}
                {item.followUp ? (
                  <Muted>
                    {t('followUpLine', {
                      status: t(`followUpStatus.${item.followUp.status}`),
                      when: day(item.followUp.decidedAt),
                    })}
                    {item.followUp.note ? ` · ${item.followUp.note}` : ''}
                    {item.followUp.stale
                      ? ` · ${t('staleNote', { outcome: t(`outcome.${item.followUp.outcome}`) })}`
                      : ''}
                  </Muted>
                ) : null}
                {r.may.manage ? (
                  <form action={followUpGstr2b} className="flex min-w-0 flex-wrap items-end gap-3">
                    <input type="hidden" name="orgId" value={acting.id} />
                    <input type="hidden" name="period" value={period} />
                    <input type="hidden" name="itemKey" value={item.key} />
                    <input type="hidden" name="attempt" value={randomUUID()} />
                    <label className={FIELD}>
                      <span>{t('statusLabel')}</span>
                      <select className={CONTROL} name="status" defaultValue="followed_up">
                        {FOLLOW_UP_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {t(`followUpStatus.${s}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={`${FIELD} min-w-48 flex-1`}>
                      <span>{t('noteLabel')}</span>
                      <input className={CONTROL} name="note" maxLength={FOLLOW_UP_NOTE_MAX} />
                    </label>
                    <button type="submit" className={cta('outline', 'sm')}>
                      {t('saveFollowUp')}
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </AccountPage>
  );
}
