// Collections as the shop shows them (docs/design/marketplace-operations.md M3, §9 Q1) in the
// site's look (TF-UI-40): a shelf of a collection's first swatch tiles with a link to see it all,
// in the homepage's band and above a category's results; and the collection's own page, every
// product as the shop's cards. On a phone a shelf scrolls sideways, a card and a half in view.
// Shelves sit below the fold or beside the results, so their images are lazy (SF10).
// `data-slot="shelf-title"` is a shelf's stable hook.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { discoverCollections } from '../../i18n/messages/discover-collections';
import { requestLocale, serverHref, serverT } from '../../i18n/server';
import { listCard } from '../../lib/storefront/catalogue';
import { bandCards, productCountText, type Collection } from '../../lib/storefront/collections';
import { collectionPath } from '../../lib/storefront/paths';
import { STYLE_PATH } from '../../lib/storefront/style';
import { Section, SectionHead } from '../public/sections';
import { ShopEmpty, ShopHead } from './shop-ds';
import { CardGrid, ProductCard } from './product-card';

/** A shelf's cards: sideways on a phone, a row of three or four from a tablet. */
// i18n-ignore: class names
export const SHELF_CARDS =
  'relative grid snap-x snap-mandatory auto-cols-[minmax(10rem,46%)] grid-flow-col gap-3 overflow-x-auto pb-2 sm:auto-cols-auto sm:grid-flow-row sm:grid-cols-3 sm:gap-4 sm:overflow-visible sm:pb-0 lg:grid-cols-4';

/** A shelf's head: its title (Poppins), its words, and a way to see all of it. */
export function ShelfHead({
  id,
  heading: Heading,
  title,
  text,
  more,
}: {
  id: string;
  heading: 'h2' | 'h3';
  title: ReactNode;
  text?: ReactNode;
  more?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
      <div className="flex min-w-0 flex-col gap-1">
        <Heading
          id={id}
          data-slot="shelf-title"
          className="font-heading text-xl font-semibold tracking-tight text-ink sm:text-2xl"
        >
          {title}
        </Heading>
        {text ? (
          <p data-slot="shelf-text" className="max-w-2xl text-sm leading-relaxed text-ink-muted">
            {text}
          </p>
        ) : null}
      </div>
      {more ? <div className="shrink-0">{more}</div> : null}
    </header>
  );
}

/** One collection as a shelf: its title and words, its first few cards, and "See all". */
export function CollectionShelf({
  collection,
  heading: Heading = 'h3',
  limit,
  className,
}: {
  collection: Collection;
  /** The shelf's heading level under its page's: h3 in a homepage band, h2 on a category page. */
  heading?: 'h2' | 'h3';
  limit?: number;
  className?: string;
}) {
  const t = serverT(discoverCollections);
  const locale = requestLocale();
  const id = `collection-${collection.slug}`;
  const href = serverHref(collectionPath(collection.slug));
  const count = productCountText(collection.products.length, locale);
  return (
    <article
      data-ds
      data-slot="collection-shelf"
      className={cn('flex min-w-0 flex-col gap-4', className)}
      aria-labelledby={id}
    >
      <ShelfHead
        id={id}
        heading={Heading}
        title={collection.title}
        text={collection.description || null}
        more={
          <Link
            href={href}
            className="inline-flex min-h-10 items-center gap-1 rounded-sm text-sm font-semibold text-brand-ink underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-focus-ring"
            aria-label={t('seeAllLabel', { count, title: collection.title })}
          >
            {t('seeAll', { count })}
            <span aria-hidden="true"> →</span>
          </Link>
        }
      />
      <ul className={SHELF_CARDS}>
        {bandCards(collection, limit).map((card, index) => (
          <li key={card.href} className="min-w-0 snap-start">
            <ProductCard card={card} index={index} locale={locale} />
          </li>
        ))}
      </ul>
    </article>
  );
}

/**
 * The homepage's band of the collections the CMS features; nothing when none is live. It leads to
 * the style quiz, or says the order follows the visitor's style when it does (style-quiz.md §1).
 */
export function CollectionsBand({
  collections,
  styled = false,
}: {
  collections: readonly Collection[];
  styled?: boolean;
}) {
  const t = serverT(discoverCollections);
  if (collections.length === 0) return null;
  const styleLink = (chunks: ReactNode) => (
    <Link
      href={serverHref(STYLE_PATH)}
      className="font-semibold text-brand-ink underline underline-offset-4 hover:no-underline"
    >
      {chunks}
    </Link>
  );
  return (
    <Section id="collections" aria-labelledby="home-collections">
      <SectionHead
        id="home-collections"
        eyebrow={t('bandEyebrow')}
        title={t('bandTitle')}
        lede={
          styled ? t.rich('styled', { link: styleLink }) : t.rich('unstyled', { link: styleLink })
        }
      />
      <div className="flex flex-col gap-12">
        {collections.map((collection) => (
          <CollectionShelf key={collection.slug} collection={collection} heading="h3" />
        ))}
      </div>
    </Section>
  );
}

/** The collections Ops placed on a category, above its results; nothing when there are none. */
export function PlacedCollections({
  collections,
  category,
}: {
  collections: readonly Collection[];
  category: string;
}) {
  const t = serverT(discoverCollections);
  if (collections.length === 0) return null;
  return (
    <section
      data-ds
      className="flex min-w-0 flex-col gap-10 rounded-3xl border border-border bg-surface p-5 shadow-sm sm:p-6"
      aria-label={t('inCategory', { category })}
    >
      {collections.map((collection) => (
        <CollectionShelf key={collection.slug} collection={collection} heading="h2" />
      ))}
    </section>
  );
}

/** A collection's own page: its title and words, then every product on sale in it. */
export function CollectionView({ collection }: { collection: Collection }) {
  const t = serverT(discoverCollections);
  const locale = requestLocale();
  const count = collection.products.length;
  const eyebrow =
    count > 0 ? t('eyebrowCount', { count: productCountText(count, locale) }) : t('eyebrow');
  return (
    <>
      <ShopHead eyebrow={eyebrow} title={collection.title} lede={collection.description || null} />
      {count > 0 ? (
        <CardGrid
          cards={collection.products.map((card) => listCard(card))}
          label={collection.title}
          locale={locale}
        />
      ) : (
        <ShopEmpty>
          {t.rich('empty', {
            link: (chunks) => <Link href={serverHref('/products')}>{chunks}</Link>,
          })}
        </ShopEmpty>
      )}
    </>
  );
}
