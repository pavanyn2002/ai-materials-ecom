// The shop's swatch tile (ui-direction.md §2) in the site's look (TF-UI-40): a product card leads
// with a true-to-texture crop at a fixed 4:5, so nothing shifts as images load, then the category,
// the title (Poppins), the brand, and from Search's offer facts the price with GST and whether it
// ships (storefront-gaps.md G1). Images come from Media's variants (320 and 1280 WebP) with
// explicit sizes; a product without a photo shows a drawn material and says so. Bundled for the
// browser too (a client component's import), so the page's language comes in as `locale` (R3-02,
// docs/design/i18n.md §4). `data-slot`s are the cards' stable hooks.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { translator, type Locale } from '../../i18n/catalogue';
import { shopFrame } from '../../i18n/messages/shop-frame';
import { localeHref } from '../../i18n/routing';
import type { Image } from '../../lib/storefront/catalogue';
import { MATERIALS, Swatch } from '../showroom';
import { SHOP_GRID } from './shop-ds';

/** Widths of Media's variants (media.md: thumb 320, medium 1280). */
const THUMB = 320;
const MEDIUM = 1280;

/** The card: white, rounded, lifting a little under the pointer. */
// i18n-ignore: class names
export const CARD =
  'group flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface text-ink shadow-sm transition-shadow outline-none hover:shadow-lg focus-visible:ring-3 focus-visible:ring-focus-ring motion-reduce:transition-none';

/** The card's photo: flush with its edges, settling in a little under the pointer. */
// i18n-ignore: class names
const CARD_PHOTO =
  'rounded-none transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100';

export function ProductImage({
  image,
  alt,
  sizes,
  priority = false,
  eager = false,
  fallbackIndex = 0,
  locale,
  className,
}: {
  image: Image | null;
  alt: string;
  sizes: string;
  /** The page's language, for the note on a product without a photo. */
  locale: Locale;
  /** The page's largest image: eager and fetched first (SF10). Only one per page. */
  priority?: boolean;
  /** Above the fold but not the largest: eager without priority. */
  eager?: boolean;
  fallbackIndex?: number;
  /** Utilities that change its frame (a square thumbnail, no rounding): they win a conflict. */
  className?: string;
}) {
  if (!image) {
    return (
      <span
        data-slot="no-photo"
        className={cn(
          'relative block aspect-[4/5] w-full overflow-hidden rounded-xl bg-surface-sunken [&>.swatch]:block [&>.swatch]:size-full [&>.swatch]:opacity-55',
          className,
        )}
      >
        <Swatch material={MATERIALS[fallbackIndex % MATERIALS.length]!} />
        <span className="absolute inset-x-3 bottom-3 text-xs font-semibold text-ink">
          {translator(locale, shopFrame)('noPhoto')}
        </span>
      </span>
    );
  }
  const srcSet = [
    image.thumb ? `${image.thumb} ${THUMB}w` : null,
    image.medium ? `${image.medium} ${MEDIUM}w` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <img
      className={cn(
        'block aspect-[4/5] h-auto w-full rounded-xl bg-surface-sunken object-cover',
        className,
      )}
      src={image.medium ?? image.thumb ?? image.url}
      {...(srcSet ? { srcSet, sizes } : {})}
      alt={alt}
      width={THUMB * 2}
      height={(THUMB * 2 * 5) / 4}
      loading={priority || eager ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      {...(priority ? { fetchPriority: 'high' as const } : {})}
    />
  );
}

export interface CardData {
  href: string;
  title: string;
  brand: string;
  category?: string | null;
  image: Image | null;
  /** "₹1,180", with GST: the cheapest variant's buy-box price; absent when not known. */
  price?: string | null;
  /** "Out of stock" or "Ships in 3 days"; absent when not known. */
  stock?: string | null;
  inStock?: boolean;
  /** "Sold by an authorised dealer" (material-proof.md P7); absent without a badge. */
  badge?: string | null;
}

/**
 * The card's words under its photo: the category (or the sponsor label), the title, the brand,
 * the price with GST and the stock in words (red when out, green when it ships).
 */
export function CardFace({
  card,
  label,
  locale,
}: {
  card: Omit<CardData, 'href' | 'image'>;
  /** Above the title in place of the category ("Sponsored"). */
  label?: ReactNode;
  locale: Locale;
}) {
  const t = translator(locale, shopFrame);
  return (
    <span className="flex flex-1 flex-col gap-1 p-3 sm:p-4">
      {label ??
        (card.category ? (
          <span className="truncate text-xs font-medium text-ink-muted">{card.category}</span>
        ) : null)}
      <span
        data-slot="card-title"
        className="line-clamp-2 font-heading text-sm leading-snug font-semibold [overflow-wrap:anywhere] text-ink sm:text-base"
      >
        {card.title}
      </span>
      {card.brand ? <span className="truncate text-xs text-ink-muted">{card.brand}</span> : null}
      {card.badge ? (
        <span data-slot="card-authorised" className="text-xs font-medium text-success-fg">
          {card.badge}
        </span>
      ) : null}
      {card.price ? (
        <span
          data-slot="card-price"
          className="mt-auto pt-2 text-base font-bold text-ink tabular-nums sm:text-lg"
        >
          {card.price}{' '}
          <span data-slot="card-tax" className="text-xs font-normal text-ink-muted">
            {t('inclGst')}
          </span>
        </span>
      ) : null}
      {card.stock ? (
        <span
          data-slot="card-stock"
          data-out={card.inStock === false ? 'true' : undefined}
          className={cn(
            'text-xs font-medium',
            card.price ? '' : 'mt-auto pt-2',
            card.inStock === false ? 'text-danger-fg' : 'text-success-fg',
          )}
        >
          {card.stock}
        </span>
      ) : null}
    </span>
  );
}

export function ProductCard({
  card,
  index = 0,
  eager = false,
  locale,
}: {
  card: CardData;
  index?: number;
  eager?: boolean;
  locale: Locale;
}) {
  return (
    <Link data-ds data-slot="product-card" href={localeHref(locale, card.href)} className={CARD}>
      <span className="block overflow-hidden bg-surface-sunken">
        <ProductImage
          image={card.image}
          alt=""
          sizes="(min-width: 75rem) 18rem, (min-width: 40rem) 30vw, 46vw"
          eager={eager}
          fallbackIndex={index}
          locale={locale}
          className={CARD_PHOTO}
        />
      </span>
      <CardFace card={card} locale={locale} />
    </Link>
  );
}

/** A grid of cards; the first row is eager (above the fold on a phone and a laptop). */
export function CardGrid({
  cards,
  label,
  locale,
}: {
  cards: readonly CardData[];
  label: string;
  locale: Locale;
}) {
  return (
    <ul data-ds data-slot="product-grid" className={SHOP_GRID} aria-label={label}>
      {cards.map((card, index) => (
        <li key={card.href} className="min-w-0">
          <ProductCard card={card} index={index} eager={index < 2} locale={locale} />
        </li>
      ))}
    </ul>
  );
}
