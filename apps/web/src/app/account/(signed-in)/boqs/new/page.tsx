// Making a BOQ (docs/design/boq.md §4, §7, B6): a workbook (every sheet), CSV or pasted rows read in
// the browser against the limits in force (rows per BOQ, rows per batch, days the file is kept), or
// one of the platform's room-wise templates (Q4). For a business, and perhaps one of its open sites,
// when the page is opened for one (`?for=`, `?site=`, B11). In the site's look (TF-UI-40).
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { BoqUploader } from '../../../../../components/account/boq-uploader';
import { BoqTemplates } from '../../../../../components/account/boq-view';
import { AccountHead, AccountPage, Notice, Panel } from '../../../../../components/account/ds';
import {
  boqsHref,
  CONTEXT_ID,
  mayPrepare,
  type BoqOwnerChoice,
} from '../../../../../lib/account/boq-owners';
import { boqErrorText } from '../../../../../lib/account/boqs';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { storefrontSettings } from '../../../../../lib/site-data';
import { tradeBoqs } from '../../../../../i18n/messages/trade-boqs';
import { getLocale, getT } from '../../../../../i18n/server';
import { boqOrgsOf } from '../org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeBoqs);
  return { title: t('newMetaTitle') };
}

type Search = Promise<{ error?: string; for?: string; site?: string }>;

/** B11: the business's open site asked for, by its name; none when it is not one. */
async function siteOf(token: string, orgId: string, wanted: string | undefined) {
  if (!wanted || !CONTEXT_ID.test(wanted)) return null;
  const { data } = await coreApi(token).GET('/v1/orgs/{orgId}/procurement-contexts', {
    params: { path: { orgId } },
  });
  return data?.contexts.find((c) => c.id === wanted && c.status === 'open') ?? null;
}

export default async function NewBoqPage({ searchParams }: { searchParams: Search }) {
  const [search, locale, t, settings] = await Promise.all([
    searchParams,
    getLocale(),
    getT(tradeBoqs),
    storefrontSettings(),
  ]);
  const customer = await requireCustomer('/account/boqs/new');
  const { acting } = await boqOrgsOf(customer.token, search.for);
  const back = { href: boqsHref(acting?.id), label: t('listTitle') };
  if (search.for && (!acting || !mayPrepare(acting))) {
    return (
      <AccountPage>
        <AccountHead back={back} title={t('newTitle')} />
        <Notice tone="warning">{t('cannotPrepare')}</Notice>
      </AccountPage>
    );
  }
  const site = acting ? await siteOf(customer.token, acting.id, search.site) : null;
  const owner: BoqOwnerChoice | null = acting
    ? { orgId: acting.id, contextId: site?.id ?? null }
    : null;
  const templates = await coreApi(customer.token).GET('/v1/boq-templates');
  const problem = boqErrorText(search.error, locale, settings.boqMaxRows);
  const limits = {
    maxRows: settings.boqMaxRows,
    batchRows: settings.boqBatchRows,
    sourceDays: settings.boqSourceDays,
  };
  return (
    <AccountPage>
      <AccountHead back={back} title={t('newTitle')} lede={t('newLede')} />
      {acting ? (
        <Notice tone="info">
          {site
            ? t('makingForSite', { business: acting.displayName, site: site.name })
            : t('makingFor', { business: acting.displayName })}
        </Notice>
      ) : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <Panel id="boq-upload" title={t('uploadOrPaste')}>
        <BoqUploader attempt={randomUUID()} limits={limits} owner={owner} />
      </Panel>
      <Panel id="templates" title={t('startFromTemplate')} lede={t('templatesHint')}>
        {templates.data ? (
          <BoqTemplates
            templates={templates.data.boqTemplates}
            attempt={randomUUID}
            owner={owner}
          />
        ) : (
          <Notice tone="danger">{t('templatesUnavailable')}</Notice>
        )}
      </Panel>
    </AccountPage>
  );
}
