// One BOQ under review (docs/design/boq.md §3, §4, B6–B8): every row by room with its match in
// words, where it was read and what to review, the product, and the quantity as it goes in the cart
// with its working; a form per row and one to correct it; an upload still coming in batches, to
// finish from the same file; the AI assist for the rest; the cart in batches, naming the rows it
// refused and those waiting for the next batch; and deleting it. In the site's look (TF-UI-40).
// TD-03 (rfqs.md §10.1): asking sellers to bid on its rows, one item per product.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BoqAskForBids } from '../../../../../components/account/boq-ask-bids';
import { BoqResume } from '../../../../../components/account/boq-resume';
import {
  BoqActions,
  BoqReview,
  BoqStatus,
  RemainingRows,
  SkippedRows,
  SourceFileLink,
} from '../../../../../components/account/boq-view';
import { AccountHead, AccountPage, Notice, Panel } from '../../../../../components/account/ds';
import { cta } from '../../../../../components/ds/styles';
import {
  BOQ_ID,
  boqCounts,
  boqErrorText,
  boqSource,
  canAskForBids,
  importing,
  readRemaining,
  readSkipped,
  rowCounts,
} from '../../../../../lib/account/boqs';
import { boqsHref } from '../../../../../lib/account/boq-owners';
import { scheduleHref } from '../../../../../lib/account/boq-schedule';
import { rankingHref } from '../../../../../lib/account/boq-ranking';
import { tradeBoqRanking } from '../../../../../i18n/messages/trade-boq-ranking';
import { noticeText } from '../../../../../lib/account/messages';
import { coreApi, identity, requireCustomer } from '../../../../../lib/account/session';
import { storefrontSettings } from '../../../../../lib/site-data';
import { tradeBoqSchedule } from '../../../../../i18n/messages/trade-boq-schedule';
import { tradeBoqs } from '../../../../../i18n/messages/trade-boqs';
import { getLocale, getT } from '../../../../../i18n/server';
import { boqOrgsOf } from '../org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeBoqs);
  return { title: t('boqMetaTitle') };
}

type Params = Promise<{ id: string }>;
type Search = Promise<{
  notice?: string;
  error?: string;
  skipped?: string;
  remaining?: string;
  /** B11: the business whose BOQ it is, made the session's before it is read. */
  for?: string;
}>;

export default async function BoqPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, { notice, error, skipped, remaining, for: forOrg }, locale, t, settings, ts, tr] =
    await Promise.all([
      params,
      searchParams,
      getLocale(),
      getT(tradeBoqs),
      storefrontSettings(),
      getT(tradeBoqSchedule),
      getT(tradeBoqRanking),
    ]);
  if (!BOQ_ID.test(id)) notFound();
  const customer = await requireCustomer(`/account/boqs/${id}`);
  if (forOrg) await boqOrgsOf(customer.token, forOrg);
  const { data: boq, response } = await coreApi(customer.token).GET('/v1/boqs/{id}', {
    params: { path: { id } },
  });
  if (response.status === 404) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!boq) throw new Error(`boq failed with HTTP ${response.status}`);
  const told = noticeText(notice, locale);
  const problem = boqErrorText(error, locale, settings.boqMaxRows);
  const upload = importing(boq);
  // TD-03: the sites a request for bids may deliver to (the buyer's own addresses, as for RFQs).
  const asking = canAskForBids(boq);
  const addresses = asking
    ? ((await identity(customer.token).GET('/v1/me/addresses')).data?.addresses ?? null)
    : null;
  return (
    <AccountPage>
      <AccountHead
        back={{ href: boqsHref(boq.buyerOrgId), label: t('listTitle') }}
        title={boq.name}
        meta={
          <span className="inline-flex flex-wrap items-center gap-x-1 gap-y-1">
            {boqSource(boq.source, locale)} · {boqCounts(rowCounts(boq.rows), locale)} ·{' '}
            <BoqStatus status={boq.status} />
          </span>
        }
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <SourceFileLink boq={boq} />
      {/* TD-29 (boq-ranking.md §6): every seller for every line, without an RFQ. */}
      <Link
        href={rankingHref(boq.id, { orgId: boq.buyerOrgId })}
        className={`${cta('outline', 'md')} self-start`}
      >
        {tr('open')}
      </Link>
      {boq.buyerOrgId ? (
        <Link
          href={scheduleHref(boq.id, boq.buyerOrgId)}
          className={`${cta('outline', 'md')} self-start`}
        >
          {ts('openSchedule')}
        </Link>
      ) : null}
      {upload ? (
        <Panel
          id="boq-resume"
          title={t('resumeTitle')}
          lede={t('resumeLede', { kept: upload.kept, expected: upload.expected })}
          tone="raised"
        >
          <BoqResume
            boqId={boq.id}
            kept={upload.kept}
            expected={upload.expected}
            keptSources={boq.rows.map((r) => r.source)}
            limits={{ maxRows: settings.boqMaxRows, batchRows: settings.boqBatchRows }}
          />
        </Panel>
      ) : null}
      <SkippedRows boq={boq} skipped={readSkipped(skipped)} />
      <RemainingRows
        boq={boq}
        remaining={readRemaining(remaining)}
        cartLimit={settings.cartMaxLines}
      />
      <Panel id="boq-rows" title={t('rowsTitle')} lede={t('rowsHint')}>
        <BoqReview boq={boq} />
      </Panel>
      {asking && addresses ? (
        <Panel id="boq-ask-bids" title={t('askBidsTitle')} lede={t('askBidsLede')}>
          <BoqAskForBids boq={boq} addresses={addresses} attempt={randomUUID()} />
        </Panel>
      ) : null}
      <BoqActions boq={boq} />
    </AccountPage>
  );
}
