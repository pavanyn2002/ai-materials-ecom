// The overview (seller-hub.md §4.2): what is left before the seller sells, as the onboarding steps
// with the next one first; how good its listings are and what to fix first; and what is running
// low. The first viewport is the next action, not a greeting (ui-direction.md §8). In the app's
// look (TF-UI-40): the head with its figures, then quality and stock side by side from `xl`.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CODE,
  Done,
  EmptyState,
  Figures,
  HINT,
  HubHead,
  ListCard,
  Page,
  Panel,
  ROW_LINK,
  SUB_TITLE,
  TABLE,
  TableBox,
  cn,
  hubCta,
} from '../../components/ds';
import { BAND_WORD } from '../../components/meter';
import { Steps } from '../../components/steps';
import { categories, listingFacts, locations, network, offers } from '../../lib/api';
import { count, plural } from '../../lib/format';
import { onSale } from '../../lib/offers';
import { nextStep, onboardingSteps, readyToSell } from '../../lib/onboarding';
import { noticeText } from '../../lib/messages';
import { listingQuality, qualitySummary } from '../../lib/quality';
import { requireSeller } from '../../lib/session';

export const metadata: Metadata = { title: 'Overview' };

const BANDS = ['good', 'fair', 'poor'] as const;

/** Each band's colour in the spread bar. */
// i18n-ignore: class names
const BAND_FILL: Record<(typeof BANDS)[number], string> = {
  good: 'fill-success-fg',
  fair: 'fill-warning-fg',
  poor: 'fill-danger-fg',
};

/** Who fixes a listing's gap: the seller, or our catalogue team. */
// i18n-ignore: class names
const WHO = 'rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap';

type Summary = ReturnType<typeof qualitySummary>;

/** The share of each band as one bar, drawn in SVG (no inline styles). */
function Spread({ summary }: { summary: Summary }) {
  let start = 0;
  return (
    <svg
      role="img"
      aria-label={BANDS.map((b) => `${summary.bands[b]} ${BAND_WORD[b].toLowerCase()}`).join(', ')}
      viewBox="0 0 100 4"
      preserveAspectRatio="none"
      className="h-3 w-full overflow-hidden rounded-full bg-surface-sunken"
    >
      {BANDS.map((band) => {
        const width = summary.scored ? (summary.bands[band] / summary.scored) * 100 : 0;
        const x = start;
        start += width;
        return width > 0 ? (
          <rect
            key={band}
            data-band={band}
            x={x}
            y={0}
            width={width}
            height={4}
            className={BAND_FILL[band]}
          />
        ) : null;
      })}
    </svg>
  );
}

