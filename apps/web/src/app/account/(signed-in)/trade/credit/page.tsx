// A trade account's credit line (docs/design/trade-credit.md §1, §5; compliance note §2.9), in
// the site's look (TF-UI-40): its owner applies to the lending partner with the consent written out
// before anything is sent, reads and accepts the lender's key fact statement, sees the limit, what
// the business owes the lender and what is left, the lender's repayments and statements, and the
// orders paid with it. The line, its repayments and any cooling-off exit are between the business
// and the lender; the page says so and never calls any of it ours. Owners only (the business's
// money).
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { acceptTradeCredit, applyForTradeCredit, withdrawTradeCredit } from './actions';
import { tradeOrgOf } from '../org';
import {
  AccountHead,
  AccountPage,
  Breakdown,
  Bullets,
  EmptyState,
  FORM,
  INLINE_LINK,
  Muted,
  Notice,
  Panel,
  SUBHEAD,
  TABLE,
  TableBox,
} from '../../../../../components/account/ds';
import { CHECK, CHECK_BOX, CONTROL, cta, FIELD } from '../../../../../components/ds/styles';
import { lenderUrl } from '../../../../../lib/account/financing';
import { day, rupees } from '../../../../../lib/account/format';
import { errorText } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import {
  creditApplicationStatusText,
  creditKfsRows,
  dayText,
  drawdownStatusText,
  lineRows,
} from '../../../../../lib/account/trade-credit';
import { hasKey, translator, type Locale } from '../../../../../i18n/catalogue';
import { tradeCredit } from '../../../../../i18n/messages/trade-credit';
import { getLocale, getT, requestLocale, serverT } from '../../../../../i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeCredit);
  return { title: t('metaTitle') };
}

type Search = Promise<{ notice?: string; error?: string }>;

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;
type CreditView = Ok<'/v1/orgs/{orgId}/trade-credit'>;
type Application = CreditView['applications'][number];
type Statement = Ok<'/v1/orgs/{orgId}/trade-credit/statements'>['statements'][number];

/** A notice code from the URL in words, or nothing for one this page did not write. */
function noticeOf(notice: string | undefined, locale: Locale): string | undefined {
  const key = `notice.${notice}`;
  return notice && hasKey(tradeCredit, key) ? translator(locale, tradeCredit)(key) : undefined;
}

/** An error code in words: this page's own first, then the customer area's. */
function errorOf(error: string | undefined, locale: Locale): string | undefined {
  if (!error) return undefined;
  const key = `error.${error}`;
  return hasKey(tradeCredit, key) ? translator(locale, tradeCredit)(key) : errorText(error, locale);
}

function Frame({ children }: { children: ReactNode }) {
  const t = serverT(tradeCredit);
  return (
    <AccountPage narrow>
      <AccountHead back={{ href: '/account/trade', label: t('eyebrow') }} title={t('title')} />
      {children}
    </AccountPage>
  );
}

/** The lender's key facts, and accepting them while the offer stands. */
function KeyFacts({ current }: { current: Application }) {
  const t = serverT(tradeCredit);
  const kfs = current.kfs;
  if (!kfs) return null;
  return (
    <>
      <h3 className={SUBHEAD}>{t('keyFacts')}</h3>
      <Breakdown
        framed
        slot="trade-credit-kfs"
        rows={creditKfsRows(kfs, requestLocale()).map((row) => ({ ...row, key: row.label }))}
      />
      {current.offerExpiresAt && current.status === 'approved' ? (
        <Muted>{t('offerHeld', { date: day(current.offerExpiresAt) })}</Muted>
      ) : null}
      {current.status === 'approved' ? (
        <form action={acceptTradeCredit} className={FORM}>
          <input type="hidden" name="applicationId" value={current.id} />
          <input type="hidden" name="kfsVersion" value={kfs.version} />
          <label className={CHECK}>
            <input className={CHECK_BOX} type="checkbox" name="read" value="yes" required />
            <span>{t('readKeyFacts', { lender: kfs.lender })}</span>
          </label>
          <button type="submit" className={cn(cta('signal', 'lg'), 'self-start')}>
            {t('accept')}
          </button>
        </form>
      ) : null}
    </>
  );
}

