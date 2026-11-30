// One supplier's credit account of a business (docs/design/supplier-credit.md §6, D8, D10, D11;
// TD-17): its state and figures, the terms to accept (Q7), each order on it with what it came to,
// what is still owed, its due day and its standing (not due, due, overdue, disputed, paid, given
// back), the disputed ones apart, the payments the supplier recorded with "This is not ours", and
// the requests above the limit with "Withdraw", and its statement month by month (§12). The
// business is the one in the link (`for`), made the session's; another business's account is
// absent (SC7).
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { flagCreditPayment, withdrawCreditOverLimit } from '../actions';
import { boqOrgsOf } from '../../../boqs/org';
import {
  AccountHead,
  AccountPage,
  FORM,
  Muted,
  Notice,
  Panel,
  StatusBadge,
  TABLE,
  TableBox,
} from '../../../../../../components/account/ds';
import {
  AcceptTerms,
  AccountFigures,
  AccountState,
} from '../../../../../../components/account/supplier-credit-account';
import { SupplierCreditBook } from '../../../../../../components/account/supplier-credit-book';
import { CONTROL, cta, FIELD } from '../../../../../../components/ds/styles';
import { tradeSupplierCredit } from '../../../../../../i18n/messages/trade-supplier-credit';
import { getLocale, getT, serverT } from '../../../../../../i18n/server';
import { runtimeBrand } from '../../../../../../lib/brand';
import { calendarDay, day, moment, rupees } from '../../../../../../lib/account/format';
import { errorText } from '../../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { statementMonth } from '../../../../../../lib/account/trade-extras';
import {
  ACCOUNT_ID,
  creditNoticeOf,
  METHOD_KEYS,
  mayFlag,
  mayWithdraw,
  NOTE_MAX,
  NOTE_MIN,
  OVER_LIMIT_KEYS,
  STANDING,
  supplierCreditAccountHref,
  supplierCreditHref,
  type CreditDetail,
  type CreditEntry,
} from '../../../../../../lib/account/supplier-credit';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeSupplierCredit);
  return { title: t('detailMetaTitle') };
}

type Params = Promise<{ id: string }>;
type Search = Promise<{ for?: string; notice?: string; error?: string; month?: string }>;

/** Hidden fields naming the business and the account, for each form. */
function At({ orgId, accountId }: { orgId: string; accountId: string }) {
  return (
    <>
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="accountId" value={accountId} />
    </>
  );
}

