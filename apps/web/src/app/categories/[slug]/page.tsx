// A category (docs/design/storefront.md §4, SF8): its products from Search with the category's own
// facets and brands and their counts, subcategories to go deeper, and pages of 24. When Search is
// down, Catalogue's own list stands in without filters (§7). Above the results on its first page,
// the collections Ops placed on it (marketplace-operations.md M3), by the visitor's style when they
// took the quiz (style-quiz.md ST5); without them, nothing. In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cta } from '../../../components/ds/styles';
import {
  Filters,
  Pager,
  PagerNav,
  RESULTS,
  RESULTS_MAIN,
  ResultHead,
  SearchBox,
} from '../../../components/storefront/browse';
import { PillNav, ShopEmpty, ShopHead, ShopNotice } from '../../../components/storefront/shop-ds';
import { PlacedCollections } from '../../../components/storefront/collections';
import { CardGrid } from '../../../components/storefront/product-card';
import { SponsoredResults } from '../../../components/storefront/sponsored';
import { SHOP_CRUMB, ShopFrame } from '../../../components/storefront/shop-frame';
import { shopCategories } from '../../../i18n/messages/shop-categories';
import { localeHref } from '../../../i18n/routing';
import { getLocale, getT, pageAlternates } from '../../../i18n/server';
import { env } from '../../../lib/config';
import { siteUrl } from '../../../lib/content';
import { param, type Search } from '../../../lib/site';
import { searched } from '../../../lib/storefront/analytics';
import { categoryList, isSlug, listCard, treeIndex } from '../../../lib/storefront/catalogue';
import { showsPlacements } from '../../../lib/storefront/collections';
import { badgeText } from '../../../lib/account/material-proof';
import {
  authorisedBadges,
  dispatchWindows,
  placedOn,
  search,
  sponsored,
  tree,
  visitorStyle,
} from '../../../lib/storefront/data';
import { categoryPath } from '../../../lib/storefront/paths';
import { filterCount, hitCard, searchRequest } from '../../../lib/storefront/search';
import { report } from '../../../lib/storefront/report';
import { byStyle } from '../../../lib/storefront/style';
import { listedSignal } from '../../../lib/storefront/signals';
import { track } from '../../../lib/storefront/track';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Search> };

async function categoryOf(slug: string) {
  if (!isSlug(slug)) notFound();
  const categories = await tree();
  if (!categories) throw new Error('the category tree is unavailable');
  const index = treeIndex(categories);
  const category = index.bySlug.get(slug);
  if (!category) notFound();
  return { category, index };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await getT(shopCategories);
  const { slug } = await params;
  const { category } = await categoryOf(slug);
  return {
    title: category.name,
    description: t('categoryDescription', { name: category.name }),
    alternates: await pageAlternates(categoryPath(slug)),
  };
}

export default async function CategoryPage({ params, searchParams }: Props) {
  const [locale, t] = await Promise.all([getLocale(), getT(shopCategories)]);
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const { category, index } = await categoryOf(slug);
  const path = categoryPath(slug);
  const request = searchRequest(query, slug);
  const placing = showsPlacements(request, param(query, 'after'));
  const [answer, placed, taste, windows, ads] = await Promise.all([
    search(request),
    placing ? placedOn(slug) : [],
    placing ? visitorStyle() : null,
    dispatchWindows(),
    // Labelled and apart from the results, at most two (sponsored-placement.md A1).
    sponsored(request, request.q ? 'search' : 'category'),
  ]);
  if (!answer.ok && answer.reason === 'not_found') notFound();
  const children = index.children(category.id);
  const crumbs = [
    SHOP_CRUMB,
    ...index.ancestry(category).map((c) => ({ name: c.name, path: categoryPath(c.slug) })),
  ];
  if (answer.ok) {
    await track(
      searched({
        category: slug,
        hasWords: request.q !== '',
        filters: filterCount(request),
        results: answer.result.total,
      }),
    );
  }
  const fallback = answer.ok
    ? null
    : await categoryList(env().CORE_API_URL, slug, param(query, 'after'));
  // material-proof.md P7 (TP-06): each card's authorised-seller badge, read live; none if down.
  const badges = answer.ok
    ? await authorisedBadges(answer.result.hits.map((hit) => hit.id))
    : new Map<string, 'distributor' | 'dealer'>();
  // Sellers' counts (A3): a search within the category counts as a search.
  await report(
    listedSignal(
      answer.ok
        ? answer.result.hits.map((hit) => hit.id)
        : (fallback?.products ?? []).map((p) => p.id),
      request.q !== '',
    ),
  );

  return (
    <ShopFrame siteUrl={siteUrl()} crumbs={crumbs}>
      <div data-ds className="flex min-w-0 flex-col gap-6 sm:gap-8">
        <ShopHead eyebrow={t('materials')} title={category.name}>
          {children.length > 0 ? (
            <PillNav
              label={t('kindsOf', { name: category.name })}
              links={children.map((child) => ({
                key: child.id,
                href: localeHref(locale, categoryPath(child.slug)),
                label: child.name,
              }))}
            />
          ) : null}
        </ShopHead>
        <SearchBox
          action={path}
          value={request.q}
          label={t('searchIn', { name: category.name.toLowerCase() })}
        />
        <PlacedCollections collections={byStyle(placed, taste)} category={category.name} />
        {answer.ok ? (
          <div className={RESULTS}>
            <Filters
              path={path}
              request={request}
              result={answer.result}
              dispatchWindows={windows}
            />
            <div className={RESULTS_MAIN}>
              <ResultHead path={path} request={request} result={answer.result} />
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
                  label={category.name}
                  locale={locale}
                />
              ) : (
                <ShopEmpty>
                  {t.rich('nothingMatches', {
                    name: category.name.toLowerCase(),
                    link: (chunks) => <Link href={localeHref(locale, path)}>{chunks}</Link>,
                  })}
                </ShopEmpty>
              )}
              <Pager path={path} request={request} result={answer.result} />
            </div>
          </div>
        ) : (
          <div className={RESULTS_MAIN}>
            <ShopNotice role="status">{t('searchDown', { name: category.name })}</ShopNotice>
            {fallback && fallback.products.length > 0 ? (
              <>
                <CardGrid
                  cards={fallback.products.map((card) => listCard(card, category.name))}
                  label={category.name}
                  locale={locale}
                />
                {fallback.next ? (
                  <PagerNav label={t('pages')}>
                    <span />
                    <Link
                      href={localeHref(locale, `${path}?after=${fallback.next}`)}
                      rel="next"
                      className={cta('outline', 'md')}
                    >
                      {t('more')}
                    </Link>
                  </PagerNav>
                ) : null}
              </>
            ) : (
              <ShopEmpty>
                {fallback ? t('nothingOnSale', { name: category.name }) : t('listUnavailable')}
              </ShopEmpty>
            )}
          </div>
        )}
      </div>
    </ShopFrame>
  );
}