/** The orders the line paid for, each with the lender's state in words. */
function Drawdowns({ current }: { current: Application }) {
  const t = serverT(tradeCredit);
  const locale = requestLocale();
  if (current.drawdowns.length === 0) return null;
  return (
    <>
      <h3 className={SUBHEAD}>{t('ordersPaid')}</h3>
      <ul
        data-slot="trade-credit-drawdowns"
        className="flex flex-col divide-y divide-border text-sm text-ink"
      >
        {current.drawdowns.map((d) => (
          <li key={d.id} className="py-2 first:pt-0 last:pb-0">
            {t.rich('drawdown', {
              date: day(d.createdAt),
              amount: rupees(d.amountPaise),
              status: drawdownStatusText(d.status, locale) ?? d.status,
              link: (chunks) => (
                <Link href={`/account/orders/${d.checkoutId}`} className={INLINE_LINK}>
                  {chunks}
                </Link>
              ),
            })}
            {d.failureReason ? ` (${d.failureReason})` : ''}
          </li>
        ))}
      </ul>
    </>
  );
}

/** The application in hand or the line it became: its state, the figures, the key facts, orders. */
function CurrentLine({ current, view }: { current: Application; view: CreditView }) {
  const t = serverT(tradeCredit);
  const locale = requestLocale();
  const journey = lenderUrl(current.continueUrl);
  return (
    <Panel
      id="line"
      title={
        current.sanctionedPaise
          ? t('lineOf', { amount: rupees(current.sanctionedPaise) })
          : t('lineAskedFor', { amount: rupees(current.amountPaise) })
      }
    >
      <p data-status={current.status} className="text-sm font-semibold text-ink">
        {creditApplicationStatusText(current.status, locale) ?? current.status}
      </p>
      {journey && current.status !== 'accepted' ? (
        <p className="text-sm text-ink">
          {t.rich('continueWithLender', {
            link: (chunks) => (
              <a href={journey} rel="noopener noreferrer" className={INLINE_LINK}>
                {chunks}
              </a>
            ),
          })}
        </p>
      ) : null}
      {current.status === 'accepted' && view.line ? (
        <Breakdown
          framed
          slot="trade-credit-line"
          rows={lineRows(view.line, locale).map((row) => ({ ...row, key: row.label }))}
        />
      ) : null}
      {current.status === 'accepted' && view.lineUnavailable ? (
        <Muted>{t('figuresUnavailable')}</Muted>
      ) : null}
      <KeyFacts current={current} />
      <Drawdowns current={current} />
      {current.drawdowns.every((d) => d.status === 'lapsed' || d.status === 'failed') ? (
        <form action={withdrawTradeCredit}>
          <input type="hidden" name="applicationId" value={current.id} />
          <button type="submit" className={cta('outline', 'sm')}>
            {current.status === 'accepted' ? t('stopUsing') : t('withdraw')}
          </button>
        </form>
      ) : null}
    </Panel>
  );
}

/** Applying to the lender, the consent written out first. */
function Apply({ view }: { view: CreditView }) {
  const t = serverT(tradeCredit);
  return (
    <Panel id="apply" title={t('applyTo', { lender: view.lender })}>
      <p className="text-sm text-ink">
        {t('applyFor', { business: view.business?.legalName, months: view.tenureMonths })}
      </p>
      <form action={applyForTradeCredit} className={FORM}>
        <input type="hidden" name="consentVersion" value={view.consent.version} />
        <label className={cn(FIELD, 'sm:max-w-xs')}>
          <span>{t('limitLabel')}</span>
          <input
            className={CONTROL}
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            placeholder="5,00,000"
            required
          />
        </label>
        <label className={CHECK}>
          <input className={CHECK_BOX} type="checkbox" name="consent" value="yes" required />
          <span>{view.consent.text}</span>
        </label>
        <button type="submit" className={cn(cta('signal', 'lg'), 'self-start')}>
          {t('send')}
        </button>
      </form>
    </Panel>
  );
}

