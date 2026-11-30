// The guest's board (docs/design/storefront.md §9 Q3, SF7): what a visitor saved on this device,
// read from Catalogue as it is now, until they sign in and it moves into their account. Signed-in
// customers have their boards in the account. Its products can be seen in a room
// (room-visualiser.md §1). Complete the look for what is on it streams in
// below (recommendations.md §1). In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { removeFromGuestBoard } from '../actions/storefront';
import { AccountHead, AccountPage, Notice } from '../../components/account/ds';
import { TEXT_LINK } from '../../components/ds/styles';
import {
  BOARD_GRID,
  LINK_BUTTON,
  TILE,
  TILE_META,
  TILE_TITLE,
  srOnly,
} from '../../components/storefront/shop-ds';
import { ProductImage } from '../../components/storefront/product-card';
import { RecommendationRails } from '../../components/storefront/recommendations';
import { SHOP_CRUMB, ShopFrame } from '../../components/storefront/shop-frame';
import { VisualiserLauncher } from '../../components/storefront/visualiser-launcher';
import { discoverBoards } from '../../i18n/messages/discover-boards';
import { localeHref } from '../../i18n/routing';
import { getLocale, getT } from '../../i18n/server';
import { signInPath } from '../../lib/account/paths';
import { siteUrl } from '../../lib/content';
import { param, type Search } from '../../lib/site';
import { boardNotice, MAX_GUEST_ITEMS } from '../../lib/storefront/boards';
import { variantLabel } from '../../lib/storefront/catalogue';
import {
  guestBoard,
  products,
  sessionCookie,
  visualiserRooms,
  visualiserTextures,
} from '../../lib/storefront/data';
import { productPath } from '../../lib/storefront/paths';
import { askedOf } from '../../lib/visualiser/scene';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(discoverBoards);
  return { title: t('metaTitle'), robots: { index: false } };
}

export default async function GuestBoardPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [locale, t] = await Promise.all([getLocale(), getT(discoverBoards)]);
  if (await sessionCookie()) redirect('/account/boards');
  const [board, query] = await Promise.all([guestBoard(), searchParams]);
  const items = board?.items ?? [];
  const [found, rooms, looks] = await Promise.all([
    products(items.map((i) => i.slug)),
    visualiserRooms(),
    visualiserTextures(items.map((i) => i.slug)),
  ]);
  const notice = boardNotice(param(query, 'board'), locale);
  return (
    <ShopFrame siteUrl={siteUrl()} crumbs={[SHOP_CRUMB, { name: t('metaTitle'), path: '/boards' }]}>
      <AccountPage>
        <AccountHead
          eyebrow={t('eyebrow')}
          title={t('metaTitle')}
          lede={t.rich('lede', {
            max: MAX_GUEST_ITEMS,
            link: (chunks) => (
              <Link href={signInPath('/account/boards')} className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        />
        {notice ? <Notice tone="info">{notice}</Notice> : null}
        {items.length === 0 ? (
          <p
            data-ds
            className="rounded-container border border-dashed border-border bg-surface p-6 text-sm leading-relaxed text-ink-muted sm:p-8"
          >
            {t.rich('empty', {
              link: (chunks) => (
                <Link href={localeHref(locale, '/products')} className={TEXT_LINK}>
                  {chunks}
                </Link>
              ),
            })}
          </p>
        ) : (
          <ul data-ds className={BOARD_GRID} aria-label={t('saved')}>
            {items.map((item, index) => {
              const p = found.get(item.slug);
              const variant =
                p && item.sku ? p.variants.find((v) => v.sku === item.sku) : undefined;
              return (
                <li key={`${item.slug}~${item.sku ?? ''}`} className={TILE}>
                  {p ? (
                    <Link
                      href={localeHref(locale, productPath(item.slug, { sku: item.sku }))}
                      className="flex flex-col gap-2 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-focus-ring"
                    >
                      <ProductImage
                        image={p.images[0] ?? null}
                        alt=""
                        sizes="(min-width: 40rem) 16rem, 46vw"
                        fallbackIndex={index}
                        locale={locale}
                      />
                      <span className={TILE_TITLE}>{p.title}</span>
                      <span className={TILE_META}>
                        {variant
                          ? variantLabel(p, variant, locale)
                          : (p.path.at(-1)?.name ?? p.brand)}
                      </span>
                    </Link>
                  ) : (
                    <p className={TILE_META}>{t('gone')}</p>
                  )}
                  <form action={removeFromGuestBoard} className="mt-auto">
                    <input type="hidden" name="productSlug" value={item.slug} />
                    <input type="hidden" name="sku" value={item.sku ?? ''} />
                    <button type="submit" className={LINK_BUTTON}>
                      {t.rich('remove', { title: p?.title ?? item.slug, hidden: srOnly })}
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
        <VisualiserLauncher
          scenes={rooms}
          products={looks}
          current={null}
          asked={askedOf(items)}
          boards={null}
          returnTo="/boards"
        />
        <Suspense fallback={null}>
          <RecommendationRails
            productIds={[...found.values()].flatMap((p) => (p ? [p.id] : []))}
            kinds={['look']}
          />
        </Suspense>
      </AccountPage>
    </ShopFrame>
  );
}
