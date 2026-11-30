// Sponsored results (docs/design/sponsored-placement.md A1) in the site's look (TF-UI-40): a row of
// their own above the results, at most two, each card labelled "Sponsored" and linked through the
// click route with rel="sponsored" (a plain link: a prefetch would be a click), and a link to how
// we rank them. `data-slot="sponsored-card"` and `"sponsored-label"` are the cards' stable hooks.
import { policyPath } from '@platform/contracts/policies';
import Link from 'next/link';
import { discoverShelves } from '../../i18n/messages/discover-shelves';
import { requestLocale, serverHref, serverT } from '../../i18n/server';
import { MAX_SPONSORED, sponsoredCard, type SponsoredHit } from '../../lib/storefront/sponsored';
import { NOTE, SHOP_GRID } from './shop-ds';
import { CARD, CardFace, ProductImage } from './product-card';

const SIZES = '(min-width: 75rem) 18rem, (min-width: 40rem) 30vw, 46vw';

function SponsoredCard({ hit, index }: { hit: SponsoredHit; index: number }) {
  const t = serverT(discoverShelves);
  const locale = requestLocale();
  const card = sponsoredCard(hit, locale);
  return (
    <a data-slot="sponsored-card" href={card.href} rel="sponsored nofollow" className={CARD}>
      <span className="block overflow-hidden bg-surface-sunken">
        <ProductImage
          image={card.image}
          alt=""
          sizes={SIZES}
          fallbackIndex={index}
          locale={locale}
          className="rounded-none"
        />
      </span>
      <CardFace
        card={card}
        locale={locale}
        label={
          <span
            data-slot="sponsored-label"
            className="self-start rounded-full bg-highlight-soft px-2 py-0.5 text-xs font-semibold text-highlight-ink"
          >
            {t('sponsored')}
          </span>
        }
      />
    </a>
  );
}

export function SponsoredResults({ hits }: { hits: readonly SponsoredHit[] }) {
  const t = serverT(discoverShelves);
  const shown = hits.slice(0, MAX_SPONSORED);
  if (shown.length === 0) return null;
  return (
    <section
      data-ds
      className="flex min-w-0 flex-col gap-3 rounded-2xl border border-highlight-soft bg-surface p-4 sm:p-5"
      aria-labelledby="sponsored-title"
    >
      <h2
        id="sponsored-title"
        className="text-xs font-semibold tracking-wide text-ink-muted uppercase"
      >
        {t('sponsored')}
      </h2>
      <ul className={SHOP_GRID} aria-label={t('sponsoredResults')}>
        {shown.map((hit, index) => (
          <li key={hit.id} className="min-w-0">
            <SponsoredCard hit={hit} index={index} />
          </li>
        ))}
      </ul>
      <p className={`${NOTE} [&_a]:font-semibold [&_a]:text-brand-ink [&_a]:underline`}>
        {t.rich('sponsoredNote', {
          link: (chunks) => (
            <Link href={serverHref(`${policyPath('ranking')}#sponsored`)}>{chunks}</Link>
          ),
        })}
      </p>
    </section>
  );
}
