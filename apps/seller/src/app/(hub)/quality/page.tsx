// Listing quality (seller-hub.md §4.3, S6): every offer's score as the meter, worst first, with
// the exact fix beside it and who makes it. The seller's own fixes link to the offer; the catalogue
// team's are sent to them. In the app's look (TF-UI-40): the head with its figures, then the
// listings in a list card with the bands as filter links over the table.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CELL_SUB,
  CODE,
  EmptyState,
  Figures,
  FilterLinks,
  HINT,
  HubHead,
  ListCard,
  Page,
  ROW_LINK,
  SUMMARY_CTA,
  StateBadge,
  TABLE,
  TEXT_LINK,
  TableBox,
  cn,
  hubCta,
} from '../../../components/ds';
import { BAND_WORD, QualityFixes, QualityMeter } from '../../../components/meter';
import { listingFacts, offers } from '../../../lib/api';
import { count } from '../../../lib/format';
import { listingQuality, qualitySummary, type Band, type Quality } from '../../../lib/quality';
import { requireSeller } from '../../../lib/session';
import { runtimeBrand } from '../../../lib/brand';

export const metadata: Metadata = { title: 'Listing quality' };

type Search = Promise<Record<string, string | undefined>>;

const BANDS: Band[] = ['poor', 'fair', 'good', 'off'];
const isBand = (value: string | undefined): value is Band => BANDS.includes(value as Band);

type Scored = { offer: Awaited<ReturnType<typeof offers>>[number]; quality: Quality };

/** The first fix shown, the rest folded under "n more". */
function FixFirst({ quality }: { quality: Quality }) {
  const [first, ...rest] = quality.deductions;
  if (!first) {
    return (
      <span className={HINT}>
        {quality.score === null ? 'Withdrawn: not scored.' : 'Nothing to fix.'}
      </span>
    );
  }
  return (
    <div className="flex min-w-64 flex-col gap-1">
      <QualityFixes fixes={[first]} />
      {rest.length > 0 ? (
        <details>
          <summary className={SUMMARY_CTA}>{count(rest.length)} more</summary>
          <div className="pt-2">
            <QualityFixes fixes={rest} />
          </div>
        </details>
      ) : null}
    </div>
  );
}

function QualityTable({ shown }: { shown: readonly Scored[] }) {
  return (
    <TableBox label="Listings by quality, worst first">
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>Listings by quality, worst first</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              Listing
            </th>
            <th scope="col" className={TABLE.th}>
              Quality
            </th>
            <th scope="col" className={TABLE.th}>
              Fix first
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map(({ offer, quality }) => (
            <tr key={offer.id} data-band={quality.band}>
              <td className={TABLE.td}>
                <Link href={`/offers/${offer.id}`} className={ROW_LINK}>
                  {offer.title || offer.sku}
                </Link>
                <span className={CELL_SUB}>
                  <code className={CODE}>{offer.sku}</code> · {offer.locationCode ?? offer.city}
                </span>
                {offer.blocked ? (
                  <span className={cn(CELL_SUB, 'mt-1')}>
                    <StateBadge tone="problem">Taken down by our team</StateBadge>
                  </span>
                ) : null}
              </td>
              <td className={TABLE.td}>
                <QualityMeter score={quality.score} band={quality.band} />
              </td>
              <td className={TABLE.td}>
                <FixFirst quality={quality} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

export default async function QualityPage({ searchParams }: { searchParams: Search }) {
  const brand = await runtimeBrand();
  const params = await searchParams;
  const seller = await requireSeller('/quality');
  const [listed, facts] = await Promise.all([offers(seller), listingFacts(seller)]);
  const factsOf = new Map(facts.map((f) => [f.variantId, f]));
  const scored = listed
    .map((offer) => ({ offer, quality: listingQuality(offer, factsOf.get(offer.variantId)) }))
    .sort(
      (a, b) =>
        (a.quality.score ?? 101) - (b.quality.score ?? 101) ||
        a.offer.sku.localeCompare(b.offer.sku),
    );
  const summary = qualitySummary(scored.map((s) => s.quality));
  const band = isBand(params.band) ? params.band : undefined;
  const shown = band ? scored.filter((s) => s.quality.band === band) : scored;
  const mail = `mailto:${brand.email.supportAddress}?subject=${encodeURIComponent(
    `Catalogue fixes for ${seller.org.name}`,
  )}`;

  return (
    <Page>
      <HubHead
        title="Listing quality"
        lede={
          <>
            How good each listing is, worst first, and the exact fix. Your fixes are on the offer;
            for the product’s photos and details,{' '}
            <a href={mail} className={TEXT_LINK}>
              write to the catalogue team
            </a>
            .
          </>
        }
      />
      <Figures
        label="Your listings' quality"
        items={[
          { key: 'average', label: 'Average', value: summary.average ?? '—' },
          { key: 'poor', label: 'Poor', value: count(summary.bands.poor) },
          { key: 'good', label: 'Good', value: count(summary.bands.good) },
        ]}
      />

      {listed.length === 0 ? (
        <EmptyState
          title="Nothing to score yet"
          action={
            <Link className={hubCta('brand')} href="/listings/upload">
              Upload your range
            </Link>
          }
        >
          Each listing gets a score once you have offers.
        </EmptyState>
      ) : (
        <ListCard
          toolbar={
            <FilterLinks
              label="Show by band"
              links={[
                {
                  key: 'all',
                  href: '/quality',
                  label: `All ${count(scored.length)}`,
                  current: !band,
                },
                ...BANDS.map((b) => ({
                  key: b,
                  href: `/quality?band=${b}`,
                  label: `${BAND_WORD[b]} ${count(summary.bands[b])}`,
                  current: band === b,
                })),
              ]}
            />
          }
        >
          {shown.length === 0 ? (
            <p className={cn(HINT, 'px-5 py-4')}>No listing is in this band.</p>
          ) : (
            <QualityTable shown={shown} />
          )}
        </ListCard>
      )}
    </Page>
  );
}
