// The city chooser (docs/design/cities.md §4.4): every city in the registry, where we work now and
// where we are coming; choosing a live city keeps it as the visitor's place and opens its page.
// In the site's look (TF-UI-40): a card per city, a live one ruled in the signal colour, one coming
// soon a dashed outline still to be laid.
import { sameCity, stateName } from '@platform/contracts/cities';
import { contentPath } from '@platform/contracts/content';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { Alert, Badge, cn } from '@brand/site-ui';
import { chooseCity } from '../actions/cities';
import { cityInCookie } from '../../components/city-chip';
import { PageFrame } from '../../components/page-frame';
import { cta, SectionHead } from '../../components/public/sections';
import type { Locale, TranslatorOf } from '../../i18n/catalogue';
import { publicPlaces } from '../../i18n/messages/public-places';
import { localeHref } from '../../i18n/routing';
import { getLocale, getT, pageAlternates } from '../../i18n/server';
import { registryCities } from '../../lib/cities';
import { chooserGroups, type RegistryCity } from '../../lib/city-registry';
import { siteUrl } from '../../lib/content';
import { partOn } from '../../lib/edition';
import { param, type Search } from '../../lib/site';
import { PLACE_COOKIE } from '../../lib/storefront/place';

const PATH = '/cities';

/** The cities' cards: one column on a phone, up to four on a wide screen. */
// i18n-ignore: class names
const CARDS = 'grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(publicPlaces);
  return {
    title: t('chooseTitle'),
    description: t('chooseDescription'),
    alternates: await pageAlternates(PATH),
  };
}

function CityCard({
  city,
  mine,
  locale,
  t,
  pages,
}: {
  city: RegistryCity;
  mine: boolean;
  /** Whether this install has city pages at all: they are the service catalogue's. */
  pages: boolean;
  locale: Locale;
  t: TranslatorOf<typeof publicPlaces>;
}) {
  const state = stateName(city.stateCode);
  return (
    <li
      className={cn(
        'flex min-w-0 flex-col items-start gap-2 rounded-container border border-border p-5',
        city.status === 'planned' ? 'border-dashed' : 'bg-surface shadow-xs',
        city.status === 'live' && 'border-l-4 border-l-signal',
      )}
    >
      <h3 className="font-heading text-xl font-semibold [overflow-wrap:anywhere] text-ink">
        {pages ? (
          <Link
            href={localeHref(locale, contentPath.city(city.slug))}
            className="rounded-sm underline-offset-4 outline-none hover:text-brand-ink hover:underline focus-visible:ring-3 focus-visible:ring-focus-ring"
          >
            {city.name}
          </Link>
        ) : (
          city.name
        )}
      </h3>
      <p className="text-sm text-ink-muted">{state}</p>
      {city.status === 'live' ? (
        mine ? (
          <p>
            <Badge tone="brand">{t('yourCity')}</Badge>
          </p>
        ) : (
          <form action={chooseCity} className="mt-auto pt-1">
            <input type="hidden" name="city" value={city.slug} />
            <button type="submit" className={cta('outline', 'sm')}>
              {t('choose', { city: city.name })}
            </button>
          </form>
        )
      ) : (
        <p className="text-sm text-ink-muted">
          {city.status === 'paused' ? t('paused') : t('comingSoon')}
        </p>
      )}
    </li>
  );
}

export default async function CitiesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [pages, search, registry, jar, locale, t] = await Promise.all([
    partOn('catalogue.services'),
    searchParams,
    registryCities(),
    cookies(),
    getLocale(),
    getT(publicPlaces),
  ]);
  const current = cityInCookie(jar.get(PLACE_COOKIE)?.value);
  const { working, soon } = chooserGroups(registry ?? []);
  const isMine = (c: RegistryCity) => current !== null && sameCity(c.name, current);
  return (
    <PageFrame
      siteUrl={siteUrl()}
      crumbs={[{ name: t('cities'), path: PATH }]}
      eyebrow={current ? t('yourCityIs', { city: current }) : t('whereWeWork')}
      title={t('chooseTitle')}
      lede={t('chooseLede')}
    >
      <div data-ds className="flex flex-col gap-12">
        {param(search, 'choice') === 'unknown' ? (
          <Alert tone="danger">{t('unknownChoice')}</Alert>
        ) : null}
        {registry === null ? (
          <Alert tone="warning">{t('registryDown')}</Alert>
        ) : (
          <>
            <section aria-labelledby="cities-now">
              <SectionHead id="cities-now" title={t('whereWeWork')} />
              <ul className={CARDS}>
                {working.map((city) => (
                  <CityCard
                    key={city.slug}
                    city={city}
                    mine={isMine(city)}
                    locale={locale}
                    t={t}
                    pages={pages}
                  />
                ))}
              </ul>
            </section>
            {soon.length > 0 ? (
              <section aria-labelledby="cities-soon">
                <SectionHead id="cities-soon" title={t('comingSoon')} />
                <ul className={CARDS}>
                  {soon.map((city) => (
                    <CityCard
                      key={city.slug}
                      city={city}
                      mine={false}
                      locale={locale}
                      t={t}
                      pages={pages}
                    />
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </div>
    </PageFrame>
  );
}
