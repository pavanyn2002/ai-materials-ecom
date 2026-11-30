// A trade business's monthly statement (docs/design/trade-extras.md E2, Q2): its owners (the
// statement is money: org:money:read) choose a month (and the business, when they own more than
// one), read its goods invoices and credit notes with totals and by client, and download it as a
// PDF. Computed from Payments' invoices each time; nothing here is kept as money. A member who does
// not own the business is told who sees it. In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { downloadStatement } from '../actions';
import { activateOrg, statementChoiceOf } from '../org';
import { AutoRefresh } from '../../../../../components/account/auto-refresh';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  FIELD_ROW,
  INLINE_LINK,
  Muted,
  Notice,
  Surface,
} from '../../../../../components/account/ds';
import { CONTROL, cta, FIELD } from '../../../../../components/ds/styles';
import { StatementView } from '../../../../../components/account/trade-statement';
import { errorCode, errorText, noticeText } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import {
  monthText,
  statementMediaId,
  statementMonth,
  statementMonths,
  statementPath,
  statementPdf,
  type StatementPdf,
} from '../../../../../lib/account/trade-extras';
import { tradeStatement } from '../../../../../i18n/messages/trade-statement';
import { getLocale, getT, requestLocale, serverT } from '../../../../../i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeStatement);
  return { title: t('metaTitle') };
}

type Search = Promise<{
  month?: string;
  org?: string;
  error?: string;
  pdf?: string;
}>;

/** How long the page reads a rendering PDF again before asking for a reload. */
const PDF_WAIT_SECONDS = 120;

function Frame({ meta, children }: { meta?: string; children: ReactNode }) {
  const t = serverT(tradeStatement);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: '/account/trade', label: t('eyebrow') }}
        title={t('title')}
        meta={meta}
      />
      {children}
    </AccountPage>
  );
}

/** The PDF asked for: its link once ready, a wait that reads the page again, or what went wrong. */
function PdfState({ pdf, href }: { pdf: StatementPdf; href: string }) {
  const t = serverT(tradeStatement);
  const locale = requestLocale();
  if (pdf.kind === 'failed') {
    return <Notice tone="danger">{errorText(pdf.error, locale)}</Notice>;
  }
  if (pdf.kind === 'pending') {
    return (
      <Notice tone="info" role={undefined}>
        <p>{noticeText('statement_pdf_pending', locale)}</p>
        <AutoRefresh stopAfterSeconds={PDF_WAIT_SECONDS} />
      </Notice>
    );
  }
  return (
    <Notice tone="success">
      {t.rich('pdfReady', {
        link: (chunks) => (
          <a href={href} className={INLINE_LINK}>
            {chunks}
          </a>
        ),
      })}
    </Notice>
  );
}

export default async function TradeStatementPage({ searchParams }: { searchParams: Search }) {
  const [query, locale, t] = await Promise.all([searchParams, getLocale(), getT(tradeStatement)]);
  const month = statementMonth(query.month);
  const customer = await requireCustomer(statementPath(month, query.org));
  const choice = await statementChoiceOf(customer.token, query.org);
  if (choice.kind === 'none' || choice.kind === 'owners_only') {
    return (
      <Frame>
        {choice.kind === 'none' ? (
          <EmptyState title={t('forTradeTitle')}>
            {t.rich('forTradeText', {
              link: (chunks) => (
                <Link href="/account/trade" className={INLINE_LINK}>
                  {chunks}
                </Link>
              ),
            })}
          </EmptyState>
        ) : (
          <EmptyState title={t('ownersTitle')}>{t('ownersText')}</EmptyState>
        )}
      </Frame>
    );
  }
  const owned = choice.owned;
  const orgId = choice.kind === 'chosen' ? choice.orgId : null;
  // Only an explicit choice (`?org=`) makes another business the session's; core-api needs it so.
  const usable =
    choice.kind === 'chosen' &&
    (choice.active || (await activateOrg(customer.token, choice.orgId)));
  const api = coreApi(customer.token);
  const media = statementMediaId(query.pdf);
  const [statement, pdf] =
    usable && orgId
      ? await Promise.all([
          api.GET('/v1/orgs/{orgId}/trade-statement', {
            params: { path: { orgId }, query: { month } },
          }),
          media
            ? api
                .GET('/v1/media/{mediaId}', { params: { path: { mediaId: media } } })
                .then(statementPdf)
            : null,
        ])
      : [null, null];
  const problem =
    orgId && !usable
      ? errorText('trade_closed', locale)
      : statement && !statement.data
        ? errorText(errorCode(statement.error), locale)
        : errorText(query.error, locale);
  const business = owned.find((o) => o.orgId === orgId);
  const shownName = statement?.data?.legalName ?? business?.name;
  return (
    <Frame
      meta={
        shownName
          ? `${shownName} · ${monthText(month)}${statement?.data?.gstin ? ` · GSTIN ${statement.data.gstin}` : ''}`
          : undefined
      }
    >
      <Surface>
        <form method="get" className="flex flex-col gap-4" aria-label={t('chooseLabel')}>
          <div className={FIELD_ROW}>
            <label className={FIELD}>
              <span>{t('month')}</span>
              <select className={CONTROL} name="month" defaultValue={month}>
                {statementMonths(month).map((m) => (
                  <option key={m} value={m}>
                    {monthText(m)}
                  </option>
                ))}
              </select>
            </label>
            {owned.length > 1 || !orgId ? (
              <label className={FIELD}>
                <span>{t('business')}</span>
                <select className={CONTROL} name="org" defaultValue={orgId ?? owned[0]?.orgId}>
                  {owned.map((o) => (
                    <option key={o.orgId} value={o.orgId}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <input type="hidden" name="org" value={orgId} />
            )}
          </div>
          <button type="submit" className={`${cta('outline', 'sm')} self-start`}>
            {t('show')}
          </button>
        </form>
        {orgId ? null : <Muted>{t('chooseBusiness')}</Muted>}
      </Surface>
      {pdf && media && orgId ? (
        <PdfState
          pdf={pdf}
          href={`/account/trade/statement/pdf?${new URLSearchParams({ month, org: orgId, media }).toString()}`}
        />
      ) : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {statement?.data && orgId ? (
        <>
          <StatementView statement={statement.data} />
          <form data-ds action={downloadStatement} className="flex flex-wrap gap-3">
            <input type="hidden" name="month" value={month} />
            <input type="hidden" name="org" value={orgId} />
            <button type="submit" className={cta('signal', 'lg')}>
              {t('downloadPdf')}
            </button>
          </form>
        </>
      ) : null}
    </Frame>
  );
}
