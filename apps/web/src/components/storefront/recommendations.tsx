// Frequently bought together and complete the look (docs/design/recommendations.md §1) in the
// site's look (TF-UI-40): a shelf of the shop's swatch tiles per rail, as collections show theirs.
// Callers render it inside <Suspense fallback={null}> below the fold, so the page streams first and
// the rails arrive after; a rail with nothing in it, or a read that fails, shows nothing (§7).
import { discoverShelves } from '../../i18n/messages/discover-shelves';
import { getLocale, getT } from '../../i18n/server';
import { listCard } from '../../lib/storefront/catalogue';
import { recommendations } from '../../lib/storefront/data';
import type { RecommendationKind } from '../../lib/storefront/recommendations';
import { SHELF_CARDS, ShelfHead } from './collections';
import { ProductCard } from './product-card';

/** Each rail's title and line, by their keys in the shelves' catalogue. */
const RAIL_TITLES = {
  together: { title: 'togetherTitle', text: 'togetherText' },
  look: { title: 'lookTitle', text: 'lookText' },
} as const satisfies Record<RecommendationKind, { title: string; text: string }>;

export async function RecommendationRails({
  productIds,
  kinds,
}: {
  productIds: readonly string[];
  kinds: readonly RecommendationKind[];
}) {
  const [found, locale, t] = await Promise.all([
    recommendations(productIds, kinds),
    getLocale(),
    getT(discoverShelves),
  ]);
  const rails = kinds.filter((kind) => found[kind].length > 0);
  if (rails.length === 0) return null;
  return (
    <div data-ds data-slot="recommendations" className="flex min-w-0 flex-col gap-12">
      {rails.map((kind) => {
        const id = `rail-${kind}`;
        return (
          <section key={kind} className="flex min-w-0 flex-col gap-4" aria-labelledby={id}>
            <ShelfHead
              id={id}
              heading="h2"
              title={t(RAIL_TITLES[kind].title)}
              text={t(RAIL_TITLES[kind].text)}
            />
            <ul className={SHELF_CARDS}>
              {found[kind].map((card, index) => (
                <li key={card.id} className="min-w-0 snap-start">
                  <ProductCard card={listCard(card)} index={index} locale={locale} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
