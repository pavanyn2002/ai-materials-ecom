// The trade section (docs/design/trade-events.md §3): what a trade account gives and the way in
// (`/account/trade`), then the events Ops publish, upcoming soonest first and past ones folded
// away. With the CMS down, the offer still shows (§5). In the site's look (TF-UI-40).
import { Disclosure } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageFrame } from '../../components/page-frame';
import { cta, Eyebrow } from '../../components/public/sections';
import { Checklist, OfferCard } from '../../components/public/page-parts';
import { TRADE_PAGE } from '../../lib/account/referral-code';
import { runtimeBrand } from '../../lib/brand';
import { cms, siteUrl } from '../../lib/content';
import {
  EVENTS_COLLECTION,
  eventPath,
  eventPlace,
  eventTime,
  kindLabel,
  splitEvents,
  TRADE_SECTION,
  type TradeEvent,
} from '../../lib/trade-events';
import { tradePublic } from '../../i18n/messages/trade-public';
import { localeHref } from '../../i18n/routing';
import {
  getLocale,
  getT,
  pageAlternates,
  requestLocale,
  serverHref,
  serverT,
} from '../../i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const [brand, t] = await Promise.all([runtimeBrand(), getT(tradePublic)]);
  const title = t('metaTitle', { brand: brand.names.product });
  const description = t('metaDescription');
  const alternates = await pageAlternates(TRADE_SECTION);
  return {
    title: { absolute: title },
    description,
    alternates,
    openGraph: { title, description, url: alternates.canonical, siteName: brand.names.product },
  };
}

function EventList({ events }: { events: readonly TradeEvent[] }) {
  const t = serverT(tradePublic);
  const locale = requestLocale();
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {events.map((e) => (
        <li
          key={e.slug}
          className="relative flex min-w-0 flex-col items-start gap-3 rounded-2xl border border-border bg-surface p-5 shadow-sm transition-shadow focus-within:shadow-md hover:shadow-md motion-reduce:transition-none"
        >
          <Eyebrow tone="brand">
            {kindLabel(e.kind, locale)}
            {e.audience === 'trade' ? ` · ${t('forTrade')}` : ''}
          </Eyebrow>
          <h3 className="font-heading text-lg font-semibold [overflow-wrap:anywhere] text-ink">
            <Link
              href={serverHref(eventPath(e.slug))}
              className="rounded-sm outline-none after:absolute after:inset-0 after:rounded-2xl hover:underline focus-visible:ring-3 focus-visible:ring-focus-ring"
            >
              {e.title}
            </Link>
          </h3>
          <p className="text-sm font-medium text-ink">
            <time dateTime={e.startsAt}>{eventTime(e.startsAt)}</time> · {eventPlace(e, locale)}
          </p>
          <p className="text-sm leading-relaxed text-ink-muted">{e.summary}</p>
        </li>
      ))}
    </ul>
  );
}

export default async function TradePage() {
  const [brand, locale, t] = await Promise.all([runtimeBrand(), getLocale(), getT(tradePublic)]);
  // The CMS down: the offer without events (§5).
  const events = await cms()
    .all<TradeEvent>(EVENTS_COLLECTION, 200)
    .catch(() => null);
  const { upcoming, past } = splitEvents(events ?? [], new Date());
  return (
    <PageFrame
      siteUrl={siteUrl()}
      crumbs={[{ name: t('crumb'), path: TRADE_SECTION }]}
      eyebrow={t('eyebrow')}
      title={t('title', { brand: brand.names.product })}
      lede={t('lede')}
    >
      <div className="flex min-w-0 flex-col gap-12">
        <OfferCard id="trade-account" title={t('accountTitle')}>
          <Checklist items={[t('benefitPrices'), t('benefitInvoices'), t('benefitChecks')]} />
          <Link href={localeHref(locale, TRADE_PAGE)} className={cta('signal', 'lg')}>
            {t('apply')}
          </Link>
        </OfferCard>

        <section data-ds aria-labelledby="events" className="flex min-w-0 flex-col gap-6">
          <h2
            id="events"
            className="scroll-mt-24 font-heading text-2xl font-bold tracking-tight text-ink sm:text-3xl"
          >
            {t('eventsTitle')}
          </h2>
          {events === null ? (
            <p className="text-base text-ink-muted">{t('eventsFailed')}</p>
          ) : upcoming.length > 0 ? (
            <EventList events={upcoming} />
          ) : (
            <p className="text-base text-ink-muted">{t('noEvents')}</p>
          )}
          {past.length > 0 ? (
            <Disclosure summary={t('pastEvents', { n: past.length })}>
              <EventList events={past} />
            </Disclosure>
          ) : null}
        </section>
      </div>
    </PageFrame>
  );
}
