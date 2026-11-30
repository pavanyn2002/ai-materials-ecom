// In-stock alternatives (docs/design/alternatives.md §1, §3, A4): interchangeable products offered
// now at the visitor's place and quantity, as small cards with the price with GST per unit and when
// it arrives. On the product page each links to its product at the same quantity; in the cart each
// has a "Swap" form that replaces the line, without scripts. In the site's look (TF-UI-40): a row
// of small white cards, the photo a square beside the words; `data-slot="alternative"` is a
// card's stable hook. Each part is its own `data-ds` root, wherever it sits.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { swapCartLine } from '../../app/actions/cart';
import { discoverShelves } from '../../i18n/messages/discover-shelves';
import { requestLocale, serverHref, serverT } from '../../i18n/server';
import type { AlternativeCard } from '../../lib/storefront/alternatives';
import { cta } from '../ds/styles';
import { NOTE } from './shop-ds';
import { ProductImage } from './product-card';

/** A card's link: the photo beside the words, the whole of it one target. */
// i18n-ignore: class names
const TILE_LINK =
  'flex min-w-0 flex-1 items-start gap-3 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-focus-ring';

/** The small white card around a tile. */
// i18n-ignore: class names
const TILE_CARD = 'min-w-0 rounded-xl border border-border bg-surface p-3 shadow-xs';

function Tile({ card, index }: { card: AlternativeCard; index: number }) {
  const t = serverT(discoverShelves);
  return (
    <>
      <ProductImage
        image={card.image}
        alt=""
        sizes="6rem"
        fallbackIndex={index}
        locale={requestLocale()}
        className="aspect-square w-16 shrink-0 rounded-lg"
      />
      <span className="flex min-w-0 flex-col gap-0.5 text-sm">
        <span className="font-semibold [overflow-wrap:anywhere] text-ink">{card.title}</span>
        {card.brand ? <span className="text-xs text-ink-muted">{card.brand}</span> : null}
        <span className="font-semibold text-ink tabular-nums">
          {card.price}{' '}
          <span data-slot="alt-tax" className="text-xs font-normal text-ink-muted">
            {t('inclGst')}
          </span>
        </span>
        {card.delivered ? <span className="text-xs text-ink-muted">{card.delivered}</span> : null}
        <span className="text-xs font-medium text-success-fg">{card.delivery}</span>
      </span>
    </>
  );
}

/** The product page's section; nothing when there are none. */
export function Alternatives({
  cards,
  where,
}: {
  cards: readonly AlternativeCard[];
  /** "560038, Bengaluru". */
  where: string;
}) {
  const t = serverT(discoverShelves);
  if (cards.length === 0) return null;
  return (
    <section
      data-ds
      className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-surface-sunken p-5"
      aria-labelledby="alternatives-title"
    >
      <h2 id="alternatives-title" className="font-heading text-base font-semibold text-ink">
        {t('alternativesTitle')}
      </h2>
      <p className={NOTE}>{t('alternativesLede', { where })}</p>
      <ul className="grid grid-cols-1 gap-2">
        {cards.map((card, index) => (
          <li key={card.variantId} className={TILE_CARD}>
            <Link
              data-slot="alternative"
              href={serverHref(card.href)}
              className={cn(TILE_LINK, 'hover:text-brand-ink')}
            >
              <Tile card={card} index={index} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A cart line's alternatives, each with a swap at the line's quantity; nothing when none. */
export function SwapChoices({
  line,
  cards,
}: {
  line: { variantId: string; title: string; quantity: number };
  cards: readonly AlternativeCard[];
}) {
  const t = serverT(discoverShelves);
  if (cards.length === 0) return null;
  return (
    <div data-ds data-slot="swap-choices" className="flex min-w-0 flex-col gap-2">
      <p className="text-sm font-semibold text-ink">{t('alternativesTitle')}</p>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {cards.map((card, index) => (
          <li
            key={card.variantId}
            data-slot="alternative"
            className={cn(TILE_CARD, 'flex flex-col gap-3 sm:flex-row sm:items-center')}
          >
            <Link href={serverHref(card.href)} className={TILE_LINK}>
              <Tile card={card} index={index} />
            </Link>
            <form action={swapCartLine} className="shrink-0">
              <input type="hidden" name="fromVariantId" value={line.variantId} />
              <input type="hidden" name="productSlug" value={card.slug} />
              <input type="hidden" name="variantId" value={card.variantId} />
              <input type="hidden" name="offerId" value={card.offerId} />
              <input type="hidden" name="quantity" value={line.quantity} />
              <button
                type="submit"
                className={cta('outline', 'md')}
                aria-label={t('swapLabel', { line: line.title, card: card.title })}
              >
                {t('swap')}
              </button>
            </form>
          </li>
        ))}
      </ul>
    </div>
  );
}