/** D8, D11: each order on the account, newest first, with its due day and standing. */
function Entries({ entries, title }: { entries: readonly CreditEntry[]; title: string }) {
  const t = serverT(tradeSupplierCredit);
  if (entries.length === 0) return <Muted>{t('entriesEmpty')}</Muted>;
  const num = cn(TABLE.td, TABLE.num);
  return (
    <TableBox label={title}>
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>{title}</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              {t('col.order')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('col.amount')}
            </th>
            <th scope="col" className={cn(TABLE.th, TABLE.num)}>
              {t('col.owed')}
            </th>
            <th scope="col" className={TABLE.th}>
              {t('col.due')}
            </th>
            <th scope="col" className={TABLE.th}>
              {t('col.state')}
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => {
            const standing = STANDING[e.standing];
            return (
              <tr key={e.id} data-standing={e.standing}>
                <td className={TABLE.td}>
                  <code className="font-mono text-xs break-all">{e.orderId}</code>
                  <br />
                  <span className="text-xs text-ink-muted">
                    {t('placedOn', { when: day(e.createdAt) })}
                  </span>
                </td>
                <td className={num}>{rupees(e.amountPaise)}</td>
                <td className={num}>{rupees(e.owedPaise)}</td>
                <td className={cn(TABLE.td, 'whitespace-nowrap')}>
                  {e.dueOn ? calendarDay(e.dueOn) : t('dueFromDelivery')}
                </td>
                <td className={TABLE.td}>
                  <StatusBadge label={t(standing.key)} tone={standing.tone} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableBox>
  );
}

/** D10: what the supplier recorded, each with "This is not ours" while it stands unflagged. */
function Payments({
  detail,
  orgId,
  supplier,
}: {
  detail: CreditDetail;
  orgId: string;
  supplier: string;
}) {
  const t = serverT(tradeSupplierCredit);
  const accountId = detail.account.id;
  return (
    <Panel id="payments" title={t('paymentsTitle', { supplier })}>
      {detail.payments.length === 0 ? (
        <Muted>{t('paymentsEmpty', { supplier })}</Muted>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-border" data-slot="credit-payments">
          {detail.payments.map((p) => (
            <li key={p.id} className="flex min-w-0 flex-col gap-2 py-3 first:pt-0 last:pb-0">
              <p className="text-sm font-semibold break-words text-ink">
                {t('paymentLine', {
                  amount: rupees(p.amountPaise),
                  when: calendarDay(p.receivedOn),
                  method: t(METHOD_KEYS[p.method]),
                })}
              </p>
              {p.reference ? <Muted>{t('paymentRef', { ref: p.reference })}</Muted> : null}
              {p.status === 'recorded' ? (
                <Muted>
                  {t('paymentApplied', {
                    n: p.allocations.length,
                    left: rupees(p.unallocatedPaise),
                  })}
                </Muted>
              ) : (
                <Muted>{t('paymentReversed', { supplier, reason: p.reverseReason ?? '' })}</Muted>
              )}
              {p.flaggedAt ? (
                <Muted>
                  {t('paymentFlagged', { when: moment(p.flaggedAt), note: p.flagNote ?? '' })}
                </Muted>
              ) : null}
              {mayFlag(p) ? (
                <form action={flagCreditPayment} className={FORM}>
                  <At orgId={orgId} accountId={accountId} />
                  <input type="hidden" name="paymentId" value={p.id} />
                  <label className={FIELD}>
                    <span>{t('flagLabel')}</span>
                    <textarea
                      className={CONTROL}
                      name="note"
                      rows={2}
                      minLength={NOTE_MIN}
                      maxLength={NOTE_MAX}
                      required
                    />
                  </label>
                  <button type="submit" className={`${cta('outline', 'sm')} self-start`}>
                    {t('flag')}
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** D7: the requests above the limit waiting or usable, each with "Withdraw". */
function OverLimits({ detail, orgId }: { detail: CreditDetail; orgId: string }) {
  const t = serverT(tradeSupplierCredit);
  if (detail.overLimits.length === 0) return null;
  return (
    <Panel id="over-limit" title={t('overLimitsTitle')}>
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {detail.overLimits.map((o) => (
          <li key={o.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3">
            <span className="min-w-0 text-sm break-words text-ink">
              {t('overLimitLine', {
                amount: rupees(o.amountPaise),
                state: t(OVER_LIMIT_KEYS[o.status]),
              })}
              {o.status === 'approved' && o.expiresAt ? (
                <>
                  {' · '}
                  {t('overLimitUntil', { when: moment(o.expiresAt) })}
                </>
              ) : null}
            </span>
            {mayWithdraw(o) ? (
              <form action={withdrawCreditOverLimit}>
                <At orgId={orgId} accountId={detail.account.id} />
                <input type="hidden" name="overLimitId" value={o.id} />
                <button type="submit" className={cta('outline', 'sm')}>
                  {t('withdraw')}
                </button>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export default async function SupplierCreditAccountPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, search, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(tradeSupplierCredit),
  ]);
  if (!search.for || !ACCOUNT_ID.test(id)) notFound();
  const customer = await requireCustomer(supplierCreditAccountHref(search.for, id));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const brand = await runtimeBrand();
  const month = statementMonth(search.month);
  const api = coreApi(customer.token);
  const [read, book] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/supplier-credit/{accountId}', {
      params: { path: { orgId: acting.id, accountId: id } },
    }),
    api.GET('/v1/orgs/{orgId}/supplier-credit/{accountId}/statement', {
      params: { path: { orgId: acting.id, accountId: id }, query: { month } },
    }),
  ]);
  if (read.response.status === 404 || read.response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!read.data)
    throw new Error(`supplier credit account failed with HTTP ${read.response.status}`);
  const detail = read.data;
  const { account } = detail;
  const supplier = account.supplierName ?? t('theSupplier');
  const disputed = detail.entries.filter((e) => e.standing === 'disputed');
  const told = creditNoticeOf(search.notice, locale);
  const problem = errorText(search.error, locale);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: supplierCreditHref(acting.id), label: t('backToCredit') }}
        eyebrow={acting.displayName}
        title={t('panelTitle', { supplier })}
        lede={t('notCollected', { supplier, brand: brand.names.product })}
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <Panel id="account" title={supplier} data-slot="supplier-credit-account">
        <AccountState account={account} />
        <AccountFigures account={account} />
        <AcceptTerms account={account} orgId={acting.id} business={acting.displayName} />
      </Panel>
      <Panel id="entries" title={t('entriesTitle')} data-slot="supplier-credit-entries">
        <Entries entries={detail.entries} title={t('entriesTitle')} />
      </Panel>
      {disputed.length > 0 ? (
        <Panel id="disputes" title={t('disputesTitle')} lede={t('disputesText')}>
          <Entries entries={disputed} title={t('disputesTitle')} />
        </Panel>
      ) : null}
      <Payments detail={detail} orgId={acting.id} supplier={supplier} />
      {book.data ? (
        <SupplierCreditBook
          book={book.data}
          month={month}
          orgId={acting.id}
          supplier={supplier}
          business={acting.displayName}
          brand={brand.names.product}
        />
      ) : null}
      <OverLimits detail={detail} orgId={acting.id} />
    </AccountPage>
  );
}
