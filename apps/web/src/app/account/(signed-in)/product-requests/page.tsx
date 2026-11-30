// Asking for a missing product (docs/design/buyer-extras.md DL11; FG-13): a signed-in person
// names a material the catalogue lacks (its brand, category, details and a link, all optional) and
// sees each request's answer: added, with the product's page, or not, with the team's reason.
import type { Metadata } from 'next';
import Link from 'next/link';
import { askForProduct } from './actions';
import {
  AccountHead,
  AccountPage,
  Actions,
  FIELD_ROW,
  FORM,
  INLINE_LINK,
  Muted,
  Notice,
  Panel,
  QUOTE,
  StatusBadge,
  Surface,
} from '../../../../components/account/ds';
import { CONTROL, FIELD, cta } from '../../../../components/ds/styles';
import { accountBuyerExtras } from '../../../../i18n/messages/account-buyer-extras';
import { getLocale, getT } from '../../../../i18n/server';
import { requestStatus } from '../../../../lib/account/buyer-extras';
import { moment } from '../../../../lib/account/format';
import { errorText, noticeText } from '../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { tree } from '../../../../lib/storefront/data';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountBuyerExtras);
  return { title: t('requestsMetaTitle') };
}

type Search = Promise<{ notice?: string; error?: string }>;

export default async function ProductRequestsPage({ searchParams }: { searchParams: Search }) {
  const [locale, t, query] = await Promise.all([
    getLocale(),
    getT(accountBuyerExtras),
    searchParams,
  ]);
  const customer = await requireCustomer('/account/product-requests');
  const [{ data }, categories] = await Promise.all([
    coreApi(customer.token).GET('/v1/catalogue/product-requests'),
    tree().catch(() => null),
  ]);
  // Products live in leaf categories only (catalogue.md I6): those are the ones to choose from.
  const leaves = (categories ?? [])
    .filter((c) => !(categories ?? []).some((other) => other.parentId === c.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const told = noticeText(query.notice, locale);
  const requests = data?.requests ?? [];
  return (
    <AccountPage>
      <AccountHead
        back={{ href: '/search', label: t('requestsEyebrow') }}
        title={t('requestsTitle')}
        meta={t('requestsMeta')}
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {query.error ? <Notice tone="danger">{errorText(query.error, locale)}</Notice> : null}
      <Surface>
        <form action={askForProduct} className={FORM}>
          <label className={FIELD}>
            <span>{t('requestName')}</span>
            <input className={CONTROL} name="name" minLength={3} maxLength={120} required />
            <Muted>{t('requestNameHint')}</Muted>
          </label>
          <div className={FIELD_ROW}>
            <label className={FIELD}>
              <span>{t('requestBrand')}</span>
              <input className={CONTROL} name="brand" maxLength={80} />
            </label>
            {leaves.length > 0 ? (
              <label className={FIELD}>
                <span>{t('requestCategory')}</span>
                <select className={CONTROL} name="categoryId" defaultValue="">
                  <option value="">{t('requestCategoryNone')}</option>
                  {leaves.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
          <label className={FIELD}>
            <span>{t('requestDetails')}</span>
            <textarea className={CONTROL} name="description" rows={3} maxLength={1000} />
          </label>
          <label className={FIELD}>
            <span>{t('requestLink')}</span>
            <input
              className={CONTROL}
              name="link"
              type="url"
              inputMode="url"
              pattern="https://.*"
              maxLength={500}
            />
            <Muted>{t('requestLinkHint')}</Muted>
          </label>
          <Actions>
            <button type="submit" className={cta('brand', 'md')}>
              {t('requestSubmit')}
            </button>
          </Actions>
        </form>
      </Surface>
      <Panel id="requests" title={t('requestsListTitle')}>
        {requests.length === 0 ? (
          <Muted>{t('requestsNone')}</Muted>
        ) : (
          <ul className="flex flex-col gap-4" aria-label={t('requestsLabel')}>
            {requests.map((r) => {
              const status = requestStatus(r.status, locale);
              return (
                <li key={r.id} className="flex flex-col gap-1 text-sm text-ink">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    <span className="[overflow-wrap:anywhere]">
                      {r.brand ? `${r.name} · ${r.brand}` : r.name}
                    </span>
                    <StatusBadge label={status.label} tone={status.tone} />
                  </p>
                  <p className="text-ink-muted">{t('requestRow', { when: moment(r.createdAt) })}</p>
                  {r.status === 'added' && r.productSlug ? (
                    <Link href={`/products/${r.productSlug}`} className={INLINE_LINK}>
                      {t('requestView')}
                    </Link>
                  ) : null}
                  {r.status === 'declined' && r.decisionNote ? (
                    <p className={QUOTE}>{t('requestWhy', { note: r.decisionNote })}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </AccountPage>
  );
}
