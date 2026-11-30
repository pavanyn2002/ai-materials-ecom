// A trade event (docs/design/trade-events.md §3, E1): when and where, the story, structured data
// `Event`, and the RSVP form, closed once the event has ended. In the site's look (TF-UI-40); the
// story itself stays the CMS's rich text, outside the `data-ds` root.
import { Facts } from '@brand/site-ui';
import type { Metadata } from 'next';
import { PageFrame } from '../../../../components/page-frame';
import { RsvpForm } from '../../../../components/rsvp-form';
import { runtimeBrand } from '../../../../lib/brand';
import { metadataFor, pageOr404, siteUrl } from '../../../../lib/content';
import { RichText, safeHref } from '../../../../lib/rich-text';
import { param, type Search } from '../../../../lib/site';
import { event as eventLd } from '../../../../lib/structured-data';
import {
  EVENTS_COLLECTION,
  eventPath,
  eventPlace,
  eventTime,
  hasEnded,
  kindLabel,
  TRADE_SECTION,
  type TradeEvent,
} from '../../../../lib/trade-events';
import { populated, type Media } from '../../../../lib/types';
import { tradePublic } from '../../../../i18n/messages/trade-public';
import { getLocale, getT } from '../../../../i18n/server';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Search> };
const load = (slug: string) => pageOr404<TradeEvent>(EVENTS_COLLECTION, slug, eventPath(slug));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const found = await load(slug);
  return metadataFor(found, eventPath(slug), found.summary);
}

export default async function TradeEventPage({ params, searchParams }: Props) {
  const [{ slug }, search] = await Promise.all([params, searchParams]);
  const [found, brand, locale, t] = await Promise.all([
    load(slug),
    runtimeBrand(),
    getLocale(),
    getT(tradePublic),
  ]);
  const path = eventPath(slug);
  const hero = populated<Media>(found.heroImage);
  const heroUrl = safeHref(hero?.sizes?.['hero']?.url ?? hero?.url ?? undefined);
  const ended = hasEnded(found, new Date());
  return (
    <PageFrame
      siteUrl={siteUrl()}
      crumbs={[
        { name: t('crumb'), path: TRADE_SECTION },
        { name: found.title, path },
      ]}
      structuredData={[
        eventLd(
          siteUrl(),
          {
            title: found.title,
            summary: found.summary,
            path,
            startsAt: found.startsAt,
            endsAt: found.endsAt,
            online: Boolean(found.online),
            venue: found.venue,
            city: found.city,
            image: heroUrl,
          },
          locale,
        ),
      ]}
      eyebrow={`${kindLabel(found.kind, locale)}${found.audience === 'trade' ? ` · ${t('forTrade')}` : ''}`}
      title={found.title}
      lede={found.summary}
      after={
        <RsvpForm
          brand={brand}
          slug={slug}
          title={found.title}
          status={param(search, 'rsvp')}
          closed={ended}
        />
      }
    >
      <div data-ds className="mb-10 flex max-w-4xl min-w-0 flex-col gap-6">
        {heroUrl ? (
          <img
            className="aspect-[3/2] h-auto w-full rounded-2xl object-cover shadow-sm"
            src={heroUrl}
            alt={hero?.alt ?? ''}
            width={1600}
            height={1067}
            fetchPriority="high"
          />
        ) : null}
        <div className="rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6">
          <Facts
            className="lg:grid-cols-3"
            items={[
              {
                key: 'when',
                label: t('when'),
                value: (
                  <>
                    {t.rich('fromTo', {
                      start: <time dateTime={found.startsAt}>{eventTime(found.startsAt)}</time>,
                      end: <time dateTime={found.endsAt}>{eventTime(found.endsAt)}</time>,
                    })}
                    {ended ? ` ${t('ended')}` : ''}
                  </>
                ),
              },
              { key: 'where', label: t('where'), value: eventPlace(found, locale) },
              ...(found.capacity
                ? [{ key: 'places', label: t('places'), value: found.capacity }]
                : []),
            ]}
          />
        </div>
      </div>
      <RichText value={found.body} />
    </PageFrame>
  );
}
