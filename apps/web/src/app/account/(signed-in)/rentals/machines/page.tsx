// Machines listed for hire (docs/design/equipment-rental.md §4; TX-06 screens), by kind and city,
// each with its rates; a machine opens on its own page to see what is taken and ask for it. Only
// a signed-in person browses (public browsing is left, §7).
import type { Metadata } from 'next';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  FIELD_ROW,
  Notice,
  RecordList,
} from '../../../../../components/account/ds';
import { kindName, ratesLine, RENTAL_KINDS } from '../../../../../components/account/rental-view';
import { CONTROL, cta, FIELD } from '../../../../../components/ds/styles';
import { accountRentals } from '../../../../../i18n/messages/account-rentals';
import { getT } from '../../../../../i18n/server';
import { MACHINES_PATH, machinePath, RENTALS_PATH } from '../../../../../lib/account/rentals';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountRentals);
  return { title: t('browseTitle') };
}

const KIND = /^[a-z][a-z0-9_]{0,39}$/;

export default async function MachinesPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; city?: string }>;
}) {
  const [t, search] = await Promise.all([getT(accountRentals), searchParams]);
  const customer = await requireCustomer(MACHINES_PATH);
  const kind = typeof search.kind === 'string' && KIND.test(search.kind) ? search.kind : undefined;
  const city =
    typeof search.city === 'string' && search.city.trim()
      ? search.city.trim().slice(0, 80)
      : undefined;
  const listed = await coreApi(customer.token).GET('/v1/rentals/equipment', {
    params: { query: { ...(kind ? { kind } : {}), ...(city ? { city } : {}) } },
  });
  const machines = listed.data?.equipment ?? [];
  return (
    <AccountPage>
      <AccountHead
        back={{ href: RENTALS_PATH, label: t('title') }}
        title={t('browseTitle')}
        lede={t('browseLede')}
      />
      <form method="get" className="flex flex-wrap items-end gap-4" data-slot="machine-filter">
        <div className={FIELD_ROW}>
          <label className={FIELD}>
            <span>{t('kindLabel')}</span>
            <select name="kind" defaultValue={kind ?? ''} className={CONTROL}>
              <option value="">{t('anyKind')}</option>
              {RENTAL_KINDS.map((k) => (
                <option key={k} value={k}>
                  {kindName(t, k)}
                </option>
              ))}
            </select>
          </label>
          <label className={FIELD}>
            <span>{t('cityLabel')}</span>
            <input name="city" defaultValue={city ?? ''} maxLength={80} className={CONTROL} />
          </label>
        </div>
        <button type="submit" className={cta('outline', 'md')}>
          {t('filterButton')}
        </button>
      </form>
      {!listed.data ? (
        <Notice tone="danger">{t('browseLoadError')}</Notice>
      ) : machines.length === 0 ? (
        <EmptyState title={t('browseEmptyTitle')}>{t('browseEmptyText')}</EmptyState>
      ) : (
        <RecordList
          label={t('browseTitle')}
          rows={machines.map((m) => ({
            key: m.id,
            href: machinePath(m.id),
            title: m.title,
            meta: [kindName(t, m.kind), m.city, ratesLine(t, m)].filter(Boolean).join(' · '),
          }))}
        />
      )}
    </AccountPage>
  );
}