/** The lender's statements: the period, what it paid, what was repaid and owed. */
function Statements({ statements }: { statements: readonly Statement[] }) {
  const t = serverT(tradeCredit);
  const title = t('statementsTitle');
  const num = cn(TABLE.td, TABLE.num);
  return (
    <Panel id="statements" title={title}>
      <TableBox label={title}>
        <table className={TABLE.table}>
          <caption className={TABLE.caption}>{title}</caption>
          <thead>
            <tr>
              <th scope="col" className={TABLE.th}>
                {t('period')}
              </th>
              <th scope="col" className={cn(TABLE.th, TABLE.num)}>
                {t('paidForOrders')}
              </th>
              <th scope="col" className={cn(TABLE.th, TABLE.num)}>
                {t('repaid')}
              </th>
              <th scope="col" className={cn(TABLE.th, TABLE.num)}>
                {t('owedAtEnd')}
              </th>
              <th scope="col" className={TABLE.th}>
                {t('dueBy')}
              </th>
            </tr>
          </thead>
          <tbody>
            {statements.map((s) => {
              const period = t('fromTo', { from: dayText(s.from), to: dayText(s.to) });
              return (
                <tr key={s.ref}>
                  <td className={cn(TABLE.td, 'whitespace-nowrap')}>
                    {s.documentUrl ? (
                      <a href={s.documentUrl} rel="noopener noreferrer" className={INLINE_LINK}>
                        {period}
                      </a>
                    ) : (
                      period
                    )}
                  </td>
                  <td className={num}>{rupees(s.drawnPaise)}</td>
                  <td className={num}>{rupees(s.repaidPaise)}</td>
                  <td className={num}>{rupees(s.closingPaise)}</td>
                  <td className={cn(TABLE.td, 'whitespace-nowrap')}>
                    {s.dueOn ? dayText(s.dueOn) : t('nothingDue')}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableBox>
    </Panel>
  );
}

export default async function TradeCreditPage({ searchParams }: { searchParams: Search }) {
  const [{ notice, error }, locale, t] = await Promise.all([
    searchParams,
    getLocale(),
    getT(tradeCredit),
  ]);
  const customer = await requireCustomer('/account/trade/credit');
  const org = await tradeOrgOf(customer.token);
  if (!org?.usable) {
    return (
      <Frame>
        <EmptyState title={t('forTradeTitle')}>
          {t.rich('forTradeText', {
            link: (chunks) => (
              <Link href="/account/trade" className={INLINE_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </EmptyState>
      </Frame>
    );
  }
  const api = coreApi(customer.token);
  const path = { params: { path: { orgId: org.orgId } } };
  const [credit, statements] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/trade-credit', path),
    api.GET('/v1/orgs/{orgId}/trade-credit/statements', path),
  ]);
  // i18n-ignore: a developer error for the logs, never shown
  if (!credit.data) throw new Error(`trade credit failed with HTTP ${credit.response.status}`);
  const view = credit.data;
  const current = view.applications.find((a) =>
    ['submitted', 'approved', 'accepted'].includes(a.status),
  );
  const earlier = view.applications.filter((a) => a !== current);
  const said = noticeOf(notice, locale);
  const failed = errorOf(error, locale);
  const repayments = view.line?.repayments ?? [];
  const lenderStatements = statements.data?.statements ?? [];

  return (
    <Frame>
      <Muted>{view.lender ? t('lenderLends', { lender: view.lender }) : t('notOffered')}</Muted>
      {said ? <Notice tone="success">{said}</Notice> : null}
      {failed ? <Notice tone="danger">{failed}</Notice> : null}

      {current ? (
        <CurrentLine current={current} view={view} />
      ) : view.offered ? (
        <Apply view={view} />
      ) : (
        <Muted>
          {t.rich('onceVerified', {
            link: (chunks) => (
              <Link href="/account/trade" className={INLINE_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </Muted>
      )}

      {repayments.length > 0 ? (
        <Panel id="repaid" title={t('repaidTitle')}>
          <Bullets
            items={repayments.map((r) => `${dayText(r.paidOn)}: ${rupees(r.amountPaise)}`)}
          />
        </Panel>
      ) : null}

      {lenderStatements.length > 0 ? (
        <Statements statements={lenderStatements} />
      ) : statements.error ? (
        <Muted>{t('statementsUnavailable')}</Muted>
      ) : null}

      {earlier.length > 0 ? (
        <Panel id="earlier" title={t('earlierTitle')}>
          <Bullets
            items={earlier.map(
              (a) =>
                `${rupees(a.sanctionedPaise ?? a.amountPaise)}: ${
                  creditApplicationStatusText(a.status, locale) ?? a.status
                }${a.declineReason ? ` (${a.declineReason})` : ''}`,
            )}
          />
        </Panel>
      ) : null}
    </Frame>
  );
}
