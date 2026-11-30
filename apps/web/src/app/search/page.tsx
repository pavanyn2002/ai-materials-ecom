// Search across the shop (docs/design/storefront.md §4, SF8; search.md §4): the visitor's words
// with typos and synonyms (Search's), brands with counts, and the categories of what was found, to
// narrow into one with its own filters. In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Filters,
  Pager,
  RESULTS,
  RESULTS_MAIN,
  ResultHead,
  SearchBox,
} from '../../components/storefront/browse';
import {
  PillNav,
  ShopEmpty,
  ShopHead,
  ShopNote,
  ShopNotice,
} from '../../components/storefront/shop-ds';
import { CardGrid } from '../../components/storefront/product-card';
import { SearchDraft } from '../../components/storefront/search-draft';
import { SponsoredResults } from '../../components/storefront/sponsored';
import { SHOP_CRUMB, ShopFrame } from '../../components/storefront/shop-frame';
import { accountBuyerExtras } from '../../i18n/messages/account-buyer-extras';
import { discoverSearch } from '../../i18n/messages/discover-search';
import { localeHref } from '../../i18n/routing';
import { getLocale, getT } from '../../i18n/server';
import { siteUrl } from '../../lib/content';
import type { Search } from '../../lib/site';
import { searched } from '../../lib/storefront/analytics';
import { treeIndex } from '../../lib/storefront/catalogue';
import {
  authorisedBadges,
  dispatchWindows,
  search,
  sponsored,
  tree,
} from '../../lib/storefront/data';
import { badgeText } from '../../lib/account/material-proof';
import { categoryPath } from '../../lib/storefront/paths';
import {
  filterCount,
  hitCard,
  hitCategories,
  searchRequest,
  type SearchAnswer,
} from '../../lib/storefront/search';
import { report } from '../../lib/storefront/report';
import { listedSignal } from '../../lib/storefront/signals';
import { track } from '../../lib/storefront/track';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(discoverSearch);
  return {
    title: t('metaTitle'),
    // Result pages are many and thin; the categories are what search engines should list.
    robots: { index: false, follow: true },
  };
}

const PATH = '/search';

export default async function SearchPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [locale, t, tl] = await Promise.all([
    getLocale(),
    getT(discoverSearch),
    getT(accountBuyerExtras),
  ]);
  const request = searchRequest(await searchParams);
  const asked = request.q !== '' || filterCount(request) > 0;
  const [answer, categories, windows, ads] = await Promise.all([
    asked ? search(request) : Promise.resolve<SearchAnswer | null>(null),
    tree(),
    dispatchWindows(),
    // Labelled and apart from the results, at most two (sponsored-placement.md A1).
    asked ? sponsored(request, 'search') : [],
  ]);
  if (answer?.ok) {
    await report(
      listedSignal(
        answer.result.hits.map((hit) => hit.id),
        true,
      ),
    );
    await track(
      searched({
        category: null,
        hasWords: request.q !== '',
        filters: filterCount(request),
        results: answer.result.total,
      }),
    );
  }
  // material-proof.md P7 (TP-06): each card's authorised-seller badge, read live; none if down.
  const badges = answer?.ok
    ? await authorisedBadges(answer.result.hits.map((hit) => hit.id))
    : new Map<string, 'distributor' | 'dealer'>();
  const roots = categories ? treeIndex(categories).roots : [];
  const narrow = answer?.ok ? hitCategories(answer.result.hits) : [];
  return (
    <ShopFrame siteUrl={siteUrl()} crumbs={[SHOP_CRUMB, { name: t('crumb'), path: PATH }]}>
      <div data-ds className="flex min-w-0 flex-col gap-6 sm:gap-8">
        <ShopHead eyebrow={t('eyebrow')} title={request.q ? `“${request.q}”` : t('metaTitle')}>
          <SearchBox value={request.q} />
          {/* TD-20: a sentence drafted into filters the catalogue has, for the shopper to apply. */}
          <SearchDraft />
          {/* A whole page load, not Next's client-side one: the camera is allowed by that page's
              own Permissions-Policy, which a document takes only when it loads (pwa.md A7). */}
          <ShopNote>
            {t.rich('photoLink', { link: (chunks) => <a href="/search/photo">{chunks}</a> })}
          </ShopNote>
        </ShopHead>
        {answer === null ? (
          <ShopNote>{t('help')}</ShopNote>
        ) : !answer.ok ? (
          <ShopNotice role="status">{t('unavailable')}</ShopNotice>
        ) : (
          <div className={RESULTS}>
            <Filters
              path={PATH}
              request={request}
              result={answer.result}
              dispatchWindows={windows}
            />
            <div className={RESULTS_MAIN}>
              <ResultHead path={PATH} request={request} result={answer.result} />
              {narrow.length > 1 ? (
                <PillNav
                  label={t('narrow')}
                  links={narrow.map((c) => ({
                    key: c.slug,
                    href: localeHref(
                      locale,
                      `${categoryPath(c.slug)}?${new URLSearchParams({ q: request.q }).toString()}`,
                    ),
                    label: c.name,
                  }))}
                />
              ) : null}
              <SponsoredResults hits={ads} />
              {answer.result.hits.length > 0 ? (
                <CardGrid
                  cards={answer.result.hits.map((hit) => {
                    const role = badges.get(hit.id);
                    return {
                      ...hitCard(hit, locale),
                      badge: role ? badgeText(role, locale) : null,
                    };
                  })}
                  label={t('results')}
                  locale={locale}
                />
              ) : (
                <ShopEmpty>
                  {t('nothing', { q: request.q })}{' '}
                  {/* buyer-extras.md DL11 (FG-13): ask for what the catalogue lacks. */}
                  {tl.rich('searchAsk', {
                    link: (chunks) => <Link href="/account/product-requests">{chunks}</Link>,
                  })}
                </ShopEmpty>
              )}
              <Pager path={PATH} request={request} result={answer.result} />
            </div>
          </div>
        )}
        {(answer === null || !answer.ok || answer.result.hits.length === 0) && roots.length > 0 ? (
          <PillNav
            label={t('categories')}
            links={roots.map((root) => ({
              key: root.id,
              href: localeHref(locale, categoryPath(root.slug)),
              label: root.name,
            }))}
          />
        ) : null}
      </div>
    </ShopFrame>
  );
}
