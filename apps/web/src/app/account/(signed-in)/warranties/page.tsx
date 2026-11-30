// The customer's warranty wallet (docs/design/warranties.md §4): every warranty earned on a
// delivered order, a handed-over project or a quick job, those in force first by the nearest end.
// In the site's look (TF-UI-40): the head with how many are in force, then a row per warranty.
import type { Metadata } from 'next';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Notice,
  RecordList,
} from '../../../../components/account/ds';
import { careWarranties } from '../../../../i18n/messages/care-warranties';
import { getLocale, getT } from '../../../../i18n/server';
import { istToday, TONE_BADGE } from '../../../../lib/account/format';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { storefrontSettings } from '../../../../lib/site-data';
import { coverLine, inForce, kindLine, warrantyStatus } from '../../../../lib/account/warranties';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(careWarranties);
  return { title: t('yourWarranties') };
}

export default async function WarrantiesPage() {
  const [locale, t] = await Promise.all([getLocale(), getT(careWarranties)]);
  const customer = await requireCustomer('/account/warranties');
  const [{ data }, settings] = await Promise.all([
    coreApi(customer.token).GET('/v1/warranties'),
    storefrontSettings(),
  ]);
  const warranties = data?.warranties ?? [];
  const today = istToday();
  const covered = inForce(warranties);
  return (
    <AccountPage>
      <AccountHead
        eyebrow={t('afterTheWork')}
        title={t('yourWarranties')}
        meta={
          warranties.length > 0 ? t('inForce', { covered, total: warranties.length }) : undefined
        }
      />
      {!data ? (
        <Notice tone="danger">{t('loadError')}</Notice>
      ) : warranties.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <RecordList
          label={t('warranties')}
          rows={warranties.map((w) => {
            const state = warrantyStatus(w.status, locale);
            return {
              key: w.id,
              href: `/account/warranties/${w.id}`,
              title: w.title,
              meta: [
                kindLine(w, locale),
                coverLine(w, today, locale, settings.warrantyReminderDays),
              ].join(' · '),
              status: { label: state.label, tone: TONE_BADGE[state.tone] },
            };
          })}
        />
      )}
    </AccountPage>
  );
}
