// One request for a bulk quote (docs/design/rfqs.md §3, §4): its state, the date wanted and when
// bids close; every bid compared item by item; while it takes bids, a choice per item and the
// order, or cancelling it; once ordered, the way to its order. In the site's look (TF-UI-40).
// TD-03 (§10): each bid with its goods with GST, stock and origin; the BOQ rows not asked for;
// and, for a choice (`?pick=`), its landed cost with freight, ordered from there.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AccountHead, AccountPage, Notice, Panel } from '../../../../../components/account/ds';
import { NotePanel } from '../../../../../components/account/note-panel';
import { RfqBoqRows, RfqLanded } from '../../../../../components/account/rfq-landed';
import {
  RfqComparison,
  RfqFacts,
  RfqNext,
  RfqStatus,
} from '../../../../../components/account/rfq-view';
import { day } from '../../../../../lib/account/format';
import { noticeText } from '../../../../../lib/account/messages';
import { RFQ_ID, rfqCounts, rfqErrorText } from '../../../../../lib/account/rfqs';
import { readPick } from '../../../../../lib/account/rfq-compare';
import { errorCode } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { tradeRfqs } from '../../../../../i18n/messages/trade-rfqs';
import { getLocale, getT } from '../../../../../i18n/server';
import { explainComparison } from '../../boqs/substitutes-actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeRfqs);
  return { title: t('rfqMetaTitle') };
}

type Params = Promise<{ id: string }>;
type Search = Promise<{ notice?: string; error?: string; pick?: string }>;

export default async function RfqPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, { notice, error, pick }, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(tradeRfqs),
  ]);
  if (!RFQ_ID.test(id)) notFound();
  const customer = await requireCustomer(`/account/rfqs/${id}`);
  const api = coreApi(customer.token);
  const { data: rfq, response } = await api.GET('/v1/rfqs/{id}', { params: { path: { id } } });
  if (response.status === 404) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!rfq) throw new Error(`rfq failed with HTTP ${response.status}`);
  // TD-03: the comparison is extra: without it the bids still show as before.
  const compared = (await api.GET('/v1/rfqs/{id}/comparison', { params: { path: { id } } })).data;
  const picked = readPick(pick);
  const quoted =
    picked.length > 0
      ? await api.POST('/v1/rfqs/{id}/quote', {
          params: { path: { id } },
          body: { choices: picked },
        })
      : null;
  const told = noticeText(notice, locale);
  const problem = rfqErrorText(
    error ?? (quoted?.error ? errorCode(quoted.error) : undefined),
    locale,
  );
  return (
    <AccountPage>
      <AccountHead
        back={{ href: '/account/rfqs', label: t('listTitle') }}
        title={t('requestOf', { date: day(rfq.createdAt) })}
        meta={
          <span className="inline-flex flex-wrap items-center gap-x-1 gap-y-1">
            {rfqCounts(rfq, locale)} · <RfqStatus status={rfq.status} />
          </span>
        }
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <Panel id="rfq-facts" title={t('requestTitle')}>
        <RfqFacts rfq={rfq} />
        <RfqNext rfq={rfq} />
      </Panel>
      <Panel id="rfq-bids" title={t('bidsTitle')} lede={t('bidsHint')}>
        <RfqComparison
          rfq={rfq}
          attempt={randomUUID()}
          compared={compared ?? null}
          picked={picked}
        />
        {/* TD-20: an AI note on where the bids differ, asked for and never instead of them. */}
        {compared?.lines.some((l) => l.options.length > 0) ? (
          <NotePanel action={explainComparison} fields={{ rfqId: rfq.id }} variant="comparison" />
        ) : null}
      </Panel>
      {quoted?.data ? (
        <Panel id="rfq-landed" title={t('landedTitle')} lede={t('landedLede')} tone="raised">
          <RfqLanded
            rfq={rfq}
            quote={quoted.data}
            compared={compared ?? null}
            attempt={randomUUID()}
          />
        </Panel>
      ) : null}
      {compared && compared.rows.length > 0 ? (
        <Panel id="rfq-boq-rows" title={t('boqRowsTitle')} lede={t('boqRowsLede')}>
          <RfqBoqRows compared={compared} />
        </Panel>
      ) : null}
    </AccountPage>
  );
}