function Quality({ summary, listed }: { summary: Summary; listed: number }) {
  return (
    <Panel
      id="quality"
      title="Listing quality"
      action={
        listed > 0 ? (
          <Link href="/quality" className={ROW_LINK}>
            Every listing
          </Link>
        ) : null
      }
    >
      {summary.scored === 0 ? (
        <EmptyState
          title="Nothing listed yet"
          level={3}
          action={
            <Link className={hubCta('brand')} href="/listings/upload">
              Upload your range
            </Link>
          }
        >
          Download a category’s template, fill in your range, and upload it.
        </EmptyState>
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          <Spread summary={summary} />
          <p className={HINT}>
            {BANDS.map((b) => `${count(summary.bands[b])} ${BAND_WORD[b].toLowerCase()}`).join(
              ' · ',
            )}
            {summary.bands.off > 0 ? ` · ${count(summary.bands.off)} off sale` : ''}
          </p>
          {summary.topFixes.length > 0 ? (
            <section aria-labelledby="fixes-title" className="flex flex-col gap-2">
              <h3 id="fixes-title" className={SUB_TITLE}>
                Fix first
              </h3>
              <ul className="flex flex-col divide-y divide-border">
                {summary.topFixes.map((fix) => (
                  <li key={fix.code} className="flex items-start gap-3 py-2 text-sm text-ink">
                    <span
                      data-who={fix.who}
                      className={cn(
                        WHO,
                        fix.who === 'you'
                          ? 'bg-signal-soft text-signal-ink'
                          : 'bg-surface-sunken text-ink-muted',
                      )}
                    >
                      {fix.who === 'you' ? 'You' : 'Catalogue'}
                    </span>
                    <span>
                      {fix.fix}{' '}
                      <span className="text-ink-muted">({plural(fix.offers, 'listing')})</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <p className="text-sm text-ink">Every listing is as good as it gets.</p>
          )}
        </div>
      )}
    </Panel>
  );
}

type Offer = Awaited<ReturnType<typeof offers>>[number];

function RunningLow({ low }: { low: readonly Offer[] }) {
  return (
    <ListCard
      id="low"
      title="Running low"
      action={
        low.length > 0 ? (
          <Link href="/offers?low=1" className={ROW_LINK}>
            All running low
          </Link>
        ) : null
      }
    >
      {low.length === 0 ? (
        <p className={cn(HINT, 'px-5 py-4')}>
          Nothing is at or below its low-stock level. Set a level on an offer to hear first.
        </p>
      ) : (
        <TableBox label="Offers running low">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>Offers running low</caption>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  Product
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  Left
                </th>
              </tr>
            </thead>
            <tbody>
              {low.slice(0, 8).map((offer) => (
                <tr key={offer.id} data-tone="you">
                  <td className={TABLE.td}>
                    <Link href={`/offers/${offer.id}`} className={ROW_LINK}>
                      {offer.title || offer.sku}
                    </Link>
                    <span className={cn(HINT, 'block')}>
                      <code className={CODE}>{offer.sku}</code> · {offer.locationCode ?? offer.city}
                    </span>
                  </td>
                  <td className={cn(TABLE.td, TABLE.num)}>
                    {count(offer.stock.available ?? 0)}
                    <span className={cn(HINT, 'block')}>
                      at {count(offer.lowStockThreshold ?? 0)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
    </ListCard>
  );
}

type Search = Promise<Record<string, string | undefined>>;

export default async function OverviewPage({ searchParams }: { searchParams: Search }) {
  const seller = await requireSeller('/');
  // What brought the seller here, such as an invitation just accepted (R2-30).
  const { notice } = await searchParams;
  const [view, places, asked, listed, facts] = await Promise.all([
    network(seller),
    locations(seller),
    categories(seller),
    offers(seller),
    listingFacts(seller).catch(() => []),
  ]);
  const input = { network: view, locations: places, categories: asked };
  const steps = onboardingSteps(input);
  const next = nextStep(steps);
  const ready = readyToSell(input);
  const factsOf = new Map(facts.map((f) => [f.variantId, f]));
  const qualities = listed.map((o) => listingQuality(o, factsOf.get(o.variantId)));
  const summary = qualitySummary(qualities);
  const low = listed.filter((o) => o.lowStock);
  // An offer our team took down is off sale whatever the seller set (marketplace-operations.md M2).
  const selling = listed.filter(onSale).length;

  return (
    <Page>
      <Done text={noticeText(notice)} />
      <HubHead
        title={seller.org.name}
        lede={
          ready
            ? `You are selling: ${plural(selling, 'offer')} on sale.`
            : next
              ? `Next: ${next.title.toLowerCase()}. ${next.detail}`
              : 'Your application is with us; we tell you here once we decide.'
        }
      />
      <Figures
        label="Your shop today"
        items={[
          { key: 'on-sale', label: 'Offers on sale', value: count(selling) },
          { key: 'low', label: 'Running low', value: count(low.length) },
          { key: 'quality', label: 'Average quality', value: summary.average ?? '—' },
        ]}
      />
      {ready ? null : (
        <Panel id="start" title="Before you sell">
          <Steps steps={steps} next={next} />
        </Panel>
      )}
      <div className="grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <Quality summary={summary} listed={listed.length} />
        <RunningLow low={low} />
      </div>
    </Page>
  );
}
